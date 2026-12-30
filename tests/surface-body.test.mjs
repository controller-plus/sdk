// A drawn controller is a body with black all round it. Its keys fill that body, every key takes a
// finger, a picture can be seen on its key in every look, and the word that matters is the largest
// on the display (design of 29 December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { surface, column, row, lcd, keys, canvas, trackpad, drawingTools, normalizeSurface, surfaceFit, surfaceBody, layoutSurface, keyGrid, keyTray } from '../src/surface.mjs';
import { legible, gridLabel, paintKey } from '../web/surface-paint.mjs';
import { FINISHES, padTheme } from '../web/finish-catalogue.mjs';
import { contrast } from '../web/look-mix.mjs';
import { findChrome, withControllerTest } from '../testing/index.mjs';

const NAMES = ['Play / pause', 'Previous', 'Next', 'Volume down', 'Volume up', 'Mute', 'Mute mic', 'Screenshot', 'All windows', 'Search', 'Chrome', 'Spotify', 'Finder', 'Desktop', 'Lock'];
const page = (id, icon) => keys([{ id, icon, event: 'deck-page' }], { size: 74, shape: 'paddle' });
const deckKeys = count => keys(NAMES.slice(0, count).map((label, i) => ({ id: 'k' + i, label, icon: 'play', color: ['#3fcf72', '#ffb52e', '#e9e6df'][i % 3], fill: true, event: 'deck-key', ...(i === 6 ? { selected: true } : {}) })), { shape: 'screen', columns: 5 });
const home = lcd({ text: 'Home', meter: { label: 'Vol', value: .62, max: 1 }, pages: { index: 0, count: 7 } });
// The desktop app's deck: the page keys beside the display, the keys over the whole width.
const deck = (count = 15, size = 76) => surface({ id: 'deck/home/home', root: column([row([page('page-prev', 'left'), home, page('page-next', 'right')], { size, gap: 10 }), deckKeys(count)]) });
// Its deck until SDK 0.42: the page keys beside the grid.
const olderDeck = () => surface({ id: 'deck/home/home', root: column([{ ...home, size: 70 }, row([page('page-prev', 'left'), deckKeys(15), page('page-next', 'right')])]) });
const PHONES = [[568, 320], [640, 360], [667, 375], [844, 390], [932, 430], [951, 669]], EMPTY = {};
const place = (view, [w, h], insets = EMPTY) => { const fit = surfaceFit(w, h, insets); return { fit, ...layoutSurface(normalizeSurface(view.surface), fit) }; };
const inside = ([x, y, w, h], [a, b, c, d]) => x >= a - 1e-6 && y >= b - 1e-6 && x + w <= a + c + 1e-6 && y + h <= b + d + 1e-6;
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1.5, `${message}: ${a} and ${b}`);

test('a deck fills its body, and no key is under 44 pixels, its page keys included', () => {
  for (const size of PHONES) for (const insets of [EMPTY, { left: 47, right: 47, bottom: 21 }]) for (const [name, view] of [['deck', deck()], ['lower display', deck(15, 62)], ['two rows', deck(10)], ['older deck', olderDeck()]]) {
    const { fit, parts, content } = place(view, size, insets), at = `${name} ${size.join('x')} ${JSON.stringify(insets)}`, [x, y, w, h] = surfaceBody(fit);
    assert.ok(inside([x, y, w, h], [fit.side, 8, fit.size[0] - fit.side * 2, fit.size[1] - 8 - fit.bottom]), at + ': black all round the body');
    assert.ok(inside(content, surfaceBody(fit)), at + ': parts keep inside the body');
    for (const part of parts) {
      assert.ok(inside(part.rect, content), `${at}: ${part.path} inside`);
      if (part.node.type !== 'keys') continue;
      const grid = keyGrid(part.node, part.rect);
      for (const { key, rect } of grid) {
        assert.ok(inside(rect, part.rect), `${at}: ${key.id} inside its tray`);
        assert.ok(Math.min(rect[2], rect[3]) * fit.scale >= 44 - 1e-6, `${at}: ${key.id} is ${rect.slice(2).map(v => (v * fit.scale).toFixed(1))} pixels`);
      }
    }
    const tray = parts.find(p => p.node.shape === 'screen'), grid = keyGrid(tray.node, tray.rect), [, , kw, kh] = grid[0].rect;
    near(tray.rect[1] + tray.rect[3], content[1] + content[3], at + ': the keys end at the body');
    assert.ok(kw <= kh * 1.75 + 1e-6 && kh <= kw * 1.25 + 1e-6, `${at}: wide keys, not bars (${kw} x ${kh})`);
    const used = keyTray(tray.node, tray.rect);
    assert.ok(Math.abs(used[2] - tray.rect[2]) < 1.5 || Math.abs(kw - kh * 1.75) < .01, `${at}: the grid is as wide as its keys may be`);
  }
  // A row in a column is never lower than one whole key of it, however low the game asks for it.
  const { fit, parts } = place(deck(15, 30), [568, 320]);
  assert.ok(parts.find(p => p.path === '0.0').rect[3] >= 24 + 44 / fit.scale - 1e-6);
});

