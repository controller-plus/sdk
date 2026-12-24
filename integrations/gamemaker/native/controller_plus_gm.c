/* Controller+ for GameMaker: desktop bridge.
 *
 * One shared library with a typed ABI for GameMaker extensions: every export takes
 * and returns only double or UTF-8 string. It owns the host WebSocket (plain ws://),
 * the host handshake, the seat roster, held input and press/release counts. No
 * threads: GameMaker calls cpgm_update() once per Step and everything runs there.
 *
 * It includes the SDK C core so it can reuse the same strict JSON decoders and
 * command builders that the native, Python and Godot routes are tested with.
 * wss:// is not implemented here: this library has no TLS stack. */
#include "../../native/src/controller_plus.c"
#include <errno.h>
#include <stdarg.h>
#include <time.h>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <stdlib.h>
typedef SOCKET cp_socket;
#define CP_BAD INVALID_SOCKET
#define CP_EXPORT __declspec(dllexport)
#define cp_close closesocket
#define strncasecmp _strnicmp
#define cp_blocked() (WSAGetLastError() == WSAEWOULDBLOCK || WSAGetLastError() == WSAEINPROGRESS)
#else
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <strings.h>
#include <sys/select.h>
#include <sys/types.h>
#include <unistd.h>
#if defined(__APPLE__)
#include <stdlib.h>
#else
#include <sys/random.h>
#endif
typedef int cp_socket;
#define CP_BAD (-1)
#define CP_EXPORT __attribute__((visibility("default")))
#define cp_close close
#define cp_blocked() (errno == EINPROGRESS || errno == EWOULDBLOCK || errno == EAGAIN || errno == EINTR)
#endif

#define CPGM_VERSION "0.1.0"
#define MAX_HOSTS 4
#define MAX_MESSAGE 262144
#define MAX_COMMAND 16384
#define MAX_QUEUE 256
#define MAX_QUEUE_BYTES 1048576
#define MAX_PENDING 128
#define HELLO_TIMEOUT 5.0
#define CONNECT_TIMEOUT 3.0
#define SILENCE_TIMEOUT 8.0
#define PING_EVERY 2.0
#define RETRY_EVERY 0.5

enum { ST_IDLE, ST_WAIT, ST_TCP, ST_UPGRADE, ST_OPEN, ST_FAILED };

typedef struct {
    char id[TR_ID_SIZE], name[TR_NAME_SIZE];
    int used, connected, slot, baseline, held_mask_valid;
    float axes[4], buttons[16];
    uint16_t held;
    uint32_t pressed[16], released[16];
} seat;

typedef struct { char *text; size_t length; } message;

typedef struct {
    int used, state, ready, welcomed, fatal, closing;
    char host[256], path[512], port[8], room[128], token[512], key[32], accept[32];
    char endpoint_host_header[300];
    char error[160], join_url[2049], invitation_token[257];
    cp_socket socket;
    double clock_started, opened_at, last_received, last_ping, retry_at;
    unsigned address, addresses; /* which of the host name's addresses is tried now, and how many there are */
    unsigned char *rx; size_t rx_length, rx_capacity;
    unsigned char *tx; size_t tx_length, tx_offset, tx_capacity;
    unsigned char *assembly; size_t assembly_length; int assembly_opcode;
    int features_surface, features_view_result, features_motion;
    tr_roster roster;
    seat seats[TR_MAX_DEVICES];
    uint32_t slot_used;
    tr_packet pending[MAX_PENDING]; unsigned char pending_recovered[MAX_PENDING]; int pending_count;
    message queue[MAX_QUEUE]; int queue_head, queue_count; size_t queue_bytes;
    char *event; char *scratch;
} host;

static host hosts[MAX_HOSTS];
static char global_error[160];
#ifdef _WIN32
static int winsock_ready;
#endif

/* ---------- time, random, small utilities ---------- */
static double now_seconds(void) {
#ifdef _WIN32
    return (double)GetTickCount64() / 1000.0;
#else
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (double)t.tv_sec + (double)t.tv_nsec / 1e9;
#endif
}
static void random_bytes(unsigned char *out, size_t n) {
#if defined(__APPLE__)
    arc4random_buf(out, n);
#elif defined(_WIN32)
    for (size_t i = 0; i < n; i++) { unsigned int v = 0; rand_s(&v); out[i] = (unsigned char)(v >> 8); }
#else
    size_t got = 0; while (got < n) { ssize_t r = getrandom(out + got, n - got, 0); if (r <= 0) break; got += (size_t)r; }
    for (; got < n; got++) out[got] = (unsigned char)rand();
#endif
}
static void set_error(host *h, const char *fmt, ...) {
    char *target = h ? h->error : global_error; size_t size = h ? sizeof(h->error) : sizeof(global_error);
    va_list args; va_start(args, fmt); vsnprintf(target, size, fmt, args); va_end(args);
}

/* Growing text buffer for JSON events. */
typedef struct { char *data; size_t length, capacity; int failed; } sb;
static void sb_add(sb *b, const char *s, size_t n) {
    if (b->failed) return;
    if (b->length + n + 1 > b->capacity) {
        size_t cap = b->capacity ? b->capacity : 256; while (cap < b->length + n + 1) cap *= 2;
        if (cap > MAX_MESSAGE * 2) { b->failed = 1; return; }
        char *grown = realloc(b->data, cap); if (!grown) { b->failed = 1; return; }
        b->data = grown; b->capacity = cap;
    }
    memcpy(b->data + b->length, s, n); b->length += n; b->data[b->length] = 0;
}
static void sb_text(sb *b, const char *s) { sb_add(b, s, strlen(s)); }
static void sb_json_string(sb *b, const char *s) {
    sb_add(b, "\"", 1);
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        char tmp[8];
        if (*p == '"' || *p == '\\') { tmp[0] = '\\'; tmp[1] = (char)*p; sb_add(b, tmp, 2); }
        else if (*p < 32) { snprintf(tmp, sizeof(tmp), "\\u%04x", *p); sb_add(b, tmp, 6); }
        else sb_add(b, (const char *)p, 1);
    }
    sb_add(b, "\"", 1);
}
static void sb_number(sb *b, double v) { char t[40]; snprintf(t, sizeof(t), "%.9g", v); sb_text(b, t); }

