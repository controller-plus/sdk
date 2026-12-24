package plus.controller.host;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Opens a room on a Controller+ relay through its public REST Room API
 * ({@code POST <relay>/relay/api/rooms}), so a game needs no server of its own. The connection uses
 * the JVM's normal trust store and host name checks over HTTPS. Opening a room uses the network and
 * counts against the relay's per-address room limits: end rooms with {@link HostClient#endRoom()}.
 *
 * <p>Without a relay address the room opens on the Controller+ relay that answers this computer fastest, in
 * Europe, North America or Asia. The first room of a program takes up to a second longer for that.
 */
public final class RoomApi {
    /** The relay in Europe. Pass it only to open the room there wherever the game runs. */
    public static final URI DEFAULT_RELAY = URI.create("https://controller.plus");
    private static final Pattern GAME_ID = Pattern.compile("[a-z0-9-]{1,48}");
    private static final int MAX_RESPONSE_BYTES = 65536;

    private RoomApi() {}

    /** What to ask for. */
    public static final class Request {
        private final String gameId;
        private final String gameName;
        private int maxPlayers;
        private List<String> allowedOrigins = List.of();

        /** @param gameId 1 to 48 lowercase letters, digits or dashes; @param gameName at most 80 characters */
        public Request(String gameId, String gameName) {
            if (gameId == null || !GAME_ID.matcher(gameId).matches()) throw new IllegalArgumentException("gameId needs 1 to 48 lowercase letters, digits or dashes");
            if (gameName == null || gameName.isBlank() || gameName.length() > 80) throw new IllegalArgumentException("gameName needs 1 to 80 characters");
            this.gameId = gameId;
            this.gameName = gameName;
        }

        /** 1 to 16 seats; the relay clamps anything else. Leave unset for its default. */
        public Request maxPlayers(int value) {
            if (value < 1 || value > 16) throw new IllegalArgumentException("maxPlayers must be 1 to 16");
            maxPlayers = value;
            return this;
        }

        /** Up to eight exact origins whose web pages may connect as the game. */
        public Request allowedOrigins(List<String> origins) {
            if (origins.size() > 8) throw new IllegalArgumentException("at most eight origins");
            allowedOrigins = List.copyOf(origins);
            return this;
        }

        String toJson() {
            JsonObject game = new JsonObject();
            game.addProperty("id", gameId);
            game.addProperty("name", gameName);
            JsonObject body = new JsonObject();
            body.add("game", game);
            if (maxPlayers > 0) body.addProperty("maxPlayers", maxPlayers);
            if (!allowedOrigins.isEmpty()) {
                JsonArray list = new JsonArray();
                allowedOrigins.forEach(list::add);
                body.add("allowedOrigins", list);
            }
            return body.toString();
        }
    }

    /** An open room. The host token is inside {@link #credentials()}; show players only the join fields. */
    public static final class Room {
        private final Credentials credentials;
        private final String joinCode;
        private final String qrSvg;
        private final String tier;
        private final String expires;

        Room(Credentials credentials, String joinCode, String qrSvg, String tier, String expires) {
            this.credentials = credentials;
            this.joinCode = joinCode;
            this.qrSvg = qrSvg;
            this.tier = tier;
            this.expires = expires;
        }

        public Credentials credentials() { return credentials; }
        public String joinUrl() { return credentials.joinUrl(); }
        /** The six characters players type under ENTER CODE, or null. */
        public String joinCode() { return joinCode; }
        /** The join link as an SVG QR picture, or null. */
        public String qrSvg() { return qrSvg; }
        public String tier() { return tier; }
        /** ISO time the room ends at the latest. */
        public String expires() { return expires; }

        @Override public String toString() { return "Room{" + credentials + ", joinCode=" + joinCode + ", tier=" + tier + "}"; }
    }

    /** The relay refused the room. {@link #code()} is its error code, such as {@code rate_limited}. */
    public static final class RoomApiException extends IOException {
        private static final long serialVersionUID = 1L;
        private final int status;
        private final String code;

        RoomApiException(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }

        public int status() { return status; }
        public String code() { return code; }
    }

    /** Opens a room on the nearest relay and waits for the answer. Call it at start-up, not from the game loop. */
    public static Room create(Request request) throws IOException, InterruptedException {
        return create(null, request);
    }

    /** Opens a room on the nearest relay without blocking. The client is as in {@link #createAsync(URI, Request, HttpClient)}. */
    public static CompletableFuture<Room> createAsync(Request request, HttpClient client) {
        return createAsync(null, request, client);
    }

