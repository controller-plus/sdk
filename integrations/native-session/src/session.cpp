// Poll side of the session: runs on the game thread, uses only the unchanged C core.
#include "transport.hpp"
#include "controller_plus_session.h"
#include <boost/json.hpp>
#include <openssl/crypto.h>
#include <cmath>
#include <cstring>
#include <memory>
#include <vector>

namespace json = boost::json;
using cps::Msg;

namespace {
struct Seat { bool used = false, seed = false; char id[TR_ID_SIZE] = {0}; tr_button_edges edges = {}; };
// Input that waited longer than this many seconds still sets the controls, but its presses are not counted.
constexpr double OLD_INPUT = 1.0;
const unsigned ALL_FEATURES = CP_FEATURE_INPUT_TIME | CP_FEATURE_SURFACE_PATCH | CP_FEATURE_MOTION_STATE | CP_FEATURE_VIEW_RESULT;
void copy(char *to, size_t size, const std::string &from) { std::snprintf(to, size, "%s", from.c_str()); }
void fill_error(char *error, size_t capacity, const std::string &text) { if (error && capacity) copy(error, capacity, text); }
} // namespace

struct cp_session {
    explicit cp_session(cps::Config config) : transport(std::move(config)), hub(new tr_hub), roster(new tr_roster) {
        tr_hub_init(hub.get(), 1.0);
        std::memset(roster.get(), 0, sizeof(tr_roster));
    }
    cps::Transport transport;
    std::unique_ptr<tr_hub> hub;
    std::unique_ptr<tr_roster> roster;
    Seat seats[TR_MAX_DEVICES];
    std::deque<cp_event> events;
    std::deque<std::string> payloads; // storage borrowed by PLAYER_EVENT until the next idle poll
    std::vector<Msg> pending;         // frames that arrived before the first roster of this connection
    unsigned long welcomed = 0, ready = 0;
    unsigned offered = ALL_FEATURES, features = 0;
    std::string join_url;
    struct Early { tr_packet packet; bool recovered; double at; };
    std::vector<Early> early; // samples that beat the roster update that seats their player

    Seat *find(const char *id) { for (auto &s : seats) if (s.used && !std::strcmp(s.id, id)) return &s; return nullptr; }
    Seat *add(const char *id) {
        if (Seat *s = find(id)) return s;
        for (auto &s : seats) if (!s.used) { s = Seat(); s.used = true; copy(s.id, sizeof s.id, id); return &s; }
        return nullptr;
    }
    cp_event &emit(cp_event_type type) {
        events.emplace_back();
        cp_event &e = events.back();
        std::memset(&e, 0, sizeof e);
        e.type = type;
        return e;
    }
    void error(const std::string &code, const std::string &message, bool fatal = false) {
        cp_event &e = emit(CP_EVENT_ERROR);
        copy(e.code, sizeof e.code, code); copy(e.message, sizeof e.message, message); e.fatal = fatal;
    }
    void bad_frame(const std::string &message) { error("protocol_error", message); transport.reset(); }

    struct Ctx { cp_session *s; bool first; };
    static void lifecycle(void *context, tr_lifecycle what, const tr_player *player) {
        auto *c = static_cast<Ctx *>(context);
        cp_session *s = c->s;
        Seat *seat = s->find(player->id);
        cp_event_type type = CP_EVENT_JOIN;
        switch (what) {
        case TR_JOIN: case TR_RESUMED:
            if (!seat) seat = s->add(player->id);
            if (seat) { std::memset(&seat->edges, 0, sizeof seat->edges); seat->seed = c->first || what == TR_RESUMED; }
            type = what == TR_JOIN ? CP_EVENT_JOIN : CP_EVENT_RESUMED;
            break;
        case TR_LEAVE:
            tr_hub_disconnect(s->hub.get(), player->id);
            if (seat) std::memset(&seat->edges, 0, sizeof seat->edges); // release held controls, drop unconsumed presses
            type = CP_EVENT_LEAVE;
            break;
        case TR_REMOVED:
            tr_hub_forget(s->hub.get(), player->id);
            if (seat) *seat = Seat();
            type = CP_EVENT_REMOVED;
            break;
        }
        cp_event &e = s->emit(type);
        copy(e.player_id, sizeof e.player_id, player->id); copy(e.name, sizeof e.name, player->name);
    }