/* ---------- SHA-1 and base64, for Sec-WebSocket-Accept ---------- */
static void sha1(const unsigned char *data, size_t length, unsigned char out[20]) {
    uint32_t h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
    size_t total = ((length + 8) / 64 + 1) * 64;
    unsigned char *m = calloc(total, 1); if (!m) { memset(out, 0, 20); return; }
    memcpy(m, data, length); m[length] = 0x80;
    uint64_t bits = (uint64_t)length * 8; for (int i = 0; i < 8; i++) m[total - 1 - i] = (unsigned char)(bits >> (8 * i));
    for (size_t o = 0; o < total; o += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; i++) w[i] = (uint32_t)m[o + 4 * i] << 24 | (uint32_t)m[o + 4 * i + 1] << 16 | (uint32_t)m[o + 4 * i + 2] << 8 | m[o + 4 * i + 3];
        for (int i = 16; i < 80; i++) { uint32_t v = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (v << 1) | (v >> 31); }
        uint32_t a = h0, b = h1, c = h2, d = h3, e = h4;
        for (int i = 0; i < 80; i++) {
            uint32_t f, k;
            if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; } else { f = b ^ c ^ d; k = 0xCA62C1D6; }
            uint32_t t = ((a << 5) | (a >> 27)) + f + e + k + w[i]; e = d; d = c; c = (b << 30) | (b >> 2); b = a; a = t;
        }
        h0 += a; h1 += b; h2 += c; h3 += d; h4 += e;
    }
    free(m);
    uint32_t r[5] = { h0, h1, h2, h3, h4 };
    for (int i = 0; i < 5; i++) for (int j = 0; j < 4; j++) out[i * 4 + j] = (unsigned char)(r[i] >> (24 - 8 * j));
}
static void base64(const unsigned char *in, size_t n, char *out) {
    static const char t[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t o = 0;
    for (size_t i = 0; i < n; i += 3) {
        uint32_t v = (uint32_t)in[i] << 16 | (i + 1 < n ? (uint32_t)in[i + 1] << 8 : 0) | (i + 2 < n ? in[i + 2] : 0);
        out[o++] = t[v >> 18 & 63]; out[o++] = t[v >> 12 & 63]; out[o++] = i + 1 < n ? t[v >> 6 & 63] : '='; out[o++] = i + 2 < n ? t[v & 63] : '=';
    }
    out[o] = 0;
}

/* ---------- event queue ---------- */
static void queue_clear(host *h) {
    while (h->queue_count) { free(h->queue[h->queue_head].text); h->queue_head = (h->queue_head + 1) % MAX_QUEUE; h->queue_count--; }
    h->queue_bytes = 0;
}
static void drop_connection(host *h, const char *code, const char *detail);
static void queue_event(host *h, sb *b) {
    if (b->failed || !b->data) { free(b->data); return; }
    if (h->queue_count >= MAX_QUEUE || h->queue_bytes + b->length > MAX_QUEUE_BYTES) {
        /* Lost transitions cannot be guessed. Drop the old queue and reconnect. */
        free(b->data); queue_clear(h); drop_connection(h, "queue_overflow", "The game did not read events fast enough.");
        return;
    }
    int at = (h->queue_head + h->queue_count) % MAX_QUEUE;
    h->queue[at].text = b->data; h->queue[at].length = b->length; h->queue_count++; h->queue_bytes += b->length;
}
static void event_simple(host *h, const char *type) {
    sb b = {0}; sb_text(&b, "{\"type\":"); sb_json_string(&b, type); sb_text(&b, "}"); queue_event(h, &b);
}
static void event_error(host *h, const char *code, const char *message, int fatal) {
    sb b = {0}; sb_text(&b, "{\"type\":\"error\",\"code\":"); sb_json_string(&b, code);
    sb_text(&b, ",\"message\":"); sb_json_string(&b, message); sb_text(&b, fatal ? ",\"fatal\":true}" : ",\"fatal\":false}");
    queue_event(h, &b);
}
static void event_player(host *h, const char *type, const seat *s, int resumed) {
    sb b = {0}; sb_text(&b, "{\"type\":"); sb_json_string(&b, type); sb_text(&b, ",\"id\":"); sb_json_string(&b, s->id);
    sb_text(&b, ",\"name\":"); sb_json_string(&b, s->name); sb_text(&b, ",\"slot\":"); sb_number(&b, s->slot);
    sb_text(&b, resumed ? ",\"resumed\":true}" : "}"); queue_event(h, &b);
}

/* ---------- seats and input ---------- */
static seat *find_seat(host *h, const char *id) {
    if (!id || !*id) return NULL;
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (h->seats[i].used && !strcmp(h->seats[i].id, id)) return &h->seats[i];
    return NULL;
}
static seat *claim_seat(host *h, const tr_player *p) {
    seat *s = find_seat(h, p->id); if (s) return s;
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (!h->seats[i].used) {
        s = &h->seats[i]; memset(s, 0, sizeof(*s)); s->used = 1;
        snprintf(s->id, sizeof(s->id), "%s", p->id);
        for (int slot = 0; slot < TR_MAX_DEVICES; slot++) if (!(h->slot_used & (1u << slot))) { s->slot = slot; h->slot_used |= 1u << slot; break; }
        return s;
    }
    return NULL;
}
/* Apply one controller sample. The first sample after a resume only records what is
 * already held: a recovered held button is not a new press. */
static void apply_state(seat *s, const float *axes, const float *buttons) {
    uint16_t down = 0;
    for (int i = 0; i < 16; i++) if (buttons[i] >= .5f) down |= (uint16_t)(1u << i);
    for (int i = 0; i < 4; i++) s->axes[i] = axes[i];
    for (int i = 0; i < 16; i++) s->buttons[i] = buttons[i];
    for (int i = 0; i < 16; i++) {
        uint16_t bit = (uint16_t)(1u << i);
        if (s->baseline) continue;
        if ((down & bit) && !(s->held & bit) && s->pressed[i] < UINT32_MAX) s->pressed[i]++;
        if (!(down & bit) && (s->held & bit) && s->released[i] < UINT32_MAX) s->released[i]++;
    }
    s->held = down; s->baseline = 0;
}
static void neutralize(seat *s) {
    static const float zero[16] = {0};
    s->baseline = 0; apply_state(s, zero, zero);
}
static void roster_callback(void *context, tr_lifecycle kind, const tr_player *p) {
    host *h = context; seat *s;
    if (kind == TR_REMOVED) {
        s = find_seat(h, p->id);
        if (s) {
            seat copy = *s; copy.connected = 0;
            h->slot_used &= ~(1u << s->slot); memset(s, 0, sizeof(*s));
            event_player(h, "removed", &copy, 0);
        }
        return;
    }
    s = claim_seat(h, p);
    if (!s) { event_error(h, "too_many_players", "More than 32 seats are not supported.", 0); return; }
    snprintf(s->name, sizeof(s->name), "%s", p->name);
    if (kind == TR_LEAVE) { neutralize(s); s->connected = 0; event_player(h, "leave", s, 0); }
    else if (kind == TR_RESUMED) { neutralize(s); s->connected = 1; s->baseline = 1; event_player(h, "resumed", s, 1); }
    else if (kind == TR_JOIN) { neutralize(s); s->connected = 1; s->baseline = 0; event_player(h, "join", s, 0); }
}
static void release_everything(host *h) {
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (h->seats[i].used) { neutralize(&h->seats[i]); h->seats[i].connected = 0; }
}
/* recovered=1 is a host refresh of held state (for example after a synthetic release). It
 * restores what is held without counting a press, so a hold the player never lifted
 * cannot fire again. */
static void input_sample(host *h, const tr_packet *packet, int recovered) {
    seat *s = find_seat(h, packet->id);
    const tr_player *p = tr_roster_find(&h->roster, packet->id);
    if (!s || !p || !p->connected) return;
    if (packet->removed) { neutralize(s); return; }
    if (recovered) s->baseline = 1;
    apply_state(s, packet->state.axes, packet->state.buttons);
}

/* ---------- socket I/O ---------- */
static int tx_add(host *h, const void *data, size_t n) {
    if (h->tx_length - h->tx_offset == 0) { h->tx_length = h->tx_offset = 0; }
    if (h->tx_length + n > h->tx_capacity) {
        size_t cap = h->tx_capacity ? h->tx_capacity : 2048; while (cap < h->tx_length + n) cap *= 2;
        if (cap > 4 * MAX_COMMAND) return 0;
        unsigned char *g = realloc(h->tx, cap); if (!g) return 0; h->tx = g; h->tx_capacity = cap;
    }
    memcpy(h->tx + h->tx_length, data, n); h->tx_length += n; return 1;
}
static int send_frame(host *h, int opcode, const void *payload, size_t n) {
    if (n > MAX_COMMAND) return 0;
    unsigned char head[14]; size_t hl = 0, i; unsigned char mask[4];
    head[hl++] = (unsigned char)(0x80 | opcode);
    if (n < 126) head[hl++] = (unsigned char)(0x80 | n); else { head[hl++] = 0x80 | 126; head[hl++] = (unsigned char)(n >> 8); head[hl++] = (unsigned char)n; }
    random_bytes(mask, 4); memcpy(head + hl, mask, 4); hl += 4;
    unsigned char *body = malloc(n ? n : 1); if (!body) return 0;
    for (i = 0; i < n; i++) body[i] = ((const unsigned char *)payload)[i] ^ mask[i & 3];
    int ok = h->tx_length - h->tx_offset + hl + n <= 4 * MAX_COMMAND && tx_add(h, head, hl) && tx_add(h, body, n);
    free(body); return ok;
}
static int send_text(host *h, const char *s, size_t n) { return send_frame(h, 1, s, n); }
static void close_socket(host *h) {
    if (h->socket != CP_BAD) { cp_close(h->socket); h->socket = CP_BAD; }
    h->rx_length = h->tx_length = h->tx_offset = h->assembly_length = 0;
}
/* Everything that follows a lost or ended connection. Held input is released first. */
static void lose(host *h, int emit) {
    int was = h->welcomed;
    close_socket(h);
    h->pending_count = 0; h->ready = 0; h->welcomed = 0;
    h->features_surface = h->features_view_result = h->features_motion = 0;
    if (was) {
        tr_roster_disconnect(&h->roster, roster_callback, h);
        release_everything(h);
        if (emit) event_simple(h, "disconnected");
    }
}
static void drop_connection(host *h, const char *code, const char *detail) {
    event_error(h, code, detail, 0);
    set_error(h, "%s", detail);
    lose(h, 1);
    if (!h->closing) { h->state = ST_WAIT; h->retry_at = now_seconds() + RETRY_EVERY; }
}
static void fail_for_good(host *h, const char *code, const char *detail) {
    event_error(h, code, detail, 1);
    set_error(h, "%s", detail);
    lose(h, 1); h->state = ST_FAILED;
}

static int start_connect(host *h) {
    struct addrinfo hints, *result = NULL; memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC; hints.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(h->host, h->port, &hints, &result) || !result) { set_error(h, "Could not find the host address."); return 0; }
    /* "localhost" is often ::1 first, while a host may listen on 127.0.0.1 only: every try takes the next address. */
    cp_socket s = CP_BAD; h->addresses = 0;
    for (struct addrinfo *a = result; a; a = a->ai_next) h->addresses++;
    h->address %= h->addresses;
    for (unsigned i = 0; i < h->addresses; i++, h->address = (h->address + 1) % h->addresses) {
        struct addrinfo *a = result; for (unsigned n = 0; n < h->address; n++) a = a->ai_next;
        s = socket(a->ai_family, a->ai_socktype, a->ai_protocol); if (s == CP_BAD) continue;
#ifdef _WIN32
        u_long on = 1; ioctlsocket(s, FIONBIO, &on);
#else
        fcntl(s, F_SETFL, fcntl(s, F_GETFL, 0) | O_NONBLOCK);
  #ifdef SO_NOSIGPIPE
        int one = 1; setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
  #endif
#endif
        int nodelay = 1; setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char *)&nodelay, sizeof(nodelay));
        if (connect(s, a->ai_addr, (int)a->ai_addrlen) == 0 || cp_blocked()) break;
        cp_close(s); s = CP_BAD;
    }
    freeaddrinfo(result);
    if (s == CP_BAD) { set_error(h, "Could not open a connection to the host."); return 0; }
    h->socket = s; h->state = ST_TCP; h->opened_at = now_seconds(); h->last_received = h->opened_at;
    return 1;
}
/* No answer from this address: the next one at once, and after the last one a short rest. */
static void try_next_address(host *h, double now, const char *reason) {
    close_socket(h); set_error(h, "%s", reason); h->state = ST_WAIT; h->address++;
    h->retry_at = h->address < h->addresses ? now : now + RETRY_EVERY;
}
static void begin_upgrade(host *h) {
    unsigned char raw[16]; random_bytes(raw, 16); base64(raw, 16, h->key);
    unsigned char digest[20]; char joined[96]; snprintf(joined, sizeof(joined), "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", h->key);
    sha1((const unsigned char *)joined, strlen(joined), digest); base64(digest, 20, h->accept);
    char request[1400];
    int n = snprintf(request, sizeof(request),
        "GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n",
        h->path, h->endpoint_host_header, h->key);
    h->tx_length = h->tx_offset = 0; h->rx_length = 0;
    if (n <= 0 || (size_t)n >= sizeof(request) || !tx_add(h, request, (size_t)n)) { drop_connection(h, "transport_error", "Could not build the WebSocket request."); return; }
    h->state = ST_UPGRADE;
}
static int flush(host *h) {
    while (h->tx_offset < h->tx_length) {
#ifdef MSG_NOSIGNAL
        ssize_t n = send(h->socket, (const char *)h->tx + h->tx_offset, h->tx_length - h->tx_offset, MSG_NOSIGNAL);
#else
        int n = (int)send(h->socket, (const char *)h->tx + h->tx_offset, (int)(h->tx_length - h->tx_offset), 0);
#endif
        if (n > 0) { h->tx_offset += (size_t)n; continue; }
        if (n < 0 && cp_blocked()) return 1;
        return 0;
    }
    return 1;
}

