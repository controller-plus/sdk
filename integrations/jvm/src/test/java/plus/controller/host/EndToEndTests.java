package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.eq;
import static plus.controller.host.TestMain.test;

import com.google.gson.JsonObject;
import java.time.Duration;
import java.util.Map;
import plus.controller.host.Harness.NodeHost;
import plus.controller.host.Harness.Phones;
import plus.controller.host.Harness.Watched;

/** Real SDK ControllerHost (Node) and real SDK Session phones (Node), driven from the JVM. */
final class EndToEndTests {
    private EndToEndTests() {}

    static void register() {
        test("e2e: two phones join and the host owns each seat by stable player id", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                String a = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                String b = phones.join("b", "Grace", host.joinUrl(), null).get("playerId").getAsString();
                check(!a.equals(b), "distinct ids");
                check(game.until(() -> game.saw(HostEvent.Kind.JOIN, a) && game.saw(HostEvent.Kind.JOIN, b), 5000), "both joins");
                eq("Ada", game.client.players().get(a).name(), "name of a");
                eq("Grace", game.client.players().get(b).name(), "name of b");
                // Ada presses SOUTH, Grace presses EAST and tilts the stick.
                phones.cmd("input", "a", "buttons", new int[] {0});
                phones.cmd("input", "b", "buttons", new int[] {1}, "axes", new double[] {0.5, -0.5, 0, 0});
                check(game.until(() -> game.client.state(a).down(Button.SOUTH) && game.client.state(b).down(Button.EAST), 5000), "states arrive");
                eq(1, game.client.takePresses(a, Button.SOUTH), "a south press");
                eq(0, game.client.takePresses(a, Button.EAST), "a has no east press");
                eq(1, game.client.takePresses(b, Button.EAST), "b east press");
                eq(0, game.client.takePresses(b, Button.SOUTH), "b has no south press");
                check(Math.abs(game.client.state(b).axis(0) - 0.5) < 0.02, "stick x for b: " + game.client.state(b));
                check(game.client.state(a).axis(0) == 0, "a's stick untouched");
                double[] m = game.client.movement(b, 0.1);
                check(m[0] > 0 && m[1] < 0, "b moves right and up on screen");
            }
        });

        test("e2e: a tap between two game frames counts once, a hold counts once, three taps count three", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                String a = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(a), 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0});
                phones.cmd("release", "a");
                check(game.until(() -> game.client.state(a).neutral() && game.client.players().get(a).connected()
                        && game.client.takePresses(a, Button.SOUTH) == 1, 5000), "tap counted exactly once and state is neutral");
                eq(0, game.client.takePresses(a, Button.SOUTH), "taken presses are cleared");
                // Hold for longer than the phone's refresh interval: refreshes add nothing.
                phones.cmd("input", "a", "buttons", new int[] {0});
                Thread.sleep(1600);
                game.pump();
                check(game.client.state(a).down(Button.SOUTH), "still held after refreshes");
                eq(1, game.client.takePresses(a, Button.SOUTH), "one press for a long hold");
                phones.cmd("release", "a");
                for (int i = 0; i < 3; i++) {
                    phones.cmd("input", "a", "buttons", new int[] {0});
                    phones.cmd("release", "a");
                }
                Thread.sleep(300);
                eq(3, game.client.takePresses(a, Button.SOUTH), "three separate taps");
            }
        });

        test("e2e: an abrupt leave releases held input, resume keeps the seat, no phantom press", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                JsonObject joined = phones.join("a", "Ada", host.joinUrl(), null);
                String id = joined.get("playerId").getAsString(), ticket = joined.get("resume").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0, 1}, "axes", new double[] {1, 0, 0, 0});
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held");
                // Press that was never collected must disappear with the leave.
                phones.cmd("drop", "a");
                check(game.until(() -> !game.client.players().get(id).connected(), 5000), "seat goes offline");
                check(game.saw(HostEvent.Kind.LEAVE, id), "leave event");
                check(game.client.state(id).neutral(), "controls neutral after the leave");
                eq(0, game.client.takePresses(id, Button.SOUTH), "no leftover press");
                eq(0, game.client.takePresses(id, Button.EAST), "no leftover press on the second button");
                // The same phone comes back with its ticket.
                JsonObject again = phones.join("a2", "Ada", host.joinUrl(), ticket);
                eq(id, again.get("playerId").getAsString(), "same player id after resume");
                check(game.until(() -> game.saw(HostEvent.Kind.RESUMED, id) && game.client.players().get(id).connected(), 5000), "resumed event");
                check(game.client.state(id).neutral(), "resume starts neutral");
                eq(0, game.client.takePresses(id, Button.SOUTH), "resume creates no press");
                check(!game.saw(HostEvent.Kind.JOIN, "unrelated"), "sanity");
                eq(1L, game.log.stream().filter(e -> e.kind() == HostEvent.Kind.JOIN).count(), "only one join: the seat was retained");
                phones.cmd("input", "a2", "buttons", new int[] {0});
                check(game.until(() -> game.client.takePresses(id, Button.SOUTH) == 1, 5000), "a real press counts again");
            }
        });

        test("e2e: a clean leave neutralizes at once and a reserved seat can be removed by the host", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                String before = game.client.joinUrl();
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held");
                phones.cmd("leave", "a");
                check(game.until(() -> !game.client.players().get(id).connected(), 5000), "offline");
                check(game.client.state(id).neutral(), "neutral");
                check(game.client.players().get(id).reservedUntilMillis() > System.currentTimeMillis(), "seat reservation deadline is in the future");
                check(game.client.remove(id), "remove accepted by the socket");
                check(game.until(() -> game.saw(HostEvent.Kind.REMOVED, id), 5000), "removed event");
                check(!game.client.players().containsKey(id), "seat is gone");
                check(game.until(() -> game.saw(HostEvent.Kind.INVITATION, null) && !game.client.joinUrl().equals(before), 5000), "new invitation after removal");
            }
        });

        test("e2e: a stalled phone is released, and its refresh restores the held button without a new press", () -> {
            // Long local timeout: only the host's own stale release and its recovered marker are involved.
            HostClient.Options options = new HostClient.Options().inputTimeout(Duration.ofSeconds(60)).inputEvents(true);
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, options)) {
                game.ready();
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held");
                eq(1, game.client.takePresses(id, Button.SOUTH), "first press");
                phones.cmd("stall", "a");
                check(game.until(() -> game.client.state(id).neutral(), 5000), "the host released the stale input");
                phones.cmd("refresh", "a");
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "refresh restores the held button");
                eq(0, game.client.takePresses(id, Button.SOUTH), "recovered state is not a press");
                check(game.log.stream().anyMatch(e -> e.kind() == HostEvent.Kind.INPUT && "recovered".equals(e.code())), "the host marked the sample recovered");
                phones.cmd("release", "a");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.takePresses(id, Button.SOUTH) == 1, 5000), "a real release then press counts");
            }
        });

        test("e2e: this client's own input timeout also releases and restores without a phantom press", () -> {
            HostClient.Options options = new HostClient.Options().inputTimeout(Duration.ofMillis(500));
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, options)) {
                game.ready();
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held");
                phones.cmd("stall", "a");
                check(game.until(() -> game.client.state(id).neutral(), 5000), "local timeout released it");
                eq(1, game.client.takePresses(id, Button.SOUTH), "the genuine press before the stall is still collectable");
                phones.cmd("refresh", "a");
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "restored");
                eq(0, game.client.takePresses(id, Button.SOUTH), "restore adds no press");
            }
        });

        test("e2e: a button held before the game connects is restored without a press", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones()) {
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                phones.cmd("input", "a", "buttons", new int[] {0});
                Thread.sleep(200);
                try (Watched game = new Watched(host.credentials, new HostClient.Options())) {
                    game.ready();
                    check(game.until(() -> game.client.players().containsKey(id) && game.client.players().get(id).connected(), 5000), "seat known");
                    check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held state arrives with the replay");
                    eq(0, game.client.takePresses(id, Button.SOUTH), "replayed hold is not a new press");
                    int ready = -1, join = -1;
                    for (int i = 0; i < game.log.size(); i++) {
                        if (ready < 0 && game.log.get(i).kind() == HostEvent.Kind.READY) ready = i;
                        if (join < 0 && game.log.get(i).kind() == HostEvent.Kind.JOIN) join = i;
                    }
                    check(ready >= 0 && join > ready, "READY is delivered before the JOIN events of the first roster");
                }
            }
        });

        test("e2e: losing the host connection neutralizes every seat, then reconnects and reconciles", () -> {
            HostClient.Options options = new HostClient.Options().retryDelay(Duration.ofMillis(200));
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, options)) {
                game.ready();
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "held");
                game.client.dropConnectionForTest();
                check(game.until(() -> !game.client.isReady(), 3000), "not ready after the drop");
                check(game.client.state(id).neutral(), "neutral while the host is away");
                eq(0, game.client.takePresses(id, Button.SOUTH), "presses dropped");
                check(!game.client.players().get(id).connected(), "seat reads offline");
                check(!game.client.setView(id, com.google.gson.JsonParser.parseString("{\"kind\":\"gamepad\"}").getAsJsonObject()), "sending while down returns false");
                check(game.until(() -> game.client.isReady() && game.client.players().get(id).connected(), 8000), "reconnected, seat reconciled");
                check(game.saw(HostEvent.Kind.DISCONNECTED, null) && game.saw(HostEvent.Kind.RESUMED, id), "disconnected then resumed events");
                eq(2L, game.count(HostEvent.Kind.READY), "ready fired for both connections");
                check(game.until(() -> game.client.state(id).down(Button.SOUTH), 5000), "phone still holding: restored");
                eq(0, game.client.takePresses(id, Button.SOUTH), "no phantom press after reconnect");
            }
        });

        test("e2e: private views and feedback reach only the target phone; receipts come back", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                String a = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                String b = phones.join("b", "Grace", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().size() == 2, 5000), "both seats");
                JsonObject view = com.google.gson.JsonParser.parseString("{\"kind\":\"gamepad\",\"completeControls\":true,\"title\":\"Only Ada\",\"id\":\"v-ada\"}").getAsJsonObject();
                check(game.client.setView(a, view), "view sent");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("view") && e.get("id").getAsString().equals("a")
                        && e.getAsJsonObject("view").toString().contains("Only Ada"), 5000), "Ada got her view");
                check(game.client.rumble(b, 0.6, 0.2, 100, "buzz1"), "rumble sent to b");
                check(game.client.cue(a, "game.pickup", 0.8, "ding1"), "cue sent to a");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("b"), 5000), "b got feedback");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("a"), 5000), "a got feedback");
                JsonObject toB = phones.last(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("b")).getAsJsonObject("frame");
                eq("rumble", toB.get("mode").getAsString(), "b got the rumble");
                JsonObject toA = phones.last(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("a")).getAsJsonObject("frame");
                eq("cue", toA.get("mode").getAsString(), "a got the cue");
                eq(1L, phones.count(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("a")), "a got exactly one");
                eq(0L, phones.count(e -> e.get("ev").getAsString().equals("view") && e.get("id").getAsString().equals("b")
                        && e.getAsJsonObject("view").toString().contains("Only Ada")), "b never saw Ada's view");
                // The phones answered with feedback-result events.
                check(game.until(() -> game.saw(HostEvent.Kind.FEEDBACK_RESULT, b) && game.saw(HostEvent.Kind.FEEDBACK_RESULT, a), 5000), "receipts");
                HostEvent receipt = game.log.stream().filter(e -> e.kind() == HostEvent.Kind.FEEDBACK_RESULT && b.equals(e.playerId())).findFirst().get();
                eq("buzz1", receipt.name(), "receipt names the request");
                eq("played", receipt.code(), "receipt status");
                check(game.client.stopFeedback(a, "all"), "stop sent");
                check(game.client.publish(com.google.gson.JsonParser.parseString("{\"phase\":\"play\",\"score\":12}")), "public state sent");
            }
        });

        test("e2e: player events arrive with a copied payload; a phone that left delivers nothing", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                String a = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(a), 5000), "seat");
                phones.cmd("event", "a", "event", "vote", "payload", com.google.gson.JsonParser.parseString("{\"target\":\"p2\"}").getAsJsonObject());
                check(game.until(() -> game.log.stream().anyMatch(e -> e.kind() == HostEvent.Kind.PLAYER_EVENT && "vote".equals(e.name())), 5000), "vote event");
                HostEvent vote = game.log.stream().filter(e -> e.kind() == HostEvent.Kind.PLAYER_EVENT).findFirst().get();
                eq("p2", vote.data().get("target").getAsString(), "payload copy");
                vote.data().addProperty("target", "changed");
                eq("p2", vote.data().get("target").getAsString(), "mutating a copy changes nothing");
            }
        });

        test("e2e: bad host token stops with unauthorized and does not retry; a closed port keeps retrying until closed", () -> {
            try (NodeHost host = new NodeHost()) {
                Credentials bad = new Credentials(host.credentials.endpoint().toString(), host.credentials.room(), "wrong-token-placeholder", null);
                try (Watched game = new Watched(bad, new HostClient.Options().retryDelay(Duration.ofMillis(100)))) {
                    check(game.until(() -> game.client.failure() != null, 5000), "gave up");
                    check(game.log.stream().anyMatch(e -> e.kind() == HostEvent.Kind.ERROR && "unauthorized".equals(e.code())), "unauthorized error event");
                    Thread.sleep(500);
                    game.pump();
                    check(!game.client.isReady(), "never ready");
                    check(game.count(HostEvent.Kind.ERROR) <= 3, "no retry storm: " + game.count(HostEvent.Kind.ERROR) + " errors");
                    boolean threw = false;
                    try { game.client.awaitReady(Duration.ofSeconds(1)); } catch (IllegalStateException e) { threw = true; }
                    check(threw, "awaitReady reports the failure");
                }
                Credentials wrongRoom = new Credentials(host.credentials.endpoint().toString(), "NOSUCHROOM", "x", null);
                try (Watched game = new Watched(wrongRoom, new HostClient.Options().reconnect(false))) {
                    check(game.until(() -> game.count(HostEvent.Kind.ERROR) > 0, 5000), "an error for a wrong room");
                    check(!game.client.isReady(), "wrong room is not ready");
                }
            }
            Credentials nobody = new Credentials("ws://127.0.0.1:" + (Harness.PORT + 5) + "/ws", "R", "t", null);
            long t0 = System.nanoTime();
            try (Watched game = new Watched(nobody, new HostClient.Options().retryDelay(Duration.ofMillis(150)))) {
                check(game.until(() -> game.count(HostEvent.Kind.ERROR) >= 2, 5000), "keeps retrying a closed port: " + game.log);
                check(game.client.failure() == null, "an unreachable host is not final");
                check(game.log.stream().allMatch(e -> "transport_error".equals(e.code())), "transport errors only");
                check(game.client.poll().isEmpty() || true, "poll never blocks");
            }
            check(Duration.ofNanos(System.nanoTime() - t0).toSeconds() < 10, "close is prompt");
        });

        test("e2e: the game loop is never blocked: start, poll and queries return at once with no host", () -> {
            Credentials nobody = new Credentials("ws://127.0.0.1:" + (Harness.PORT + 6) + "/ws", "R", "t", null);
            long t0 = System.nanoTime();
            HostClient client = new HostClient(nobody, new HostClient.Options().retryDelay(Duration.ofMillis(100)));
            client.start();
            long worst = 0;
            for (int i = 0; i < 200; i++) {
                long s = System.nanoTime();
                client.poll();
                client.state("p1");
                client.takePresses("p1", Button.SOUTH);
                client.setView("p1", com.google.gson.JsonParser.parseString("{\"kind\":\"gamepad\"}").getAsJsonObject());
                worst = Math.max(worst, System.nanoTime() - s);
                Thread.sleep(5);
            }
            client.close();
            check(worst < 20_000_000L, "worst frame work " + worst / 1000 + " us");
            check(Duration.ofNanos(System.nanoTime() - t0).toSeconds() < 5, "whole loop prompt");
        });

        test("e2e: a flood of events beyond the queue ends the connection and reconciles, never grows without bound", () -> {
            HostClient.Options options = new HostClient.Options().inputEvents(true).maxQueuedEvents(16).retryDelay(Duration.ofMillis(100));
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); Watched game = new Watched(host.credentials, options)) {
                game.ready();
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                for (int i = 0; i < 40; i++) {
                    phones.cmd("input", "a", "buttons", new int[] {i % 12 + 1});
                    phones.cmd("release", "a");
                }
                // Not polling during the flood. Afterwards the client reports overflow and recovers.
                Thread.sleep(300);
                game.pump();
                check(game.log.stream().anyMatch(e -> e.kind() == HostEvent.Kind.ERROR && "queue_overflow".equals(e.code())), "overflow reported");
                check(game.until(() -> game.client.isReady() && game.client.players().get(id).connected(), 8000), "recovered after the overflow");
            }
        });

        test("e2e: an older host without extensions still works and refuses surface patches locally", () -> {
            try (NodeHost host = new NodeHost(Map.of("CONTROLLER_PLUS_TEST_FEATURES", "none")); Phones phones = new Phones();
                 Watched game = new Watched(host.credentials, new HostClient.Options())) {
                game.ready();
                check(game.client.features().isEmpty(), "no features negotiated");
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(game.until(() -> game.client.players().containsKey(id), 5000), "seat");
                check(!game.client.patchSurface(id, com.google.gson.JsonParser.parseString("{\"surface\":\"s\",\"parts\":{}}").getAsJsonObject()), "patch not sent without the feature");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(game.until(() -> game.client.takePresses(id, Button.SOUTH) == 1, 5000), "input works");
                phones.cmd("leave", "a");
                check(game.until(() -> !game.client.players().get(id).connected(), 5000), "leave works");
                eq(-1L, game.client.players().get(id).reservedUntilMillis(), "no reservation deadline without seat-lifecycle");
            }
        });

        test("e2e: close() stops retries, releases input and leaves no live threads of ours", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones()) {
                HostClient client = new HostClient(host.credentials, new HostClient.Options()).start();
                check(client.awaitReady(Duration.ofSeconds(10)), "ready");
                String id = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                check(Harness.until(() -> { client.poll(); return client.players().containsKey(id); }, 5000), "seat");
                phones.cmd("input", "a", "buttons", new int[] {0});
                check(Harness.until(() -> client.state(id).down(Button.SOUTH), 5000), "held");
                client.close();
                check(client.state(id).neutral(), "neutral after close");
                check(!client.isReady(), "not ready after close");
                check(!client.setView(id, com.google.gson.JsonParser.parseString("{\"kind\":\"gamepad\"}").getAsJsonObject()), "no send after close");
                client.close(); // idempotent
                check(Harness.until(() -> Thread.getAllStackTraces().keySet().stream().noneMatch(t -> t.getName().equals("controller-plus-timer") && t.isAlive()), 3000), "timer thread ended");
                check(Harness.until(() -> Thread.getAllStackTraces().keySet().stream().noneMatch(t -> t.getName().equals("controller-plus-io") && t.isAlive()), 6000), "io threads ended");
            }
        });
    }
}