    void drop_connection() {
        tr_hub_disconnect_all(hub.get());
        for (auto &seat : seats) if (seat.used) { std::memset(&seat.edges, 0, sizeof seat.edges); seat.seed = false; }
        pending.clear(); early.clear();
        features = 0; ready = 0;
        if (!welcomed) return;
        welcomed = 0;
        Ctx c{this, false};
        tr_roster_disconnect(roster.get(), lifecycle, &c);
        emit(CP_EVENT_DISCONNECTED);
    }

    void input(const tr_packet &source, bool recovered, double at) {
        const tr_player *player = tr_roster_find(roster.get(), source.id);
        if (!player || !player->connected) {
            // The host sends a seat's first sample just before the roster that shows it online.
            if (!source.removed && early.size() < 64) early.push_back({source, recovered, at});
            return;
        }
        tr_packet packet = source;
        if (!(features & CP_FEATURE_INPUT_TIME)) { packet.time_kind = TR_TIME_NONE; packet.has_sequence = 0; packet.wire_sequence = 0; packet.sequence = 0; packet.time = 0; }
        if (tr_hub_apply(hub.get(), &packet, at)) { error("protocol_error", "Rejected an out-of-range input sample."); return; }
        Seat *seat = find(packet.id);
        if (packet.removed) { if (seat) std::memset(&seat->edges, 0, sizeof seat->edges); return; }
        if (seat) {
            if (recovered || seat->seed || cps::now_s() - at > OLD_INPUT) {
                // Learn what is already held without counting it as a new press.
                tr_button_edges probe = seat->edges;
                tr_button_edges_update(&probe, &packet.state);
                std::memcpy(probe.pending, seat->edges.pending, sizeof probe.pending);
                seat->edges = probe;
                seat->seed = false;
            } else tr_button_edges_update(&seat->edges, &packet.state);
        }
        cp_event &e = emit(CP_EVENT_INPUT);
        copy(e.player_id, sizeof e.player_id, packet.id);
        e.recovered = recovered;
        double time = at * 1000;
        if (features & CP_FEATURE_INPUT_TIME) tr_hub_input_time(hub.get(), packet.id, &time);
        e.time_ms = time;
    }

    void frame(const Msg &m) {
        payloads.push_back(m.raw);
        const std::string &raw = payloads.back();
        tr_host_event ev;
        int result = tr_decode_event(raw.data(), raw.size(), &ev);
        bool keep = false;
        if (result < 0) { payloads.pop_back(); return bad_frame("Invalid host frame."); }
        if (result == 1) {
            auto connected = [&](const char *id) { const tr_player *p = tr_roster_find(roster.get(), id); return p && p->connected; };
            switch (ev.type) {
            case TR_HOST_DEVICE_INPUT: case TR_HOST_DEVICE_LEFT: {
                bool recovered = false;
                if (raw.find("\"recovered\"") != std::string::npos) {
                    boost::system::error_code ec;
                    json::value v = json::parse(raw, ec);
                    if (!ec && v.is_object()) { auto *r = v.as_object().if_contains("recovered"); recovered = r && r->is_bool() && r->as_bool(); }
                }
                input(ev.data.device, recovered, m.at);
                break;
            }
            case TR_HOST_INVITATION:
                join_url = ev.data.invitation.join_url;
                emit(CP_EVENT_INVITATION);
                break;
            case TR_HOST_PLAYER_EVENT: case TR_HOST_FEEDBACK_RESULT:
                if (!connected(ev.data.player.player_id)) break;
                {
                    cp_event &e = emit(ev.type == TR_HOST_PLAYER_EVENT ? CP_EVENT_PLAYER_EVENT : CP_EVENT_FEEDBACK_RESULT);
                    copy(e.player_id, sizeof e.player_id, ev.data.player.player_id);
                    copy(e.event, sizeof e.event, ev.data.player.event);
                    e.payload_json = ev.data.player.payload_json; e.payload_length = ev.data.player.payload_length;
                    copy(e.feedback_id, sizeof e.feedback_id, ev.data.player.receipt.id);
                    e.feedback_status = ev.data.player.receipt.status;
                    keep = true;
                }
                break;
            case TR_HOST_MOTION_STATE:
                if (!(features & CP_FEATURE_MOTION_STATE) || !connected(ev.data.motion.player_id)) break;
                {
                    cp_event &e = emit(CP_EVENT_MOTION);
                    copy(e.player_id, sizeof e.player_id, ev.data.motion.player_id);
                    e.tilt = ev.data.motion.motion.tilt; e.receiving = ev.data.motion.motion.receiving;
                }
                break;
            case TR_HOST_VIEW_RESULT:
                if (!(features & CP_FEATURE_VIEW_RESULT) || !connected(ev.data.view.player_id)) break;
                {
                    cp_event &e = emit(CP_EVENT_VIEW_RESULT);
                    copy(e.player_id, sizeof e.player_id, ev.data.view.player_id);
                    copy(e.view_id, sizeof e.view_id, ev.data.view.id);
                    e.view_status = ev.data.view.status;
                }
                break;
            }
        }
        if (!keep) payloads.pop_back();
    }

