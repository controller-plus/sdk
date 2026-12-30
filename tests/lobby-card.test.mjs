// The title card over a waiting game: every script breaks its lines inside the card, a long description ends
// with a whole sentence, and the capitals and the reading direction follow the language.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderLobbyCard } from '../examples/games/render.mjs';

/** Paper that notes what is written, where and how. A letter is half as wide as it is high, a Japanese one as wide. */
function paper() {
  const written = [], stack = [], state = { font: '21px x', textAlign: 'left', direction: 'inherit' };
  const size = () => Number(/([\d.]+)px/.exec(state.font)[1]), gradient = { addColorStop() {} };
  const width = text => [...text].reduce((sum, letter) => sum + (letter.codePointAt(0) > 0x2e80 ? 1 : 0.5), 0) * size();
  const parts = {
    canvas: { width: 1280, height: 720 }, save: () => stack.push({ ...state }), restore: () => Object.assign(state, stack.pop()),
    measureText: text => ({ width: width(text) }), createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText: (text, x, y) => written.push({ text, x, y, size: size(), width: width(text), align: state.textAlign, direction: state.direction }),
  };
  const ctx = new Proxy({}, { get: (_, key) => parts[key] ?? state[key] ?? (() => {}), set: (_, key, value) => { state[key] = value; return true; } });
  return { ctx, written, depth: () => stack.length };
}
function card(info) {
  const page = paper();
  renderLobbyCard(page.ctx, { gameId: 'car-demo', title: 'Car Demo', genre: 'Wheel test', players: [], ...info }, { time: 0 });
  assert.equal(page.depth(), 0);
  // The lines of the description are the only text of 19 to 21 points.
  return { all: page.written, lines: page.written.filter(line => line.size >= 19 && line.size <= 21) };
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