/* ---------- host frames ---------- */
static void command_hello(host *h) {
    sb b = {0}; sb_text(&b, "{\"v\":1,\"type\":\"hello\",\"role\":\"host\",\"room\":"); sb_json_string(&b, h->room);
    sb_text(&b, ",\"token\":"); sb_json_string(&b, h->token);
    sb_text(&b, ",\"features\":[\"input-time\",\"motion-state\",\"surface-patch\",\"view-result\"]}");
    if (b.failed || !send_text(h, b.data, b.length)) drop_connection(h, "transport_error", "Could not send the host handshake.");
    free(b.data);
}
static int is_fatal_code(const char *c) {
    return !strcmp(c, "unauthorized") || !strcmp(c, "invalid_resume") || !strcmp(c, "room_expired") || !strcmp(c, "version_mismatch");
}
static void handle_text(host *h, const char *json, size_t length) {
    span root = { json, json + length }, field; char type[48];
    double version;
    if (member(root, "v", &field) != 1 || !numeric(field, &version) || version != 1 || member(root, "type", &field) != 1 || !text(field, type, sizeof(type))) {
        fail_for_good(h, "protocol_error", "The host sent an invalid frame."); return;
    }
    h->last_received = now_seconds();
    if (!strcmp(type, "ping")) {
        sb b = {0}; double at = 0; sb_text(&b, "{\"v\":1,\"type\":\"pong\"");
        if (member(root, "at", &field) == 1 && numeric(field, &at)) { sb_text(&b, ",\"at\":"); sb_number(&b, at); }
        sb_text(&b, "}"); if (!b.failed) send_text(h, b.data, b.length); free(b.data); return;
    }
    if (!strcmp(type, "pong")) return;
    if (!strcmp(type, "error")) {
        char code[64] = "host_error", message[160] = "The host reported an error.";
        if (member(root, "code", &field) == 1) text(field, code, sizeof(code));
        if (member(root, "message", &field) == 1) text(field, message, sizeof(message));
        if (is_fatal_code(code)) fail_for_good(h, code, message); else event_error(h, code, message, 0);
        return;
    }
    if (!strcmp(type, "welcome")) {
        char role[16] = "";
        if (member(root, "role", &field) != 1 || !text(field, role, sizeof(role)) || strcmp(role, "host")) { fail_for_good(h, "protocol_error", "Expected host authority in the welcome."); return; }
        h->welcomed = 1; h->features_surface = h->features_view_result = h->features_motion = 0;
        span list;
        if (member(root, "features", &list) == 1) {
            const char *p = space(list.start, list.end);
            if (p < list.end && *p == '[') {
                p++;
                while ((p = space(p, list.end)) < list.end && *p != ']') {
                    const char *e = skip(p, list.end, 0); if (!e) break;
                    char name[40];
                    if (text((span){ p, e }, name, sizeof(name))) {
                        if (!strcmp(name, "surface-patch")) h->features_surface = 1;
                        if (!strcmp(name, "view-result")) h->features_view_result = 1;
                        if (!strcmp(name, "motion-state")) h->features_motion = 1;
                    }
                    p = space(e, list.end); if (p < list.end && *p == ',') p++;
                }
            }
        }
        event_simple(h, "welcome"); return;
    }
    if (!h->welcomed) { fail_for_good(h, "protocol_error", "A host frame arrived before the welcome."); return; }
    if (!strcmp(type, "state")) {
        tr_roster snapshot;
        if (tr_decode_roster(json, length, &snapshot) != 1) { fail_for_good(h, "protocol_error", "The host sent an invalid roster."); return; }
        tr_roster_apply(&h->roster, &snapshot, roster_callback, h);
        if (!h->ready) {
            h->ready = 1; event_simple(h, "ready");
            for (int i = 0; i < h->pending_count; i++) input_sample(h, &h->pending[i], h->pending_recovered[i]);
            h->pending_count = 0;
        }
        return;
    }
    tr_host_event ev;
    int r = tr_decode_event(json, length, &ev);
    if (r < 0) { drop_connection(h, "protocol_error", "The host sent a malformed event."); return; }
    if (r == 0) return;
    if (ev.type == TR_HOST_DEVICE_INPUT || ev.type == TR_HOST_DEVICE_LEFT) {
        int recovered = 0;
        if (member(root, "recovered", &field) == 1) recovered = field.end - field.start == 4 && !memcmp(field.start, "true", 4);
        if (!h->ready) {
            if (h->pending_count >= MAX_PENDING) { drop_connection(h, "queue_overflow", "Too many inputs before the first roster."); return; }
            h->pending_recovered[h->pending_count] = recovered; h->pending[h->pending_count++] = ev.data.device;
        } else input_sample(h, &ev.data.device, recovered);
    } else if (ev.type == TR_HOST_INVITATION) {
        snprintf(h->invitation_token, sizeof(h->invitation_token), "%s", ev.data.invitation.token);
        if (ev.data.invitation.join_url[0]) snprintf(h->join_url, sizeof(h->join_url), "%s", ev.data.invitation.join_url);
        sb b = {0}; sb_text(&b, "{\"type\":\"invitation\",\"joinURL\":"); sb_json_string(&b, h->join_url); sb_text(&b, "}"); queue_event(h, &b);
    } else if (ev.type == TR_HOST_PLAYER_EVENT || ev.type == TR_HOST_FEEDBACK_RESULT) {
        const tr_player *p = tr_roster_find(&h->roster, ev.data.player.player_id);
        if (!h->ready || !p || !p->connected) return;
        sb b = {0}; sb_text(&b, "{\"type\":\"event\",\"id\":"); sb_json_string(&b, ev.data.player.player_id);
        sb_text(&b, ",\"name\":"); sb_json_string(&b, ev.data.player.event);
        if (ev.type == TR_HOST_FEEDBACK_RESULT) {
            static const char *names[] = { "played", "fallback", "unavailable", "rate_limited" };
            sb_text(&b, ",\"receipt\":"); sb_json_string(&b, ev.data.player.receipt.id);
            sb_text(&b, ",\"status\":"); sb_json_string(&b, names[ev.data.player.receipt.status]);
        }
        sb_text(&b, ",\"payload\":"); sb_add(&b, ev.data.player.payload_json, ev.data.player.payload_length); sb_text(&b, "}");
        queue_event(h, &b);
    } else if (ev.type == TR_HOST_VIEW_RESULT && h->features_view_result) {
        static const char *names[] = { "shown", "fallback", "unsupported" };
        sb b = {0}; sb_text(&b, "{\"type\":\"view-result\",\"id\":"); sb_json_string(&b, ev.data.view.player_id);
        sb_text(&b, ",\"view\":"); sb_json_string(&b, ev.data.view.id); sb_text(&b, ",\"status\":"); sb_json_string(&b, names[ev.data.view.status]); sb_text(&b, "}");
        queue_event(h, &b);
    }
}

