#include "transport.hpp"
#include <boost/json.hpp>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/ssl.h>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <random>

namespace cps {
namespace websocket = beast::websocket;
namespace json = boost::json;
using tcp = asio::ip::tcp;
using namespace std::chrono_literals;

constexpr size_t MAX_FRAME = 262144, MAX_OUT_FRAMES = 256, MAX_OUT_BYTES = 1 << 20;
// A game that loads a level reads nothing for a while and the phones keep sending: four moving sticks are about
// 250 frames a second. The frames wait, limited by their size.
constexpr size_t MAX_WAITING = 4 << 20;

std::string Url::authority() const {
    bool v6 = host.find(':') != std::string::npos;
    std::string h = v6 ? "[" + host + "]" : host;
    bool def = (tls && port == "443") || (!tls && port == "80");
    return def ? h : h + ":" + port;
}

bool parse_url(const std::string &text, bool allow_ws, bool allow_http, Url &out, std::string &why) {
    out = Url{};
    for (unsigned char c : text) if (c <= 0x20 || c == 0x7f || c == '#') { why = "URL contains a space, control character or fragment"; return false; }
    size_t scheme_end = text.find("://");
    if (scheme_end == std::string::npos) { why = "URL needs a scheme"; return false; }
    std::string scheme = text.substr(0, scheme_end);
    for (auto &c : scheme) c = (char)std::tolower((unsigned char)c);
    if (allow_ws && scheme == "ws") out.tls = false;
    else if (allow_ws && scheme == "wss") out.tls = true;
    else if (allow_http && scheme == "http") out.tls = false;
    else if (allow_http && scheme == "https") out.tls = true;
    else { why = allow_ws ? "endpoint must start with ws:// or wss://" : "relay must start with https:// (or http:// on loopback)"; return false; }
    size_t start = scheme_end + 3, path = text.find_first_of("/?", start);
    std::string authority = text.substr(start, path == std::string::npos ? std::string::npos : path - start);
    if (authority.find('@') != std::string::npos) { why = "URL must not contain user credentials"; return false; }
    std::string host, port;
    if (!authority.empty() && authority[0] == '[') {
        size_t close = authority.find(']');
        if (close == std::string::npos) { why = "bad IPv6 host"; return false; }
        host = authority.substr(1, close - 1);
        if (close + 1 < authority.size()) { if (authority[close + 1] != ':') { why = "bad port"; return false; } port = authority.substr(close + 2); }
        out.ip = true;
    } else {
        size_t colon = authority.rfind(':');
        host = authority.substr(0, colon);
        if (colon != std::string::npos) port = authority.substr(colon + 1);
        boost::system::error_code ec;
        asio::ip::make_address(host, ec);
        out.ip = !ec;
    }
    if (host.empty()) { why = "URL needs a host"; return false; }
    if (port.empty()) port = out.tls ? "443" : "80";
    if (port.size() > 5 || port.find_first_not_of("0123456789") != std::string::npos || std::stoul(port) == 0 || std::stoul(port) > 65535) { why = "bad port"; return false; }
    out.host = host; out.port = port;
    out.target = path == std::string::npos ? "/" : text.substr(path);
    if (out.target[0] == '?') out.target = "/" + out.target;
    return true;
}

bool is_loopback(const Url &u) {
    if (u.host == "localhost") return true;
    boost::system::error_code ec;
    auto a = asio::ip::make_address(u.host, ec);
    return !ec && a.is_loopback();
}

std::shared_ptr<ssl::context> make_tls(const std::string &ca_file) {
    auto ctx = std::make_shared<ssl::context>(ssl::context::tls_client);
    ctx->set_options(ssl::context::default_workarounds | ssl::context::no_sslv2 | ssl::context::no_sslv3 | ssl::context::no_tlsv1 | ssl::context::no_tlsv1_1);
    ctx->set_verify_mode(ssl::verify_peer);
    ctx->set_default_verify_paths();
    if (!ca_file.empty()) ctx->load_verify_file(ca_file);
    return ctx;
}

void tls_prepare(ssl::stream<beast::tcp_stream> &stream, const Url &url) {
    if (!url.ip && !SSL_set_tlsext_host_name(stream.native_handle(), url.host.c_str()))
        throw boost::system::system_error(boost::system::error_code((int)::ERR_get_error(), asio::error::get_ssl_category()));
    stream.set_verify_callback(ssl::host_name_verification(url.host)); // chain AND host name
}

struct ProtocolError : std::runtime_error { using std::runtime_error::runtime_error; };

static const char *feature_name(unsigned bit) {
    switch (bit) { case 1: return "input-time"; case 2: return "surface-patch"; case 4: return "motion-state"; case 8: return "view-result"; }
    return "";
}
static bool fatal_code(const std::string &c) {
    static const char *codes[] = {"unauthorized", "invalid_resume", "room_expired", "version_mismatch", "invalid_token", "token_rejected", "room_closed", "invalid_hello", "version_unsupported"};
    for (auto *x : codes) if (c == x) return true;
    return false;
}

using Stream = beast::ssl_stream<beast::tcp_stream>;
using PlainWS = websocket::stream<beast::tcp_stream>;
using TlsWS = websocket::stream<Stream>;

template <class WS>
struct Conn : ConnBase, std::enable_shared_from_this<Conn<WS>> {
    static constexpr bool tls = std::is_same_v<WS, TlsWS>;
    Transport &t;
    unsigned long gen;
    WS ws;
    tcp::resolver resolver;
    asio::steady_timer wake, tick, settle;
    bool dead = false, opened = false, want_close = false, welcomed = false;
    int tasks = 0;
    double close_at = 0, opened_at = 0, last_rx = 0, last_ping = 0;
    std::string reason;

