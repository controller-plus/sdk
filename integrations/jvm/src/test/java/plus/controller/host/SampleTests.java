package plus.controller.host;

import static plus.controller.host.TestMain.check;
import static plus.controller.host.TestMain.eq;
import static plus.controller.host.TestMain.test;

import com.google.gson.JsonObject;
import plus.controller.host.Harness.NodeHost;
import plus.controller.host.Harness.Phones;
import plus.controller.sample.PhoneDots;

/** The sample game, run through its normal entry (GameActions hooks) against a real host and two real Session phones. */
final class SampleTests {
    private SampleTests() {}

    /** Runs the game loop at about 60 frames a second for the given time, the way an engine would. */
    static void frames(GameActions actions, PhoneDots game, long ms) throws InterruptedException {
        long end = System.nanoTime() + ms * 1_000_000L;
        long last = System.nanoTime();
        while (System.nanoTime() < end) {
            long now = System.nanoTime();
            double dt = (now - last) / 1e9;
            last = now;
            actions.update(dt);
            game.step(dt);
            Thread.sleep(16);
        }
    }

    static boolean lcdHas(Phones phones, String id, String text) {
        return phones.events.stream().anyMatch(e -> e.get("ev").getAsString().equals("view") && e.get("id").getAsString().equals(id)
                && e.getAsJsonObject("view").toString().contains(text));
    }

    static void register() {
        test("sample: Phone Dots plays with two phones: move, dash with rumble, catch a star, leave, resume", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones(); HostClient client = new HostClient(host.credentials).start()) {
                check(client.awaitReady(java.time.Duration.ofSeconds(10)), "ready");
                PhoneDots game = new PhoneDots(client, 7);
                GameActions actions = new GameActions(client, game).watch(Button.SOUTH);
                String a = phones.join("a", "Ada", host.joinUrl(), null).get("playerId").getAsString();
                String b = phones.join("b", "Grace", host.joinUrl(), null).get("playerId").getAsString();
                frames(actions, game, 500);
                check(game.position(a) != null && game.position(b) != null, "both dots exist");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("view") && e.get("id").getAsString().equals("a"), 3000), "Ada got a private view");
                check(lcdHas(phones, "a", "Ada"), "the view names Ada");
                game.placeStar(2, 1);
                double[] startA = game.position(a), startB = game.position(b);
                // Ada holds RIGHT for half a second; Grace does nothing.
                phones.cmd("input", "a", "buttons", new int[] {Button.RIGHT.index()});
                frames(actions, game, 600);
                phones.cmd("release", "a");
                frames(actions, game, 150);
                double moved = game.position(a)[0] - startA[0];
                check(moved > 3 && moved < 7, "Ada moved right by about 4.5, not " + moved);
                eq(startB[0], game.position(b)[0], "Grace did not move");
                // A dash tap: one counted press, a rumble to Ada only.
                phones.cmd("input", "a", "buttons", new int[] {Button.SOUTH.index()});
                phones.cmd("release", "a");
                frames(actions, game, 400);
                eq(1, game.dashes(a), "one dash");
                eq(0, game.dashes(b), "Grace never dashed");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("a")
                        && e.getAsJsonObject("frame").get("mode").getAsString().equals("rumble"), 3000), "Ada's phone got the rumble");
                eq(0L, phones.count(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("b")), "Grace got no feedback");
                // Catch a star: score, cue and a new view for Ada only.
                double[] at = game.position(a);
                game.placeStar(at[0], at[1]);
                frames(actions, game, 300);
                eq(1, game.score(a), "Ada's score");
                eq(0, game.score(b), "Grace's score");
                check(phones.waitFor(e -> e.get("ev").getAsString().equals("feedback") && e.get("id").getAsString().equals("a")
                        && e.getAsJsonObject("frame").get("mode").getAsString().equals("cue"), 3000), "pickup cue");
                check(lcdHas(phones, "a", "STARS 1"), "Ada's view shows her score");
                check(!lcdHas(phones, "b", "STARS 1"), "Grace's view does not");
                // Leave while moving: the dot stops, the seat stays.
                JsonObject ada = phones.last(e -> e.get("ev").getAsString().equals("joined") && e.get("id").getAsString().equals("a"));
                phones.cmd("input", "a", "buttons", new int[] {Button.RIGHT.index(), Button.SOUTH.index()});
                frames(actions, game, 200);
                phones.cmd("drop", "a");
                frames(actions, game, 600);
                check(game.away(a), "Ada's dot is away");
                double[] parked = game.position(a);
                frames(actions, game, 400);
                eq(parked[0], game.position(a)[0], "an away dot does not move on a released button");
                int dashesBefore = game.dashes(a);
                JsonObject again = phones.join("a2", "Ada", host.joinUrl(), ada.get("resume").getAsString());
                eq(a, again.get("playerId").getAsString(), "same seat");
                frames(actions, game, 600);
                check(!game.away(a), "back");
                eq(1, game.score(a), "score kept across the resume");
                eq(dashesBefore, game.dashes(a), "no dash from the held state across leave and resume");
                check(game.draw().contains("Ada: 1"), "the drawn frame lists the score");
                check(phones.events.stream().filter(e -> e.get("ev").getAsString().equals("view") && e.get("id").getAsString().equals("a2")).anyMatch(e -> e.toString().contains("STARS 1")),
                        "the resumed phone got the current view");
            }
        });
        test("sample: a phone that was away when the game started plays when it comes back", () -> {
            try (NodeHost host = new NodeHost(); Phones phones = new Phones()) {
                JsonObject ada = phones.join("a", "Ada", host.joinUrl(), null);
                String a = ada.get("playerId").getAsString();
                phones.cmd("drop", "a");
                Thread.sleep(300);
                try (HostClient client = new HostClient(host.credentials).start()) {
                    check(client.awaitReady(java.time.Duration.ofSeconds(10)), "ready");
                    PhoneDots game = new PhoneDots(client, 7);
                    GameActions actions = new GameActions(client, game).watch(Button.SOUTH);
                    frames(actions, game, 200);
                    check(game.position(a) == null, "no dot while the phone is away");
                    phones.join("a2", "Ada", host.joinUrl(), ada.get("resume").getAsString());
                    frames(actions, game, 400);
                    check(game.position(a) != null, "the phone has a dot");
                    phones.cmd("input", "a2", "buttons", new int[] {Button.SOUTH.index()});
                    phones.cmd("release", "a2");
                    frames(actions, game, 300);
                    eq(1, game.dashes(a), "and it plays");
                }
            }
        });
    }
}
