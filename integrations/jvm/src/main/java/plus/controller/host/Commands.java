package plus.controller.host;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Builds the host commands of wire protocol v1 and validates them before anything is sent. Invalid
 * input throws {@link IllegalArgumentException}, also while offline, so mistakes show up in tests.
 */
public final class Commands {
    /** The largest frame a client may send. */
    public static final int MAX_FRAME_BYTES = 16384;
    /** A private view or a patch must fit this budget. */
    public static final int MAX_VIEW_BYTES = 14000;
    private static final Pattern CUE = Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}");

    private Commands() {}

    static JsonObject command(String name, JsonObject payload) {
        JsonObject frame = new JsonObject();
        frame.addProperty("v", 1);
        frame.addProperty("type", "command");
        frame.addProperty("command", name);
        frame.add("payload", payload);
        return frame;
    }

    static String playerId(String id) {
        if (id == null || id.isEmpty() || id.length() > 63) throw new IllegalArgumentException("playerId must have 1 to 63 characters");
        return id;
    }

    private static JsonObject forPlayer(String id) {
        JsonObject payload = new JsonObject();
        payload.addProperty("playerId", playerId(id));
        return payload;
    }

    private static int bytes(JsonElement value) {
        return value.toString().getBytes(StandardCharsets.UTF_8).length;
    }

    /** Sends one player a private view. {@code view} needs a string "kind"; an optional "id" has 1 to 64 characters. */
    public static JsonObject view(String playerId, JsonObject view) {
        JsonObject payload = forPlayer(playerId);
        if (view == null || !view.has("kind") || !view.get("kind").isJsonPrimitive() || !view.get("kind").getAsJsonPrimitive().isString()) {
            throw new IllegalArgumentException("a view needs a string \"kind\"");
        }
        if (view.has("id")) {
            JsonElement id = view.get("id");
            if (!id.isJsonPrimitive() || !id.getAsJsonPrimitive().isString() || id.getAsString().isEmpty() || id.getAsString().length() > 64) {
                throw new IllegalArgumentException("a view id has 1 to 64 characters");
            }
        }
        if (bytes(view) > MAX_VIEW_BYTES) throw new IllegalArgumentException("a private view is limited to " + MAX_VIEW_BYTES + " bytes");
        payload.add("view", view.deepCopy());
        return checked(command("view", payload));
    }

    /** Publishes public state to every phone. Never put secrets in it. */
    public static JsonObject publish(JsonElement state) {
        if (state == null) throw new IllegalArgumentException("state must not be null");
        JsonObject payload = new JsonObject();
        payload.add("state", state.deepCopy());
        return checked(command("state", payload));
    }

    public static JsonObject remove(String playerId) { return checked(command("remove", forPlayer(playerId))); }

    /** Readout patch for gamepad instruments; null values delete fields. */
    public static JsonObject instruments(String playerId, JsonObject patch) { return patch("instruments", playerId, patch); }

    /** A display-only surface patch. Needs the host to have negotiated surface-patch. */
    public static JsonObject surfacePatch(String playerId, JsonObject patch) { return patch("surface-patch", playerId, patch); }

    private static JsonObject patch(String name, String playerId, JsonObject patch) {
        JsonObject payload = forPlayer(playerId);
        if (patch == null) throw new IllegalArgumentException("patch must not be null");
        if (bytes(patch) > MAX_VIEW_BYTES) throw new IllegalArgumentException("a patch is limited to " + MAX_VIEW_BYTES + " bytes");
        payload.add("patch", patch.deepCopy());
        return checked(command(name, payload));
    }

    /** Plays a built-in or catalog cue on one phone. {@code requestId} may be null. */
    public static JsonObject cue(String playerId, String cue, double volume, String requestId) {
        JsonObject payload = forPlayer(playerId);
        requestId(payload, requestId);
        if (cue == null || !CUE.matcher(cue).matches()) throw new IllegalArgumentException("invalid cue id");
        unit(volume, "volume");
        payload.addProperty("mode", "cue");
        payload.addProperty("cue", cue);
        payload.addProperty("volume", volume);
        return checked(command("feedback", payload));
    }

    /** Vibrates one phone. Strengths are 0..1, the duration 0..5000 ms. */
    public static JsonObject rumble(String playerId, double low, double high, int durationMs, String requestId) {
        JsonObject payload = forPlayer(playerId);
        requestId(payload, requestId);
        unit(low, "low");
        unit(high, "high");
        if (durationMs < 0 || durationMs > 5000) throw new IllegalArgumentException("durationMs must be 0 to 5000");
        payload.addProperty("mode", "rumble");
        payload.addProperty("low", low);
        payload.addProperty("high", high);
        payload.addProperty("durationMs", durationMs);
        return checked(command("feedback", payload));
    }

    /** Stops feedback: channel is "all", "sound" or "vibration". */
    public static JsonObject stopFeedback(String playerId, String channel, String requestId) {
        JsonObject payload = forPlayer(playerId);
        requestId(payload, requestId);
        if (!("all".equals(channel) || "sound".equals(channel) || "vibration".equals(channel))) {
            throw new IllegalArgumentException("channel must be all, sound or vibration");
        }
        payload.addProperty("mode", "stop");
        payload.addProperty("channel", channel);
        return checked(command("feedback", payload));
    }

    /** Ends a relay room at once. A direct Node host ignores it. */
    public static JsonObject end() { return checked(command("end", new JsonObject())); }

    private static void requestId(JsonObject payload, String id) {
        if (id == null) return;
        if (!CUE.matcher(id).matches()) throw new IllegalArgumentException("invalid request id");
        payload.addProperty("id", id);
    }

    private static void unit(double v, String name) {
        if (!(v >= 0 && v <= 1)) throw new IllegalArgumentException(name + " must be between 0 and 1");
    }

    private static JsonObject checked(JsonObject frame) {
        if (bytes(frame) > MAX_FRAME_BYTES) throw new IllegalArgumentException("a command is limited to " + MAX_FRAME_BYTES + " bytes");
        return frame;
    }
}