    template <class... A> Conn(Transport &tr, unsigned long g, asio::any_io_executor ex, A &&...a)
        : t(tr), gen(g), ws(ex, std::forward<A>(a)...), resolver(ex), wake(ex), tick(ex), settle(ex) {}

    beast::tcp_stream &low() { return beast::get_lowest_layer(ws); }
    void poke() override { wake.cancel(); }
    void request_close() override {
        if (!opened) return abort();
        want_close = true; close_at = now_s(); wake.cancel();
    }
    void abort() override { dead = true; resolver.cancel(); wake.cancel(); boost::system::error_code ec; low().socket().close(ec); }
    void fail(const std::string &why) { if (reason.empty()) reason = why; abort(); }

    asio::awaitable<void> writer() {
        try {
            for (;;) {
                std::string frame;
                if (t.pop_out(frame)) { co_await ws.async_write(asio::buffer(frame), asio::use_awaitable); continue; }
                if (dead) break;
                if (want_close) { co_await ws.async_close({websocket::close_code::normal}, asio::use_awaitable); break; }
                wake.expires_at(asio::steady_timer::time_point::max());
                boost::system::error_code ec;
                co_await wake.async_wait(asio::redirect_error(asio::use_awaitable, ec));
            }
        } catch (...) { if (!dead) abort(); }
        --tasks;
    }
    asio::awaitable<void> watchdog() {
        while (!dead) {
            tick.expires_after(200ms);
            boost::system::error_code ec;
            co_await tick.async_wait(asio::redirect_error(asio::use_awaitable, ec));
            double now = now_s();
            if (want_close && now - close_at > 1.5) { abort(); break; }
            if (!welcomed && now - opened_at > 5) { fail("The host did not answer the handshake in time."); break; }
            if (welcomed && now - last_rx > 8) { fail("The host stopped answering pings."); break; }
            if (welcomed && now - last_ping >= 2) {
                last_ping = now;
                t.send("{\"v\":1,\"type\":\"ping\",\"at\":" + std::to_string((long long)(now * 1000)) + "}");
            }
        }
        --tasks;
    }