static void pump_frames(host *h) {
    for (;;) {
        if (h->rx_length < 2) return;
        const unsigned char *d = h->rx; int fin = d[0] & 0x80, opcode = d[0] & 15, masked = d[1] & 0x80;
        uint64_t len = d[1] & 127; size_t off = 2;
        if (d[0] & 0x70 || masked) { fail_for_good(h, "protocol_error", "The host sent an invalid WebSocket frame."); return; }
        if (len == 126) { if (h->rx_length < 4) return; len = (uint64_t)d[2] << 8 | d[3]; off = 4; }
        else if (len == 127) {
            if (h->rx_length < 10) return; len = 0; for (int i = 0; i < 8; i++) len = len << 8 | d[2 + i]; off = 10;
        }
        if (len > MAX_MESSAGE) { fail_for_good(h, "protocol_error", "The host sent a frame over 262,144 bytes."); return; }
        if (h->rx_length < off + len) return;
        const unsigned char *payload = d + off;
        if (opcode >= 8) {
            if (!fin || len > 125) { fail_for_good(h, "protocol_error", "Invalid control frame."); return; }
            if (opcode == 8) { drop_connection(h, "closed", "The host closed the connection."); return; }
            if (opcode == 9) send_frame(h, 10, payload, (size_t)len);
            h->last_received = now_seconds();
        } else {
            if (opcode == 1 || opcode == 2) { if (h->assembly_length) { fail_for_good(h, "protocol_error", "Overlapping WebSocket messages."); return; } h->assembly_opcode = opcode; }
            else if (opcode != 0 || !h->assembly_opcode) { fail_for_good(h, "protocol_error", "Unexpected WebSocket frame."); return; }
            if (h->assembly_length + len > MAX_MESSAGE) { fail_for_good(h, "protocol_error", "The host sent a message over 262,144 bytes."); return; }
            if (!h->assembly) { h->assembly = malloc(MAX_MESSAGE + 1); if (!h->assembly) { drop_connection(h, "out_of_memory", "Out of memory."); return; } }
            memcpy(h->assembly + h->assembly_length, payload, (size_t)len); h->assembly_length += (size_t)len;
            if (fin) {
                size_t total = h->assembly_length; int kind = h->assembly_opcode; h->assembly_length = 0; h->assembly_opcode = 0;
                h->assembly[total] = 0;
                if (kind != 1) { fail_for_good(h, "protocol_error", "Expected a text frame."); return; }
                size_t consumed = off + (size_t)len; memmove(h->rx, h->rx + consumed, h->rx_length - consumed); h->rx_length -= consumed;
                handle_text(h, (const char *)h->assembly, total);
                if (h->state != ST_OPEN) return;
                continue;
            }
        }
        size_t consumed = off + (size_t)len; memmove(h->rx, h->rx + consumed, h->rx_length - consumed); h->rx_length -= consumed;
        if (h->state != ST_OPEN) return;
    }
}

