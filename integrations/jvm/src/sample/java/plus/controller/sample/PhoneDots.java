package plus.controller.sample;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;
import plus.controller.host.Button;
import plus.controller.host.Credentials;
import plus.controller.host.GameActions;
import plus.controller.host.HostClient;
import plus.controller.host.Player;

/**
 * Phone Dots: a small pure-Java game showing the normal path. Players are dots on a field. Move with
 * the stick or D-pad, press the bottom button (SOUTH) to dash, and catch stars. Each player gets a
 * private view with their own score, the phone rumbles on a dash and plays a cue on a catch.
 *
 * <p>The game state is plain Java keyed by stable player id, so the same hooks drop into an engine's
 * update loop. A leave stops the dot and keeps the seat; a resume brings back the same dot and score.
 */
public final class PhoneDots implements GameActions.Handler {
    static final double W = 40, H = 14, SPEED = 9, DASH_SPEED = 26, DASH_SECONDS = 0.25, CATCH = 1.6;

    static final class Dot {
        final String id;
        final String name;
        double x, y, dashLeft;
        int score, dashes;
        boolean connected = true;

        Dot(String id, String name, double x, double y) { this.id = id; this.name = name; this.x = x; this.y = y; }
    }

    private final HostClient client;
    private final Random random;
    final Map<String, Dot> dots = new LinkedHashMap<>();
    double starX, starY;
    int nextFeedback;

    public PhoneDots(HostClient client, long seed) {
        this.client = client;
        this.random = new Random(seed);
        moveStar();
    }

    /** Where the dot of a player is: {x, y}, or null for an unknown player. */
    public double[] position(String id) { Dot d = dots.get(id); return d == null ? null : new double[] {d.x, d.y}; }
    public int score(String id) { Dot d = dots.get(id); return d == null ? -1 : d.score; }
    public int dashes(String id) { Dot d = dots.get(id); return d == null ? -1 : d.dashes; }
    public boolean away(String id) { Dot d = dots.get(id); return d != null && !d.connected; }
    public void placeStar(double x, double y) { starX = x; starY = y; }

    private void moveStar() {
        starX = 2 + random.nextDouble() * (W - 4);
        starY = 1 + random.nextDouble() * (H - 2);
    }

    private void show(Dot d) {
        JsonObject view = new JsonObject();
        view.addProperty("kind", "gamepad");
        view.addProperty("completeControls", true);
        view.addProperty("title", "Phone Dots");
        view.addProperty("hint", "Move to the star. The bottom button dashes.");
        JsonArray lcd = new JsonArray();
        lcd.add("PHONE DOTS");
        lcd.add(d.name.length() > 20 ? d.name.substring(0, 20) : d.name.replaceAll("[^ -~]", "?"));
        lcd.add("STARS " + d.score);
        JsonObject instruments = new JsonObject();
        instruments.add("lcd", lcd);
        view.add("instruments", instruments);
        client.setView(d.id, view);
    }

    @Override public void onJoin(Player p) {
        Dot d = new Dot(p.id(), p.name(), W / 2, H / 2);
        dots.put(p.id(), d);
        System.out.println("join   " + p.id() + " " + p.name());
        show(d);
    }

    @Override public void onLeave(Player p) {
        Dot d = dots.get(p.id());
        if (d != null) { d.connected = false; d.dashLeft = 0; }
        System.out.println("leave  " + p.id() + " (seat kept)");
    }

    @Override public void onResume(Player p) {
        Dot d = dots.get(p.id());
        if (d == null) { onJoin(p); return; } // a game that was restarted hears this first of a phone that was away
        d.connected = true;
        show(d);
        System.out.println("resume " + p.id() + " score " + d.score);
    }

    @Override public void onRemoved(Player p) {
        dots.remove(p.id());
        System.out.println("remove " + p.id());
    }

    @Override public void onPress(String id, Button button, int count) {
        Dot d = dots.get(id);
        if (d == null || button != Button.SOUTH) return;
        d.dashLeft = DASH_SECONDS;
        d.dashes += count;
        client.rumble(id, 0.5, 0.2, 120, "dash" + (nextFeedback++ % 1000));
    }

    @Override public void onMove(String id, double mx, double my, double dt) {
        Dot d = dots.get(id);
        if (d == null || !d.connected) return;
        double speed = d.dashLeft > 0 ? DASH_SPEED : SPEED;
        d.x = Math.max(0, Math.min(W - 1, d.x + mx * speed * dt));
        d.y = Math.max(0, Math.min(H - 1, d.y + my * speed * dt));
    }

    @Override public void onFeedbackResult(String id, String requestId, String status) {
        System.out.println("feedback " + id + " " + requestId + " " + status);
    }

    @Override public void onError(String code, String message) { System.out.println("error  " + code + (message == null ? "" : ": " + message)); }

    @Override public void onConnection(boolean ready) { System.out.println(ready ? "host ready" : "host connection lost"); }

    public void step(double dt) {
        for (Dot d : dots.values()) {
            if (d.dashLeft > 0) d.dashLeft = Math.max(0, d.dashLeft - dt);
            if (d.connected && Math.hypot(d.x - starX, d.y - starY) < CATCH) {
                d.score++;
                moveStar();
                client.cue(d.id, "game.pickup");
                show(d);
            }
        }
    }

    public String draw() {
        char[][] g = new char[(int) H][(int) W];
        for (char[] row : g) java.util.Arrays.fill(row, '.');
        g[(int) starY][(int) starX] = '*';
        int n = 0;
        for (Dot d : dots.values()) {
            g[(int) d.y][(int) d.x] = d.connected ? (char) ('1' + n % 9) : 'z';
            n++;
        }
        StringBuilder out = new StringBuilder();
        for (char[] row : g) out.append(row).append('\n');
        for (Dot d : dots.values()) out.append(d.name).append(": ").append(d.score).append(d.connected ? "" : " (away)").append('\n');
        return out.toString();
    }

    /** Reads the Node host's credentials from stdin and plays until the pipe or the host closes. */
    public static void main(String[] args) throws Exception {
        String line = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8)).readLine();
        if (line == null) throw new IllegalStateException("Expected the host's credentials JSON on stdin (see README)");
        Credentials credentials = Credentials.fromJson(line);
        long seconds = args.length > 0 ? Long.parseLong(args[0]) : 0;
        try (HostClient client = new HostClient(credentials).start()) {
            PhoneDots game = new PhoneDots(client, 7);
            GameActions actions = new GameActions(client, game).watch(Button.SOUTH);
            long last = System.nanoTime(), end = seconds > 0 ? last + seconds * 1_000_000_000L : Long.MAX_VALUE, nextDraw = last;
            while (client.failure() == null && System.nanoTime() < end) {
                long now = System.nanoTime();
                double dt = Math.min(0.1, (now - last) / 1e9);
                last = now;
                actions.update(dt); // events, presses, movement: never blocks
                game.step(dt);
                if (now >= nextDraw) { System.out.print("\033[2J\033[H" + game.draw() + "Players open: " + client.joinUrl() + "\n(or scan /qr.svg on the host page)\n"); nextDraw = now + 500_000_000L; }
                Thread.sleep(16);
            }
            if (client.failure() != null) System.err.println("Stopped: " + client.failure());
        }
    }
}
