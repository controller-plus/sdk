package plus.controller.host;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * The game side of a Controller+ room, over the JSON WebSocket protocol v1: connects to a Node
 * {@code ControllerHost} or a compatible relay as the host, keeps one seat per stable player id,
 * and turns phone input into state and counted presses.
 *
 * <p><b>Threads.</b> Network work happens on library threads and never blocks the caller. The game
 * thread calls {@link #poll()} for events and the query methods ({@link #state}, {@link #takePresses},
 * {@link #movement}) as often as it likes; every method is safe to call from any thread, but game
 * logic should stay on one. Sending methods return at once.
 *
 * <p><b>Input rules.</b> Each press is counted when its frame arrives, so a tap that starts and ends
 * between two game frames still counts once. Held samples add nothing. A leave, a lost connection
 * or a stale-input release makes the player neutral and drops uncollected presses. A sample marked
 * recovered by the host, or a held state that came back after this client's own timeout, restores
 * the held buttons without counting them as new presses.
 */
public final class HostClient implements AutoCloseable {
    /** Settings for a client. All have working defaults. */
    public static final class Options {
        Duration inputTimeout = Duration.ofSeconds(1);
        Duration retryDelay = Duration.ofMillis(500);
        boolean reconnect = true;
        boolean inputEvents = false;
        int maxQueuedEvents = 16384;
        HttpClient httpClient;

        /** Held input with no refresh for this long reads as neutral. Default one second. */
        public Options inputTimeout(Duration value) {
            if (value == null || value.isNegative() || value.isZero()) throw new IllegalArgumentException("inputTimeout must be positive");
            inputTimeout = value;
            return this;
        }
        /** The first wait before reconnecting after a lost connection. Default half a second; it grows with every failed try, up to five seconds. */
        public Options retryDelay(Duration value) {
            if (value == null || value.isNegative() || value.isZero()) throw new IllegalArgumentException("retryDelay must be positive");
            retryDelay = value;
            return this;
        }
        /** Set false to give up after the first lost connection. */
        public Options reconnect(boolean value) { reconnect = value; return this; }
        /** Also deliver an INPUT event for every sample. Off by default: state() and takePresses() are enough. */
        public Options inputEvents(boolean value) { inputEvents = value; return this; }
        /** Events waiting for poll(). The default lasts over a minute of four players moving their sticks, with inputEvents on, so a
         *  level load keeps every phone. Overflow ends the connection and reconciles a fresh roster. 16 to 65536. */
        public Options maxQueuedEvents(int value) {
            if (value < 16 || value > 65536) throw new IllegalArgumentException("maxQueuedEvents must be 16 to 65536");
            maxQueuedEvents = value;
            return this;
        }
        /** A client with your proxy or executor. Never one that disables certificate or host checks. */
        public Options httpClient(HttpClient value) { httpClient = value; return this; }
    }

    private static final List<String> FEATURES = List.of("surface-patch", "motion-state", "view-result", "seat-lifecycle");
    private static final Set<String> FATAL_CODES = Set.of("unauthorized", "invalid_resume", "room_expired", "version_mismatch",
            "invalid_hello", "origin_denied");
    private static final Set<String> RECEIPTS = Set.of("played", "fallback", "unavailable", "rate_limited");
    private static final Pattern ID = Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}");
    private static final int MAX_FRAME_CHARS = 262144;
    private static final int MAX_SEATS = 32;
    private static final int MAX_SENDS_QUEUED = 256;

    private final Credentials credentials;
    private final Options options;
    private final long timeoutNanos;
    private final HttpClient http;
    private final ExecutorService httpExecutor;
    private final ScheduledExecutorService timer;
    private final Object lock = new Object();
    private final ArrayDeque<HostEvent> events = new ArrayDeque<>();
    private final Map<String, Player> players = new LinkedHashMap<>();
    private final Map<String, Slot> slots = new LinkedHashMap<>();
    private Set<String> features = Set.of();
    private Conn conn;
    private long generation;
    private int failedTries;
    private boolean started;
    private boolean closed;
    private String fatal;
    private String joinUrl;

    private static final class Conn {
        final long gen;
        final long openedNanos = System.nanoTime();
        WebSocket ws;
        boolean welcomed;
        boolean ready;
        long receivedNanos = System.nanoTime();
        long pingNanos;
        int pendingSends;
        CompletableFuture<?> tail = CompletableFuture.completedFuture(null);
        final Map<String, double[][]> early = new LinkedHashMap<>();
        final Set<String> warned = new HashSet<>();

        Conn(long gen) { this.gen = gen; }
    }

    /** One player's controls. Guarded by the client's lock. */
    private static final class Slot {
        final double[] axes = new double[4];
        final double[] buttons = new double[Button.COUNT];
        final boolean[] down = new boolean[Button.COUNT];
        final int[] presses = new int[Button.COUNT];
        boolean[] expiredDown;
        long seenNanos;

        /** restore = put held buttons back without counting presses. */
        void apply(double[] a, double[] b, boolean restore, long now) {
            boolean[] baseline = expiredDown != null ? expiredDown : down;
            for (int i = 0; i < Button.COUNT; i++) {
                boolean next = b[i] >= 0.5;
                if (!restore && next && !baseline[i] && presses[i] < Integer.MAX_VALUE) presses[i]++;
            }
            for (int i = 0; i < Button.COUNT; i++) { buttons[i] = b[i]; down[i] = b[i] >= 0.5; }
            System.arraycopy(a, 0, axes, 0, 4);
            expiredDown = null;
            seenNanos = now;
        }

        void neutralize() {
            Arrays.fill(axes, 0);
            Arrays.fill(buttons, 0);
            Arrays.fill(down, false);
            expiredDown = null;
        }

        /** A leave or a lost connection: neutral, and uncollected presses are dropped. */
        void release() {
            neutralize();
            Arrays.fill(presses, 0);
        }

        boolean neutralNow() {
            for (double v : axes) if (v != 0) return false;
            for (double v : buttons) if (v != 0) return false;
            return true;
        }

        void expire(long now, long timeout) {
            if (neutralNow() || now - seenNanos <= timeout) return;
            boolean[] was = down.clone();
            neutralize();
            expiredDown = was;
        }

        InputState snapshot() { return new InputState(axes.clone(), buttons.clone()); }
    }

    public HostClient(Credentials credentials) { this(credentials, new Options()); }

    public HostClient(Credentials credentials, Options options) {
        this.credentials = java.util.Objects.requireNonNull(credentials, "credentials");
        this.options = options == null ? new Options() : options;
        this.timeoutNanos = this.options.inputTimeout.toNanos();
        this.joinUrl = credentials.joinUrl();
        if (this.options.httpClient != null) {
            this.http = this.options.httpClient;
            this.httpExecutor = null;
        } else {
            // Threads end two seconds after the last use, so a closed client leaves nothing behind.
            this.httpExecutor = new java.util.concurrent.ThreadPoolExecutor(0, 64, 2, TimeUnit.SECONDS,
                    new java.util.concurrent.SynchronousQueue<>(), daemon("controller-plus-io"));
            this.http = HttpClient.newBuilder().executor(httpExecutor).connectTimeout(Duration.ofSeconds(3)).build();
        }
        this.timer = Executors.newSingleThreadScheduledExecutor(daemon("controller-plus-timer"));
    }

    private static java.util.concurrent.ThreadFactory daemon(String name) {
        return r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            return t;
        };
    }

    /** Starts connecting in the background and returns at once. Call {@link #poll()} to follow along. */
    public HostClient start() {
        synchronized (lock) {
            if (closed) throw new IllegalStateException("closed");
            if (started) return this;
            started = true;
        }
        timer.scheduleWithFixedDelay(this::tick, 250, 250, TimeUnit.MILLISECONDS);
        timer.execute(this::attempt);
        return this;
    }

    // ---- connection -------------------------------------------------------------------------

    private void attempt() {
        final Conn c;
        synchronized (lock) {
            if (closed || fatal != null || conn != null) return;
            c = conn = new Conn(++generation);
        }
        try {
            http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(3)).buildAsync(credentials.endpoint(), new Listener(c.gen))
                    .whenComplete((ws, error) -> {
                        if (error != null) lost(c.gen, "transport_error", "Could not connect: " + root(error).getClass().getSimpleName(), false);
                    });
        } catch (RuntimeException e) {
            lost(c.gen, "transport_error", "Could not connect", false);
        }
    }

    private static Throwable root(Throwable t) {
        while (t.getCause() != null && t.getCause() != t) t = t.getCause();
        return t;
    }

    private final class Listener implements WebSocket.Listener {
        private final long gen;
        private final StringBuilder text = new StringBuilder();

        Listener(long gen) { this.gen = gen; }

        @Override public void onOpen(WebSocket ws) {
            synchronized (lock) {
                if (conn == null || conn.gen != gen || closed) {
                    ws.abort();
                    return;
                }
                conn.ws = ws;
                JsonObject hello = new JsonObject();
                hello.addProperty("v", 1);
                hello.addProperty("type", "hello");
                hello.addProperty("role", "host");
                hello.addProperty("room", credentials.room());
                hello.addProperty("token", credentials.hostToken());
                JsonArray list = new JsonArray();
                for (String f : FEATURES) list.add(f);
                hello.add("features", list);
                enqueue(conn, hello.toString());
            }
            ws.request(1);
        }

        @Override public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            if (text.length() + data.length() > MAX_FRAME_CHARS) {
                text.setLength(0);
                lost(gen, "protocol_error", "A host frame was too large", true);
                return null;
            }
            text.append(data);
            if (last) {
                String frame = text.toString();
                text.setLength(0);
                handle(gen, frame);
            }
            ws.request(1);
            return null;
        }

        @Override public CompletionStage<?> onBinary(WebSocket ws, java.nio.ByteBuffer data, boolean last) {
            lost(gen, "protocol_error", "Expected JSON text frames only", true);
            return null;
        }

        @Override public CompletionStage<?> onPing(WebSocket ws, java.nio.ByteBuffer message) {
            ws.request(1);
            return null;
        }

        @Override public CompletionStage<?> onPong(WebSocket ws, java.nio.ByteBuffer message) {
            ws.request(1);
            return null;
        }

        @Override public CompletionStage<?> onClose(WebSocket ws, int code, String reason) {
            // 4003 (unknown, ended or refused) and 4008 (over limits) are final.
            lost(gen, "closed", "The host closed the connection (" + code + ")", code == 4003 || code == 4008);
            return null;
        }

        @Override public void onError(WebSocket ws, Throwable error) {
            lost(gen, "transport_error", "Connection error: " + root(error).getClass().getSimpleName(), false);
        }
    }

    /** The connection of generation gen ended (or must end). Neutralizes everything and maybe retries. */
    private void lost(long gen, String code, String message, boolean final_) {
        final long waitMs;
        synchronized (lock) {
            if (conn == null || conn.gen != gen) return;
            Conn c = conn;
            conn = null;
            if (c.ws != null) c.ws.abort();
            disconnectAll(c.welcomed);
            if (!closed && code != null && (!"closed".equals(code) || final_)) {
                emit(new HostEvent(HostEvent.Kind.ERROR, null, null, code, message, null));
            }
            if (final_ && fatal == null) fatal = code + ": " + message;
            lock.notifyAll();
            if (closed || fatal != null || !options.reconnect) return;
            if (c.welcomed) failedTries = 0; // the wait starts short again after a connection that worked
            // Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of the
            // wait is random: every game comes back, but not in the same instant.
            double first = options.retryDelay.toMillis(), wait = Math.min(Math.max(5000, first), first * Math.pow(1.5, Math.min(failedTries++, 10)));
            waitMs = Math.max(1, (long) (wait * (0.5 + Math.random() / 2)));
        }
        try {
            timer.schedule(this::attempt, waitMs, TimeUnit.MILLISECONDS);
        } catch (RuntimeException closedTimer) {
            // The client was closed in the meantime.
        }
    }

    /** Lock held. All seats go offline and neutral; the next welcome and roster reconcile them. */
    private void disconnectAll(boolean wasWelcomed) {
        features = Set.of();
        for (Slot s : slots.values()) s.release();
        for (Map.Entry<String, Player> e : players.entrySet()) {
            Player p = e.getValue();
            if (p.connected()) {
                Player offline = p.withConnected(false);
                e.setValue(offline);
                emit(new HostEvent(HostEvent.Kind.LEAVE, offline, null, null, null, null));
            }
        }
        if (wasWelcomed) emit(new HostEvent(HostEvent.Kind.DISCONNECTED, null, null, null, null, null));
    }

    private void tick() {
        long now = System.nanoTime();
        String code = null;
        long gen = 0;
        synchronized (lock) {
            if (closed) return;
            for (Slot s : slots.values()) s.expire(now, timeoutNanos);
            Conn c = conn;
            if (c == null || c.ws == null) return;
            gen = c.gen;
            if (!c.welcomed && now - c.openedNanos > 5_000_000_000L) code = "welcome timed out";
            else if (c.welcomed && now - c.receivedNanos > 8_000_000_000L) code = "the host stopped answering pings";
            else if (c.welcomed && now - c.pingNanos >= 2_000_000_000L) {
                c.pingNanos = now;
                JsonObject ping = new JsonObject();
                ping.addProperty("v", 1);
                ping.addProperty("type", "ping");
                ping.addProperty("at", now / 1_000_000L);
                enqueue(c, ping.toString());
            }
        }
        if (code != null) lost(gen, "transport_error", code, false);
    }

    /** Lock held. Chains sends one after another: the WebSocket allows a single outstanding sendText. */
    private boolean enqueue(Conn c, String text) {
        if (c.ws == null || c.pendingSends >= MAX_SENDS_QUEUED) return false;
        c.pendingSends++;
        WebSocket ws = c.ws;
        CompletableFuture<?> next = c.tail.handle((r, e) -> null).thenCompose(x -> ws.sendText(text, true));
        c.tail = next;
        next.whenComplete((r, e) -> {
            synchronized (lock) { c.pendingSends--; }
            if (e != null) lost(c.gen, "transport_error", "Send failed", false);
        });
        return true;
    }

    // ---- incoming frames --------------------------------------------------------------------

    private void handle(long gen, String raw) {
        String failure = null;
        synchronized (lock) {
            Conn c = conn;
            if (c == null || c.gen != gen || closed) return;
            c.receivedNanos = System.nanoTime();
            try {
                failure = process(c, raw);
            } catch (RuntimeException e) {
                failure = "Invalid host frame";
            }
        }
        if (failure != null) lost(gen, "protocol_error", failure, true);
    }

    /** Lock held. Returns a protocol failure message, or null. */
    private String process(Conn c, String raw) {
        JsonElement parsed = JsonParser.parseString(raw);
        if (!parsed.isJsonObject()) return "Invalid JSON host envelope";
        JsonObject frame = parsed.getAsJsonObject();
        String type = string(frame, "type");
        if (type == null || !frame.has("v") || !frame.get("v").isJsonPrimitive() || frame.get("v").getAsDouble() != 1) {
            return "Invalid JSON host envelope";
        }
        switch (type) {
            case "ping": {
                JsonObject pong = new JsonObject();
                pong.addProperty("v", 1);
                pong.addProperty("type", "pong");
                if (frame.has("at")) pong.add("at", frame.get("at").deepCopy());
                enqueue(c, pong.toString());
                return null;
            }
            case "pong":
                return null;
            case "error": {
                String code = string(frame, "code");
                String message = string(frame, "message");
                emit(new HostEvent(HostEvent.Kind.ERROR, null, null, code == null ? "error" : code, message, frame));
                if (code != null && FATAL_CODES.contains(code)) {
                    fatal = code + ": " + (message == null ? "" : message);
                    lock.notifyAll();
                    timer.execute(() -> lost(c.gen, null, null, true));
                }
                return null;
            }
            case "welcome": {
                if (!"host".equals(string(frame, "role"))) return "Expected host authority in welcome";
                c.welcomed = true;
                Set<String> accepted = new HashSet<>();
                JsonElement offered = frame.get("features");
                if (offered != null && offered.isJsonArray()) {
                    for (JsonElement e : offered.getAsJsonArray()) {
                        if (e.isJsonPrimitive() && e.getAsJsonPrimitive().isString() && FEATURES.contains(e.getAsString())) accepted.add(e.getAsString());
                    }
                }
                features = Set.copyOf(accepted);
                JsonObject data = new JsonObject();
                JsonArray list = new JsonArray();
                for (String f : new java.util.TreeSet<>(accepted)) list.add(f);
                data.add("features", list);
                emit(new HostEvent(HostEvent.Kind.WELCOME, null, null, null, null, data));
                return null;
            }
            default:
                break;
        }
        if (!c.welcomed) return "A host frame arrived before welcome";
        switch (type) {
            case "state": return roster(c, frame);
            case "device-input": return input(c, frame);
            case "device-left": {
                String id = string(frame, "playerId");
                Slot s = id == null ? null : slots.get(id);
                if (s != null) s.release();
                return null;
            }
            case "join-token": {
                String url = string(frame, "joinURL");
                if (url != null) joinUrl = url;
                emit(new HostEvent(HostEvent.Kind.INVITATION, null, null, null, url, null));
                return null;
            }
            case "player-event": return playerEvent(frame);
            case "view-result": {
                Player p = known(frame);
                String id = string(frame, "id"), status = string(frame, "status");
                if (p != null && features.contains("view-result") && id != null && id.length() >= 1 && id.length() <= 64
                        && ("shown".equals(status) || "fallback".equals(status) || "unsupported".equals(status))) {
                    emit(new HostEvent(HostEvent.Kind.VIEW_RESULT, p, id, status, null, null));
                }
                return null;
            }
            case "status": {
                Player p = known(frame);
                JsonElement motion = frame.get("motion");
                if (p != null && features.contains("motion-state") && motion != null && motion.isJsonObject()) {
                    String tilt = string(motion.getAsJsonObject(), "tilt");
                    if (tilt != null && Set.of("on", "off", "needs-permission", "denied", "unavailable").contains(tilt)) {
                        emit(new HostEvent(HostEvent.Kind.MOTION, p, null, tilt, null, motion.getAsJsonObject()));
                    }
                }
                return null;
            }
            default:
                return null; // Unknown valid frames are ignored.
        }
    }

    private Player known(JsonObject frame) {
        String id = string(frame, "playerId");
        Player p = id == null ? null : players.get(id);
        return p != null && p.connected() ? p : null;
    }

    private static String string(JsonObject o, String key) {
        JsonElement v = o.get(key);
        return v != null && v.isJsonPrimitive() && v.getAsJsonPrimitive().isString() ? v.getAsString() : null;
    }

    private String roster(Conn c, JsonObject frame) {
        JsonElement room = frame.get("room");
        JsonElement list = room != null && room.isJsonObject() ? room.getAsJsonObject().get("players") : null;
        if (list == null || !list.isJsonArray() || list.getAsJsonArray().size() > MAX_SEATS) return "Invalid roster";
        Map<String, Player> next = new LinkedHashMap<>();
        for (JsonElement e : list.getAsJsonArray()) {
            if (!e.isJsonObject()) return "Invalid roster";
            JsonObject o = e.getAsJsonObject();
            String id = string(o, "id");
            JsonElement connected = o.get("connected");
            if (id == null || id.isEmpty() || id.length() > 63 || next.containsKey(id) || connected == null || !connected.isJsonPrimitive()
                    || !connected.getAsJsonPrimitive().isBoolean()) return "Invalid roster";
            String name = string(o, "name");
            if (name == null) name = "";
            if (name.length() > 127) name = name.substring(0, 127);
            long until = -1;
            JsonElement r = o.get("reservedUntil");
            if (r != null && r.isJsonPrimitive() && r.getAsJsonPrimitive().isNumber()) until = (long) r.getAsDouble();
            next.put(id, new Player(id, name, connected.getAsBoolean(), connected.getAsBoolean() ? -1 : until));
        }
        // READY comes first so that a join handler can already send its player's first view.
        final boolean replay = !c.ready;
        if (replay) {
            c.ready = true;
            emit(new HostEvent(HostEvent.Kind.READY, null, null, null, null, null));
        }
        // Same rules as the native core: leave before removed, join or resumed for the newly connected.
        for (Player old : players.values()) {
            Player now = next.get(old.id());
            if (old.connected() && (now == null || !now.connected())) {
                Slot s = slots.get(old.id());
                if (s != null) s.release();
                emit(new HostEvent(HostEvent.Kind.LEAVE, old.withConnected(false), null, null, null, null));
            }
            if (now == null) {
                slots.remove(old.id());
                emit(new HostEvent(HostEvent.Kind.REMOVED, old.withConnected(false), null, null, null, null));
            }
        }
        for (Player now : next.values()) {
            Player old = players.get(now.id());
            if (now.connected() && (old == null || !old.connected())) {
                Slot s = slots.computeIfAbsent(now.id(), k -> new Slot());
                s.release();
                emit(new HostEvent(old == null ? HostEvent.Kind.JOIN : HostEvent.Kind.RESUMED, now, null, null, null, null));
            }
        }
        players.clear();
        players.putAll(next);
        emit(new HostEvent(HostEvent.Kind.ROSTER, null, null, null, null, frame));
        if (replay) {
            long now = System.nanoTime();
            // Held state seen before the first roster is restored without counting a press.
            for (Map.Entry<String, double[][]> e : c.early.entrySet()) {
                Player p = players.get(e.getKey());
                if (p != null && p.connected()) applyInput(p, e.getValue()[0], e.getValue()[1], true, now);
            }
            c.early.clear();
            lock.notifyAll();
        }
        return null;
    }

    private String input(Conn c, JsonObject frame) {
        String id = string(frame, "playerId");
        JsonElement in = frame.get("input");
        if (id == null || in == null || !in.isJsonObject()) return warn(c, "invalid_input", "Ignored a malformed input frame");
        double[] axes = numbers(in.getAsJsonObject().get("axes"), 4, -1, 1), buttons = numbers(in.getAsJsonObject().get("buttons"), Button.COUNT, 0, 1);
        if (axes == null || buttons == null) return warn(c, "invalid_input", "Ignored an input frame with out-of-range values");
        boolean recovered = frame.has("recovered") && frame.get("recovered").isJsonPrimitive() && frame.get("recovered").getAsJsonPrimitive().isBoolean()
                && frame.get("recovered").getAsBoolean();
        if (!c.ready) {
            // Replay is kept per player, latest wins. Bounded by the seat limit.
            if (c.early.size() < MAX_SEATS || c.early.containsKey(id)) c.early.put(id, new double[][] {axes, buttons});
            return null;
        }
        Player p = players.get(id);
        if (p == null || !p.connected()) return null;
        applyInput(p, axes, buttons, recovered, System.nanoTime());
        return null;
    }

    private String warn(Conn c, String code, String message) {
        if (c.warned.add(code)) emit(new HostEvent(HostEvent.Kind.ERROR, null, null, code, message, null));
        return null;
    }

    private static double[] numbers(JsonElement e, int length, double low, double high) {
        if (e == null || !e.isJsonArray() || e.getAsJsonArray().size() != length) return null;
        double[] out = new double[length];
        for (int i = 0; i < length; i++) {
            JsonElement v = e.getAsJsonArray().get(i);
            if (!v.isJsonPrimitive() || !v.getAsJsonPrimitive().isNumber()) return null;
            double d = v.getAsDouble();
            if (!Double.isFinite(d) || d < low - 1e-6 || d > high + 1e-6) return null;
            out[i] = Math.max(low, Math.min(high, d));
        }
        return out;
    }

    private void applyInput(Player p, double[] axes, double[] buttons, boolean restore, long now) {
        Slot s = slots.computeIfAbsent(p.id(), k -> new Slot());
        s.apply(axes, buttons, restore, now);
        if (options.inputEvents) emit(new HostEvent(HostEvent.Kind.INPUT, p, null, restore ? "recovered" : null, null, null));
    }

    private String playerEvent(JsonObject frame) {
        Player p = known(frame);
        String name = string(frame, "event");
        if (p == null || name == null || name.isEmpty() || name.length() > 64) return null;
        for (int i = 0; i < name.length(); i++) if (name.charAt(i) < 32) return null;
        JsonElement payload = frame.get("payload");
        JsonObject body = payload != null && payload.isJsonObject() ? payload.getAsJsonObject() : new JsonObject();
        if ("feedback-result".equals(name)) {
            String id = string(body, "id"), status = string(body, "status");
            if (id != null && ID.matcher(id).matches() && status != null && RECEIPTS.contains(status)) {
                emit(new HostEvent(HostEvent.Kind.FEEDBACK_RESULT, p, id, status, null, body));
                return null;
            }
        }
        emit(new HostEvent(HostEvent.Kind.PLAYER_EVENT, p, name, null, null, body));
        return null;
    }

    /** Lock held. */
    private void emit(HostEvent event) {
        if (events.size() >= options.maxQueuedEvents) {
            // Lost transitions cannot be guessed: drop the queue and reconcile a fresh roster.
            events.clear();
            events.add(new HostEvent(HostEvent.Kind.ERROR, null, null, "queue_overflow", "poll() was not called often enough", null));
            Conn c = conn;
            if (c != null) {
                long gen = c.gen;
                timer.execute(() -> lost(gen, null, null, false));
            }
            return;
        }
        events.add(event);
    }

    // ---- the game's view --------------------------------------------------------------------

    /** Takes every event since the last call, in order. Never blocks. */
    public List<HostEvent> poll() {
        synchronized (lock) {
            if (events.isEmpty()) return Collections.emptyList();
            List<HostEvent> out = new ArrayList<>(events);
            events.clear();
            return Collections.unmodifiableList(out);
        }
    }

    /** True after welcome and the first roster of the current connection. */
    public boolean isReady() {
        synchronized (lock) { return conn != null && conn.ready && !closed; }
    }

    /** The reason this client gave up (bad credentials, an ended room), or null. */
    public String failure() {
        synchronized (lock) { return fatal; }
    }

    /** All known seats, in roster order. While the host connection is down every seat reads offline. */
    public Map<String, Player> players() {
        synchronized (lock) { return Collections.unmodifiableMap(new LinkedHashMap<>(players)); }
    }

    /** The current join link. It may change; watch for INVITATION events. */
    public String joinUrl() {
        synchronized (lock) { return joinUrl; }
    }

    /** The player's controls now. Neutral for an unknown or offline player, and after the input timeout. */
    public InputState state(String playerId) {
        synchronized (lock) {
            Slot s = live(playerId);
            return s == null ? InputState.NEUTRAL : s.snapshot();
        }
    }

    /** Left stick plus D-pad, diagonals normalized. Sample once per frame and multiply by your frame time. */
    public double[] movement(String playerId, double deadzone) {
        return state(playerId).movement(deadzone);
    }

    /** Returns and clears the number of new presses of one button since the last call. */
    public int takePresses(String playerId, Button button) {
        synchronized (lock) {
            Slot s = live(playerId);
            if (s == null) return 0;
            int n = s.presses[button.index()];
            s.presses[button.index()] = 0;
            return n;
        }
    }

    private Slot live(String playerId) {
        Conn c = conn;
        Player p = players.get(playerId);
        if (c == null || !c.ready || p == null || !p.connected()) return null;
        Slot s = slots.get(playerId);
        if (s != null) s.expire(System.nanoTime(), timeoutNanos);
        return s;
    }

    /** Blocks the calling thread until ready. For start-up scripts and tests, never for the game loop. */
    public boolean awaitReady(Duration timeout) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        synchronized (lock) {
            while (!(conn != null && conn.ready) && fatal == null && !closed) {
                long left = deadline - System.nanoTime();
                if (left <= 0) return false;
                TimeUnit.NANOSECONDS.timedWait(lock, left);
            }
            if (fatal != null) throw new IllegalStateException(fatal);
            return conn != null && conn.ready;
        }
    }

    // ---- commands ---------------------------------------------------------------------------

    private boolean send(JsonObject frame) {
        synchronized (lock) {
            Conn c = conn;
            if (c == null || !c.ready || closed) return false;
            return enqueue(c, frame.toString());
        }
    }

    /** Sends one player a private view. True means the local socket accepted it, not that the phone drew it. */
    public boolean setView(String playerId, JsonObject view) { return send(Commands.view(playerId, view)); }

    /** Publishes public state to every phone. Keep secrets out of it. */
    public boolean publish(JsonElement state) { return send(Commands.publish(state)); }

    /** Removes a seat for good; wait for the REMOVED event. */
    public boolean remove(String playerId) { return send(Commands.remove(playerId)); }

    public boolean instruments(String playerId, JsonObject patch) { return send(Commands.instruments(playerId, patch)); }

    /** Sends a display-only patch. False when the host did not accept surface-patch: send a full view instead. */
    public boolean patchSurface(String playerId, JsonObject patch) {
        JsonObject frame = Commands.surfacePatch(playerId, patch);
        synchronized (lock) {
            if (!features.contains("surface-patch")) return false;
        }
        return send(frame);
    }

    public boolean cue(String playerId, String cue, double volume, String requestId) {
        return send(Commands.cue(playerId, cue, volume, requestId));
    }

    public boolean cue(String playerId, String cue) { return cue(playerId, cue, 1.0, null); }

    public boolean rumble(String playerId, double low, double high, int durationMs, String requestId) {
        return send(Commands.rumble(playerId, low, high, durationMs, requestId));
    }

    public boolean stopFeedback(String playerId, String channel) { return send(Commands.stopFeedback(playerId, channel, null)); }

    /** Ends a relay room at once (a Node host ignores this). */
    public boolean endRoom() { return send(Commands.end()); }

    /** Tests only: aborts the live socket the way a network failure would, so the real loss path runs. */
    void dropConnectionForTest() {
        WebSocket ws;
        synchronized (lock) { ws = conn == null ? null : conn.ws; }
        if (ws != null) ws.abort();
    }

    /** The feature names the host accepted for this connection. */
    public Set<String> features() {
        synchronized (lock) { return features; }
    }

    /** Stops retrying, closes the socket, releases all input and stops the library's threads. */
    @Override public void close() {
        Conn c;
        synchronized (lock) {
            if (closed) return;
            closed = true;
            c = conn;
            conn = null;
            disconnectAll(c != null && c.welcomed);
            lock.notifyAll();
        }
        if (c != null && c.ws != null) {
            WebSocket ws = c.ws;
            try {
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "").orTimeout(1, TimeUnit.SECONDS).whenComplete((r, e) -> ws.abort());
            } catch (RuntimeException e) {
                ws.abort();
            }
        }
        timer.shutdown();
    }
}