static int read_socket(host *h) {
    for (int rounds = 0; rounds < 16; rounds++) {
        if (h->rx_capacity - h->rx_length < 4096) {
            size_t cap = h->rx_capacity ? h->rx_capacity * 2 : 16384;
            if (cap > MAX_MESSAGE + 65536) { if (h->rx_capacity - h->rx_length == 0) return -1; cap = h->rx_capacity; }
            if (cap != h->rx_capacity) { unsigned char *g = realloc(h->rx, cap); if (!g) return -1; h->rx = g; h->rx_capacity = cap; }
        }
        int n = (int)recv(h->socket, (char *)h->rx + h->rx_length, (int)(h->rx_capacity - h->rx_length), 0);
        if (n > 0) { h->rx_length += (size_t)n; if (h->state == ST_OPEN) { pump_frames(h); if (h->state != ST_OPEN) return 1; } else return 1; continue; }
        if (n == 0) return -1;
        if (cp_blocked()) return 1;
        return -1;
    }
    return 1;
}

static void check_upgrade(host *h) {
    if (h->rx_length > 8192) { drop_connection(h, "transport_error", "The host handshake was too large."); return; }
    unsigned char *end = NULL;
    for (size_t i = 0; i + 3 < h->rx_length; i++) if (!memcmp(h->rx + i, "\r\n\r\n", 4)) { end = h->rx + i + 4; break; }
    if (!end) return;
    size_t head = (size_t)(end - h->rx); char *copy = malloc(head + 1); if (!copy) return;
    memcpy(copy, h->rx, head); copy[head] = 0;
    int ok = !strncmp(copy, "HTTP/1.1 101", 12);
    char *line = strstr(copy, "\r\n");
    int accepted = 0;
    for (; ok && line; line = strstr(line + 2, "\r\n")) {
        char *key = line + 2;
        if (!strncasecmp(key, "sec-websocket-accept:", 21)) {
            char *v = key + 21; while (*v == ' ') v++;
            size_t n = strcspn(v, "\r\n"); accepted = n == strlen(h->accept) && !strncmp(v, h->accept, n);
        }
    }
    free(copy);
    if (!ok || !accepted) { fail_for_good(h, "transport_error", "The host did not accept the WebSocket upgrade. Check the endpoint and path."); return; }
    memmove(h->rx, h->rx + head, h->rx_length - head); h->rx_length -= head;
    h->state = ST_OPEN; h->opened_at = h->last_received = now_seconds(); h->last_ping = h->opened_at;
    command_hello(h);
    if (h->state == ST_OPEN && h->rx_length) pump_frames(h);
}

