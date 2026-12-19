package plus.controller.host;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

/**
 * A command line to try a room without writing a game: opens or joins a room and prints who comes
 * and goes and what they press. Never prints the host token.
 *
 * <pre>
 * java -cp ... plus.controller.host.Cli watch --credentials-stdin        (JSON from the Node host on stdin)
 * java -cp ... plus.controller.host.Cli watch --create my-game "My Game" [--relay https://...] [--qr-svg room.svg]
 * </pre>
 */
public final class Cli {
    private Cli() {}

    public static void main(String[] args) throws Exception {
        if (args.length == 0 || !args[0].equals("watch")) {
            System.err.println("Usage: watch (--credentials-stdin | --create GAME_ID \"Game name\" [--relay URL] [--qr-svg FILE]) [--seconds N]");
            System.exit(2);
        }
        Credentials credentials = null;
        URI relay = RoomApi.DEFAULT_RELAY;
        String createId = null, createName = null, qrFile = null;
        long seconds = 0;
        for (int i = 1; i < args.length; i++) {
            switch (args[i]) {
                case "--credentials-stdin":
                    credentials = Credentials.fromJson(new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8)).readLine());
                    break;
                case "--create":
                    createId = args[++i];
                    createName = args[++i];
                    break;
                case "--relay": relay = URI.create(args[++i]); break;
                case "--qr-svg": qrFile = args[++i]; break;
                case "--seconds": seconds = Long.parseLong(args[++i]); break;
                default:
                    System.err.println("Unknown option " + args[i]);
                    System.exit(2);
            }
        }
        RoomApi.Room room = null;
        if (createId != null) {
            try {
                room = RoomApi.create(relay, new RoomApi.Request(createId, createName));
            } catch (IOException e) {
                System.err.println("Could not open a room: " + e.getMessage());
                System.exit(1);
            }
            credentials = room.credentials();
            if (qrFile != null && room.qrSvg() != null) Files.writeString(Path.of(qrFile), room.qrSvg());
            System.out.println("Room open. Join code: " + (room.joinCode() == null ? "(none)" : room.joinCode()) + (qrFile != null ? "  QR: " + qrFile : ""));
        }
        if (credentials == null) {
            System.err.println("Give --credentials-stdin or --create.");
            System.exit(2);
        }
        if (!credentials.joinUrl().isEmpty()) System.out.println("Players open: " + credentials.joinUrl());
        final RoomApi.Room opened = room;
        try (HostClient client = new HostClient(credentials).start()) {
            GameActions actions = new GameActions(client, new GameActions.Handler() {
                @Override public void onConnection(boolean ready) { System.out.println(ready ? "host: ready" : "host: connection lost"); }
                @Override public void onJoin(Player p) { System.out.println("join   " + p.id() + " " + p.name()); }
                @Override public void onLeave(Player p) { System.out.println("leave  " + p.id()); }
                @Override public void onResume(Player p) { System.out.println("resume " + p.id()); }
                @Override public void onRemoved(Player p) { System.out.println("remove " + p.id()); }
                @Override public void onPress(String id, Button b, int count) { System.out.println("press  " + id + " " + b + (count > 1 ? " x" + count : "")); }
                @Override public void onEvent(String id, String name, com.google.gson.JsonObject payload) { System.out.println("event  " + id + " " + name); }
                @Override public void onError(String code, String message) { System.out.println("error  " + code + (message == null ? "" : ": " + message)); }
            });
            long end = seconds > 0 ? System.nanoTime() + Duration.ofSeconds(seconds).toNanos() : Long.MAX_VALUE;
            while (System.nanoTime() < end && client.failure() == null) {
                actions.update(0.02);
                Thread.sleep(20);
            }
            if (client.failure() != null) {
                System.err.println("Stopped: " + client.failure());
                System.exit(1);
            }
            if (opened != null) client.endRoom();
        }
    }
}