    asio::awaitable<void> run(const std::string &hello_frame) {
        auto &cfg = t.cfg_;
        std::exception_ptr failure;
        try {
            auto results = co_await resolver.async_resolve(cfg.url.host, cfg.url.port, asio::use_awaitable);
            low().expires_after(5s);
            co_await low().async_connect(results, asio::use_awaitable);
            if constexpr (tls) {
                tls_prepare(ws.next_layer(), cfg.url);
                low().expires_after(5s);
                co_await ws.next_layer().async_handshake(ssl::stream_base::client, asio::use_awaitable);
            }
            ws.read_message_max(MAX_FRAME);
            ws.set_option(websocket::stream_base::decorator([](websocket::request_type &r) { r.set(beast::http::field::user_agent, "controller-plus-native-session"); }));
            low().expires_after(5s);
            co_await ws.async_handshake(cfg.url.authority(), cfg.url.target, asio::use_awaitable);
            low().expires_never();
            ws.text(true);
            co_await ws.async_write(asio::buffer(hello_frame), asio::use_awaitable);
            opened = true; opened_at = last_rx = last_ping = now_s();
            t.active_.store(gen);
            tasks = 2;
            asio::co_spawn(co_await asio::this_coro::executor, [self = this->shared_from_this()]() { return self->writer(); }, asio::detached);
            asio::co_spawn(co_await asio::this_coro::executor, [self = this->shared_from_this()]() { return self->watchdog(); }, asio::detached);
            beast::flat_buffer buffer;
            for (;;) {
                buffer.clear();
                co_await ws.async_read(buffer, asio::use_awaitable);
                if (!ws.got_text()) throw ProtocolError("Expected a JSON text frame");
                last_rx = now_s();
                std::string raw = beast::buffers_to_string(buffer.data());
                boost::system::error_code jec;
                json::value value = json::parse(raw, jec);
                if (jec || !value.is_object()) throw ProtocolError("Invalid JSON host envelope");
                auto &obj = value.as_object();
                auto *v = obj.if_contains("v"), *ty = obj.if_contains("type");
                if (!v || !v->is_int64() || v->as_int64() != 1 || !ty || !ty->is_string()) throw ProtocolError("Invalid JSON host envelope");
                std::string type = std::string(ty->as_string());
                if (type == "ping") {
                    auto *at = obj.if_contains("at");
                    t.send("{\"v\":1,\"type\":\"pong\",\"at\":" + (at && (at->is_int64() || at->is_double()) ? json::serialize(*at) : std::string("0")) + "}");
                    continue;
                }
                if (type == "pong") continue;
                Msg m; m.gen = gen; m.at = last_rx; m.type = type;
                if (type == "error") {
                    m.kind = Msg::Error;
                    auto *c = obj.if_contains("code"), *me = obj.if_contains("message");
                    m.code = c && c->is_string() ? std::string(c->as_string()).substr(0, 47) : "error";
                    m.message = me && me->is_string() ? std::string(me->as_string()).substr(0, 191) : "";
                    m.fatal = fatal_code(m.code);
                    bool stop_here = m.fatal;
                    t.push(std::move(m));
                    if (stop_here) { t.fatal_seen_ = true; break; }
                    continue;
                }
                if (type == "welcome") {
                    auto *role = obj.if_contains("role");
                    if (!role || !role->is_string() || role->as_string() != "host") throw ProtocolError("Expected host authority in welcome");
                    welcomed = true; t.welcomed_.store(true); t.answered_ = true;
                } else if (!welcomed) throw ProtocolError("Host frame arrived before welcome");
                m.raw = std::move(raw);
                t.push(std::move(m));
            }
        } catch (...) { failure = std::current_exception(); }
        dead = true;
        t.welcomed_.store(false); t.active_.store(0);
        wake.cancel(); tick.cancel(); resolver.cancel();
        boost::system::error_code ec;
        low().socket().close(ec);
        while (tasks > 0) { // the helper tasks end on their own after dead is set
            settle.expires_after(10ms);
            co_await settle.async_wait(asio::redirect_error(asio::use_awaitable, ec));
        }
        if (!reason.empty() && !t.stopping_.load()) throw ProtocolError("timeout:" + reason);
        if (failure) std::rethrow_exception(failure);
    }
};

Transport::Transport(Config config) : cfg_(std::move(config)), retry_(ioc_) {
    if (cfg_.url.tls) tls_ = make_tls(cfg_.ca_file);
}
Transport::~Transport() { stop(); }

void Transport::start() {
    if (started_) return;
    started_ = true;
    asio::co_spawn(ioc_, run(), asio::detached);
    thread_ = std::thread([this] { ioc_.run(); });
}

void Transport::stop() {
    if (!started_) return;
    stopping_.store(true);
    asio::post(ioc_, [this] { retry_.cancel(); if (current_) current_->request_close(); });
    if (thread_.joinable()) thread_.join();
    started_ = false;
    clear_secret();
}
void Transport::clear_secret() { if (!cfg_.token.empty()) OPENSSL_cleanse(cfg_.token.data(), cfg_.token.size()); cfg_.token.clear(); }
void Transport::reset() { asio::post(ioc_, [this] { if (current_) current_->abort(); }); }

void Transport::push(Msg m) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (m.kind == Msg::Frame && inbox_bytes_ + m.raw.size() > MAX_WAITING) {
        // Lost transitions cannot be guessed: drop everything, reconnect, reconcile from a new roster.
        inbox_.clear(); inbox_bytes_ = 0;
        Msg e; e.kind = Msg::Error; e.gen = m.gen; e.code = "queue_overflow"; e.message = "The game did not poll fast enough; reconnecting.";
        inbox_.push_back(std::move(e));
        asio::post(ioc_, [this] { if (current_) current_->abort(); });
        return;
    }
    inbox_bytes_ += m.raw.size();
    inbox_.push_back(std::move(m));
}
void Transport::push_error(unsigned long gen, std::string code, std::string message, bool fatal) {
    Msg m; m.kind = Msg::Error; m.gen = gen; m.code = std::move(code); m.message = std::move(message); m.fatal = fatal;
    push(std::move(m));
}
bool Transport::pop(Msg &out) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (inbox_.empty()) return false;
    out = std::move(inbox_.front()); inbox_.pop_front(); inbox_bytes_ -= out.raw.size();
    return true;
}
bool Transport::send(std::string frame) {
    if (!welcomed_.load() || frame.size() > 16384) return false;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (out_.size() >= MAX_OUT_FRAMES || out_bytes_ + frame.size() > MAX_OUT_BYTES) return false;
        out_bytes_ += frame.size(); out_.push_back(std::move(frame));
    }
    asio::post(ioc_, [this] { if (current_) current_->poke(); });
    return true;
}
bool Transport::pop_out(std::string &frame) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (out_.empty()) return false;
    frame = std::move(out_.front()); out_.pop_front(); out_bytes_ -= frame.size();
    return true;
}
void Transport::clear_out() { std::lock_guard<std::mutex> lock(mutex_); out_.clear(); out_bytes_ = 0; }