    /** Opens a room on this relay (null: the nearest) and waits for the answer. Call it at start-up, not from the game loop. */
    public static Room create(URI relay, Request request) throws IOException, InterruptedException {
        try {
            return createAsync(relay, request, null).get();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof IOException) throw (IOException) e.getCause();
            if (e.getCause() instanceof RuntimeException) throw (RuntimeException) e.getCause();
            throw new IOException(e.getCause());
        }
    }

    /** Opens a room without blocking. Pass your own HttpClient only for a proxy; never one that skips TLS checks. */
    public static CompletableFuture<Room> createAsync(URI relay, Request request, HttpClient client) {
        try {
            HttpClient http = client != null ? client : HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).version(HttpClient.Version.HTTP_1_1)
                    .followRedirects(HttpClient.Redirect.NEVER).build();
            return relay == null ? nearest(Relays.SHARED, request, http) : open(base(relay), request, http, () -> {});
        } catch (RuntimeException e) {
            return CompletableFuture.failedFuture(e);
        }
    }

    /** The nearest relay takes the room, or the next one when it does not answer. A refusal is final. */
    static CompletableFuture<Room> nearest(Relays relays, Request request, HttpClient http) {
        return relays.order(http).thenCompose(order -> {
            AtomicBoolean down = new AtomicBoolean();
            URI first = order.get(0);
            return open(first, request, http, () -> down.set(true)).handle((room, error) -> {
                if (error == null) return CompletableFuture.completedFuture(room);
                if (down.get()) relays.failed(first);
                return down.get() && order.size() > 1 ? open(order.get(1), request, http, relays::forget) : CompletableFuture.<Room>failedFuture(error);
            }).thenCompose(next -> next);
        });
    }

    private static CompletableFuture<Room> open(URI base, Request request, HttpClient http, Runnable down) {
        HttpRequest post = HttpRequest.newBuilder(base.resolve("/relay/api/rooms")).timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json").header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(request.toJson(), StandardCharsets.UTF_8)).build();
        return http.sendAsync(post, HttpResponse.BodyHandlers.ofInputStream()).whenComplete((response, error) -> {
            if (error != null || response.statusCode() >= 500) down.run();
        }).thenApply(response -> {
            try {
                return parse(base, response.statusCode(), read(response.body()));
            } catch (IOException e) {
                throw new CompletionException(e);
            }
        });
    }

    static URI base(URI relay) {
        String scheme = relay.getScheme() == null ? "" : relay.getScheme().toLowerCase(Locale.ROOT);
        if (relay.getHost() == null || relay.getUserInfo() != null || !(scheme.equals("https") || scheme.equals("http"))) {
            throw new IllegalArgumentException("relay must be an https:// URL without user credentials");
        }
        if (scheme.equals("http") && !Credentials.localHost(relay.getHost())) {
            throw new IllegalArgumentException("http:// is only allowed for this computer or a local network; use https://");
        }
        return URI.create(scheme + "://" + relay.getRawAuthority());
    }

    static String read(InputStream in) throws IOException {
        try (in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int n;
            while ((n = in.read(buffer)) > 0) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_RESPONSE_BYTES) throw new IOException("The relay's answer was too large");
            }
            return out.toString(StandardCharsets.UTF_8);
        }
    }

    static Room parse(URI base, int status, String body) throws IOException {
        JsonObject o;
        try {
            JsonElement root = JsonParser.parseString(body);
            if (!root.isJsonObject()) throw new IOException("The relay's answer was not JSON");
            o = root.getAsJsonObject();
        } catch (RuntimeException e) {
            throw new RoomApiException(status, "relay_error", "The relay's answer was not JSON (HTTP " + status + ")");
        }
        if (status != 201) {
            String code = text(o, "error"), message = text(o, "message");
            throw new RoomApiException(status, code == null ? "relay_error" : code,
                    message == null ? "The relay refused the room (HTTP " + status + ")" : message);
        }
        String endpoint = text(o, "endpoint"), room = text(o, "room"), token = text(o, "hostToken"), join = text(o, "joinURL");
        if (endpoint == null || room == null || token == null || join == null) throw new IOException("The relay's answer lacked room details");
        if (base.getScheme().equals("https") && !endpoint.toLowerCase(Locale.ROOT).startsWith("wss://")) {
            throw new IOException("The relay offered an insecure endpoint");
        }
        String svg = text(o, "qrSVG");
        if (svg != null && (!svg.stripLeading().startsWith("<") || svg.toLowerCase(Locale.ROOT).contains("<script") || svg.length() > 60000)) svg = null;
        String code = text(o, "joinCode");
        Credentials credentials;
        try {
            credentials = new Credentials(endpoint, room, token, join);
        } catch (IllegalArgumentException e) {
            throw new IOException("The relay's room details were invalid: " + e.getMessage());
        }
        return new Room(credentials, code, svg, text(o, "tier"), text(o, "expires"));
    }

    static String text(JsonObject o, String key) {
        JsonElement v = o.get(key);
        return v != null && v.isJsonPrimitive() && v.getAsJsonPrimitive().isString() ? v.getAsString() : null;
    }
}
