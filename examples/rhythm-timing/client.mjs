import { audioTimeForHost } from './judge.mjs';

const button = document.querySelector('button'), output = document.querySelector('output');
let audio, generation = -1, mapping, offsetMs = 0;
const sounds = new Set();
function stopSounds() { for (const sound of sounds) { try { sound.stop(); } catch {} } sounds.clear(); }
async function clockOffset() {
  let best = { rtt: Infinity, offset: 0 };
  for (let i = 0; i < 5; i++) {
    const before = performance.now(), sample = await (await fetch('/clock', { cache: 'no-store' })).json(), after = performance.now();
    if (after - before < best.rtt) best = { rtt: after - before, offset: sample.time - (before + after) / 2 };
  }
  return best.offset;
}
function schedule(beats) {
  stopSounds();
  // Capture the two local clocks together. The HTTP estimate maps host milliseconds into
  // browser milliseconds; this anchor maps browser milliseconds into Web Audio seconds.
  mapping = { offsetMs, performanceMs: performance.now(), audioSeconds: audio.currentTime };
  for (const beat of beats) {
    const at = audioTimeForHost(beat, mapping);
    if (at < audio.currentTime) continue;
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.frequency.value = 880; gain.gain.setValueAtTime(.15, at); gain.gain.exponentialRampToValueAtTime(.001, at + .06);
    oscillator.connect(gain); gain.connect(audio.destination); sounds.add(oscillator);
    oscillator.onended = () => { sounds.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(at); oscillator.stop(at + .07);
  }
}
button.onclick = async () => {
  button.disabled = true;
  try {
    audio ??= new AudioContext(); await audio.resume(); offsetMs = await clockOffset();
    const correction = Number(document.querySelector('input').value);
    const state = await (await fetch('/start?correction=' + correction, { method: 'POST' })).json();
    generation = state.generation; schedule(state.beats);
  } catch (error) { output.textContent = error.message; }
  finally { button.disabled = false; }
};
async function update() {
  try {
    const state = await (await fetch('/state', { cache: 'no-store' })).json();
    if (audio && state.generation !== generation) { generation = state.generation; schedule(state.beats); }
    output.textContent = state.players.map(p => `${p.name}: ${p.score} points · combo ${p.combo}\n${p.results.filter(Boolean).join(' · ')}`).join('\n\n') || 'Scan the QR to join.';
  } catch (error) { output.textContent = error.message; }
  setTimeout(update, 100);
}
update();
addEventListener('pagehide', () => { stopSounds(); audio?.close(); });
