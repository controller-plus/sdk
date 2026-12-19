package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.eq;
import static plus.controller.host.TestMain.test;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import plus.controller.host.Harness.NodeHost;
import plus.controller.host.Harness.Phones;
import plus.controller.host.Harness.Watched;

/**
 * The REST client against a local stand-in for the relay's Room API (the hosted service is not used).
 * The stand-in answers with the documented fields, but the room behind it is a real Node ControllerHost
 * and the QR SVG is the one that host really renders.
 */
final class RoomApiTests {
    private RoomApiTests() {}

    static void register() {
        test("room api (stand-in REST): create a room, show code and QR, play through it", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones()) {
                String svg = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build().send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + Harness.PORT + "/qr.svg")).timeout(java.time.Duration.ofSeconds(5)).build(),
                        HttpResponse.BodyHandlers.ofString()).body();
                check(svg.contains("<svg"), "the real host renders an SVG QR");
                AtomicReference<String> posted = new AtomicReference<>();
                HttpServer rest = HttpServer.create(new InetSocketAddress("127.0.0.1", Harness.PORT + 4), 0);
                rest.createContext("/relay/api/rooms", ex -> {
                    posted.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8) + "|" + ex.getRequestMethod()
                            + "|" + ex.getRequestHeaders().getFirst("Content-Type"));
                    JsonObject created = JsonParser.parseString(host.credentialsJson).getAsJsonObject();
                    created.addProperty("joinCode", "K7QM2X");
                    created.addProperty("qrSVG", svg);
                    created.addProperty("tier", "standard");
                    created.addProperty("expires", "2030-01-01T00:00:00.000Z");
                    byte[] body = created.toString().getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().add("Content-Type", "application/json");
                    ex.sendResponseHeaders(201, body.length);
                    ex.getResponseBody().write(body);
                    ex.close();
                });
                rest.start();
                try {
                    RoomApi.Room room = RoomApi.create(URI.create("http://127.0.0.1:" + (Harness.PORT + 4)),
                            new RoomApi.Request("jvm-dots", "Phone Dots").maxPlayers(4).allowedOrigins(List.of("https://my.site")));
                    check(posted.get().contains("\"id\":\"jvm-dots\"") && posted.get().contains("\"maxPlayers\":4")
                            && posted.get().contains("https://my.site") && posted.get().endsWith("|POST|application/json"), "request: " + posted.get());
                    eq("K7QM2X", room.joinCode(), "join code");
                    check(room.qrSvg().contains("<svg"), "qr svg kept");
                    eq("standard", room.tier(), "tier");
                    check(!room.toString().contains(JsonParser.parseString(host.credentialsJson).getAsJsonObject().get("hostToken").getAsString()), "toString hides the host token");
                    try (Watched game = new Watched(room.credentials(), new HostClient.Options())) {
                        game.ready();
                        String id = phones.join("a", "Ada", room.joinUrl(), null).get("playerId").getAsString();
                        phones.cmd("input", "a", "buttons", new int[] {0});
                        check(game.until(() -> game.client.takePresses(id, Button.SOUTH) == 1, 5000), "a phone joined by the room's link plays");
                    }
                } finally {
                    rest.stop(0);
                }
            }
        });

        test("room api (stand-in REST): refusals, hostile answers and unsafe bases are handled", () -> {
            HttpServer rest = HttpServer.create(new InetSocketAddress("127.0.0.1", Harness.PORT + 4), 0);
            AtomicReference<String> mode = new AtomicReference<>("429");
            rest.createContext("/relay/api/rooms", ex -> {
                ex.getRequestBody().readAllBytes();
                String m = mode.get();
                byte[] body;
                int status = 201;
                switch (m) {
                    case "429": status = 429; body = "{\"error\":\"rate_limited\",\"message\":\"Too many rooms.\"}".getBytes(StandardCharsets.UTF_8); break;
                    case "html": status = 502; body = "<html>bad gateway</html>".getBytes(StandardCharsets.UTF_8); break;
                    case "huge": body = ("{\"pad\":\"" + "x".repeat(200_000) + "\"}").getBytes(StandardCharsets.UTF_8); break;
                    case "script": body = ("{\"room\":\"R\",\"endpoint\":\"ws://127.0.0.1:1/ws\",\"hostToken\":\"t\",\"joinURL\":\"http://127.0.0.1:1/join#v=1\","
                            + "\"qrSVG\":\"<svg><script>alert(1)</script></svg>\",\"joinCode\":null}").getBytes(StandardCharsets.UTF_8); break;
                    default: body = "{}".getBytes(StandardCharsets.UTF_8);
                }
                ex.sendResponseHeaders(status, body.length);
                ex.getResponseBody().write(body);
                ex.close();
            });
            rest.start();
            try {
                URI base = URI.create("http://127.0.0.1:" + (Harness.PORT + 4));
                RoomApi.Request request = new RoomApi.Request("my-game", "My Game");
                try {
                    RoomApi.create(base, request);
                    check(false, "429 must throw");
                } catch (RoomApi.RoomApiException e) {
                    eq(429, e.status(), "status");
                    eq("rate_limited", e.code(), "code");
                    eq("Too many rooms.", e.getMessage(), "message");
                }
                mode.set("html");
                try { RoomApi.create(base, request); check(false, "html must throw"); } catch (RoomApi.RoomApiException e) { eq("relay_error", e.code(), "non-JSON error"); }
                mode.set("huge");
                try { RoomApi.create(base, request); check(false, "huge must throw"); } catch (IOException e) { check(e.getMessage().contains("too large"), e.getMessage()); }
                mode.set("empty");
                try { RoomApi.create(base, request); check(false, "missing fields must throw"); } catch (IOException e) { check(e.getMessage().contains("lacked"), e.getMessage()); }
                mode.set("script");
                RoomApi.Room room = RoomApi.create(base, request);
                eq(null, room.qrSvg(), "an SVG with a script is dropped");
                eq(null, room.joinCode(), "null join code");
            } finally {
                rest.stop(0);
            }
            boolean refused = false;
            try { RoomApi.create(URI.create("http://relay.example.com"), new RoomApi.Request("g", "G")); } catch (IllegalArgumentException e) { refused = true; }
            check(refused, "cleartext http to a public host is refused");
            try { RoomApi.create(URI.create("ftp://relay.example.com"), new RoomApi.Request("g", "G")); check(false, "ftp"); } catch (IllegalArgumentException expected) { }
            try { RoomApi.parse(URI.create("https://relay.example"), 201, "{\"room\":\"R\",\"endpoint\":\"ws://127.0.0.1:1/ws\",\"hostToken\":\"t\",\"joinURL\":\"https://relay.example/j\"}");
                check(false, "insecure endpoint from an https relay"); } catch (IOException e) { check(e.getMessage().contains("insecure"), e.getMessage()); }
            for (String bad : List.of("UPPER", "has space", "", "x".repeat(49))) {
                try { new RoomApi.Request(bad, "G"); check(false, "game id " + bad); } catch (IllegalArgumentException expected) { }
            }
            try { new RoomApi.Request("g", "G").maxPlayers(17); check(false, "17 seats"); } catch (IllegalArgumentException expected) { }
        });
    }
}