static void step(host *h) {
    double now = now_seconds();
    if (h->state == ST_FAILED || h->state == ST_IDLE) return;
    if (h->state == ST_WAIT) { if (!h->closing && now >= h->retry_at && !start_connect(h)) { h->retry_at = now + RETRY_EVERY; } return; }
    if (h->state == ST_TCP) {
        int err = 0; socklen_t len = sizeof(err);
        fd_set w; struct timeval tv = { 0, 0 }; FD_ZERO(&w); FD_SET(h->socket, &w);
        int r = select((int)h->socket + 1, NULL, &w, NULL, &tv);
        if (r > 0) {
            getsockopt(h->socket, SOL_SOCKET, SO_ERROR, (char *)&err, &len);
            if (err) { try_next_address(h, now, "The host refused the connection."); return; }
            begin_upgrade(h);
        } else if (now - h->opened_at > CONNECT_TIMEOUT) try_next_address(h, now, "Connecting to the host timed out.");
        if (h->state != ST_UPGRADE) return;
    }
    if (h->socket == CP_BAD) return;
    if (!flush(h)) { drop_connection(h, "transport_error", "Could not write to the host."); return; }
    int r = read_socket(h);
    if (h->state == ST_FAILED || h->state == ST_WAIT || h->socket == CP_BAD) return;
    if (r < 0) { drop_connection(h, "closed", "The host connection ended."); return; }
    if (h->state == ST_UPGRADE) { check_upgrade(h); if (h->state == ST_UPGRADE && now - h->opened_at > HELLO_TIMEOUT) drop_connection(h, "transport_error", "The host did not finish the WebSocket handshake."); }
    if (h->state == ST_OPEN && h->socket != CP_BAD) {
        if (!h->welcomed && now - h->opened_at > HELLO_TIMEOUT) { drop_connection(h, "transport_error", "The host did not send a welcome."); return; }
        if (h->welcomed && now - h->last_received > SILENCE_TIMEOUT) { drop_connection(h, "transport_error", "The host stopped answering."); return; }
        if (h->welcomed && now - h->last_ping >= PING_EVERY) {
            char ping[80]; int n = snprintf(ping, sizeof(ping), "{\"v\":1,\"type\":\"ping\",\"at\":%.0f}", now * 1000);
            send_text(h, ping, (size_t)n); h->last_ping = now;
        }
        if (!flush(h)) drop_connection(h, "transport_error", "Could not write to the host.");
    }
}

/* ---------- handles, validation and the exported ABI ---------- */
static host *lookup(double handle) {
    if (!(handle >= 1 && handle <= MAX_HOSTS) || handle != floor(handle)) return NULL;
    host *h = &hosts[(int)handle - 1]; return h->used ? h : NULL;
}
static int valid_text(const char *s, size_t maximum) {
    size_t n = s ? strlen(s) : 0; if (!n || n > maximum) return 0;
    for (size_t i = 0; i < n; i++) if ((unsigned char)s[i] < 32 || s[i] == 127) return 0;
    return 1;
}
static const char *stash(host *h, const char *s) {
    free(h->scratch); h->scratch = strdup(s ? s : ""); return h->scratch ? h->scratch : "";
}

CP_EXPORT const char *cpgm_version(void) { return CPGM_VERSION; }

/* Returns a handle from 1 to 4, or 0 (read cpgm_last_error(0)). The token is kept in
 * this library's memory only and never appears in events, errors or logs. */
