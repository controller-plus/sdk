// The title card over a waiting game: every script breaks its lines inside the card, a long description ends
// with a whole sentence, and the capitals and the reading direction follow the language.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderLobbyCard } from '../examples/games/render.mjs';

/** Paper that notes what is written, where and how. A letter is half as wide as it is high, a Japanese one as wide. */
function paper() {
  const written = [], pictures = [], stack = [], state = { font: '21px x', textAlign: 'left', direction: 'inherit' };
  const size = () => Number(/([\d.]+)px/.exec(state.font)[1]), gradient = { addColorStop() {} };
  const width = text => [...text].reduce((sum, letter) => sum + (letter.codePointAt(0) > 0x2e80 ? 1 : 0.5), 0) * size();
  const parts = {
    canvas: { width: 1280, height: 720 }, save: () => stack.push({ ...state }), restore: () => Object.assign(state, stack.pop()),
    drawImage: (image, x, y, w, h) => pictures.push({ image, x, y, w, h }),
    measureText: text => ({ width: width(text) }), createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText: (text, x, y) => written.push({ text, x, y, size: size(), width: width(text), align: state.textAlign, direction: state.direction }),
  };
  const ctx = new Proxy({}, { get: (_, key) => parts[key] ?? state[key] ?? (() => {}), set: (_, key, value) => { state[key] = value; return true; } });
  return { ctx, written, pictures, depth: () => stack.length };
}
function card(info) {
  const page = paper();
  renderLobbyCard(page.ctx, { gameId: 'car-demo', title: 'Car Demo', genre: 'Wheel test', players: [], ...info }, { time: 0 });
  assert.equal(page.depth(), 0);
  // The lines of the description are the only text of 19 to 21 points.
  return { all: page.written, codes: page.pictures, lines: page.written.filter(line => line.size >= 19 && line.size <= 21) };
}

test('Japanese has no spaces and still stays inside the card; no line starts with a comma or a full stop', () => {
  const description = '赤い岩の峡谷を飛行機で駆け抜け、縞模様のリングを通過しよう。傾けて操縦し、レバーで速度を調整。風船を割ると早くなる。';
  const { lines } = card({ description, language: 'ja' });
  assert.ok(lines.length === 2 || lines.length === 3, `${lines.length} lines`);
  for (const line of lines) { assert.ok(line.width <= 692, `${line.width} px`); assert.doesNotMatch(line.text, /^[、。]/u); }
  assert.equal(lines.map(line => line.text).join(''), description);
});

test('A description that is too long ends with a whole sentence', () => {
  const sentences = ['Wähle ein Wort und zeichne es auf deinem Telefon, während alle anderen auf ihren Geräten raten.', 'Mit ablaufender Zeit erscheinen Buchstaben, und wer zuerst richtig rät, bekommt die meisten Punkte.', 'Allein spielst du gegen einen Roboter, der selbst zeichnet und rät.'];
  const { lines } = card({ description: sentences.join(' '), language: 'de' });
  assert.ok(lines.length <= 3);
  assert.equal(lines.map(line => line.text).join(' '), sentences.slice(0, 2).join(' '));
});

test('Capitals and reading direction follow the language', () => {
  const capitals = (language, genre) => card({ description: 'A.', language, genre }).all.find(line => line.size === 17).text;
  assert.equal(capitals('tr', 'Direksiyon testi'), 'DİREKSİYON TESTİ');
  assert.equal(capitals(undefined, 'Wheel test'), 'WHEEL TEST');
  const arabic = card({ description: 'اختبار.', language: 'ar' }), english = card({ description: 'Test.', language: 'en' });
  assert.deepEqual([arabic.lines[0].align, arabic.lines[0].direction, arabic.lines[0].x], ['right', 'rtl', 1216]);
  assert.deepEqual([english.lines[0].align, english.lines[0].direction, english.lines[0].x], ['left', 'ltr', 64]);
});

test('One very long sentence is cut with three dots after three lines', () => {
  const { all } = card({ description: Array(80).fill('steering').join(' ') + '.', language: 'en' });
  const lines = all.filter(line => line.size <= 18 && line.size >= 15 && line.x === 64 && line.size !== 17 || /^steering/.test(line.text));
  assert.equal(lines.length, 3, lines.map(line => line.text).join(' | '));
  for (const line of lines) assert.ok(line.width <= 692, `${line.width} px`);
  assert.match(lines.at(-1).text, /…$|\.\.\.$/u);
});

test('A long title stays beside the panel: smaller first, then in two lines', () => {
  for (const [title, language] of [['Rennen durch die roten Schluchten der Wüste', 'de'], ['赤い岩の峡谷を飛行機で駆け抜ける大冒険レース', 'ja'], ['Donaudampfschifffahrtsgesellschaftskapitänsrennen', 'de'], ['Car Demo', 'en']]) {
    const { all } = card({ title, language, description: 'Kurz.' });
    // Large letters are written more than once, for their edge.
    const lines = [...new Map(all.filter(line => line.size >= 27.5 && Math.abs(line.x - 64) < 8).map(line => [line.text, line])).values()];
    assert.ok(lines.length >= 1 && lines.length <= 2, `${title}: ${lines.length} lines`);
    for (const line of lines) assert.ok(line.width <= 692, `${title}: ${line.width} px`);
    const words = lines.map(line => line.text).join('').replaceAll(' ', '');
    if (!/…|\.\.\./u.test(words)) assert.equal(words, title.replaceAll(' ', ''));
  }
});

test('The way in stays on the screen until every seat is taken', () => {
  const qr = { width: 132, height: 132 }, people = n => Array.from({ length: n }, (_, i) => ({ id: String(i), name: `P${i + 1}`, color: '#ff0000' }));
  const at = (n, more = {}) => {
    const { all, codes } = card({ description: 'Kurz.', language: 'en', minPlayers: 2, maxPlayers: 4, room: 'ABC123', qr, players: people(n), ...more });
    return { code: all.filter(line => line.text.includes('ABC123')).map(line => line.text), place: codes.map(c => c.y > 360 ? 'panel' : 'corner'), says: all.map(line => line.text) };
  };
  // Nobody, then one of two: the large code. From two on the round can start: the corner. Four of four: nothing.
  assert.deepEqual([0, 1, 2, 3, 4].map(n => at(n).place), [['panel'], ['panel'], ['corner'], ['corner'], []]);
  assert.deepEqual([0, 1, 2, 3, 4].map(n => at(n).code), [['Code ABC123'], ['Code ABC123'], ['ABC123'], ['ABC123'], []]);
  assert.ok(at(1).says.includes('ONE MORE PLAYER') && at(1).says.includes("with your phone's camera"), 'it says how to join');
  // A game that knows only the words of its code shows those in the same places, and one without a limit keeps them.
  assert.deepEqual([1, 2, 4].map(n => at(n, { qr: null }).code), [['Code ABC123'], ['Code ABC123'], []]);
  assert.deepEqual([2, 9].map(n => at(n, { maxPlayers: undefined }).place), [['corner'], ['corner']]);
  // Without a code there is nothing to show.
  assert.deepEqual([1, 2].map(n => at(n, { qr: null, room: null }).code), [[], []]);
});
