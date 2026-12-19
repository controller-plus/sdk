// Header-only C++17 convenience over controller_plus_session.h. No exceptions leave the C layer;
// open failures throw std::runtime_error (the message never contains the host token).
#pragma once
#include "controller_plus_session.h"
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace controller_plus {
class Session {
public:
    // Credentials JSON is ControllerHost.credentials(); keep it out of logs and command lines.
    static Session from_credentials(std::string_view json, const cp_options *base = nullptr) {
        char error[256] = {0};
        cp_session *raw = cp_session_open_credentials(json.data(), json.size(), base, error, sizeof error);
        if (!raw) throw std::runtime_error(error);
        return Session(raw);
    }
    static Session open(const cp_options &options) {
        char error[256] = {0};
        cp_session *raw = cp_session_open(&options, error, sizeof error);
        if (!raw) throw std::runtime_error(error);
        return Session(raw);
    }
    Session(Session &&other) noexcept : raw_(std::exchange(other.raw_, nullptr)) {}
    Session &operator=(Session &&other) noexcept { if (this != &other) { cp_session_close(raw_); raw_ = std::exchange(other.raw_, nullptr); } return *this; }
    Session(const Session &) = delete;
    Session &operator=(const Session &) = delete;
    ~Session() { cp_session_close(raw_); }

    // Drain every pending event each frame: session.poll_each([&](const cp_event &e) { ... });
    template <class F> void poll_each(F &&handler) { cp_event event; while (cp_session_poll(raw_, &event)) handler(event); }
    bool ready() const { return cp_session_ready(raw_) != 0; }
    std::optional<tr_state> state(const std::string &id) { tr_state s; if (cp_session_state(raw_, id.c_str(), &s)) return s; return std::nullopt; }
    uint32_t presses(const std::string &id, tr_button button) { return cp_session_presses(raw_, id.c_str(), button); }
    cp_result cue(const std::string &id, const std::string &cue, float volume = 1.0f, const char *request = nullptr) { return cp_session_cue(raw_, id.c_str(), cue.c_str(), volume, request); }
    cp_result rumble(const std::string &id, float low, float high, unsigned ms, const char *request = nullptr) { return cp_session_rumble(raw_, id.c_str(), low, high, ms, request); }
    cp_result view(const std::string &id, std::string_view json) { return cp_session_view(raw_, id.c_str(), json.data(), json.size()); }
    cp_result publish(std::string_view json) { return cp_session_state_public(raw_, json.data(), json.size()); }
    cp_result remove(const std::string &id) { return cp_session_remove(raw_, id.c_str()); }
    std::string join_url() const { char url[CP_URL_SIZE]; int n = cp_session_join_url(raw_, url, sizeof url); return n > 0 ? std::string(url, (size_t)n) : std::string(); }
    cp_session *get() const { return raw_; } // for the C functions without a wrapper
private:
    explicit Session(cp_session *raw) : raw_(raw) {}
    cp_session *raw_;
};
} // namespace controller_plus
