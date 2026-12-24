package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.eq;
import static plus.controller.host.TestMain.test;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;

/** Rooms without a relay address: local HTTP servers of different speed stand in for Controller+'s relays. */
final class RelaysTests {
    private RelaysTests() {}

    /** One relay: answers health checks after a delay and opens rooms unless it is told not to. */
    private static final class Relay implements AutoCloseable {
        final HttpServer server;
        final URI origin;
        final List<String> seen = new CopyOnWriteArrayList<>();
        volatile String list;
        volatile int health = 200, rooms = 201;

        Relay(int delayMs) throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            origin = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
            server.createContext("/", ex -> {
                ex.getRequestBody().readAllBytes();
                String path = ex.getRequestURI().getPath();
                seen.add(path);
                int status = 200;
                String body = "{\"ok\":true}";
                if (path.equals("/api/relays")) {
                    status = list == null ? 404 : 200;
                    body = list == null ? "{}" : list;
                } else if (path.equals("/relay/health")) {
                    try { Thread.sleep(delayMs); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                    status = health;
                } else {
                    status = rooms;
                    body = rooms != 201 ? "{\"error\":\"room_limit\"}" : "{\"endpoint\":\"ws://127.0.0.1:1/ws\",\"room\":\"R\",\"hostToken\":\"test\",\"joinURL\":\"" + origin + "\"}";
                }
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(status, bytes.length);
                ex.getResponseBody().write(bytes);
                ex.close();
            });
            server.start();
        }

        long count(String path) { return seen.stream().filter(path::equals).count(); }
        @Override public void close() { server.stop(0); }
    }

    private static String listOf(int standard, URI... origins) {
        StringBuilder list = new StringBuilder("{\"v\":1,\"default\":\"r" + standard + "\",\"relays\":[");
        for (int i = 0; i < origins.length; i++) list.append(i == 0 ? "" : ",").append("{\"id\":\"r").append(i).append("\",\"region\":\"eu\",\"origin\":\"").append(origins[i]).append("\"}");
        return list.append("]}").toString();
    }

    private static String opened(Relays relays) throws Exception {
        HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
        try {
            return RoomApi.nearest(relays, new RoomApi.Request("my-game", "My Game"), http).get().joinUrl();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof IOException) throw (IOException) e.getCause();
            throw e;
        }
    }

    static void register() {
        test("nearest relay: the fastest gets the room, and later rooms go there at once", () -> {
            try (Relay far = new Relay(120); Relay near = new Relay(5); Relay middle = new Relay(60)) {
                far.list = listOf(0, far.origin, near.origin, middle.origin);
                Relays relays = new Relays(far.origin, 5);
                eq(near.origin.toString(), opened(relays), "the nearest");
                long checks = near.count("/relay/health");
                eq(near.origin.toString(), opened(relays), "again");
                eq(checks, near.count("/relay/health"), "measured once");
                eq(1L, far.count("/api/relays"), "listed once");
            }
        });
        test("nearest relay: a near tie goes to the default relay", () -> {
            for (int standard = 0; standard < 2; standard++) {
                try (Relay a = new Relay(20); Relay b = new Relay(30)) {
                    a.list = listOf(standard, a.origin, b.origin);
                    eq((standard == 0 ? a : b).origin.toString(), opened(new Relays(a.origin, 60)), "default " + standard);
                }
            }
        });
        test("nearest relay: one that is gone or refuses health checks is left out", () -> {
            Relay gone = new Relay(0);
            gone.close();
            try (Relay far = new Relay(50); Relay sick = new Relay(0)) {
                sick.health = 503;
                far.list = listOf(0, far.origin, sick.origin, gone.origin);
                eq(far.origin.toString(), opened(new Relays(far.origin, 5)), "the one that answers");
            }
        });
        test("nearest relay: the next one takes the room when it is down, but a refusal is final", () -> {
            for (int delay : new int[] {50, 400}) try (Relay far = new Relay(delay); Relay near = new Relay(0)) { // it answered too, or had not answered yet
                near.rooms = 503;
                far.list = listOf(0, far.origin, near.origin);
                Relays relays = new Relays(far.origin, 5);
                eq(far.origin.toString(), opened(relays), "the next");
                eq(far.origin.toString(), opened(relays), "and from then on");
                eq(1L, near.count("/relay/api/rooms"), "not asked again");
                near.rooms = 429;
                try { opened(new Relays(far.origin, 5)); check(false, "429 must throw"); } catch (RoomApi.RoomApiException e) { eq("room_limit", e.code(), "code"); }
                eq(2L, far.count("/relay/api/rooms"), "a refusal is not passed on");
            }
        });
        test("nearest relay: two in a row that are down are measured again for the next room", () -> {
            try (Relay far = new Relay(50); Relay near = new Relay(0); Relay third = new Relay(100)) {
                far.rooms = near.rooms = 503;
                far.list = listOf(0, far.origin, near.origin, third.origin);
                Relays relays = new Relays(far.origin, 5);
                try { opened(relays); check(false, "503 must throw"); } catch (RoomApi.RoomApiException e) { eq(503, e.status(), "status"); }
                eq(0L, third.count("/relay/api/rooms"), "a lost connection does not end on a far relay");
                near.rooms = 201;
                eq(near.origin.toString(), opened(relays), "the nearest again");
                eq(6L, near.count("/relay/health"), "measured again");
            }
        });
        test("nearest relay: controller.plus takes the room when there is no list", () -> {
            for (String list : new String[] {null, "[]", "{\"v\":2,\"relays\":[]}", "{\"v\":1,\"relays\":[{\"id\":\"x\",\"origin\":\"ftp://127.0.0.1\"}]}", "{\"v\":1}"}) {
                try (Relay home = new Relay(0)) {
                    home.list = list;
                    eq(home.origin.toString(), opened(new Relays(home.origin, 5)), "list " + list);
                    eq(0L, home.count("/relay/health"), "nothing to compare");
                }
            }
        });
        test("nearest relay: only plain https origins of the list count", () -> {
            eq(URI.create("https://na1.controller.plus"), Relays.origin("https://na1.controller.plus/", "https"), "plain");
            eq(URI.create("https://na1.controller.plus:8443"), Relays.origin("https://NA1.controller.plus:8443", "https"), "port");
            for (String bad : new String[] {null, "", "http://na1.controller.plus", "https://user@na1.controller.plus", "https://na1.controller.plus/x", "https://na1.controller.plus?x",
                    "https://na1.controller.plus#x", "https://", "https://a b", "https://" + "a".repeat(200)}) eq(null, Relays.origin(bad, "https"), "refused: " + bad);
        });
    }
}
