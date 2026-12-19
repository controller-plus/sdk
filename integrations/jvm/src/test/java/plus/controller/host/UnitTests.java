package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.eq;
import static plus.controller.host.TestMain.test;
import static plus.controller.host.TestMain.throwsIae;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.List;

/** Pure checks with no network: validation and command shapes. The real-host tests are in EndToEndTests. */
final class UnitTests {
    private UnitTests() {}

    static void register() {
        test("unit: credentials validate the endpoint and hide the token", () -> {
            Credentials c = new Credentials("ws://127.0.0.1:49030/ws", "ROOM1", "secret-host-token", "http://127.0.0.1:49030/join#v=1");
            check(!c.toString().contains("secret-host-token"), "token must not be printed");
            new Credentials("wss://controller.plus/relay/ws", "ABC123", "t", null);
            new Credentials("ws://192.168.1.20:8080/ws", "R", "t", null);
            throwsIae(() -> new Credentials("ws://example.com/ws", "R", "t", null), "cleartext to a public host");
            throwsIae(() -> new Credentials("http://127.0.0.1/ws", "R", "t", null), "http scheme");
            throwsIae(() -> new Credentials("wss://user:pw@example.com/ws", "R", "t", null), "user info");
            throwsIae(() -> new Credentials("wss://example.com/ws", "", "t", null), "empty room");
            throwsIae(() -> new Credentials("wss://example.com/ws", "R", "bad token", null), "space in token");
            throwsIae(() -> Credentials.fromJson("[]"), "not an object");
            throwsIae(() -> Credentials.fromJson("{\"endpoint\":\"wss://x.example/ws\",\"room\":\"R\"}"), "missing token");
        });
        test("unit: feedback commands are validated and shaped like the wire", () -> {
            JsonObject cue = Commands.cue("p1", "game.pickup", 0.5, "r1");
            eq("command", cue.get("type").getAsString(), "type");
            eq("feedback", cue.get("command").getAsString(), "command");
            JsonObject payload = cue.getAsJsonObject("payload");
            eq("p1", payload.get("playerId").getAsString(), "target player");
            eq("cue", payload.get("mode").getAsString(), "mode");
            eq("r1", payload.get("id").getAsString(), "request id");
            JsonObject rumble = Commands.rumble("p2", 0.5, 0.25, 5000, null).getAsJsonObject("payload");
            eq(5000, rumble.get("durationMs").getAsInt(), "duration");
            eq("stop", Commands.stopFeedback("p1", "sound", null).getAsJsonObject("payload").get("mode").getAsString(), "stop");
            throwsIae(() -> Commands.rumble("p1", 1.1, 0, 10, null), "strength above 1");
            throwsIae(() -> Commands.rumble("p1", 0.1, 0.1, 5001, null), "duration above 5000");
            throwsIae(() -> Commands.rumble("p1", Double.NaN, 0.1, 10, null), "NaN");
            throwsIae(() -> Commands.cue("p1", "bad cue!", 1, null), "cue syntax");
            throwsIae(() -> Commands.cue("p1", "ui.tap", -0.1, null), "negative volume");
            throwsIae(() -> Commands.cue("", "ui.tap", 1, null), "empty player");
            throwsIae(() -> Commands.stopFeedback("p1", "all-of-it", null), "channel");
            throwsIae(() -> Commands.cue("p1", "ui.tap", 1, "bad id"), "request id");
        });
        test("unit: views and patches are bounded", () -> {
            JsonObject ok = JsonParser.parseString("{\"kind\":\"gamepad\",\"id\":\"v1\"}").getAsJsonObject();
            eq("view", Commands.view("p1", ok).get("command").getAsString(), "view command");
            throwsIae(() -> Commands.view("p1", new JsonObject()), "no kind");
            JsonObject big = ok.deepCopy();
            big.addProperty("text", "x".repeat(14000));
            throwsIae(() -> Commands.view("p1", big), "view over 14000 bytes");
            JsonObject longId = ok.deepCopy();
            longId.addProperty("id", "x".repeat(65));
            throwsIae(() -> Commands.view("p1", longId), "view id over 64");
            throwsIae(() -> Commands.surfacePatch("p1", null), "null patch");
            eq("state", Commands.publish(JsonParser.parseString("{\"phase\":\"play\"}")).get("command").getAsString(), "state command");
            eq("end", Commands.end().get("command").getAsString(), "end command");
        });
        test("unit: movement combines stick and D-pad, normalizes diagonals, applies the deadzone", () -> {
            double[] axes = {0.3, 0, 0, 0};
            double[] buttons = new double[16];
            buttons[Button.RIGHT.index()] = 1;
            buttons[Button.DOWN.index()] = 1;
            InputState s = new InputState(axes, buttons);
            double[] m = s.movement(0);
            check(Math.abs(Math.hypot(m[0], m[1]) - 1) < 1e-9, "diagonal has length 1");
            check(m[0] > 0 && m[1] > 0, "right and down");
            double[] small = InputState.NEUTRAL.movement(0.1);
            eq(0.0, small[0], "neutral x");
            double[] tiny = new InputState(new double[] {0.05, 0, 0, 0}, new double[16]).movement(0.1);
            eq(0.0, tiny[0], "inside the deadzone");
            check(InputState.NEUTRAL.neutral(), "neutral is neutral");
            check(!s.neutral(), "held is not neutral");
        });
        test("unit: local network rules for cleartext", () -> {
            for (String h : List.of("localhost", "127.0.0.1", "[::1]", "10.1.2.3", "192.168.0.9", "172.16.0.1", "172.31.9.9", "169.254.1.1", "mac.local"))
                check(Credentials.localHost(h), h + " is local");
            for (String h : List.of("example.com", "8.8.8.8", "172.32.0.1", "11.0.0.1", "controller.plus"))
                check(!Credentials.localHost(h), h + " is not local");
        });
    }
}
