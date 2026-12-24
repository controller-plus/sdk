import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {validatePlayerColor} from '../src/protocol.mjs';
import {privateView} from '../src/instruments.mjs';
import {BODY_GLOW, PLAYER_GLOW_BRIGHTEST, bodyGlowColor, onPlayerGlow, playerGlowColor, setPlayerGlow} from '../web/body-glow.mjs';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest,waitFor} from '../testing/index.mjs';

const channels = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), luma = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
const hue = c => { const [r, g, b] = channels(c), top = Math.max(r, g, b), d = top - Math.min(r, g, b); return (top === r ? (g - b) / d + 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 % 360; };

test('playerColor is one #rrggbb color, checked when a view is sent', () => {
  for (const ok of ['#22c7b8', '#FFFFFF', '#000000']) assert.equal(validatePlayerColor(ok), ok);
  for (const bad of ['', 'teal', '#22c7b', '#22c7b8ff', '22c7b8', '#22c7g8', 1, null, ['#22c7b8']])
    assert.throws(() => validatePlayerColor(bad), {code: 'invalid_view', path: 'view.playerColor'}, JSON.stringify(bad));
  for (const view of [{kind: 'gamepad'}, {kind: 'remote', stick: false, buttons: [{id: 'face.south', label: 'Fire'}]}, {kind: 'waiting', title: 'Wait'}, {kind: 'surface', surface: {v: 1, root: {type: 'lcd', text: 'YOUR CARD'}}}]) {
    assert.equal(privateView({...view, playerColor: '#22c7b8'}).playerColor, '#22c7b8', view.kind);
    assert.throws(() => privateView({...view, playerColor: 'teal'}), {code: 'invalid_view'}, view.kind);
  }
});

test('the glow keeps the hue of the color and brings its brightness into range', () => {
  const least = luma(channels(BODY_GLOW.color));
  for (const color of ['#22c7b8', '#ff8a2b', '#a6d83a', '#9a6bff', '#3f8cff', '#ff4a4a', '#ffd23e', '#101a40', '#200000', '#0000ff', '#fff36b']) {
    const glow = playerGlowColor(color), light = luma(channels(glow));
    assert.ok(light >= least - 2 && light <= PLAYER_GLOW_BRIGHTEST + 1, `${color} glows as ${glow}, brightness ${light.toFixed(0)}`);
    assert.ok(Math.abs(hue(glow) - hue(color)) < 3, `${color} glows as ${glow}: the hue stays`);
  }
  assert.equal(playerGlowColor('#9a6bff'), '#9a6bff', 'a color in range is not changed');
  for (const none of ['#000000', '#010101', 'teal', '#22c7b8ff', null, undefined, 7]) assert.equal(playerGlowColor(none), null, String(none));
});

test('painters hear of a new color once, and a view without one brings the plain glow back', () => {
  let heard = 0; const stop = onPlayerGlow(() => heard++);
  try {
    setPlayerGlow('#9a6bff'); setPlayerGlow('#9A6BFF'); assert.equal(heard, 1); assert.equal(bodyGlowColor('slate'), '#9a6bff');
    setPlayerGlow(undefined); setPlayerGlow(null); assert.equal(heard, 2); assert.equal(bodyGlowColor(null), BODY_GLOW.color);
    stop(); setPlayerGlow('#9a6bff'); assert.equal(heard, 2);
  } finally { stop(); setPlayerGlow(null); }
});

test("a phone's controller lights up in its player's color on every kind of view, until the game ends", {timeout: 60000}, async () => {
  const server = http.createServer(async (req, res) => { if (await serveControllerAssets(req, res)) return; res.writeHead(204).end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({server, origin: 'http://127.0.0.1:' + server.address().port, game: {id: 'color-test', name: 'Color test'}});
  host.setDefaultView({kind: 'gamepad'});
  try {
    await withControllerTest({}, async driver => {
      const phone = await driver.openPhone(host.credentials().joinURL, {name: 'Ada', orientation: 'landscape', width: 844, height: 390}), {playerId} = await phone.ready();
      // What a person sees: the color of most of the lit pixels on the screen's edge, where every body leaves room for its glow.
      const edge = async () => phone.evaluate(`(async shot=>{const i=new Image();i.src='data:image/png;base64,'+shot;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);
        const sum=[0,0,0];for(const [l,t,w,h] of [[0,0,i.width,2],[0,i.height-2,i.width,2],[0,0,2,i.height],[i.width-2,0,2,i.height]]){const d=x.getImageData(l,t,w,h).data;for(let k=0;k<d.length;k+=4)if(d[k]+d[k+1]+d[k+2]>60)for(let n=0;n<3;n++)sum[n]+=d[k+n];}
        const top=Math.max(...sum)||1;return sum.map(v=>v/top);})(${JSON.stringify((await phone.send('Page.captureScreenshot', {format: 'png'})).data)})`);
      const lit = (color, sum) => { const c = channels(playerGlowColor(color) || BODY_GLOW.color), top = Math.max(...c); return c.every((v, n) => Math.abs(v / top - sum[n]) < .12); };
      const views = {
        gamepad: {kind: 'gamepad', modes: ['gamepad']},
        wheel: {kind: 'gamepad', modes: ['wheel'], motion: 'steering'},
        cockpit: {kind: 'gamepad', modes: ['flight'], motion: 'flight'},
        remote: {kind: 'remote', stick: false, buttons: [{id: 'face.south', label: 'Fire'}], modes: ['remote']},
        surface: {kind: 'surface', surface: {v: 1, id: 'card', root: {type: 'lcd', text: 'YOUR CARD'}}},
      };
      let n = 0;
      for (const [name, view] of Object.entries(views)) for (const color of ['#22c7b8', '#ff4a4a', undefined]) {
        const id = 'v' + n++; host.setView(playerId, {...view, id, ...(color ? {playerColor: color} : {})});
        await waitFor(async () => (await phone.snapshot()).view?.id === id); let seen;
        await waitFor(async () => lit(color, seen = await edge()), {message: `${name} glows ${color || 'plain'}`}).catch(() => assert.fail(`${name} should glow ${color || 'plain'}, its edge is ${seen.map(v => v.toFixed(2))}`));
      }
      // A phone that lost its connection is still this player's; the color leaves with the game.
      host.setView(playerId, {kind: 'gamepad', id: 'last', modes: ['gamepad'], playerColor: '#22c7b8'}); await waitFor(async () => lit('#22c7b8', await edge()));
      await phone.disconnect(); assert.ok(lit('#22c7b8', await edge()), 'the color stays while the phone reconnects');
      await phone.evaluate("document.getElementById('leave-room').click()"); await waitFor(async () => !lit('#22c7b8', await edge()), {message: 'the scan screen has no player color'});
      assert.equal((await phone.snapshot()).error, null);
    });
  } finally { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); }
});