asio::awaitable<void> Transport::run() {
    auto executor = co_await asio::this_coro::executor;
    std::minstd_rand random{std::random_device{}()};
    unsigned attempt = 0;
    while (!stopping_.load()) {
        unsigned long gen = ++generation_;
        clear_out();
        fatal_seen_ = false;
        answered_ = false;
        std::string hello;
        {
            json::array features;
            for (unsigned bit = 1; bit <= 8; bit <<= 1) if (cfg_.features & bit) features.emplace_back(feature_name(bit));
            hello = json::serialize(json::object{{"v", 1}, {"type", "hello"}, {"role", "host"}, {"room", cfg_.room}, {"token", cfg_.token}, {"features", features}});
        }
        auto report = [&](const std::exception_ptr &p) {
            if (stopping_.load()) return;
            try { std::rethrow_exception(p); }
            catch (const ProtocolError &e) {
                std::string w = e.what();
                if (w.rfind("timeout:", 0) == 0) push_error(gen, "timeout", w.substr(8), false);
                else { push_error(gen, "protocol_error", w, true); fatal_seen_ = true; }
            }
            catch (const boost::system::system_error &e) {
                if (e.code() == websocket::error::closed || e.code() == asio::error::operation_aborted) return;
                push_error(gen, "transport_error", e.code().message(), false);
            }
            catch (const std::exception &e) { push_error(gen, "transport_error", e.what(), false); }
        };
        std::exception_ptr failure;
        try {
            if (cfg_.url.tls) {
                auto conn = std::make_shared<Conn<TlsWS>>(*this, gen, executor, *tls_);
                current_ = conn;
                co_await conn->run(hello);
            } else {
                auto conn = std::make_shared<Conn<PlainWS>>(*this, gen, executor);
                current_ = conn;
                co_await conn->run(hello);
            }
        } catch (...) { failure = std::current_exception(); }
        OPENSSL_cleanse(hello.data(), hello.size());
        current_.reset();
        if (failure) report(failure);
        {
            Msg lost; lost.kind = Msg::Lost; lost.gen = gen;
            std::lock_guard<std::mutex> lock(mutex_);
            inbox_.push_back(std::move(lost)); // control messages are never dropped
        }
        if (fatal_seen_ || !cfg_.reconnect || stopping_.load()) break;
        // Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of
        // the wait is random: every game comes back, but not in the same instant.
        if (answered_) attempt = 0; // the wait starts short again after a connection that worked
        const double longest = std::max(5000.0, double(cfg_.retry_ms));
        const double wait = std::min(longest, double(cfg_.retry_ms) * std::pow(1.5, std::min(attempt++, 10u)));
        retry_.expires_after(std::chrono::milliseconds(static_cast<long>(wait * std::uniform_real_distribution<>(0.5, 1.0)(random)) + 1));
        boost::system::error_code ec;
        co_await retry_.async_wait(asio::redirect_error(asio::use_awaitable, ec));
    }
}
} // namespace cps