    void handle(Msg &m) {
        switch (m.kind) {
        case Msg::Error: {
            cp_event &e = emit(CP_EVENT_ERROR);
            copy(e.code, sizeof e.code, m.code); copy(e.message, sizeof e.message, m.message); e.fatal = m.fatal;
            return;
        }
        case Msg::Lost:
            if (m.gen == welcomed) drop_connection();
            return;
        case Msg::Frame: break;
        }
        if (m.gen != transport.active()) return; // an old socket's leftovers
        if (m.type == "welcome") {
            drop_connection();
            welcomed = m.gen;
            boost::system::error_code ec;
            json::value v = json::parse(m.raw, ec);
            features = 0;
            if (!ec && v.is_object()) {
                auto *list = v.as_object().if_contains("features");
                if (list && list->is_array()) for (auto &item : list->as_array()) if (item.is_string()) {
                    std::string name(item.as_string());
                    if (name == "input-time") features |= CP_FEATURE_INPUT_TIME;
                    else if (name == "surface-patch") features |= CP_FEATURE_SURFACE_PATCH;
                    else if (name == "motion-state") features |= CP_FEATURE_MOTION_STATE;
                    else if (name == "view-result") features |= CP_FEATURE_VIEW_RESULT;
                }
                features &= offered;
            }
            emit(CP_EVENT_WELCOME);
        } else if (m.type == "state") {
            tr_roster snapshot;
            if (tr_decode_roster(m.raw.data(), m.raw.size(), &snapshot) != 1) return bad_frame("Invalid roster.");
            bool first = ready != m.gen;
            Ctx c{this, first};
            tr_roster_apply(roster.get(), &snapshot, lifecycle, &c);
            emit(CP_EVENT_ROSTER);
            if (first) {
                ready = m.gen;
                emit(CP_EVENT_READY);
                std::vector<Msg> held;
                held.swap(pending);
                for (auto &p : held) frame(p);
            }
            replay_early();
        } else if (ready != m.gen) {
            if (pending.size() >= 512) { error("protocol_error", "Too many frames before the first roster."); transport.reset(); return; }
            pending.push_back(std::move(m));
        } else frame(m);
    }

    void replay_early() {
        std::vector<Early> waiting;
        waiting.swap(early);
        double now = cps::now_s();
        for (auto &e : waiting) if (now - e.at < 2.0) input(e.packet, e.recovered, e.at);
    }
    void check_lost() { if (welcomed && welcomed != transport.active()) drop_connection(); }
    void pump() {
        check_lost();
        Msg m;
        for (int i = 0; i < 512 && transport.pop(m); i++) handle(m);
        check_lost();
    }
    bool live() const { return ready && ready == welcomed && ready == transport.active(); }
    cp_result send(int bytes, const char *buffer, unsigned needs = 0, bool need_roster = true) {
        if (bytes <= 0) return CP_INVALID;
        if (needs && !(features & needs)) return CP_NOT_NEGOTIATED;
        if (need_roster ? !live() : !(welcomed && welcomed == transport.active())) return CP_NOT_READY;
        return transport.send(std::string(buffer, (size_t)bytes)) ? CP_SENT : CP_BUSY;
    }
};

