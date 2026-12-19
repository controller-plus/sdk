import test from "node:test";
import assert from "node:assert/strict";
import { GAMES } from "../examples/games/index.mjs";
import { NEUTRAL } from "../src/controls.mjs";
const players = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: "p" + i, name: "Player " + i }));
function run(game, state, inputs = {}, limit = 12000, dt = 1 / 30) {
  for (let i = 0; i < limit && state.public.phase !== "end"; i++)
    game.step(state, inputs, dt);
  return state.public.result;
}
test("racer has a complete bot race and a time-out loss path", () => {
  const game = GAMES["bumper-circuit"];
  const state = game.create(
    players(3).map((p) => ({ ...p, bot: true })),
    42,
    { laps: 1, limit: 70 },
  );
  const result = run(game, state);
  assert.equal(state.public.phase, "end");
  assert.ok(result.winner, "A CPU must be able to finish the actual track");
  const timeout = game.create(players(1), 42, { limit: 0.05 });
  assert.equal(run(game, timeout).reason, "time");
});
test("arena wins through actual enemy/bullet collisions and loses if left undefended", () => {
  const game = GAMES["orbit-crew"];
  const state = game.create(
    players(3).map((p) => ({ ...p, bot: true })),
    7,
    { waves: 1 },
  );
  assert.equal(run(game, state).won, true);
  const lose = game.create(players(1), 7, { limit: 160 });
  assert.equal(run(game, lose).won, false);
});
test("pointing at the vampire ends the game for the village; roles stay private until a card turns", () => {
  const game = GAMES["midnight-table"];
  const state = game.create(players(5), 123);
  assert.equal(state.public.roles, undefined);
  assert.deepEqual(state.public.known, {});
  const vampire = Object.keys(state.secret.roles).find((id) => state.secret.roles[id] === "vampire");
  assert.ok(!JSON.stringify(state.public).includes('"vampire"'), "no role name in public state before a reveal");
  for (const p of state.public.players)
    if (p.id !== vampire) assert.equal(game.event(state, p.id, "accuse", { target: vampire }), true);
  game.advance(state);
  assert.equal(state.public.phase, "verdict");
  assert.equal(state.public.verdict.out, vampire);
  assert.equal(state.public.known[vampire], "vampire", "the leaving player's card turns over");
  game.advance(state);
  assert.equal(state.public.result.winner, "village");
  // Three people and two guests: when the village keeps sending villagers out, the vampire wins.
  const lose = game.create(players(3), 123), v = Object.keys(lose.secret.roles).find((id) => lose.secret.roles[id] === "vampire");
  assert.equal(lose.public.players.length, 5, "guests fill a table of three to five seats");
  while (lose.public.phase !== "end") {
    const s = lose.public;
    if (s.phase === "day") {
      const victim = s.alive.find((id) => id !== v);
      for (const id of s.alive) if (id !== victim) game.event(lose, id, "accuse", { target: victim });
    } else if (s.phase === "night") game.event(lose, v, "choose", { target: s.alive.find((id) => id !== v) });
    game.advance(lose);
  }
  assert.equal(lose.public.result.winner, "vampires");
  assert.equal(lose.public.result.vampire, v);
});
test("drawing validates authorship, scores guesses and has win/loss rounds", () => {
  const game = GAMES["ink-heist"];
  const state = game.create(players(2), 8, { rounds: 2, roundSeconds: 4 });
  for (let i = 0; i < 2; i++) {
    const artist = state.public.artist,
      guesser = state.public.players.find((p) => p.id !== artist).id;
    assert.equal(state.public.phase, "pick");
    assert.equal(game.event(state, artist, "stroke", { points: [[0.2, 0.3], [0.5, 0.6]], color: "#292d37" }), false, "no drawing before a word");
    assert.equal(game.event(state, artist, "pick", { index: 2 }), true);
    const seen = game.view(state, guesser);
    assert.equal(seen.kind, "surface");
    assert.equal(seen.legacy.prompt, null);
    assert.ok(!JSON.stringify(seen.surface).toLowerCase().includes(state.secret.prompt), "a guesser's surface never holds the word");
    assert.ok(JSON.stringify(game.view(state, artist).surface).toLowerCase().includes(state.secret.prompt), "the artist sees the word");
    assert.equal(
      game.event(state, guesser, "stroke", {
        points: [[0.2, 0.3]],
        color: "#292d37",
      }),
      false,
    );
    assert.equal(
      game.event(state, artist, "stroke", {
        points: [
          [0.2, 0.3],
          [0.5, 0.6],
        ],
        color: "#292d37",
      }),
      true,
    );
    assert.equal(
      game.event(state, guesser, "guess", { text: state.secret.prompt }),
      true,
    );
    for (let j = 0; j < 200 && state.public.phase === "reveal"; j++)
      game.step(state, {}, 1 / 30);
  }
  assert.equal(state.public.result.won, true);
  const loss = game.create(players(2), 8, { rounds: 1, roundSeconds: 0.1 });
  assert.equal(run(game, loss).won, false);
});
test("heist requires private fragments, correct digits and a shared pulse; wrong codes lose", () => {
  const game = GAMES["signal-vault"],
    state = game.create(players(2), 9, { locks: 2 });
  assert.equal(game.view(state, "p0").legacy.fragment.type, "codebook");
  assert.equal(game.view(state, "p1").legacy.fragment.type, "sequence");
  assert.equal(state.public.answer, undefined);
  for (let round = 0; round < 2; round++) {
    state.secret.answer.forEach((value, index) =>
      game.event(state, "p0", "dial", { index, value }),
    );
    game.event(state, "p0", "submit", {});
    if (round === 0) {
      assert.equal(state.public.phase, "sync");
      const held = NEUTRAL();
      held.buttons[0] = 1;
      for (let j = 0; j < 65; j++)
        game.step(state, { p0: held, p1: held }, 1 / 30);
      assert.equal(state.public.phase, "play");
    }
  }
  assert.equal(state.public.result.won, true);
  const loss = game.create(players(2), 9);
  for (let i = 0; i < 5; i++) game.event(loss, "p0", "submit", {});
  game.step(loss, {}, 0.01);
  assert.equal(loss.public.result.won, false);
});
