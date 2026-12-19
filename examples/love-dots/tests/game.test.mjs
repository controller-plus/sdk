// Plays Dot Dash headlessly: the real game.lua and main.lua callbacks (love.load, update, draw,
// quit) run under LuaJIT with a recording stub of `love`, against a real ControllerHost with SDK
// Session phones. This is NOT a LÖVE engine run.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { here as supportHere, library, startHost, runLua, phone, pad, until, scratch, stopFile, portClosed, rm }
  from '../../../integrations/lua/tests/support.mjs';

const PORT = Number(process.env.LUA_TEST_PORT || 49041) + 2;
const headless = path.join(import.meta.dirname, 'headless.lua');

test('Dot Dash: two phones move, collect a star, dash with feedback, leave/resume, survive a host drop, remove, stop cleanly', { timeout: 120000 }, async () => {
  library();
  const dir = await scratch(), stop = await stopFile(dir);
  const app = await startHost({ port: PORT });
  const phones = [];
  const lua = runLua([headless, stop.file, '100'], JSON.stringify(app.credentials()));
  const snap = () => lua.lines.filter(l => l.players).at(-1);
  const seat = id => snap()?.players.find(p => p.id === id);
  try {
    await until(() => snap()?.status === 'ready', `game ready ${lua.errors}`);
    const ada = await phone(app.credentials().joinURL, 'Ada'); phones.push(ada);
    const lin = await phone(app.credentials().joinURL, 'Lin'); phones.push(lin);
    await until(() => seat(ada.playerId)?.connected && seat(lin.playerId)?.connected, 'two seats');
    assert.equal(seat(ada.playerId).name, 'Ada');
    assert.equal(seat(lin.playerId).name, 'Lin');
    await until(() => app.host.players.get(ada.playerId)?.view?.instruments?.lcd?.[0] === 'DOT DASH', 'private LCD view sent to Ada');

    // Movement belongs to one seat.
    const a0 = { ...seat(ada.playerId) }, l0 = { ...seat(lin.playerId) };
    ada.input(pad(0, [1, 0, 0, 0]), true);
    await until(() => seat(ada.playerId).x > a0.x + 40, 'Ada moves right');
    ada.input(pad(), true);
    await delay(200);
    assert.equal(seat(lin.playerId).x, l0.x); assert.equal(seat(lin.playerId).y, l0.y);

    // Steer Ada to the star: real input, real score, feedback to her phone only.
    const end = Date.now() + 25000;
    while (seat(ada.playerId).score < 1 && Date.now() < end) {
      const s = snap(), me = seat(ada.playerId);
      const dx = s.star.x - me.x, dy = s.star.y - me.y, d = Math.hypot(dx, dy) || 1;
      ada.input(pad(0, [dx / d, dy / d, 0, 0]), true);
      await delay(50);
    }
    ada.input(pad(), true);
    assert.ok(seat(ada.playerId).score >= 1, 'Ada collected a star');
    await until(() => ada.feedbackFrames.some(f => f.id?.startsWith('star-' + ada.playerId)), 'pickup cue');
    await until(() => app.host.players.get(ada.playerId)?.view?.instruments?.lcd?.[2] === 'STARS 1', 'LCD shows the score');
    assert.equal(seat(lin.playerId).score, 0);

    // A tap dashes once, with a sound and a rumble for Ada only.
    await delay(1000);
    const dashes = seat(ada.playerId).dashes;
    ada.input(pad(1), true);
    await delay(100);
    ada.input(pad(0), true);
    await until(() => seat(ada.playerId).dashes === dashes + 1, 'one dash');
    await until(() => ada.feedbackFrames.some(f => f.mode === 'rumble' && f.id?.startsWith('rumble-dash-')), 'dash rumble');
    assert.ok(!lin.feedbackFrames.some(f => f.id?.includes('dash')), 'Lin gets no dash feedback');

    // Holding the button across a host drop must not dash again.
    await delay(1000);
    const before = seat(ada.playerId).dashes;
    ada.input(pad(1), true);
    await until(() => seat(ada.playerId).dashes === before + 1, 'dash on hold start');
    for (const ws of app.host.hosts) ws.terminate();
    await until(() => snap().status === 'reconnecting' || !seat(ada.playerId).connected, 'host loss seen');
    await until(() => snap().status === 'ready' && seat(ada.playerId).connected, 'host back', 15000);
    await delay(1500);  // far longer than the 0.7 s dash cooldown
    assert.equal(seat(ada.playerId).dashes, before + 1, 'held state after the drop did not dash');
    ada.input(pad(), true);

    // Lin leaves and returns: same seat, nothing lost, frozen while away.
    const resume = lin.resume;
    lin.close();
    await until(() => seat(lin.playerId)?.connected === false, 'Lin away');
    const frozen = { ...seat(lin.playerId) };
    await delay(300);
    assert.equal(seat(lin.playerId).x, frozen.x);
    const back = await phone(app.credentials().joinURL, 'Lin', resume); phones.push(back);
    assert.equal(back.playerId, lin.playerId);
    await until(() => seat(lin.playerId).connected && seat(lin.playerId).resumes >= 1, 'Lin resumed');

    // Removing a seat drops its progress.
    app.host.remove(lin.playerId);
    await until(() => !seat(lin.playerId), 'Lin removed');
    assert.ok(seat(ada.playerId), 'Ada unaffected');

    await stop.write();
    const result = await lua.done;
    assert.equal(result.code, 0, lua.errors);
    const last = lua.lines.at(-1);
    assert.equal(last.event, 'stopped');
    assert.ok(last.draw_calls > 100, 'love.draw ran');
    assert.equal(lua.errors, 'Dot Dash: waiting for the host credentials from launch.mjs on standard input...\n');
    assert.ok(!JSON.stringify(lua.lines).includes(app.credentials().hostToken));
    for (const p of phones) p.close();
    await app.close();
    assert.equal(await portClosed(PORT), true);
  } finally {
    if (process.env.LUA_TEST_LOG) console.log(lua.lines.slice(-5).map(l => JSON.stringify(l)).join('\n'));
    for (const p of phones) p.close();
    await lua.stop();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
