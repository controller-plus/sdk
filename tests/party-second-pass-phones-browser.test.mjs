// The second pass's phone controls, used the way a player uses them: real controller pages in
// headless Chrome, joined to a real ControllerHost, each game bound with its own connect(), and
// real touches on ASK (Midnight Table), LENS (Ink Heist) and SCAN (Signal Vault, surface and a
// held NEXT on the gamepad view). Checks that each private answer reaches only its own phone.
// CONTROLLER_PLUS_PHONE_CAPTURES=dir saves the phone pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import * as midnight from '../examples/games/vampire.mjs';
import * as ink from '../examples/games/drawing.mjs';
import * as vault from '../examples/games/heist.mjs';

const chrome = await findChrome();
const captures = process.env.CONTROLLER_PLUS_PHONE_CAPTURES;
const NAMES = ['Ada', 'Bo'];

async function hostFor(game, {seed = 11, options = {}} = {}) {
  const server = http.createServer(async (req, res) => {if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();});
  let port = 49690;
  for (; port < 49700; port++) {
    try {await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', () => {server.off('error', reject); resolve();});}); break;}
    catch (error) {if (error.code !== 'EADDRINUSE') throw error;}
  }
  const origin = `http://127.0.0.1:${port}`, host = new ControllerHost({server, origin, game: game.definition, maxPlayers: 8});
  let binding = null, state = null;
  return {
    host, get state() {return state;},
    start(seats, modes = {}) {state = game.create(seats, seed, options); binding = game.connect(host, state, {modes}); return state;},
    async close() {binding?.close(); await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r));},
  };
}
async function join(driver, app, count, modes) {
  const phones = [], seats = [];
  for (let i = 0; i < count; i++) {
    const phone = await driver.openPhone(app.host.credentials().joinURL, {name: NAMES[i]});
    phones.push(phone); seats.push(await phone.ready());
  }
  const ids = seats.map(s => s.playerId);
  app.start(ids.map((id, i) => ({id, name: NAMES[i]})), modes ? Object.fromEntries(ids.map(id => [id, modes])) : {});
  return {phones, ids};
}
const shot = async (phone, name) => {if (captures) {await mkdir(captures, {recursive: true}); await phone.viewsSettled(); await phone.screenshot(path.join(captures, name + '.png'));}};
const viewText = async phone => JSON.stringify((await phone.snapshot()).view);
const enabled = async (phone, id) => (await phone.controls()).some(c => c.id === id && !c.disabled);
const disabled = async (phone, id) => (await phone.controls()).some(c => c.id === id && c.disabled);

test('Second pass phones: ASK, LENS and SCAN through real controller pages; answers stay on their own phone', {skip: !chrome && 'Chrome is absent', timeout: 240000}, async () => {
  await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
    // Midnight Table: Ada questions a guest by tapping the name, then ASK.
    {
      const app = await hostFor(midnight, {seed: 4});
      try {
        const {phones: [ada, bo], ids: [adaId, boId]} = await join(driver, app, 2);
        await waitFor(async () => (await ada.controls()).some(c => c.id === 'ask'), {message: 'Ada has an ASK key by day'});
        const target = app.state.public.alive.find(id => id.startsWith('cpu'));
        // Like POINT, ASK sends the selected name: it wakes once a name is tapped.
        assert.ok(await disabled(ada, 'ask'));
        await ada.tap('p-' + target);
        await waitFor(() => enabled(ada, 'ask'));
        await ada.tap('ask');
        await waitFor(() => app.state.secret.asked?.[adaId]?.length === 1, {message: 'the question reached the game'});
        await waitFor(() => disabled(ada, 'ask'), {message: 'ASK is spent for the day'});
        await waitFor(async () => (await viewText(ada)).includes('Hold your role screen for the answer'));
        await shot(ada, 'midnight-asked');
        const reveal = (await ada.controls()).find(c => c.kind === 'reveal');
        assert.ok(reveal, 'the covered role screen');
        await ada.press(reveal.id);
        await shot(ada, 'midnight-answer');
        await ada.release();
        assert.match(await viewText(ada), /(would not meet your eyes|answered calmly) \(day 1\)/);
        assert.ok(!/meet your eyes|answered calmly/.test(await viewText(bo)), "Bo's phone never carries Ada's answer");
        assert.ok(app.state.public.questions.some(q => q.by === adaId && q.target === target));
        assert.ok(boId);
      } finally {await app.close();}
    }
    // Ink Heist alone: Inky draws, Ada taps LENS and reads one more letter on her own phone.
    {
      const app = await hostFor(ink);
      try {
        const {phones: [ada], ids: [adaId]} = await join(driver, app, 1);
        await waitFor(() => enabled(ada, 'lens'), {timeoutMs: 20000, message: 'LENS once Inky is drawing'});
        const timer = app.state.public.timer;
        await ada.tap('lens');
        await waitFor(() => app.state.secret.lens?.[adaId], {message: 'the lens reached the game'});
        assert.ok(app.state.public.timer < timer - 5, 'the round lost six seconds');
        const {index, letter} = app.state.secret.lens[adaId];
        await waitFor(async () => (await viewText(ada)).includes(`Letter ${index + 1}: ${letter.toUpperCase()}`));
        await waitFor(() => disabled(ada, 'lens'));
        await shot(ada, 'ink-lens');
      } finally {await app.close();}
    }
    // Signal Vault, two phones: Bo taps dial 3, then SCAN; both phones show it.
    {
      const app = await hostFor(vault);
      try {
        const {phones: [ada, bo], ids: [, boId]} = await join(driver, app, 2);
        await waitFor(() => enabled(bo, 'scan'));
        await bo.tap('dial-2');
        await waitFor(async () => (await bo.controls()).some(c => c.id === 'scan' && /SCAN 3/.test(c.label || '')) || (await viewText(bo)).includes('SCAN 3'));
        await shot(bo, 'vault-scan-ready');
        await bo.tap('scan');
        await waitFor(() => app.state.public.scan?.index === 2 && app.state.public.scan.by === boId, {message: 'the scan reached the game'});
        assert.equal(app.state.public.alarms, 1);
        for (const phone of [ada, bo]) await waitFor(async () => (await viewText(phone)).includes('SCANNED'));
        await waitFor(() => disabled(ada, 'scan'));
        await shot(ada, 'vault-scanned');
      } finally {await app.close();}
    }
    // Signal Vault on the gamepad view: NEXT held for a second scans the dial it was pressed on.
    {
      const app = await hostFor(vault, {options: {controller: 'gamepad'}});
      try {
        const {phones: [ada]} = await join(driver, app, 1);
        await waitFor(async () => (await ada.controls()).some(c => c.id === 'face.east'));
        await ada.press('face.east');
        await waitFor(() => app.state.public.selections && Object.values(app.state.public.selections)[0] === 1);
        await waitFor(async () => (await viewText(ada)).includes('HOLD: SCAN DIAL 1'));
        await shot(ada, 'vault-gamepad-holding');
        await waitFor(() => app.state.public.scan?.index === 0, {timeoutMs: 4000, message: 'the held NEXT scanned dial 1'});
        await ada.release();
        await waitFor(async () => /SCAN: DIAL 1 IS \d/.test(await viewText(ada)));
        await shot(ada, 'vault-gamepad-scanned');
      } finally {await app.close();}
    }
  });
});
