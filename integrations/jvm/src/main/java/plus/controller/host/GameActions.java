package plus.controller.host;

import com.google.gson.JsonObject;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;

/**
 * The adapter most games want: call {@link #update(double)} once per game frame and receive plain
 * callbacks, always on the calling thread. It does no I/O and never blocks.
 *
 * <p>Within one update, lifecycle events come first, then every counted press, then movement. A
 * player who left has already been released, so a callback never reports a press or movement for a
 * seat that is away. Presses are delivered once per counted press: a double tap between two frames
 * calls {@link Handler#onPress} with {@code count == 2}.
 *
 * <p>This is plain Java with no engine dependency. In an engine such as Arc or LibGDX, pass elapsed seconds to
 * {@code update(double)} from the engine's update loop and map the callbacks to your own game
 * objects, keyed by the stable player id.
 */
public final class GameActions {
    /** Callbacks. Override what you need. */
    public interface Handler {
        /** A new seat. Send its first private view here. */
        default void onJoin(Player player) {}
        /** The phone went away; controls are neutral. The seat stays reserved for a while. */
        default void onLeave(Player player) {}
        /** The same player came back; send the current view again. */
        default void onResume(Player player) {}
        /** The seat is gone for good. */
        default void onRemoved(Player player) {}
        /** A new press of a watched button. {@code count} presses since the last update (at least 1). */
        default void onPress(String playerId, Button button, int count) {}
        /** Left stick plus D-pad this frame; only called while the player holds something. */
        default void onMove(String playerId, double x, double y, double dtSeconds) {}
        /** A game event the phone sent. Validate it against your game's phase before acting. */
        default void onEvent(String playerId, String name, JsonObject payload) {}
        /** A phone's report on a feedback request; not proof it was heard or felt. */
        default void onFeedbackResult(String playerId, String requestId, String status) {}
        /** The join link changed: redraw the QR. */
        default void onInvitation(String joinUrl) {}
        /** Fired with true after the host connection is ready, false when it is lost. */
        default void onConnection(boolean ready) {}
        /** A host error or transport problem. */
        default void onError(String code, String message) {}
    }

    private final HostClient client;
    private final Handler handler;
    private final Set<Button> watched = EnumSet.allOf(Button.class);
    private double deadzone = 0.15;

    public GameActions(HostClient client, Handler handler) {
        this.client = client;
        this.handler = handler;
    }

    /** Report presses only for these buttons. The default is all sixteen. */
    public GameActions watch(Button... buttons) {
        watched.clear();
        for (Button b : buttons) watched.add(b);
        return this;
    }

    /** Stick magnitude under this reads as no movement. Default 0.15. */
    public GameActions deadzone(double value) {
        deadzone = value;
        return this;
    }

    /** Runs one frame. {@code dtSeconds} is the game's frame time. */
    public void update(double dtSeconds) {
        List<HostEvent> events = client.poll();
        for (HostEvent e : events) {
            switch (e.kind()) {
                case READY: handler.onConnection(true); break;
                case DISCONNECTED: handler.onConnection(false); break;
                case JOIN: handler.onJoin(e.player()); break;
                case LEAVE: handler.onLeave(e.player()); break;
                case RESUMED: handler.onResume(e.player()); break;
                case REMOVED: handler.onRemoved(e.player()); break;
                case PLAYER_EVENT: handler.onEvent(e.playerId(), e.name(), e.data()); break;
                case FEEDBACK_RESULT: handler.onFeedbackResult(e.playerId(), e.name(), e.code()); break;
                case INVITATION: handler.onInvitation(e.message()); break;
                case ERROR: handler.onError(e.code(), e.message()); break;
                default: break;
            }
        }
        for (Player p : client.players().values()) {
            if (!p.connected()) continue;
            for (Button b : watched) {
                int n = client.takePresses(p.id(), b);
                if (n > 0) handler.onPress(p.id(), b, n);
            }
            double[] move = client.movement(p.id(), deadzone);
            if (move[0] != 0 || move[1] != 0) handler.onMove(p.id(), move[0], move[1], dtSeconds);
        }
    }
}
