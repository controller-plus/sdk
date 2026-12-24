// Relay room creation: POST <relay>/relay/api/rooms, the same call the JavaScript createRoom makes.
#include "relays.hpp"
#include "transport.hpp"
#include "controller_plus_session.h"
#include <boost/json.hpp>
#include <openssl/crypto.h>
#include <cctype>
#include <cstdlib>
#include <cstring>

namespace json = boost::json;
namespace http = boost::beast::http;
using tcp = boost::asio::ip::tcp;
using namespace std::chrono_literals;
namespace asio = cps::asio;
namespace beast = cps::beast;
namespace ssl = cps::ssl;

namespace {
void fill_error(char *error, size_t capacity, const std::string &text) { if (error && capacity) std::snprintf(error, capacity, "%s", text.c_str()); }

template <class Stream>
asio::awaitable<void> exchange(Stream &stream, http::request<http::string_body> &request, http::response<http::string_body> &response, std::chrono::milliseconds timeout) {
    auto &low = beast::get_lowest_layer(stream);
    low.expires_after(timeout);
    co_await http::async_write(stream, request, asio::use_awaitable);
    beast::flat_buffer buffer;
    http::response_parser<http::string_body> parser;
    parser.body_limit(512 * 1024);
    low.expires_after(timeout);
    co_await http::async_read(stream, buffer, parser, asio::use_awaitable);
    response = parser.release();
}

asio::awaitable<void> post(const cps::Url &url, std::shared_ptr<ssl::context> ctx, http::request<http::string_body> &request,
                           http::response<http::string_body> &response, std::chrono::milliseconds timeout) {
    auto executor = co_await asio::this_coro::executor;
    tcp::resolver resolver(executor);
    auto results = co_await resolver.async_resolve(url.host, url.port, asio::use_awaitable);
    if (url.tls) {
        ssl::stream<beast::tcp_stream> stream(executor, *ctx);
        auto &low = beast::get_lowest_layer(stream);
        low.expires_after(timeout);
        co_await low.async_connect(results, asio::use_awaitable);
        cps::tls_prepare(stream, url);
        low.expires_after(timeout);
        co_await stream.async_handshake(ssl::stream_base::client, asio::use_awaitable);
        co_await exchange(stream, request, response, timeout);
        boost::system::error_code ec;
        low.socket().shutdown(tcp::socket::shutdown_both, ec);
    } else {
        beast::tcp_stream stream(executor);
        stream.expires_after(timeout);
        co_await stream.async_connect(results, asio::use_awaitable);
        co_await exchange(stream, request, response, timeout);
        boost::system::error_code ec;
        stream.socket().shutdown(tcp::socket::shutdown_both, ec);
    }
}

bool copy_field(const json::object &o, const char *key, char *to, size_t size, bool required, std::string &why) {
    auto *v = o.if_contains(key);
    if (!v || v->is_null()) { if (required) why = std::string("The relay answer has no ") + key + "."; to[0] = 0; return !required; }
    if (!v->is_string() || v->as_string().size() + 1 > size) { why = std::string("The relay answer has an invalid ") + key + "."; return false; }
    std::memcpy(to, v->as_string().c_str(), v->as_string().size() + 1);
    return true;
}
bool valid_game_id(const std::string &id) {
    if (id.empty() || id.size() > 48 || !(std::islower((unsigned char)id[0]) || std::isdigit((unsigned char)id[0]))) return false;
    for (unsigned char c : id) if (!(std::islower(c) || std::isdigit(c) || c == '-')) return false;
    return true;
}
} // namespace

static int open_on(const std::string &relay, const cp_room_options *o, cp_room *room, char *error, size_t capacity, bool &down);

extern "C" {
CP_API void cp_room_options_init(cp_room_options *o) {
    if (!o) return;
    std::memset(o, 0, sizeof *o);
    o->struct_size = sizeof *o; o->timeout_ms = 8000;
}

CP_API int cp_room_create(const cp_room_options *o, cp_room *room, char *error, size_t capacity) {
    try {
        if (!room) { fill_error(error, capacity, "room is NULL."); return 0; }
        std::memset(room, 0, sizeof *room);
        if (!o || o->struct_size != sizeof(cp_room_options) || !o->game_id || !o->game_name) { fill_error(error, capacity, "Set up cp_room_options with cp_room_options_init and set game_id and game_name."); return 0; }
        std::string id = o->game_id, name = o->game_name;
        if (!valid_game_id(id)) { fill_error(error, capacity, "game_id must be 1-48 lowercase letters, digits or dashes."); return 0; }
        if (name.empty() || name.size() > 80) { fill_error(error, capacity, "game_name must be 1-80 characters."); return 0; }
        bool down = false;
        if (o->relay && *o->relay) return open_on(o->relay, o, room, error, capacity, down);
        // The nearest relay takes the room, or the next one when it does not answer. A refusal is final.
        const std::vector<std::string> order = cps::relay_order(o->ca_file ? o->ca_file : "");
        if (open_on(order[0], o, room, error, capacity, down)) return 1;
        if (!down) return 0;
        cps::relay_failed(order[0]);
        if (order.size() < 2) return 0;
        if (open_on(order[1], o, room, error, capacity, down)) return 1;
        if (down) cps::relay_forget();
        return 0;
    } catch (const std::exception &e) { fill_error(error, capacity, e.what()); if (room) cp_room_free(room); return 0; }
}

CP_API cp_session *cp_session_open_room(const cp_room *room, const cp_options *base, char *error, size_t capacity) {
    if (!room) { fill_error(error, capacity, "room is NULL."); return nullptr; }
    cp_options options;
    cp_options_init(&options);
    if (base) { if (base->struct_size != sizeof(cp_options)) { fill_error(error, capacity, "cp_options was not set up with cp_options_init."); return nullptr; } options = *base; }
    options.endpoint = room->endpoint; options.room = room->room; options.host_token = room->host_token; options.join_url = room->join_url;
    return cp_session_open(&options, error, capacity);
}

CP_API void cp_room_free(cp_room *room) {
    if (!room) return;
    OPENSSL_cleanse(room->host_token, sizeof room->host_token);
    std::free(room->qr_svg);
    room->qr_svg = nullptr;
}
} // extern "C"