CP_EXPORT double cpgm_create(const char *endpoint, const char *room, const char *host_token) {
    global_error[0] = 0;
#ifdef _WIN32
    if (!winsock_ready) { WSADATA data; if (WSAStartup(MAKEWORD(2, 2), &data)) { set_error(NULL, "Windows sockets could not start."); return 0; } winsock_ready = 1; }
#endif
    if (!valid_text(endpoint, 600) || !valid_text(room, 120) || !valid_text(host_token, 500)) { set_error(NULL, "Endpoint, room and host token are required."); return 0; }
    if (!strncmp(endpoint, "wss://", 6)) { set_error(NULL, "wss:// is not available in the desktop bridge. Use ws:// on a trusted local network, or the HTML5 route."); return 0; }
    if (strncmp(endpoint, "ws://", 5)) { set_error(NULL, "The endpoint must start with ws://."); return 0; }
    const char *p = endpoint + 5, *slash = strchr(p, '/'); size_t authority = slash ? (size_t)(slash - p) : strlen(p);
    if (!authority || authority > 280 || memchr(p, '@', authority)) { set_error(NULL, "The endpoint must not contain credentials."); return 0; }
    host *h = NULL; int index = 0;
    for (; index < MAX_HOSTS; index++) if (!hosts[index].used) { h = &hosts[index]; break; }
    if (!h) { set_error(NULL, "Too many host connections are open."); return 0; }
    memset(h, 0, sizeof(*h)); h->socket = CP_BAD;
    char auth[300]; memcpy(auth, p, authority); auth[authority] = 0;
    snprintf(h->endpoint_host_header, sizeof(h->endpoint_host_header), "%s", auth);
    char *colon = strrchr(auth, ':');
    if (auth[0] == '[') {
        char *close = strchr(auth, ']'); if (!close) { set_error(NULL, "Bad IPv6 endpoint."); return 0; }
        *close = 0; snprintf(h->host, sizeof(h->host), "%s", auth + 1); colon = close[1] == ':' ? close + 1 : NULL;
    } else { if (colon) *colon = 0; snprintf(h->host, sizeof(h->host), "%s", auth); }
    snprintf(h->port, sizeof(h->port), "%s", colon && colon[1] ? colon + 1 : "80");
    for (const char *c = h->port; *c; c++) if (*c < '0' || *c > '9') { set_error(NULL, "Bad port."); return 0; }
    if (atoi(h->port) < 1 || atoi(h->port) > 65535 || !h->host[0]) { set_error(NULL, "Bad host or port."); return 0; }
    snprintf(h->path, sizeof(h->path), "%s", slash ? slash : "/");
    for (const char *c = h->path; *c; c++) if ((unsigned char)*c <= 32 || *c == '#') { set_error(NULL, "Bad endpoint path."); return 0; }
    snprintf(h->room, sizeof(h->room), "%s", room); snprintf(h->token, sizeof(h->token), "%s", host_token);
    h->used = 1; h->state = ST_WAIT; h->retry_at = 0; h->clock_started = now_seconds();
    return index + 1;
}
CP_EXPORT const char *cpgm_last_error(double handle) { host *h = lookup(handle); return h ? stash(h, h->error) : global_error; }
CP_EXPORT double cpgm_update(double handle) { host *h = lookup(handle); if (!h) return -1; step(h); return h->queue_count; }
/* 0 closed, 1 connecting, 2 connected (no roster yet), 3 ready, -1 failed for good (bad token, room gone). */
CP_EXPORT double cpgm_status(double handle) {
    host *h = lookup(handle); if (!h) return 0;
    if (h->state == ST_FAILED) return -1; if (h->ready) return 3; if (h->welcomed) return 2; return h->state == ST_IDLE ? 0 : 1;
}
CP_EXPORT const char *cpgm_next_event(double handle) {
    host *h = lookup(handle); if (!h || !h->queue_count) return "";
    message *m = &h->queue[h->queue_head]; free(h->event); h->event = m->text; h->queue_bytes -= m->length;
    m->text = NULL; h->queue_head = (h->queue_head + 1) % MAX_QUEUE; h->queue_count--; return h->event;
}
CP_EXPORT const char *cpgm_join_url(double handle) { host *h = lookup(handle); return h ? stash(h, h->join_url) : ""; }
CP_EXPORT double cpgm_player_count(double handle) {
    host *h = lookup(handle); int n = 0; if (!h) return 0;
    for (int i = 0; i < TR_MAX_DEVICES; i++) n += h->seats[i].used; return n;
}
static seat *by_slot(host *h, int slot) {
    for (int i = 0; i < TR_MAX_DEVICES; i++) if (h->seats[i].used && h->seats[i].slot == slot) return &h->seats[i];
    return NULL;
}
CP_EXPORT const char *cpgm_player_at_slot(double handle, double slot) {
    host *h = lookup(handle); if (!h || slot < 0 || slot >= TR_MAX_DEVICES) return "";
    seat *s = by_slot(h, (int)slot); return s ? stash(h, s->id) : "";
}
CP_EXPORT const char *cpgm_player_name(double handle, const char *id) { host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; return s ? stash(h, s->name) : ""; }
CP_EXPORT double cpgm_player_slot(double handle, const char *id) { host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; return s ? s->slot : -1; }
CP_EXPORT double cpgm_player_connected(double handle, const char *id) { host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; return s && s->connected && h->ready; }
CP_EXPORT double cpgm_axis(double handle, const char *id, double index) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL;
    return s && s->connected && h->ready && index >= 0 && index < 4 ? s->axes[(int)index] : 0;
}
CP_EXPORT double cpgm_button_value(double handle, const char *id, double button) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL;
    return s && s->connected && h->ready && button >= 0 && button < 16 ? s->buttons[(int)button] : 0;
}
CP_EXPORT double cpgm_button_held(double handle, const char *id, double button) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL;
    return s && s->connected && h->ready && button >= 0 && button < 16 && (s->held & (1u << (int)button)) ? 1 : 0;
}
/* Take-and-clear counts: a tap that starts and ends between two Steps is still one press. */
CP_EXPORT double cpgm_pressed(double handle, const char *id, double button) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; if (!s || button < 0 || button >= 16) return 0;
    uint32_t n = s->pressed[(int)button]; s->pressed[(int)button] = 0; return n;
}
CP_EXPORT double cpgm_released(double handle, const char *id, double button) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; if (!s || button < 0 || button >= 16) return 0;
    uint32_t n = s->released[(int)button]; s->released[(int)button] = 0; return n;
}
CP_EXPORT double cpgm_clear_edges(double handle, const char *id) {
    host *h = lookup(handle); seat *s = h ? find_seat(h, id) : NULL; if (!s) return 0;
    memset(s->pressed, 0, sizeof(s->pressed)); memset(s->released, 0, sizeof(s->released)); return 1;
}