test('the width that keys cannot use goes to the display, the pad or the main key beside them', () => {
  const digits = Array.from({ length: 10 }, (_, i) => ({ id: 'd' + i, label: String(i), event: 'digit' }));
  const names = ['Ana', 'Ben', 'Cleo', 'Dev'].map(label => ({ id: label, label, event: 'choice', color: '#417ac5' }));
  const top = lcd({ size: 88, title: 'Lock 1/3', text: 'MOON 4' });
  const vault = surface({ id: 'vault', root: column([top, row([column([keys(digits.slice(0, 4), { shape: 'screen', columns: 4, size: 120 }), keys(digits, { shape: 'square', columns: 5 })], { gap: 10 }),
    keys([{ id: 'open', label: 'OPEN', event: 'open', color: '#2f9b55' }], { shape: 'tile', size: 180 })], { gap: 12 })]) });
  const table = surface({ id: 'table', root: column([top, row([lcd({ secret: true, cover: 'Hold to see your role', text: 'villager', size: 250 }),
    column([keys(names, { shape: 'tile', columns: 2 }), keys([{ id: 'point', label: 'POINT', event: 'point', disabled: true }], { shape: 'tile', size: 96 })], { gap: 10 })], { gap: 12 })]) });
  const pad = surface({ id: 'pad', root: column([top, row([trackpad({ weight: 3 }), keys(digits.slice(0, 4), { shape: 'square', columns: 1, size: 150 })])]) });
  // 844 x 290 is a phone's browser with its address bar.
  for (const [name, view] of Object.entries({ vault, table, pad })) for (const size of [[667, 375], [844, 390], [844, 340], [844, 290], [915, 412]]) {
    const { parts, content, fit } = place(view, size), at = `${name} ${size.join('x')}`;
    const boxes = parts.filter(p => p.path !== '0').map(p => p.node.type === 'keys' ? keyTray(p.node, p.rect) : p.rect);
    near(Math.min(...boxes.map(b => b[0])), content[0], at + ': the row starts at the body');
    near(Math.max(...boxes.map(b => b[0] + b[2])), content[0] + content[2], at + ': the row ends at the body');
    for (const part of parts) if (part.node.type === 'keys') for (const { key, rect } of keyGrid(part.node, part.rect))
      assert.ok(Math.min(rect[2], rect[3]) * fit.scale >= Math.min(44, size[1] < 300 ? 36 : 44) - 1e-6, `${at}: ${key.id} takes a finger`);
  }
  // Paper keeps its shape between its tools.
  const inks = drawingTools({ colors: ['#292d37', '#e5484d', '#ffd23f', '#2f9b55'], widths: [2, 4, 8] });
  const draw = surface({ id: 'draw', root: column([top, row([keys(inks.slice(0, 4), { shape: 'round', columns: 2, size: 150 }), canvas({ aspect: 1.5 }), keys(inks.slice(4), { shape: 'round', columns: 2, size: 150 })])]) });
  for (const size of PHONES) {
    const { parts, fit } = place(draw, size), paper = parts.find(p => p.node.type === 'canvas');
    assert.ok(Math.abs(paper.rect[2] / paper.rect[3] - 1.5) < 1e-6 && paper.rect[3] * fit.scale > 120, `paper at ${size.join('x')}: ${paper.rect.map(Math.round)}`);
  }
});

