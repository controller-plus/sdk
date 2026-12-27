import {createScene} from './scene.mjs';
import {NEUTRAL, fromGamepad} from '../../src/controls.mjs';
import {browserGamepads} from '../../src/browser-gamepads.mjs';
const $ = id => document.getElementById(id);
const scene = createScene($('court'), {audio: true, maxDpr: 1.5});
scene.setMuted(true); scene.start();
let lastRevision = '', busy = false, stopped = false, state = null;
const held = new Set();
const post = async (url, data) => {
  const response = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
  const result = await response.json(); if (!response.ok) throw new Error(result.error); return result;
};
async function start() {
  try {await post('/tennis/start', {mode: $('mode').value, difficulty: $('difficulty').value, keyboard: $('keyboard').checked}); $('message').textContent = ''; $('court').focus({preventScroll: true});}
  catch (error) {$('message').textContent = error.message;}
}
$('controls').onsubmit = e => {e.preventDefault(); start();};
$('sound').onclick = () => {scene.enableAudio(); scene.setMuted(!scene.muted); $('sound').textContent = scene.muted ? 'Sound off' : 'Sound on'; $('sound').setAttribute('aria-pressed', String(!scene.muted));};
async function poll() {
  if (busy || stopped) return;
  busy = true;
  try {
    const response = await fetch('/tennis/frame', {cache: 'no-store'}), frame = await response.json();
    if (!response.ok) throw new Error(frame.error);
    $('join').href = frame.joinURL;
    state = frame.game;
    if (frame.game) {
      const key = `${frame.game.time}/${frame.game.countdown}/${frame.game.effectId}`;
      if (key !== lastRevision) {scene.push(frame.game); lastRevision = key;}
      $('start').textContent = frame.game.phase === 'end' ? 'Play again' : 'Restart';
    } else {scene.push(null); scene.setLobby({gameId: 'rally-court', players: frame.players});}
  } catch (error) {$('message').textContent = error.message;}
  finally {busy = false; if (state?.phase === 'play') updateInput().catch(() => {});}
}
const timer = setInterval(poll, 50); poll();
let inputBusy = false, queued = false, inputKey = '', inputSentAt = 0;
async function updateInput() {
  queued = true; if (inputBusy) return; inputBusy = true;
  try {
    while (queued) {
      queued = false; const input = NEUTRAL();
      input.axes[0] = Number(held.has('ArrowRight') || held.has('KeyD')) - Number(held.has('ArrowLeft') || held.has('KeyA'));
      input.axes[1] = Number(held.has('ArrowDown') || held.has('KeyS')) - Number(held.has('ArrowUp') || held.has('KeyW'));
      input.buttons[0] = Number(held.has('Space')); input.buttons[1] = Number(held.has('ShiftLeft') || held.has('ShiftRight'));
      const pad = $('keyboard').checked && [...browserGamepads()].find(p => p?.connected);
      if (pad) {
        const next = fromGamepad(pad);
        input.axes = input.axes.map((v, i) => Math.abs(next.axes[i]) > Math.abs(v) ? next.axes[i] : v);
        input.buttons = input.buttons.map((v, i) => Math.max(v, next.buttons[i]));
      }
      const key = JSON.stringify(input), active = input.buttons.some(Boolean) || input.axes.some(Boolean);
      if (key === inputKey && (!active || performance.now() - inputSentAt < 200)) continue;
      inputKey = key; inputSentAt = performance.now();
      await post('/tennis/keyboard', input);
    }
  } finally {inputBusy = false;}
}
const keys = ['Space', 'ShiftLeft', 'ShiftRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
addEventListener('keydown', e => {
  if (e.target.matches('input,select,button')) return;
  if (e.code === 'Enter' && !e.repeat && (!state || state.phase === 'end')) {e.preventDefault(); start(); return;}
  if (!keys.includes(e.code) || !$('keyboard').checked) return;
  e.preventDefault(); if (!held.has(e.code)) {held.add(e.code); updateInput().catch(error => {$('message').textContent = error.message;});}
});
addEventListener('keyup', e => {if (held.delete(e.code)) updateInput().catch(() => {});});
addEventListener('blur', () => {held.clear(); updateInput().catch(() => {});});
addEventListener('pagehide', () => {stopped = true; clearInterval(timer); scene.destroy();});
// Read-only diagnostics for the local example. Controller test hooks remain SDK-owned.
globalThis.rallyCourt = Object.freeze({scene, get state() {return state;}, refresh: poll});