static double send_command(host *h, const char *frame, int length, int needs_surface) {
    if (!h || length <= 0 || !h->ready || h->state != ST_OPEN || h->socket == CP_BAD) return 0;
    if (needs_surface && !h->features_surface) return 0;
    if (!send_text(h, frame, (size_t)length)) { drop_connection(h, "transport_error", "Could not queue the command."); return 0; }
    return flush(h) ? 1 : 0;
}
static int known_player(host *h, const char *id) { const tr_player *p = id ? tr_roster_find(&h->roster, id) : NULL; return p && p->connected; }
/* Feedback requests get an ID "gm-N". The return value is N (0 when nothing was sent), so a
 * later feedback-result event with receipt "gm-N" can be matched to this call. Extension
 * functions that mix strings and numbers stay at four arguments or fewer. */
static unsigned feedback_counter;
static double send_feedback(host *h, const char *id, tr_feedback *f) {
    char name[24], out[1024]; snprintf(name, sizeof(name), "gm-%u", feedback_counter + 1); f->id = name;
    int n = tr_command_feedback(out, sizeof(out), id, f);
    if (!send_command(h, out, n, 0)) return 0;
    return ++feedback_counter;
}
CP_EXPORT double cpgm_cue(double handle, const char *id, const char *cue, double volume) {
    host *h = lookup(handle); if (!h || !known_player(h, id) || !cue || !*cue) return 0;
    tr_feedback f = {0}; f.mode = TR_FEEDBACK_CUE; f.cue = cue; f.volume = (float)volume;
    return send_feedback(h, id, &f);
}
/* params is "low,high,milliseconds" as whole numbers: low and high in 0..1000, milliseconds in 0..5000. */
CP_EXPORT double cpgm_rumble(double handle, const char *id, const char *params) {
    host *h = lookup(handle); int low, high, ms, used = 0;
    if (!h || !known_player(h, id) || !params || sscanf(params, "%d,%d,%d%n", &low, &high, &ms, &used) != 3 || params[used] ||
        low < 0 || low > 1000 || high < 0 || high > 1000 || ms < 0 || ms > 5000) return 0;
    tr_feedback f = {0}; f.mode = TR_FEEDBACK_RUMBLE; f.low = (float)low / 1000.0f; f.high = (float)high / 1000.0f; f.duration_ms = (unsigned)ms;
    return send_feedback(h, id, &f);
}
/* channel: "all", "sound" or "vibration". */
CP_EXPORT double cpgm_stop_feedback(double handle, const char *id, const char *channel) {
    host *h = lookup(handle); if (!h || !known_player(h, id)) return 0;
    char out[1024]; tr_feedback f = {0}; f.mode = TR_FEEDBACK_STOP;
    f.channel = channel && !strcmp(channel, "sound") ? TR_CHANNEL_SOUND : channel && !strcmp(channel, "vibration") ? TR_CHANNEL_VIBRATION : TR_CHANNEL_ALL;
    return send_command(h, out, tr_command_feedback(out, sizeof(out), id, &f), 0);
}
static double json_command(double handle, const char *id, const char *json, int kind) {
    host *h = lookup(handle); size_t n = json ? strlen(json) : 0; if (!h || n == 0 || n > 15000 || (kind != 3 && !known_player(h, id))) return 0;
    if (kind == 3) { const char *c = json; while (*c == ' ' || *c == '\n' || *c == '\t' || *c == '\r') c++; if (*c != '{') return 0; } /* public state is an object */
    char *out = malloc(MAX_COMMAND + 1); if (!out) return 0; int len;
    if (kind == 0) len = tr_command_view(out, MAX_COMMAND, id, json, n);
    else if (kind == 1) len = tr_command_patch_surface(out, MAX_COMMAND, id, json, n);
    else if (kind == 2) len = tr_command_instruments(out, MAX_COMMAND, id, json, n);
    else len = tr_command_state(out, MAX_COMMAND, json, n);
    double r = send_command(h, out, len, kind == 1); free(out); return r;
}
/* The JSON is validated by the SDK C core before it is sent. Returns 1 when queued. */
CP_EXPORT double cpgm_set_view(double handle, const char *id, const char *view_json) { return json_command(handle, id, view_json, 0); }
CP_EXPORT double cpgm_patch_surface(double handle, const char *id, const char *patch_json) { return json_command(handle, id, patch_json, 1); }
CP_EXPORT double cpgm_instruments(double handle, const char *id, const char *patch_json) { return json_command(handle, id, patch_json, 2); }
CP_EXPORT double cpgm_publish(double handle, const char *public_json) { return json_command(handle, "", public_json, 3); }
CP_EXPORT double cpgm_remove(double handle, const char *id) {
    host *h = lookup(handle); char out[512]; if (!h || !find_seat(h, id)) return 0;
    return send_command(h, out, tr_command_remove(out, sizeof(out), id), 0);
}
CP_EXPORT double cpgm_supports(double handle, const char *feature) {
    host *h = lookup(handle); if (!h || !feature) return 0;
    return (!strcmp(feature, "surface-patch") && h->features_surface) || (!strcmp(feature, "view-result") && h->features_view_result) || (!strcmp(feature, "motion-state") && h->features_motion);
}
/* Release all input, send a normal close frame and free the handle. */
CP_EXPORT double cpgm_close(double handle) {
    host *h = lookup(handle); if (!h) return 0;
    h->closing = 1;
    if (h->socket != CP_BAD && h->state == ST_OPEN) { send_frame(h, 8, "\x03\xe8", 2); flush(h); }
    lose(h, 0); queue_clear(h);
    free(h->rx); free(h->tx); free(h->assembly); free(h->event); free(h->scratch);
    memset(h, 0, sizeof(*h)); h->socket = CP_BAD; return 1;
}
/* Only the four documented launcher variables, never an arbitrary one. */
CP_EXPORT const char *cpgm_credential(const char *name) {
    static char value[2200];
    static const char *allowed[] = { "CONTROLLER_PLUS_ENDPOINT", "CONTROLLER_PLUS_ROOM", "CONTROLLER_PLUS_HOST_TOKEN", "CONTROLLER_PLUS_ORIGIN" };
    value[0] = 0; if (!name) return value;
    for (size_t i = 0; i < sizeof(allowed) / sizeof(*allowed); i++) if (!strcmp(name, allowed[i])) {
        const char *v = getenv(name); if (v) snprintf(value, sizeof(value), "%s", v); break;
    }
    return value;
}
