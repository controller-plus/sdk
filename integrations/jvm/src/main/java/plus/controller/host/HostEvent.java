package plus.controller.host;

import com.google.gson.JsonObject;

/** Something that happened, delivered in order by {@link HostClient#poll()} on the game thread. */
public final class HostEvent {
    public enum Kind {
        /** The host accepted this game. Fires for every connection, including reconnects. */
        WELCOME,
        /** Welcome and the first roster arrived: input and commands are live. */
        READY,
        /** A fresh roster arrived. {@link #data()} holds the frame. */
        ROSTER,
        /** The connection to the host was lost. Every seat is now offline, controls neutral. */
        DISCONNECTED,
        /** A host error or a local transport problem. {@link #code()} and {@link #message()} describe it. */
        ERROR,
        /** A new seat appeared. */
        JOIN,
        /** A phone went away. Its controls were released; the seat is reserved. */
        LEAVE,
        /** A phone came back to a reserved seat. */
        RESUMED,
        /** A seat was removed for good. */
        REMOVED,
        /** A game event from a phone: {@link #name()} and {@link #data()} (a copy of the payload). */
        PLAYER_EVENT,
        /** A phone reported how a feedback request went. Not proof anything was heard or felt. */
        FEEDBACK_RESULT,
        /** A phone reported how it drew a view. */
        VIEW_RESULT,
        /** A phone reported its tilt-sensor state. */
        MOTION,
        /** The join link changed. Refresh the QR from {@link #message()}. */
        INVITATION,
        /** One input sample. Only delivered when {@link HostClient.Options#inputEvents} is on. */
        INPUT
    }

    private final Kind kind;
    private final Player player;
    private final String name;
    private final String code;
    private final String message;
    private final JsonObject data;

    HostEvent(Kind kind, Player player, String name, String code, String message, JsonObject data) {
        this.kind = kind;
        this.player = player;
        this.name = name;
        this.code = code;
        this.message = message;
        this.data = data;
    }

    public Kind kind() { return kind; }
    /** The seat this concerns, or null. */
    public Player player() { return player; }
    public String playerId() { return player == null ? null : player.id(); }
    /** The player event name, the feedback request id, or the view id; null for other kinds. */
    public String name() { return name; }
    /** An error code, or the status of a feedback/view result; null otherwise. */
    public String code() { return code; }
    public String message() { return message; }
    /** A private copy of the frame or payload, or null. */
    public JsonObject data() { return data == null ? null : data.deepCopy(); }

    @Override public String toString() {
        return "HostEvent{" + kind + (player != null ? " " + player.id() : "") + (code != null ? " " + code : "") + "}";
    }
}
