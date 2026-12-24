// controller.plus lists its relays at https://controller.plus/api/relays. All of them are asked at once and the
// nearest takes the room, like createRoom in the JavaScript SDK does.
#include "relays.hpp"
#include "transport.hpp"
#include <boost/json.hpp>
#include <algorithm>
#include <functional>

namespace cps {
namespace json = boost::json;
namespace http = beast::http;
using tcp = asio::ip::tcp;
using namespace std::chrono_literals;

std::string relay_home = "https://controller.plus";

namespace {
constexpr auto list_time = 5s, try_time = 2s; // the longest wait for the list and for one health check
constexpr auto measure_time = 3s;             // ... and for all relays
constexpr auto late_time = 100ms;             // how long the others have left once one has answered every check
constexpr double tie = .005;                  // this close to the fastest is a tie, and a tie goes to the default relay
constexpr int tries = 3;                      // health checks per relay; the fastest counts
constexpr size_t most_relays = 64;

std::mutex lock;
std::vector<std::string> known;

struct Relay { std::string id, origin; Url url; double best = -1; int answers = 0; };

template <class Stream>
asio::awaitable<http::response<http::string_body>> get(Stream &stream, beast::flat_buffer &buffer, const Url &url, const char *path, std::chrono::seconds time) {
    http::request<http::empty_body> request{http::verb::get, path, 11};
    request.set(http::field::host, url.authority());
    request.set(http::field::user_agent, "controller-plus-native-session");
    request.set(http::field::accept, "application/json");
    beast::get_lowest_layer(stream).expires_after(time);
    co_await http::async_write(stream, request, asio::use_awaitable);
    http::response_parser<http::string_body> parser;
    parser.body_limit(65536);
    co_await http::async_read(stream, buffer, parser, asio::use_awaitable);
    co_return parser.release();
}

template <class Stream>
asio::awaitable<void> check(Stream &stream, Relay &relay, const std::function<void()> &answered) {
    beast::flat_buffer buffer;
    for (int i = 0; i < tries; i++) {
        double started = now_s();
        auto answer = co_await get(stream, buffer, relay.url, "/relay/health", try_time);
        if (answer.result() == http::status::ok) {
            double seconds = now_s() - started;
            if (relay.best < 0 || seconds < relay.best) relay.best = seconds;
            if (++relay.answers == tries) answered();
        }
        if (!answer.keep_alive()) co_return;
    }
}

// The connection is made before the clock starts.
template <class Use>
asio::awaitable<void> with_connection(const Url &url, ssl::context *tls, std::chrono::seconds time, Use use) {
    auto executor = co_await asio::this_coro::executor;
    tcp::resolver resolver(executor);
    auto addresses = co_await resolver.async_resolve(url.host, url.port, asio::use_awaitable);
    if (url.tls) {
        ssl::stream<beast::tcp_stream> stream(executor, *tls);
        beast::get_lowest_layer(stream).expires_after(time);
        co_await beast::get_lowest_layer(stream).async_connect(addresses, asio::use_awaitable);
        beast::get_lowest_layer(stream).socket().set_option(tcp::no_delay(true));
        tls_prepare(stream, url);
        co_await stream.async_handshake(ssl::stream_base::client, asio::use_awaitable);
        co_await use(stream);
    } else {
        beast::tcp_stream stream(executor);
        stream.expires_after(time);
        co_await stream.async_connect(addresses, asio::use_awaitable);
        stream.socket().set_option(tcp::no_delay(true));
        co_await use(stream);
    }
}

bool plain_id(const std::string &id) {
    return !id.empty() && id.size() <= 32 && std::all_of(id.begin(), id.end(), [](unsigned char c) { return std::islower(c) || std::isdigit(c) || c == '-'; });
}

// Reads the list: the relays with a plain https://host[:port] origin, and the default one. Empty when it is not one.
std::vector<Relay> parse_list(const std::string &text, const Url &home, std::string &standard) {
    boost::system::error_code ec;
    json::value value = json::parse(text, ec);
    std::vector<Relay> listed;
    if (ec || !value.is_object()) return listed;
    const json::object &list = value.as_object();
    auto *version = list.if_contains("v"), *relays = list.if_contains("relays"), *named = list.if_contains("default");
    if (!version || !version->is_int64() || version->as_int64() != 1 || !relays || !relays->is_array()) return listed;
    for (const json::value &entry : relays->as_array()) {
        if (listed.size() == most_relays) break;
        if (!entry.is_object()) continue;
        auto *id = entry.as_object().if_contains("id"), *origin = entry.as_object().if_contains("origin");
        if (!id || !id->is_string() || !origin || !origin->is_string() || origin->as_string().size() > 200) continue;
        Relay relay;
        std::string why;
        relay.id = std::string(id->as_string());
        if (!plain_id(relay.id) || !parse_url(std::string(origin->as_string()), false, true, relay.url, why) || relay.url.tls != home.tls || relay.url.target != "/") continue;
        relay.origin = (relay.url.tls ? "https://" : "http://") + relay.url.authority();
        if (std::any_of(listed.begin(), listed.end(), [&](const Relay &other) { return other.id == relay.id || other.origin == relay.origin; })) continue;
        listed.push_back(std::move(relay));
    }
    if (listed.empty()) return listed;
    std::string home_origin = (home.tls ? "https://" : "http://") + home.authority();
    standard = listed.front().origin;
    for (const Relay &relay : listed) if (relay.origin == home_origin) standard = relay.origin;
    for (const Relay &relay : listed) if (named && named->is_string() && relay.id == named->as_string()) standard = relay.origin;
    return listed;
}

// Every relay, nearest first and those that did not answer in time last. None when nothing answered.
std::vector<std::string> measure(const std::string &ca_file) {
    Url home;
    std::string why, standard, text;
    if (!parse_url(relay_home, false, true, home, why)) return {};
    std::shared_ptr<ssl::context> tls;
    if (home.tls) tls = make_tls(ca_file);
    std::vector<Relay> listed;
    size_t running = 0;
    asio::io_context io;
    asio::co_spawn(io, with_connection(home, tls.get(), list_time, [&](auto &stream) -> asio::awaitable<void> {
        beast::flat_buffer buffer;
        auto answer = co_await get(stream, buffer, home, "/api/relays", list_time);
        if (answer.result() == http::status::ok) text = answer.body(); // no redirect to another address
    }), [](std::exception_ptr) {});
    io.run();
    listed = parse_list(text, home, standard);
    if (listed.empty()) return {};
    if (listed.size() > 1) {
        io.restart();
        asio::steady_timer over(io);
        auto end_in = [&](std::chrono::milliseconds time) { // sooner, never later
            if (over.expiry() > std::chrono::steady_clock::now() + time || !over.expiry().time_since_epoch().count()) {
                over.expires_after(time);
                over.async_wait([&](boost::system::error_code ec) { if (!ec) io.stop(); });
            }
        };
        end_in(measure_time);
        running = listed.size();
        for (Relay &relay : listed) {
            asio::co_spawn(io, with_connection(relay.url, tls.get(), try_time, [&](auto &stream) -> asio::awaitable<void> {
                co_await check(stream, relay, [&] { end_in(late_time); });
            }), [&](std::exception_ptr) { if (!--running) io.stop(); });
        }
        io.run();
    }
    std::vector<std::string> order;
    std::stable_sort(listed.begin(), listed.end(), [&](const Relay &a, const Relay &b) {
        if ((a.best < 0) != (b.best < 0)) return b.best < 0;
        if (a.best < 0) return a.origin == standard && b.origin != standard;
        return a.best < b.best;
    });
    if (listed.size() > 1 && listed.front().best < 0) return {};
    for (auto at = listed.begin(); at != listed.end(); ++at)
        if (at->origin == standard && at->best >= 0 && at->best - listed.front().best <= tie) { std::rotate(listed.begin(), at, at + 1); break; }
    for (const Relay &relay : listed) order.push_back(relay.origin);
    return order;
}
} // namespace

std::vector<std::string> relay_order(const std::string &ca_file) {
    std::lock_guard<std::mutex> hold(lock);
    if (known.empty()) {
        try { known = measure(ca_file); } catch (const std::exception &) { known.clear(); }
    }
    return known.empty() ? std::vector<std::string>{relay_home} : known;
}

void relay_failed(const std::string &origin) {
    std::lock_guard<std::mutex> hold(lock);
    known.erase(std::remove(known.begin(), known.end(), origin), known.end());
}

void relay_forget() {
    std::lock_guard<std::mutex> hold(lock);
    known.clear();
}
}
