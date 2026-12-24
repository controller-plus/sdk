// Internal: WebSocket transport on Boost.Beast/Asio (no hand-written framing or crypto).
// One I/O thread owns the socket. The game thread only exchanges queues with it.
#pragma once
#include <boost/asio.hpp>
#include <boost/asio/ssl.hpp>
#include <boost/beast.hpp>
#include <boost/beast/ssl.hpp>
#include <atomic>
#include <chrono>
#include <deque>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

namespace cps {
namespace asio = boost::asio;
namespace beast = boost::beast;
namespace ssl = boost::asio::ssl;

inline double now_s() { return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

struct Url {
    bool tls = false, ip = false;
    std::string host, port, target = "/";
    std::string authority() const; // Host header value
};
// Accepts only the schemes listed (e.g. "ws","wss"). Returns false and a reason on failure.
bool parse_url(const std::string &text, bool allow_ws, bool allow_http, Url &out, std::string &why);
bool is_loopback(const Url &u);
// TLS context: peer verification is always on (system roots, SSL_CERT_FILE, plus an optional PEM file).
std::shared_ptr<ssl::context> make_tls(const std::string &ca_file);
// Raises on a failed host check; call before the TLS handshake.
void tls_prepare(ssl::stream<beast::tcp_stream> &stream, const Url &url);

struct Msg {
    enum Kind { Frame, Lost, Error } kind = Frame;
    unsigned long gen = 0;
    double at = 0;
    std::string type, raw, code, message;
    bool fatal = false;
};

struct Config {
    Url url;
    std::string room, token, ca_file;
    unsigned features = 0, retry_ms = 500;
    bool reconnect = true;
};

struct ConnBase {
    virtual ~ConnBase() = default;
    virtual void poke() = 0;           // io thread: new outgoing data
    virtual void request_close() = 0;  // io thread: graceful close, forced after a short wait
    virtual void abort() = 0;          // io thread: drop now
};

class Transport {
public:
    explicit Transport(Config config);
    ~Transport();
    void start();
    void stop();                          // idempotent, joins the I/O thread
    bool send(std::string frame);         // false: not welcomed, or the queue is full
    bool pop(Msg &out);
    unsigned long active() const { return active_.load(); } // generation of the live, hello-sent socket, else 0
    void reset();                         // drop the current socket (the loop reconnects)
    void clear_secret();

private:
    template <class WS> friend struct Conn;
    asio::awaitable<void> run();
    void push(Msg m);
    void push_error(unsigned long gen, std::string code, std::string message, bool fatal);
    bool pop_out(std::string &frame);
    void clear_out();

    Config cfg_;
    std::shared_ptr<ssl::context> tls_;
    asio::io_context ioc_{1};
    asio::steady_timer retry_;
    std::thread thread_;
    std::atomic<bool> stopping_{false}, welcomed_{false};
    std::atomic<unsigned long> active_{0};
    std::mutex mutex_;
    std::deque<Msg> inbox_;
    std::deque<std::string> out_;
    size_t out_bytes_ = 0, inbox_bytes_ = 0;
    std::shared_ptr<ConnBase> current_; // io thread only
    unsigned long generation_ = 0;
    bool started_ = false, fatal_seen_ = false, answered_ = false;
};
} // namespace cps
