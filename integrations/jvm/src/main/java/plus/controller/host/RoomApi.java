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
import java.util.concurrent.ExecutionException;
import java.util.regex.Pattern;

/**
 * Opens a room on a Controller+ relay through its public REST Room API
 * ({@code POST <relay>/relay/api/rooms}), so a game needs no server of its own. The connection uses
 * the JVM's normal trust store and host name checks over HTTPS. Opening a room uses the network and
 * counts against the relay's per-address room limits: end rooms with {@link HostClient#endRoom()}.
 */
public final class RoomApi {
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

    /** Opens a room and waits for the answer. Call it at start-up, not from the game loop. */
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
            URI base = base(relay);
            HttpClient http = client != null ? client : HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).version(HttpClient.Version.HTTP_1_1)
                    .followRedirects(HttpClient.Redirect.NEVER).build();
            HttpRequest post = HttpRequest.newBuilder(base.resolve("/relay/api/rooms")).timeout(Duration.ofSeconds(10))
                    .header("Content-Type", "application/json").header("Accept", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(request.toJson(), StandardCharsets.UTF_8)).build();
            return http.sendAsync(post, HttpResponse.BodyHandlers.ofInputStream()).thenApply(response -> {
                try {
                    return parse(base, response.statusCode(), read(response.body()));
                } catch (IOException e) {
                    throw new java.util.concurrent.CompletionException(e);
                }
            });
        } catch (RuntimeException e) {
            return CompletableFuture.failedFuture(e);
        }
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

    private static String read(InputStream in) throws IOException {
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

    private static String text(JsonObject o, String key) {
        JsonElement v = o.get(key);
        return v != null && v.isJsonPrimitive() && v.getAsJsonPrimitive().isString() ? v.getAsString() : null;
    }
}