// Opens the room on this relay. down: it gave no answer or a server error, so another relay may take the room.
static int open_on(const std::string &relay, const cp_room_options *o, cp_room *room, char *error, size_t capacity, bool &down) {
    cps::Url url;
    std::string why;
    down = false;
    if (!cps::parse_url(relay, false, true, url, why)) { fill_error(error, capacity, why); return 0; }
    if (!url.tls && !cps::is_loopback(url)) { fill_error(error, capacity, "A relay must use https (http is allowed only on loopback)."); return 0; }
    url.target = "/relay/api/rooms"; // a supplied path is discarded, as in the JavaScript SDK
    json::object game{{"id", o->game_id}, {"name", o->game_name}};
    json::object body{{"game", game}};
    if (o->max_players) body["maxPlayers"] = o->max_players;
    http::request<http::string_body> request{http::verb::post, url.target, 11};
    request.set(http::field::host, url.authority());
    request.set(http::field::user_agent, "controller-plus-native-session");
    request.set(http::field::content_type, "application/json");
    request.set(http::field::connection, "close");
    request.body() = json::serialize(body);
    request.prepare_payload();
    http::response<http::string_body> response;
    std::shared_ptr<ssl::context> ctx;
    if (url.tls) ctx = cps::make_tls(o->ca_file ? o->ca_file : "");
    asio::io_context ioc;
    std::exception_ptr failure;
    auto timeout = std::chrono::milliseconds(o->timeout_ms ? o->timeout_ms : 8000);
    asio::co_spawn(ioc, post(url, ctx, request, response, timeout), [&](std::exception_ptr p) { failure = p; });
    ioc.run();
    if (failure) {
        down = true;
        try { std::rethrow_exception(failure); }
        catch (const boost::system::system_error &e) { fill_error(error, capacity, std::string("Could not reach the relay: ") + e.code().message()); }
        catch (const std::exception &e) { fill_error(error, capacity, std::string("Could not reach the relay: ") + e.what()); }
        return 0;
    }
    boost::system::error_code ec;
    json::value answer = json::parse(response.body(), ec);
    if (ec || !answer.is_object()) answer = json::object();
    const json::object &created = answer.as_object();
    if (response.result_int() < 200 || response.result_int() > 299) {
        down = response.result_int() >= 500;
        std::string text;
        for (const char *key : {"message", "error"}) if (auto *v = created.if_contains(key); v && v->is_string() && text.empty()) text = std::string(v->as_string()).substr(0, 160);
        fill_error(error, capacity, text.empty() ? "The relay refused the room (HTTP " + std::to_string(response.result_int()) + ")." : text);
        return 0;
    }
    if (!copy_field(created, "endpoint", room->endpoint, sizeof room->endpoint, true, why) || !copy_field(created, "room", room->room, sizeof room->room, true, why) ||
        !copy_field(created, "hostToken", room->host_token, sizeof room->host_token, true, why) || !copy_field(created, "joinURL", room->join_url, sizeof room->join_url, true, why) ||
        !copy_field(created, "joinCode", room->join_code, sizeof room->join_code, false, why) || !copy_field(created, "expires", room->expires, sizeof room->expires, false, why)) {
        cp_room_free(room); fill_error(error, capacity, why); return 0;
    }
    cps::Url socket;
    if (!cps::parse_url(room->endpoint, true, false, socket, why) || (!socket.tls && !cps::is_loopback(socket))) {
        cp_room_free(room); fill_error(error, capacity, "The relay answered with an endpoint that is not wss:// (or loopback ws://)."); return 0;
    }
    if (auto *svg = created.if_contains("qrSVG"); svg && svg->is_string() && svg->as_string().size() <= 262144) {
        room->qr_svg = static_cast<char *>(std::malloc(svg->as_string().size() + 1));
        if (room->qr_svg) std::memcpy(room->qr_svg, svg->as_string().c_str(), svg->as_string().size() + 1);
    }
    return 1;
}
