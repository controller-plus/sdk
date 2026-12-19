// Plane Demo's TV sound, made on the fly with Web Audio (no sound files): a propeller engine
// that follows the throttle, wind that rises with speed, and short sounds for rings (higher
// with every ring in a streak), stunts, a miss, boost, fireworks and bumps.
// Nothing is created until the host's sound service is enabled (browsers need a user gesture),
// and the host's mute is followed. A stopped render loop falls silent within a quarter second.
export function createPlaneSound({sound = null, contextFactory} = {}) {
  let ac = null, master, noise, engine = [], engineFilter, engineGain, chop, chopDepth, wind, windFilter, windGain;
  let previous = null, closed = false, timeout = null;
  const voices = new Set(), seenBursts = new Set();
  const events = {ring: 0, loop: 0, roll: 0, miss: 0, flare: 0, burst: 0, impact: 0, boost: 0};
  let values = {enabled: false, muted: true, engineHz: 0, engine: 0, wind: 0};
  const set = (param, value, time = .05) => param.setTargetAtTime(value, ac.currentTime, time);
  function init() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!contextFactory && !AC) return false;
    ac = contextFactory ? contextFactory() : new AC({latencyHint: 'interactive'});
    master = ac.createGain(); master.gain.value = 0;
    const limiter = ac.createDynamicsCompressor(); limiter.threshold.value = -16; limiter.ratio.value = 5;
    master.connect(limiter); limiter.connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const data = noise.getChannelData(0); let seed = 1;
    for (let i = 0; i < data.length; i++) {seed = (seed * 16807) % 2147483647; data[i] = seed / 1073741823.5 - 1;}
    engineFilter = ac.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.Q.value = 2;
    engineGain = ac.createGain(); engineGain.gain.value = 0;
    for (const detune of [0, 7]) {const o = ac.createOscillator(); o.type = 'sawtooth'; o.detune.value = detune; o.connect(engineFilter); o.start(); engine.push(o);}
    engineFilter.connect(engineGain); engineGain.connect(master);
    // The propeller's beat: the engine's level wobbles at the blade rate.
    chop = ac.createOscillator(); chop.type = 'sine'; chopDepth = ac.createGain(); chopDepth.gain.value = 0;
    chop.connect(chopDepth); chopDepth.connect(engineGain.gain); chop.start();
    wind = ac.createBufferSource(); wind.buffer = noise; wind.loop = true;
    windFilter = ac.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.Q.value = .7;
    windGain = ac.createGain(); windGain.gain.value = 0;
    wind.connect(windFilter); windFilter.connect(windGain); windGain.connect(master); wind.start();
    return true;
  }
  function voice(node, gain, stopAt) {
    voices.add(node);
    node.onended = () => {node.disconnect(); gain.disconnect(); voices.delete(node);};
    node.stop(stopAt);
  }
  function tone(frequency, at, duration, level = .12, type = 'triangle', slideTo = null) {
    if (voices.size > 24) return;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(frequency, at);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + duration);
    g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(level, at + .008); g.gain.exponentialRampToValueAtTime(.0001, at + duration);
    o.connect(g); g.connect(master); o.start(at); voice(o, g, at + duration + .03);
  }
  function hiss(at, duration, level, type, from, to = from) {
    if (voices.size > 24) return;
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noise; src.playbackRate.value = .8 + Math.random() * .4;
    f.type = type; f.frequency.setValueAtTime(from, at); if (to !== from) f.frequency.exponentialRampToValueAtTime(to, at + duration);
    g.gain.setValueAtTime(.0001, at); g.gain.exponentialRampToValueAtTime(level, at + .01); g.gain.exponentialRampToValueAtTime(.0001, at + duration);
    src.connect(f); f.connect(g); g.connect(master); src.start(at, Math.random()); voice(src, g, at + duration + .03);
    src.onended = () => {src.disconnect(); f.disconnect(); g.disconnect(); voices.delete(src);};
  }
  function play(name, p) {
    events[name]++;
    if (!ac || values.muted) return;
    const at = ac.currentTime + .005;
    if (name === 'ring') {
      const step = Math.min(10, Math.max(0, (p.rings?.streak || 1) - 1)), base = 784 * 2 ** (step / 12);
      tone(base, at, .22, .13); tone(base * 1.5, at + .07, .3, .11); hiss(at, .35, .05, 'highpass', 3000);
    } else if (name === 'loop' || name === 'roll') {
      const base = name === 'loop' ? 523.25 : 587.33;
      [1, 1.26, 1.5, 2].forEach((k, i) => tone(base * k, at + i * .07, .28, .1));
    } else if (name === 'miss') {tone(392, at, .22, .07, 'sine'); tone(311, at + .12, .3, .06, 'sine');}
    else if (name === 'flare') {hiss(at, .28, .2, 'lowpass', 900); tone(620, at, .55, .035, 'sine', 1500);}
    else if (name === 'burst') {hiss(at, .5, .16, 'highpass', 1800, 4000); hiss(at, .18, .14, 'lowpass', 500);}
    else if (name === 'impact') hiss(at, .3, .25 + Math.min(.2, (p.impact?.strength || 0) * .2), 'lowpass', 320);
    else if (name === 'boost') hiss(at, .6, .12, 'bandpass', 300, 2200);
  }
  function update(s, {reduced = false} = {}) {
    if (closed || !s?.vehicle) return;
    const p = s.vehicle, enabled = !!sound?.enabled, muted = !enabled || !!sound?.muted || s.paused || !p.connected;
    values = {...values, enabled, muted};
    if (enabled && !ac) init();
    if (ac) {
      const power = p.boosting ? 1.15 : (p.throttle ?? 0), speed = p.speed || 0;
      values.engineHz = 62 + power * 58 + speed * .35;
      values.engine = .05 + power * .05;
      values.wind = Math.min(.16, Math.max(0, (speed - 30) / 55) ** 2 * .16 + (p.ringBoost > 0 ? .03 : 0));
      set(master.gain, muted ? 0 : .55, .02);
      for (const o of engine) set(o.frequency, values.engineHz);
      set(engineFilter.frequency, 380 + power * 1500); set(engineGain.gain, values.engine);
      set(chop.frequency, values.engineHz / 2.2); set(chopDepth.gain, reduced ? 0 : values.engine * .55);
      set(windFilter.frequency, 450 + speed * 14); set(windGain.gain, values.wind);
      clearTimeout(timeout);
      timeout = setTimeout(() => {if (ac && ac.state !== 'closed') set(master.gain, 0, .03);}, 250);
    }
    const current = {event: p.eventId || 0, flare: p.flareId || 0, impact: p.impact?.id || 0, boost: !!p.boosting};
    if (previous && previous.game === s.id) {
      if (current.event > previous.event && p.event) play(p.event.kind, p);
      if (current.flare > previous.flare) play('flare', p);
      if (current.impact > previous.impact) play('impact', p);
      if (current.boost && !previous.boost) play('boost', p);
    }
    for (const f of p.flares || []) if (f.burst && !seenBursts.has(f.id)) {
      seenBursts.add(f.id);
      if (previous) play('burst', p);
      if (seenBursts.size > 32) seenBursts.delete(seenBursts.values().next().value);
    }
    previous = {...current, game: s.id};
  }
  return {update, stats: () => ({...values, events: {...events}, voices: voices.size}), dispose() {
    if (closed) return; closed = true; clearTimeout(timeout);
    for (const node of [...engine, chop, wind, ...voices]) {try {node?.stop(); node?.disconnect();} catch {}}
    voices.clear(); master?.disconnect(); ac?.close?.().catch?.(() => {}); ac = null;
  }};
}
