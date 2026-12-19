import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { here, library, startHost, runLua, phone, pad, until, scratch, stopFile, portClosed, rm } from './support.mjs';

const PORT = Number(process.env.LUA_TEST_PORT || 49041);
const probe = path.join(here, 'probe.lua');
const backend = process.env.CP_BACKEND;

test('Lua session: ownership by id, presses, host drop with held state, resume, feedback, removal, cleanup', { timeout: 90000 }, async () => {
  library();  // fail before anything starts when the native library is missing
  const dir = await scratch(), stop = await stopFile(dir);
  const app = await startHost({ port: PORT });
  const phones = [];
  const lua = runLua([probe, stop.file, '80'], JSON.stringify(app.credentials()));
  const seen = (predicate, from = 0) => lua.find(predicate, from) >= 0;
  const count = (predicate) => lua.lines.filter(predicate).length;
  try {
    assert.equal(lua.lines.find(l => l.event === 'opened')?.backend ?? (await until(() => lua.lines.find(l => l.event === 'opened'), 'opened')).backend, backend === 'module' ? 'lua-c-module' : 'luajit-ffi');
    await until(() => seen(l => l.event === 'ready'), `ready (${lua.errors}) ${JSON.stringify(lua.lines.slice(-3))}`);
    const ada = await phone(app.credentials().joinURL, 'Ada'); phones.push(ada);
    const bo = await phone(app.credentials().joinURL, 'Bo'); phones.push(bo);
    await until(() => seen(l => l.event === 'join' && l.id === ada.playerId && l.name === 'Ada'), 'join Ada by id');
    await until(() => seen(l => l.event === 'join' && l.id === bo.playerId && l.name === 'Bo'), 'join Bo by id');
    assert.notEqual(ada.playerId, bo.playerId);

    // 1. A press belongs to the phone that made it.
    ada.input(pad(1), true);
    await until(() => seen(l => l.event === 'press' && l.id === ada.playerId && l.count === 1), 'Ada press');
    ada.input(pad(0), true);
    await until(() => seen(l => l.event === 'held' && l.id === ada.playerId && l.down === false), 'Ada release');
    assert.equal(count(l => l.event === 'press' && l.id === bo.playerId), 0, 'Bo never pressed');
    assert.equal(count(l => l.event === 'press' && l.id === ada.playerId), 1);

    // 2. Feedback goes only to the phone that pressed.
    await until(() => ada.feedbackFrames.some(f => f.mode === 'cue') && ada.feedbackFrames.some(f => f.mode === 'rumble'), 'Ada feedback');
    assert.equal(bo.feedbackFrames.length, 0, 'Bo receives no feedback');
    await until(() => seen(l => l.event === 'feedback-result' && l.feedback_id?.startsWith('rumble-' + ada.playerId)), 'receipt reaches Lua');

    // 3. Host connection lost while a button is held: neutral at once, no phantom press on recovery.
    ada.input(pad(1), true);
    await until(() => count(l => l.event === 'press' && l.id === ada.playerId) === 2, 'second press');
    const mark = lua.lines.length;
    for (const ws of app.host.hosts) ws.terminate();
    await until(() => seen(l => l.event === 'disconnected', mark), 'disconnected event');
    await until(() => seen(l => l.event === 'held' && l.id === ada.playerId && l.down === false, mark), 'held released on loss');
    await until(() => seen(l => l.event === 'ready', mark), 'reconnected and ready again', 15000);
    await until(() => seen(l => l.event === 'held' && l.id === ada.playerId && l.down === true, mark), 'held state re-learned');
    await delay(500);
    assert.equal(count(l => l.event === 'press' && l.id === ada.playerId), 2, 'recovered held state is not a press');
    ada.input(pad(0), true);
    await until(() => lua.lines.filter(l => l.event === 'held' && l.id === ada.playerId).pop().down === false, 'release after recovery');
    ada.input(pad(1), true);
    await until(() => count(l => l.event === 'press' && l.id === ada.playerId) === 3, 'real press counts again after recovery');
    ada.input(pad(0), true);

    // 4. Phone leaves while holding a button and returns to the same seat. The host's first
    // sample for a returning seat is neutral (captured wire), so nothing is pressed or held.
    ada.input(pad(1), true);
    await until(() => count(l => l.event === 'press' && l.id === ada.playerId) === 4, 'press before leaving');
    const resume = ada.resume;
    ada.close();
    await until(() => seen(l => l.event === 'leave' && l.id === ada.playerId), 'leave event');
    await until(() => lua.lines.filter(l => l.event === 'held' && l.id === ada.playerId).pop().down === false, 'neutral on leave');
    const back = await phone(app.credentials().joinURL, 'Ada', resume); phones.push(back);
    assert.equal(back.playerId, ada.playerId, 'same seat id');
    await until(() => seen(l => l.event === 'resumed' && l.id === ada.playerId), 'resumed event');
    await delay(600);
    assert.equal(count(l => l.event === 'press' && l.id === ada.playerId), 4, 'resuming is not a press');
    assert.equal(lua.lines.filter(l => l.event === 'held' && l.id === ada.playerId).pop().down, false, 'nothing held after resume');
    back.input(pad(1), true);
    await until(() => count(l => l.event === 'press' && l.id === ada.playerId) === 5, 'a real press after resume counts');
    back.input(pad(0), true);

    // 5. Removing a seat ends it for the right id only.
    app.host.remove(bo.playerId);
    await until(() => seen(l => l.event === 'removed' && l.id === bo.playerId), 'removed Bo');
    assert.equal(count(l => l.event === 'removed' && l.id === ada.playerId), 0);

    // 6. Clean stop: the Lua side closes the session and exits 0.
    await stop.write();
    const result = await lua.done;
    assert.equal(result.code, 0, lua.errors);
    const final = lua.lines.at(-1);
    assert.equal(final.event, 'stopped');
    assert.equal(final.status, 'closed');
    assert.equal(final.command_after_close, 'closed');
    assert.equal(lua.errors, '');
    const text = JSON.stringify(lua.lines);
    assert.ok(!text.includes(app.credentials().hostToken), 'host token never appears in output');
    for (const p of phones) p.close();
    await app.close();
    assert.equal(await portClosed(PORT), true, 'host port closed');
  } finally {
    if (process.env.LUA_TEST_LOG) console.log(lua.lines.map(l => JSON.stringify(l)).join('\n'));
    for (const p of phones) p.close();
    await lua.stop();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Lua session: a wrong host token stops with a clear error and never leaks the token', { timeout: 30000 }, async () => {
  library();  // fail before anything starts when the native library is missing
  const dir = await scratch(), stop = await stopFile(dir);
  const app = await startHost({ port: PORT + 1 });
  const bad = { ...app.credentials(), hostToken: 'wrong-token-for-test-0123456789abcdef' };
  const lua = runLua([probe, stop.file, '20'], JSON.stringify(bad));
  try {
    await until(() => lua.lines.some(l => l.event === 'error' && l.fatal === true), 'fatal error event');
    const error = lua.lines.find(l => l.event === 'error');
    assert.equal(error.code, 'unauthorized');
    await delay(1000);
    assert.equal(lua.lines.filter(l => l.event === 'error').length, 1, 'no retry after a fatal error');
    assert.ok(!JSON.stringify(lua.lines).includes(bad.hostToken));
    await stop.write();
    const result = await lua.done;
    assert.equal(result.code, 0, lua.errors);
    assert.equal(lua.lines.at(-1).last_error_code, 'unauthorized');
    assert.equal(lua.errors, '');
  } finally {
    await lua.stop(); await app.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('Lua session: invalid options fail before any connection', { timeout: 20000 }, async () => {
  library();
  const dir = await scratch();
  const lua = runLua([probe, path.join(dir, 'stop')], '{"endpoint":"http://x","room":"A","hostToken":"t"}');
  try {
    const result = await lua.done;
    assert.equal(result.code, 3);
    assert.equal(lua.lines.at(-1).event, 'open-failed');
    assert.ok(!JSON.stringify(lua.lines).includes('"t"'));
  } finally { await lua.stop(); await rm(dir, { recursive: true, force: true }); }
});
