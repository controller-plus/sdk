package plus.controller.host;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.URI;
import java.util.Locale;
import java.util.Objects;

/**
 * What a game needs to act as the host of one room: the WebSocket endpoint, the room id and the
 * private host token. The token never appears in {@link #toString()}. Hand these over through a
 * private channel (an anonymous pipe, stdin or an in-process call), never a log, a view or a link.
 */
public final class Credentials {
    private final URI endpoint;
    private final String room;
    private final String hostToken;
    private final String joinUrl;

    public Credentials(String endpoint, String room, String hostToken, String joinUrl) {
        URI uri;
        try {
            uri = new URI(Objects.requireNonNull(endpoint, "endpoint"));
        } catch (Exception e) {
            throw new IllegalArgumentException("endpoint is not a valid URI");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!(scheme.equals("ws") || scheme.equals("wss")) || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getFragment() != null) {
            throw new IllegalArgumentException("endpoint must be a ws:// or wss:// URL without user credentials");
        }
        // A cleartext socket would carry the host token in the clear: allow it only on this
        // computer or a local network, which is what the Node ControllerHost serves.
        if (scheme.equals("ws") && !localHost(uri.getHost())) {
            throw new IllegalArgumentException("ws:// is only allowed for this computer or a local network; use wss://");
        }
        this.endpoint = uri;
        this.room = text(room, "room", 64);
        this.hostToken = text(hostToken, "hostToken", 512);
        this.joinUrl = joinUrl == null ? "" : joinUrl;
    }

    /** Reads the object printed by the Node host's {@code credentials()}: endpoint, room, hostToken, joinURL. */
    public static Credentials fromJson(String json) {
        JsonElement root = JsonParser.parseString(json);
        if (!root.isJsonObject()) throw new IllegalArgumentException("credentials must be a JSON object");
        JsonObject o = root.getAsJsonObject();
        return new Credentials(string(o, "endpoint"), string(o, "room"), string(o, "hostToken"),
                o.has("joinURL") && o.get("joinURL").isJsonPrimitive() ? o.get("joinURL").getAsString() : "");
    }

    private static String string(JsonObject o, String key) {
        JsonElement v = o.get(key);
        if (v == null || !v.isJsonPrimitive() || !v.getAsJsonPrimitive().isString()) {
            throw new IllegalArgumentException("credentials need a string \"" + key + "\"");
        }
        return v.getAsString();
    }

    private static String text(String value, String name, int max) {
        if (value == null || value.isEmpty() || value.length() > max) {
            throw new IllegalArgumentException(name + " must have 1 to " + max + " characters");
        }
        for (int i = 0; i < value.length(); i++) {
            if (value.charAt(i) < 33 || value.charAt(i) == 127) throw new IllegalArgumentException(name + " has invalid characters");
        }
        return value;
    }

    static boolean localHost(String host) {
        String h = host.toLowerCase(Locale.ROOT);
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.equals("localhost") || h.equals("::1") || h.endsWith(".local") || h.endsWith(".localhost") || h.endsWith(".test")) return true;
        String[] p = h.split("\\.");
        if (p.length != 4) return h.startsWith("fe80:") || h.startsWith("fd") && h.contains(":");
        int[] n = new int[4];
        for (int i = 0; i < 4; i++) {
            try { n[i] = Integer.parseInt(p[i]); } catch (NumberFormatException e) { return false; }
            if (n[i] < 0 || n[i] > 255) return false;
        }
        return n[0] == 127 || n[0] == 10 || n[0] == 192 && n[1] == 168 || n[0] == 172 && n[1] >= 16 && n[1] <= 31
                || n[0] == 169 && n[1] == 254;
    }

    public URI endpoint() { return endpoint; }
    public String room() { return room; }
    String hostToken() { return hostToken; }
    /** The link or QR content players use. It carries a player token: show it to players only. */
    public String joinUrl() { return joinUrl; }

    @Override public String toString() { return "Credentials{room=" + room + ", endpoint=" + endpoint.getHost() + ", hostToken=<hidden>}"; }
}