extern "C" {
CP_API unsigned cp_abi_version(void) { return CP_ABI_VERSION; }

CP_API void cp_options_init(cp_options *o) {
    if (!o) return;
    std::memset(o, 0, sizeof *o);
    o->struct_size = sizeof *o; o->input_timeout_seconds = 1.0; o->retry_delay_ms = 500; o->reconnect = 1; o->features = ALL_FEATURES;
}

CP_API cp_session *cp_session_open(const cp_options *o, char *error, size_t capacity) {
    try {
        if (!o || o->struct_size != sizeof(cp_options)) { fill_error(error, capacity, "cp_options was not set up with cp_options_init."); return nullptr; }
        if (!o->endpoint || !o->room || !o->host_token || !*o->room || !*o->host_token || std::strlen(o->room) > 256 || std::strlen(o->host_token) > 512) { fill_error(error, capacity, "endpoint, room and host_token are required."); return nullptr; }
        if (!std::isfinite(o->input_timeout_seconds) || o->input_timeout_seconds < 0 || o->retry_delay_ms > 60000) { fill_error(error, capacity, "Invalid timeout or retry delay."); return nullptr; }
        cps::Config config;
        std::string why;
        if (!cps::parse_url(o->endpoint, true, false, config.url, why)) { fill_error(error, capacity, why); return nullptr; }
        config.room = o->room; config.token = o->host_token;
        config.ca_file = o->ca_file ? o->ca_file : "";
        config.features = o->features & ALL_FEATURES;
        config.retry_ms = o->retry_delay_ms ? o->retry_delay_ms : 500;
        config.reconnect = o->reconnect != 0;
        std::unique_ptr<cp_session> session(new cp_session(std::move(config)));
        tr_hub_init(session->hub.get(), o->input_timeout_seconds > 0 ? o->input_timeout_seconds : 1.0);
        session->offered = o->features & ALL_FEATURES;
        if (o->join_url) session->join_url = o->join_url;
        session->transport.start();
        return session.release();
    } catch (const std::exception &e) { fill_error(error, capacity, e.what()); return nullptr; }
}

CP_API cp_session *cp_session_open_credentials(const char *text, size_t length, const cp_options *base, char *error, size_t capacity) {
    try {
        if (!text || length > 65536) { fill_error(error, capacity, "Credentials JSON is missing or too large."); return nullptr; }
        boost::system::error_code ec;
        json::value v = json::parse(std::string_view(text, length), ec);
        if (ec || !v.is_object()) { fill_error(error, capacity, "Credentials are not a JSON object."); return nullptr; }
        auto field = [&](const char *key) -> std::string {
            auto *x = v.as_object().if_contains(key);
            return x && x->is_string() ? std::string(x->as_string()) : std::string();
        };
        std::string endpoint = field("endpoint"), room = field("room"), token = field("hostToken"), join = field("joinURL");
        cp_options options;
        cp_options_init(&options);
        if (base) { if (base->struct_size != sizeof(cp_options)) { fill_error(error, capacity, "cp_options was not set up with cp_options_init."); return nullptr; }
            options = *base; }
        options.endpoint = endpoint.c_str(); options.room = room.c_str(); options.host_token = token.c_str(); options.join_url = join.c_str();
        cp_session *s = cp_session_open(&options, error, capacity);
        OPENSSL_cleanse(token.data(), token.size());
        return s;
    } catch (const std::exception &e) { fill_error(error, capacity, e.what()); return nullptr; }
}

CP_API void cp_session_close(cp_session *s) {
    if (!s) return;
    try { s->transport.stop(); } catch (...) {}
    tr_hub_neutralize(s->hub.get());
    delete s;
}

CP_API int cp_session_poll(cp_session *s, cp_event *out) {
    if (!s || !out) return 0;
    try {
        if (s->events.empty()) { s->payloads.clear(); s->pump(); }
        if (s->events.empty()) return 0;
        *out = s->events.front();
        s->events.pop_front();
        return 1;
    } catch (const std::exception &) { return 0; }
}
CP_API int cp_session_ready(const cp_session *s) { return s && s->live(); }
CP_API unsigned cp_session_features(const cp_session *s) { return s ? s->features : 0; }
CP_API const tr_roster *cp_session_roster(const cp_session *s) { return s ? s->roster.get() : nullptr; }

CP_API int cp_session_state(cp_session *s, const char *id, tr_state *state) {
    if (!state) return 0;
    std::memset(state, 0, sizeof *state);
    if (!s || !id || !s->live()) return 0;
    const tr_player *p = tr_roster_find(s->roster.get(), id);
    if (!p || !p->connected) return 0;
    const tr_state *held = tr_hub_state(s->hub.get(), id, cps::now_s());
    if (held) *state = *held; // a seated phone that has not sent input yet is neutral
    return 1;
}
CP_API uint32_t cp_session_presses(cp_session *s, const char *id, enum tr_button button) {
    if (!s || !id || !s->live()) return 0;
    const tr_player *p = tr_roster_find(s->roster.get(), id);
    Seat *seat = s->find(id);
    return p && p->connected && seat ? tr_button_edges_take(&seat->edges, button) : 0;
}
CP_API int cp_session_movement(cp_session *s, const char *id, float output[2]) {
    tr_state state;
    int ok = cp_session_state(s, id, &state);
    if (output) tr_move_vector(&state, 0, output);
    return ok;
}
CP_API int cp_session_clock(cp_session *s, const char *id, tr_clock_estimate *estimate) {
    if (!s || !id || !estimate || !s->live()) return 0;
    return tr_hub_clock(s->hub.get(), id, estimate);
}
CP_API int cp_session_join_url(const cp_session *s, char *output, size_t capacity) {
    if (!s || !output || !capacity) return -1;
    if (s->join_url.size() + 1 > capacity) { output[0] = 0; return -1; }
    std::memcpy(output, s->join_url.c_str(), s->join_url.size() + 1);
    return (int)s->join_url.size();
}

CP_API cp_result cp_session_cue(cp_session *s, const char *id, const char *cue, float volume, const char *request) {
    if (!s || !id || !cue) return CP_INVALID;
    char buffer[1024]; tr_feedback f = {}; f.mode = TR_FEEDBACK_CUE; f.id = request; f.cue = cue; f.volume = volume;
    return s->send(tr_command_feedback(buffer, sizeof buffer, id, &f), buffer);
}
CP_API cp_result cp_session_rumble(cp_session *s, const char *id, float low, float high, unsigned ms, const char *request) {
    if (!s || !id) return CP_INVALID;
    char buffer[1024]; tr_feedback f = {}; f.mode = TR_FEEDBACK_RUMBLE; f.id = request; f.low = low; f.high = high; f.duration_ms = ms;
    return s->send(tr_command_feedback(buffer, sizeof buffer, id, &f), buffer);
}
CP_API cp_result cp_session_stop_feedback(cp_session *s, const char *id, tr_feedback_channel channel) {
    if (!s || !id) return CP_INVALID;
    char buffer[1024]; tr_feedback f = {}; f.mode = TR_FEEDBACK_STOP; f.channel = channel;
    return s->send(tr_command_feedback(buffer, sizeof buffer, id, &f), buffer);
}
#define CP_JSON_COMMAND(name, builder, feature) \
CP_API cp_result name(cp_session *s, const char *id, const char *json_text, size_t length) { \
    if (!s || !id || !json_text) return CP_INVALID; \
    std::vector<char> buffer(16400); \
    return s->send(builder(buffer.data(), buffer.size(), id, json_text, length), buffer.data(), feature); }
CP_JSON_COMMAND(cp_session_view, tr_command_view, 0)
CP_JSON_COMMAND(cp_session_instruments, tr_command_instruments, 0)
CP_JSON_COMMAND(cp_session_patch_surface, tr_command_patch_surface, CP_FEATURE_SURFACE_PATCH)
CP_API cp_result cp_session_state_public(cp_session *s, const char *json_text, size_t length) {
    if (!s || !json_text) return CP_INVALID;
    std::vector<char> buffer(16400);
    return s->send(tr_command_state(buffer.data(), buffer.size(), json_text, length), buffer.data());
}
CP_API cp_result cp_session_remove(cp_session *s, const char *id) {
    if (!s || !id) return CP_INVALID;
    char buffer[512];
    return s->send(tr_command_remove(buffer, sizeof buffer, id), buffer);
}
CP_API cp_result cp_session_end_room(cp_session *s) {
    if (!s) return CP_INVALID;
    static const char frame[] = "{\"v\":1,\"type\":\"command\",\"command\":\"end\",\"payload\":{}}";
    return s->send((int)sizeof(frame) - 1, frame, 0, false);
}
CP_API cp_result cp_session_send(cp_session *s, const char *frame, size_t length) {
    if (!s || !frame || !length || length > 16384 || frame[0] != '{') return CP_INVALID;
    return s->send((int)length, frame);
}
} // extern "C"
