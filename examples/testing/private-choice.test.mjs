import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, withControllerTest, waitFor } from "../../testing/index.mjs";
import { startGame } from "./game.mjs";
import { fileURLToPath } from "node:url";

// Reused by the full quiz starter; keep this original route-choice test runnable too.
export async function checkPrivateChoices(game, first, second, { feedback } = {}) {
    const [a, b] = await Promise.all([first.ready(), second.ready()]);
    assert.notEqual(a.playerId, b.playerId);
    await first.tap("forest");
    await waitFor(() => game.answers.get(a.playerId) === "forest");
    await waitFor(async () => (await first.feedback()).find(f => f.id === `choice-${a.playerId}` && f.result));
    if (feedback) await feedback(a);
    assert.equal((await second.feedback()).length, 0);
    assert.equal(JSON.stringify((await second.snapshot()).view).includes("You chose forest"), false);
    await second.rotate("landscape");
    await second.tap("river");
    await waitFor(() => game.answers.size === 2);
    await waitFor(async () => (await second.snapshot()).state?.answered === 2);
    assert.equal((await second.snapshot()).state.answered, 2);
    assert.equal((await first.reload()).playerId, a.playerId);
    await waitFor(async () => JSON.stringify((await first.snapshot()).view).includes("You chose forest"));

    // A short gamepad phase proves that held touch input reaches the game too.
    game.host.setView(a.playerId, { kind: "gamepad", completeControls: true });
    await waitFor(async () => (await first.controls()).some(c => c.id === "face.south"));
    await first.press("face.south");
    try { await waitFor(() => game.inputs.get(a.playerId)?.buttons[0] === 1); }
    finally { await first.release("face.south"); }
    await waitFor(() => game.inputs.get(a.playerId)?.buttons[0] === 0);
    assert.deepEqual(first.errors(), []);
    assert.deepEqual(second.errors(), []);
    return [a, b];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) test("two phones choose privately, receive feedback and resume", async t => {
  if (!await findChrome()) return t.skip("Install Chrome or set CHROME_PATH");
  const game = await startGame();
  t.after(() => game.close());
  await withControllerTest({}, async driver => {
    const [first, second] = await driver.openPhones(game.joinURL, 2);
    await checkPrivateChoices(game, first, second);
    assert.deepEqual((await second.snapshot()).state, { answered: 2 });
  });
});