test('a picture can be seen on its key in every look, and keeps its own colour where it can', () => {
  const colours = ['#3fcf72', '#ffb52e', '#5a95ff', '#ff5a52', '#e9e6df', '#ffffff', '#101216'];
  for (const id of FINISHES) {
    const ground = padTheme(id).dpad.slice(0, 7), [r, g, b] = [1, 3, 5].map(i => parseInt(ground.slice(i, i + 2), 16));
    const ink = (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#26232c' : '#f3efe6';
    for (const colour of colours) {
      const seen = legible(colour, ground, ink);
      assert.ok(seen === ink || contrast(seen, ground) >= 3, `${id}: ${colour} on ${ground} is ${seen}`);
    }
    assert.ok(contrast(ink, ground) >= 3, `${id}: words on ${ground}`);
  }
  assert.ok(contrast(legible('#ffffff', '#ffffff', '#26232c'), '#ffffff') >= 3, 'white on a white key goes darker');
  assert.notEqual(legible('#3fcf72', padTheme('classic').dpad, '#f3efe6'), '#f3efe6', 'green stays green on a dark key');
});

test('all names of a grid have one size, the largest at which each fits its key', () => {
  // Every letter is .62 of the size wide.
  const ctx = { font: '', save() {}, restore() {}, measureText(word) { return { width: word.length * Number(/([\d.]+)px/.exec(this.font)[1]) * .62 }; } };
  const grid = width => NAMES.map((label, i) => ({ key: { label, icon: 'play', id: 'k' + i }, rect: [0, 0, width, 80] }));
  const wide = gridLabel(ctx, grid(180)), narrow = gridLabel(ctx, grid(110));
  assert.equal(wide, 19); assert.ok(narrow >= 12 && narrow < wide, String(narrow));
  const longest = Math.max(...NAMES.map(name => name.length));
  assert.ok(gridLabel(ctx, grid(130)) * .62 * longest <= 130 - 16);
  assert.equal(gridLabel(ctx, [{ key: { label: 'A name without a picture' }, rect: [0, 0, 40, 40] }]), 19, 'names without a picture have their own size');
});

test('a short name on a small key stays whole', () => {
  // A canvas that only remembers its words. Every letter is .62 of the size wide.
  const words = [], gradient = { addColorStop() {} };
  const ctx = new Proxy({ font: '', measureText(word) { return { width: String(word).length * Number(/([\d.]+)px/.exec(this.font)[1]) * .62 }; }, fillText: word => words.push(word), getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), createLinearGradient: () => gradient, createRadialGradient: () => gradient }, { get: (o, k) => k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const Path = globalThis.Path2D;
  globalThis.Path2D = class { roundRect() {} rect() {} arc() {} ellipse() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arcTo() {} closePath() {} addPath() {} };
  try { for (const label of ['LEFT', 'RIGHT', 'ENTER', 'ESC', 'PREV', 'MUTE']) paintKey(ctx, { id: label, label }, [0, 0, 54, 54], padTheme('classic'), { shape: 'square' }); }
  finally { if (Path) globalThis.Path2D = Path; else delete globalThis.Path2D; }
  assert.deepEqual([...new Set(words)], ['LEFT', 'RIGHT', 'ENTER', 'ESC', 'PREV', 'MUTE']);
});

const chrome = await findChrome();
test('the word that matters is the largest on the display, and the controller’s name never covers it', { skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 120000 }, async t => {
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  // What the page draws, with the size it has on the glass.
  const record = `(() => { window.words = []; const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { const m = this.getTransform(); window.words.push({ text: String(text), y: m.f, size: parseFloat(/([\\d.]+)px/.exec(this.font)[1]) * Math.hypot(m.a, m.b) }); return draw.call(this, text, ...rest); }; return true; })()`;
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async driver => {
    for (const [width, height] of [[568, 320], [844, 390]]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation: 'landscape' }), { playerId } = await phone.ready();
      await phone.evaluate(record);
      const show = async view => { await phone.evaluate('window.words.length = 0'); host.setView(playerId, view); await phone.viewsSettled(); await delay(700); return phone.evaluate('window.words'); };
      const size = (words, text) => Math.max(0, ...words.filter(w => w.text.includes(text)).map(w => w.size));
      const screens = {
        QUIZ: { title: 'Quiz night', text: 'Which planet has the most moons?', size: 92, main: 'WHICH', rest: ['QUIZ'] },
        VAULT: { title: 'Lock 1/3', text: 'MOON 4', sub: 'Compare the clues on your phones.', size: 88, timer: { left: 90, total: 120 }, meter: { label: 'Alarm', value: 1, max: 5 }, main: 'MOON', rest: ['LOCK', 'CLUES', 'ALARM'] },
        PAD: { text: 'Trackpad', sub: 'Tap to click', size: 60, main: 'TRACKPAD', rest: ['TAP'] },
        BIG: { title: 'It was', text: 'Umbrella', sub: 'Cracked by Ana', main: 'UMBRELLA', rest: ['IT WAS', 'CRACKED'] },
      };
      for (const [id, { main, rest, ...display }] of Object.entries(screens)) {
        const root = id === 'BIG' ? lcd(display) : column([lcd(display), keys([{ id: 'a', label: 'One', event: 'choice' }, { id: 'b', label: 'Two', event: 'choice' }], { shape: 'tile' })]);
        const words = await show({ ...surface({ id: 'screen/' + id, root }), title: 'Party ' + id }), largest = size(words, main);
        assert.ok(largest > 0, `${id} ${width}: ${main} is drawn`);
        for (const other of rest) { const drawn = size(words, other); assert.ok(drawn > 0 && largest >= drawn * 1.35, `${id} ${width}: ${main} ${largest} beside ${other} ${drawn}`); }
        assert.ok(!words.some(w => w.text.includes('PARTY')), `${id} ${width}: the name does not cover the display`);
      }
      // The computer page of older apps has a low display: what is typed is its largest word and touches no other.
      await show({ kind: 'desktop', title: 'Your computer' });
      for (const letter of 'hey') await phone.tap('char:' + letter);
      await phone.evaluate('window.words.length = 0'); await delay(1200);
      const words = await phone.evaluate('window.words'), last = text => words.filter(w => w.text === text).at(-1), typed = last('HEY'), title = last('YOUR COMPUTER'), note = last('TYPE HERE, THEN SEND');
      assert.ok(typed.size > title.size * 1.2 && typed.size > note.size * 1.2, `typed ${typed.size}, title ${title.size}, note ${note.size}`);
      assert.ok(typed.y - typed.size * .7 > title.y, `typed text stands under the title: ${typed.y} and ${title.y}`);
      assert.ok(Math.abs(note.y - title.y) < 2 || note.y - note.size * .7 > typed.y, `the note has its own place: ${note.y}`);
      assert.deepEqual(phone.errors(), []);
      await phone.close();
    }
  });
});
