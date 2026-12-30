/*
 * Controller+ host-screen scene: smooth motion, game feel and sound on top of render.mjs.
 *
 *   const scene = createScene(canvas, { audio: true });
 *   session.on("state", (frame) => scene.push(frame.game)); // every server state frame
 *   scene.setLobby({ gameId, title, genre, description, players, room, minPlayers });
 *                                                            // the game plays itself behind this title, silently,
 *                                                            // until the first push; scene.push(null) goes back to it
 *   scene.start();                                           // own requestAnimationFrame loop
 *   button.onclick = () => scene.enableAudio();              // browsers need a user gesture
 *   scene.setMuted(true);                                    // master mute
 *
 * Motion: the server simulates at 60 Hz and sends the shared screen about 20 snapshots a
 * second. Each snapshot is placed on the server's own simulation clock (game time plus the
 * elapsed countdown), and the scene renders slightly behind the newest snapshot, lerping
 * entities matched by id. The delay adapts to the measured snapshot spacing and arrival
 * jitter; teleports and respawns snap instead of sliding.
 *
 * Juice: differences between consecutive snapshots become particles, screen shake, flashes,
 * banners and synthesized WebAudio sound effects (no audio files). The scene touches no
 * browser globals until start()/enableAudio() are called, so it imports cleanly anywhere.
 */
import {
  renderGame,
  renderLobbyCard,
  SCREEN_W,
  FONTS,
  drawText,
  bigText,
  glowSprite,
  roundRect,
  rgba,
  clamp,
  lerp,
  ease,
  seatPosition,
  drawOrbitBurst,
} from "./render.mjs";
import {GAMES} from './index.mjs';
import {drawMenu, menuFoot, menuOnPhone} from './pause-menu.mjs';
import {raceMenu} from './racer.mjs';
import {canAttract, createAttract} from './attract.mjs';

const TAU = Math.PI * 2;
// A 3D renderer owns a private WebGL canvas, composited into the host's 2D canvas.
// Switching back to a canvas game keeps its original context and host API.
const RENDERERS = new Map([['tennis-3d', () => import('./tennis-scene.mjs')], ['racket-3d', () => import('./racket-scene.mjs')], ['gamepad-3d', () => import('./gamepad-scene.mjs')], ['shooter-3d', () => import('./shooter-scene.mjs')],
  // Run and Gun Demo is the same range seen from further back, with its character.
  ['run-and-gun-3d', () => import('./town-scene.mjs')]]);
export function registerSceneRenderer(id, load) {
  if (typeof id !== 'string' || typeof load !== 'function') throw new TypeError('A renderer needs an id and a module loader.');
  RENDERERS.set(id, load);
}
const MAX_PARTICLES = 600;
const MAX_SKIDS = 1800;

const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const lerpAngle = (a, b, t) => a + angleDiff(b, a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[(Math.random() * list.length) | 0];

/** Server simulation time of a snapshot: game time plus the countdown that has elapsed.
 *  Monotonic within a round for every example game. */
function simClock(s) {
  return (Number(s.time) || 0) + (3 - (Number.isFinite(s.countdown) ? s.countdown : 3));
}

// =======================================================================================
// Interpolation.

function lerpEntity(a, b, t, keys, snapDistance, angleKeys = []) {
  const out = { ...a };
  if (Math.hypot(b.x - a.x, b.y - a.y) > snapDistance) return out;
  for (const k of keys) if (typeof a[k] === "number" && typeof b[k] === "number") out[k] = lerp(a[k], b[k], t);
  for (const k of angleKeys) if (typeof a[k] === "number" && typeof b[k] === "number") out[k] = lerpAngle(a[k], b[k], t);
  return out;
}

/** Interpolated copy of snapshot A toward B at fraction t (discrete fields come from A). */
function blend(A, B, t, dS, renderS, aS, bS, live = B) {
  // A motion game is drawn from the newest state: its renderer moves the racket and ball (or
  // the crosshair and the cans) on from there itself, every frame. Holding it back between two
  // snapshots made it stutter.
  if ((A.id === 'racket-demo' || A.id === 'shooter-demo' || A.id === 'run-and-gun-demo') && live?.id === A.id) return { ...live };
  const v = { ...A };
  if ((A.id === 'plane-demo' || A.id === 'car-demo') && B.id === A.id && A.vehicle?.id === B.vehicle?.id) {
    v.vehicle = lerpEntity(A.vehicle, B.vehicle, t,
      ['x', 'y', 'z', 'speed', 'throttle', 'gas', 'brake', 'steer', 'suspension', 'dust', 'rpm', 'aileron', 'elevator', 'rudder', 'flare'],
      100, ['yaw', 'roll', 'pitch', 'propeller', 'wheelSpin']);
  }
  if (A.actors && B.actors) {
    const byId = new Map(B.actors.map(p => [p.id, p]));
    const liveById = new Map(live.actors.map(p => [p.id, p]));
    v.actors = A.actors.map(p => {
      const n = byId.get(p.id), current = liveById.get(p.id) || p;
      const smooth = n && Math.hypot(n.x - p.x, n.z - p.z) < 2 ? lerpEntity(p, n, t, ['x', 'y', 'z', 'spin', 'squish', 'wave', 'moving'], 2, ['heading', 'aim']) : {...p};
      // Interpolate the character, but never delay the controller test's raw indicators.
      return {...smooth, input: current.input, tested: current.tested, score: current.score, connected: current.connected, retired: current.retired, paused: current.paused};
    });
  }
  // A game may draw its own in-between state (Rally Court: exact ball bounces and a turning
  // racket; Gamepad Demo: a rolling beach ball that snaps on a goal's reset).
  if (B.id === A.id && GAMES[A.id]?.interpolate) GAMES[A.id].interpolate(v, A, B, t, renderS - aS);
  // Clocks and meters, unless they jumped (phase changes reset timers).
  for (const k of ["time", "countdown", "timer", "sync"]) {
    if (typeof A[k] === "number" && typeof B[k] === "number" && Math.abs(B[k] - A[k]) <= dS * 2.5 + 0.05) v[k] = lerp(A[k], B[k], t);
  }
  if (typeof A.ink === "number" && typeof B.ink === "number" && B.ink <= A.ink && A.ink - B.ink < 120) v.ink = lerp(A.ink, B.ink, t);
  if (A.cars && B.cars) {
    const byId = new Map(B.cars.map((c) => [c.id, c]));
    v.cars = A.cars.map((c) => {
      const n = byId.get(c.id);
      return n ? lerpEntity(c, n, t, ["x", "y", "speed", "boost"], 90, ["angle"]) : { ...c };
    });
  }
  if (A.ships && B.ships) {
    const byId = new Map(B.ships.map((p) => [p.id, p]));
    v.ships = A.ships.map((p) => {
      const n = byId.get(p.id);
      if (!n || n.hp <= 0 || p.hp <= 0 || n.respawn > 0 || p.respawn > 0) return { ...p };
      return lerpEntity(p, n, t, ["x", "y"], 80, ["aim"]);
    });
  }
  if (A.enemies && B.enemies) {
    const byId = new Map(B.enemies.map((e) => [e.id, e]));
    v.enemies = A.enemies.map((e) => {
      const n = byId.get(e.id);
      return n ? lerpEntity(e, n, t, ["x", "y"], 80) : e;
    });
  }
  if (A.pilots && B.pilots) {
    const byId = new Map(B.pilots.map((p) => [p.id, p]));
    v.pilots = A.pilots.map((p) => {
      const n = byId.get(p.id);
      if (!n || Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) > 400) return { ...p };
      const out = { ...p };
      for (const k of ["x", "y", "z", "speed", "throttle"]) if (typeof p[k] === "number" && typeof n[k] === "number") out[k] = lerp(p[k], n[k], t);
      for (const k of ["yaw", "pitch", "roll"]) if (typeof p[k] === "number" && typeof n[k] === "number") out[k] = lerpAngle(p[k], n[k], t);
      return out;
    });
  }
  if (A.drones && B.drones) {
    const byId = new Map(B.drones.map((d) => [d.id, d]));
    v.drones = A.drones.map((d) => { const n = byId.get(d.id); return n && n.alive === d.alive ? { ...d, y: lerp(d.y, n.y, t) } : d; });
  }
  if (A.shots && B.shots) {
    // Shots fly straight, so they are placed exactly at render time.
    const dt = renderS - aS;
    v.shots = A.shots.filter((b) => b.life - dt > 0).map((b) => ({ ...b, x: b.x + b.vx * dt, y: b.y + b.vy * dt, z: b.z + b.vz * dt }));
  }
  if (A.bolts && B.bolts) {
    // Orbit Crew's enemy shots fly straight between snapshots too.
    const dt = renderS - aS;
    v.bolts = A.bolts.filter((b) => b.life - dt > 0).map((b) => ({ ...b, x: b.x + b.vx * dt, y: b.y + b.vy * dt }));
  }
  if (A.bullets && B.bullets) {
    // Bullets fly straight, so they can be placed exactly at render time.
    const inA = new Set(A.bullets.map((b) => b.id));
    const out = [];
    for (const b of A.bullets) {
      const dt = renderS - aS;
      if (b.life - dt > 0) out.push({ ...b, x: b.x + b.vx * dt, y: b.y + b.vy * dt });
    }
    for (const b of B.bullets) {
      if (inA.has(b.id)) continue;
      const back = bS - renderS, age = 1.5 - b.life;
      if (age >= back) out.push({ ...b, x: b.x - b.vx * back, y: b.y - b.vy * back });
    }
    v.bullets = out;
  }
  return v;
}

// =======================================================================================
// Particles. Positions are in the coordinates of the layer they are drawn in: game-world
// units for "ground"/"air", the 1280x720 screen for "top".

const KIND = { PUFF: 0, GLOW: 1, SPARK: 2, CHUNK: 3, RING: 4, CONFETTI: 5, TEXT: 6 };

class Particles {
  constructor() {
    this.items = [];
  }
  clear() {
    this.items.length = 0;
  }
  add(p) {
    if (this.items.length >= MAX_PARTICLES) return null;
    const q = {
      kind: KIND.PUFF,
      layer: "air",
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 1,
      size: 4,
      size1: null,
      color: "#ffffff",
      alpha: 1,
      drag: 0,
      grav: 0,
      rot: 0,
      spin: 0,
      ...p,
    };
    q.max = q.life;
    if (q.size1 === null) q.size1 = q.size;
    this.items.push(q);
    return q;
  }
  update(dt) {
    const items = this.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.life -= dt;
      if (p.life <= 0) {
        items[i] = items[items.length - 1];
        items.pop();
        continue;
      }
      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      p.vy += p.grav * dt;
      if (p.kind === KIND.CONFETTI) p.vx += Math.sin(p.life * 6 + p.spin) * 40 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
    }
  }
  draw(ctx, layer) {
    const items = this.items;
    // Normal-blended kinds first, then additive light on top.
    for (const p of items) {
      if (p.layer !== layer) continue;
      const k = 1 - p.life / p.max; // 0 → 1 over the particle's life
      if (p.kind === KIND.PUFF) {
        ctx.globalAlpha = p.alpha * (1 - k) * (1 - k * 0.3);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, lerp(p.size, p.size1, ease.out(k)), 0, TAU);
        ctx.fill();
      } else if (p.kind === KIND.CHUNK || p.kind === KIND.CONFETTI) {
        ctx.globalAlpha = p.alpha * Math.min(1, (p.life / p.max) * 3);
        ctx.fillStyle = p.color;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        if (p.kind === KIND.CONFETTI) ctx.scale(1, Math.abs(Math.sin(p.rot * 1.7)) * 0.8 + 0.2);
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
        ctx.restore();
      } else if (p.kind === KIND.RING) {
        ctx.globalAlpha = p.alpha * (1 - k);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = lerp(p.width ?? 4, 1, k);
        ctx.beginPath();
        ctx.arc(p.x, p.y, lerp(p.size, p.size1, ease.out(k)), 0, TAU);
        ctx.stroke();
      } else if (p.kind === KIND.TEXT) {
        ctx.globalAlpha = 1;
        drawText(ctx, p.text, p.x, p.y, {
          size: p.size,
          weight: 900,
          color: p.color,
          align: "center",
          family: FONTS.display,
          alpha: p.alpha * Math.min(1, (p.life / p.max) * 2.5),
          stroke: "rgba(0,0,0,0.7)",
          strokeWidth: p.size * 0.16,
        });
      }
    }
    ctx.globalCompositeOperation = "lighter";
    for (const p of items) {
      if (p.layer !== layer) continue;
      const k = 1 - p.life / p.max;
      if (p.kind === KIND.GLOW) {
        const r = lerp(p.size, p.size1, k);
        const sprite = glowSprite(p.color, ctx);
        ctx.globalAlpha = p.alpha * (1 - k);
        if (sprite) ctx.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.kind === KIND.SPARK) {
        ctx.globalAlpha = p.alpha * (1 - k);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
}

// =======================================================================================
// Sound: small WebAudio synthesizer. Nothing is created until enable() runs from a gesture.

const SONGS = {
  // Sixteen-step patterns. bass/lead are semitones above root (null = rest).
  "bumper-circuit": { bpm: 138, root: 110, bass: [0, null, 0, 12, null, 0, 7, null, 5, null, 5, 17, null, 4, 2, null], lead: [12, null, null, 16, null, 19, null, null, 17, null, 16, null, 14, null, null, null], hat: 0b1010101010101010, kick: 0b1000100010001000 },
  "orbit-crew": { bpm: 120, root: 55, bass: [0, 0, 12, 0, 0, 0, 12, 0, 8, 8, 20, 8, 10, 10, 22, 10], lead: [24, 27, 31, 27, 24, 27, 31, 34, 20, 24, 27, 24, 22, 26, 29, 26], hat: 0b0010001000100010, kick: 0b1000100010001000 },
  "midnight-table": { bpm: 66, root: 73.42, bass: [0, null, null, null, null, null, null, null, 8, null, null, null, 7, null, null, null], lead: [null, null, 15, null, null, 12, null, null, null, null, 13, null, null, 11, null, null], hat: 0, kick: 0b1000000010000000 },
  "ink-heist": { bpm: 104, root: 82.41, bass: [0, null, 4, null, 7, null, 9, null, 10, null, 9, null, 7, null, 4, null], lead: [null, 16, null, null, 19, null, null, 21, null, null, 19, null, 16, null, null, null], hat: 0b0101010101010101, kick: 0b1000000010000000 },
  "sky-slalom": { bpm: 124, root: 82.41, bass: [0, null, 0, 12, 0, null, 0, 10, 5, null, 5, 17, 3, null, 3, 15], lead: [null, 19, null, 24, null, 22, 19, null, null, 17, null, 22, null, 19, null, null], hat: 0b0110011001100110, kick: 0b1000100010001000 },
  "signal-vault": { bpm: 112, root: 61.74, bass: [0, null, 0, 1, null, 0, null, 3, 0, null, 0, 1, null, 6, 5, null], lead: [null, null, 12, null, null, 15, null, 14, null, null, 12, null, 11, null, null, null], hat: 0b0010001000100010, kick: 0b1000001010000010 },
};

/** The scene's synthesizer: play(name) for the effects listed in SOUNDS, a mute switch and
 *  an optional music loop. Exported for custom hosts and tests. */
export function createSound() {
  let ac = null, master = null, sfx = null, musicBus = null, noise = null;
  let muted = false, music = false, musicGame = null, musicTimer = null, nextStep = 0, step = 0;
  const VOLUME = 0.4;
  const last = new Map();

  function enable() {
    if (!ac) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return false;
      ac = new AC({ latencyHint: "interactive" });
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 10;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      master = ac.createGain();
      master.gain.value = muted ? 0 : VOLUME;
      master.connect(comp);
      comp.connect(ac.destination);
      sfx = ac.createGain();
      sfx.connect(master);
      musicBus = ac.createGain();
      musicBus.gain.value = 0.32;
      musicBus.connect(master);
      noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ac.state !== "running") ac.resume().catch(() => {});
    if (music) startMusic();
    return true;
  }
  const ready = () => ac && ac.state === "running" && !muted;
  const names = () => Object.keys(SOUNDS);

  function envelope(g, at, attack, peak, decay) {
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  }
  function tone({ type = "sine", f0, f1 = f0, t = 0, a = 0.005, d = 0.2, gain = 0.2, lp = 0, bus = sfx }) {
    const at = ac.currentTime + t;
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), at + a + d);
    const g = ac.createGain();
    envelope(g, at, a, gain, d);
    let node = o;
    if (lp) {
      const f = ac.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = lp;
      o.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(bus);
    o.start(at);
    o.stop(at + a + d + 0.05);
  }
  function hiss({ t = 0, a = 0.005, d = 0.2, gain = 0.2, type = "bandpass", f0 = 1000, f1 = f0, q = 1, bus = sfx }) {
    const at = ac.currentTime + t;
    const src = ac.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ac.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + a + d);
    const g = ac.createGain();
    envelope(g, at, a, gain, d);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(at, Math.random() * 0.5);
    src.stop(at + a + d + 0.05);
  }
  function bell(f, t, gain, bus = sfx) {
    [1, 2.76, 5.4].forEach((m, i) => tone({ type: "sine", f0: f * m, a: 0.002, d: [1.1, 0.45, 0.22][i], gain: gain * [1, 0.35, 0.15][i], t, bus }));
  }
  const chord = (notes, opts) => notes.forEach((f) => tone({ ...opts, f0: f }));

  const SOUNDS = {
    tennisHit: (power = .6) => {
      tone({type: 'triangle', f0: 420 + power * 270, f1: 160, a: .001, d: .085, gain: .14 + power * .12});
      hiss({type: 'bandpass', f0: 2600, a: .001, d: .045, gain: .12});
    },
    tennisBounce: () => tone({type: 'sine', f0: 240, f1: 105, a: .001, d: .09, gain: .2}),
    tennisCheer: () => {
      hiss({type: 'bandpass', f0: 900, f1: 1600, q: .5, a: .15, d: .9, gain: .1});
      [660, 790, 970, 1180].forEach((f, i) => tone({type: 'sine', f0: f, f1: f * 1.14, t: i * .07, a: .1, d: .5, gain: .012}));
    },
    beep: () => {
      tone({ type: "square", f0: 660, d: 0.13, gain: 0.11, lp: 2400 });
      tone({ type: "sine", f0: 1320, d: 0.1, gain: 0.05 });
    },
    go: () => {
      chord([523.25, 659.25, 783.99], { type: "square", d: 0.55, gain: 0.06, lp: 3000 });
      tone({ type: "sine", f0: 1046.5, f1: 1567.98, d: 0.4, gain: 0.09 });
    },
    boost: () => {
      hiss({ type: "bandpass", f0: 380, f1: 2600, q: 1.1, a: 0.02, d: 0.4, gain: 0.22 });
      tone({ type: "sawtooth", f0: 110, f1: 240, a: 0.01, d: 0.32, gain: 0.06, lp: 900 });
    },
    bump: () => {
      tone({ type: "sine", f0: 150, f1: 45, a: 0.002, d: 0.2, gain: 0.42 });
      hiss({ type: "lowpass", f0: 1200, f1: 300, a: 0.001, d: 0.07, gain: 0.22 });
    },
    zap: (k = 1) => tone({ type: "square", f0: 1500 * k, f1: 300 * k, a: 0.002, d: 0.085, gain: 0.06, lp: 3400 }),
    boom: (size = 1) => {
      hiss({ type: "lowpass", f0: 2400, f1: 90, a: 0.003, d: 0.42 * size, gain: 0.3 * size });
      tone({ type: "sine", f0: 96, f1: 32, a: 0.003, d: 0.32 * size, gain: 0.38 * size });
    },
    hit: () => {
      hiss({ type: "highpass", f0: 2200, a: 0.001, d: 0.035, gain: 0.1 });
      tone({ type: "triangle", f0: 560, f1: 280, d: 0.05, gain: 0.08 });
    },
    hurt: () => {
      tone({ type: "sawtooth", f0: 330, f1: 110, d: 0.24, gain: 0.1, lp: 1400 });
      hiss({ type: "lowpass", f0: 1300, d: 0.14, gain: 0.14 });
    },
    coreHit: () => {
      tone({ type: "square", f0: 220, f1: 170, d: 0.28, gain: 0.08, lp: 900 });
      SOUNDS.boom(0.85);
    },
    shield: () => {
      tone({ type: "sine", f0: 620, f1: 1240, a: 0.02, d: 0.2, gain: 0.045 });
      tone({ type: "sine", f0: 930, f1: 1860, a: 0.02, d: 0.2, gain: 0.025 });
    },
    respawn: () => tone({ type: "triangle", f0: 300, f1: 1200, a: 0.01, d: 0.4, gain: 0.08 }),
    wave: () => {
      hiss({ type: "bandpass", f0: 200, f1: 2800, q: 2, a: 0.3, d: 0.3, gain: 0.12 });
      [392, 523.25, 659.25].forEach((f, i) => tone({ type: "square", f0: f, d: 0.22, gain: 0.055, lp: 2500, t: 0.12 * i }));
    },
    alarm: () => {
      for (let i = 0; i < 6; i++) tone({ type: "square", f0: i % 2 ? 622 : 880, a: 0.01, d: 0.16, gain: 0.08, lp: 2200, t: i * 0.19 });
    },
    chime: () => [1046.5, 1318.5, 1568, 2093].forEach((f, i) => bell(f, i * 0.09, 0.08)),
    win: () => {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone({ type: "square", f0: f, d: 0.15, gain: 0.06, lp: 3200, t: i * 0.11 }));
      chord([523.25, 659.25, 783.99, 1046.5], { type: "triangle", a: 0.02, d: 1.1, gain: 0.06, t: 0.46 });
    },
    lose: () => [392, 349.23, 311.13, 261.63].forEach((f, i) => tone({ type: "sawtooth", f0: f, d: i === 3 ? 0.9 : 0.22, gain: 0.06, lp: 1100, t: i * 0.26 })),
    tick: () => tone({ type: "sine", f0: 1700, a: 0.001, d: 0.04, gain: 0.09 }),
    click: () => {
      hiss({ type: "bandpass", f0: 3200, q: 3, a: 0.001, d: 0.025, gain: 0.2 });
      tone({ type: "square", f0: 900, a: 0.001, d: 0.02, gain: 0.05, lp: 2000 });
    },
    whoosh: () => hiss({ type: "bandpass", f0: 300, f1: 1600, q: 1, a: 0.08, d: 0.28, gain: 0.16 }),
    gong: () => {
      [98, 196.5, 270, 381].forEach((f, i) => tone({ type: "sine", f0: f, a: 0.01, d: 2.4 - i * 0.4, gain: [0.2, 0.09, 0.06, 0.035][i] }));
      hiss({ type: "lowpass", f0: 500, a: 0.6, d: 1.5, gain: 0.04 });
    },
    bell: () => {
      bell(880, 0, 0.1);
      bell(1320, 0.18, 0.08);
    },
    drum: () => {
      tone({ type: "sine", f0: 120, f1: 50, a: 0.002, d: 0.3, gain: 0.38 });
      hiss({ type: "lowpass", f0: 600, a: 0.002, d: 0.1, gain: 0.1 });
    },
    ballot: () => {
      tone({ type: "sine", f0: 420, f1: 210, a: 0.002, d: 0.09, gain: 0.16 });
      hiss({ type: "highpass", f0: 3000, d: 0.035, gain: 0.035 });
    },
    doom: () => {
      tone({ type: "sawtooth", f0: 110, f1: 82, a: 0.05, d: 1.2, gain: 0.08, lp: 600 });
      tone({ type: "sawtooth", f0: 116.5, f1: 87, a: 0.05, d: 1.2, gain: 0.06, lp: 600 });
    },
    ding: () => {
      bell(1318.5, 0, 0.1);
      bell(1975.5, 0.08, 0.07);
    },
    stamp: () => {
      tone({ type: "sine", f0: 160, f1: 60, a: 0.002, d: 0.15, gain: 0.42 });
      hiss({ type: "lowpass", f0: 2500, f1: 400, a: 0.001, d: 0.09, gain: 0.22 });
    },
    swish: () => hiss({ type: "highpass", f0: 1200, f1: 4000, a: 0.03, d: 0.24, gain: 0.07 }),
    flip: () => hiss({ type: "bandpass", f0: 1800, q: 1.2, a: 0.002, d: 0.06, gain: 0.22 }),
    blip: (k = 0) => tone({ type: "sine", f0: 440 + 660 * k, a: 0.005, d: 0.08, gain: 0.08 }),
    clunk: () => {
      tone({ type: "sine", f0: 90, f1: 40, a: 0.002, d: 0.4, gain: 0.45 });
      hiss({ type: "lowpass", f0: 700, a: 0.002, d: 0.22, gain: 0.22 });
    },
    finish: () => {
      bell(1046.5, 0, 0.09);
      bell(1568, 0.1, 0.09);
    },
    // Shooter Demo: a dry revolver shot, tin, glass, the cylinder, wood and sand.
    gunshot: () => {
      hiss({ type: "lowpass", f0: 5200, f1: 380, a: 0.001, d: 0.2, gain: 0.5 });
      hiss({ type: "highpass", f0: 2600, a: 0.001, d: 0.045, gain: 0.3 });
      tone({ type: "sine", f0: 170, f1: 48, a: 0.001, d: 0.16, gain: 0.5 });
    },
    tink: (k = 1) => {
      [1, 1.47, 2.09, 2.87].forEach((m, i) => tone({ type: i ? "sine" : "triangle", f0: 1250 * k * m, a: 0.001, d: [0.2, 0.14, 0.09, 0.05][i], gain: [0.16, 0.11, 0.07, 0.04][i] }));
      hiss({ type: "bandpass", f0: 3800 * k, q: 3, a: 0.001, d: 0.03, gain: 0.12 });
    },
    glass: () => {
      hiss({ type: "highpass", f0: 3400, a: 0.001, d: 0.3, gain: 0.26 });
      [3100, 4350, 5200, 6900, 2450].forEach((f, i) => tone({ type: "sine", f0: f, f1: f * 0.97, t: i * 0.021, a: 0.001, d: 0.12 + i * 0.02, gain: 0.05 }));
    },
    reload: (pace = 1) => {
      [0, 0.09, 0.18, 0.27, 0.36, 0.45].forEach((t) => hiss({ type: "bandpass", f0: 2100, q: 5, t: t / pace, a: 0.001, d: 0.022, gain: 0.16 }));
      tone({ type: "square", f0: 320, f1: 210, t: 0.6 / pace, a: 0.001, d: 0.05, gain: 0.1, lp: 1600 });
      hiss({ type: "bandpass", f0: 1300, q: 3, t: 0.62 / pace, a: 0.001, d: 0.04, gain: 0.2 });
    },
    dry: () => hiss({ type: "bandpass", f0: 1700, q: 6, a: 0.001, d: 0.028, gain: 0.2 }),
    // The gatling gun: a shorter, harder shot whose pitch varies from round to round.
    gat: (k = 1) => {
      hiss({ type: "lowpass", f0: 4600 * k, f1: 520, a: 0.001, d: 0.085, gain: 0.34 });
      hiss({ type: "highpass", f0: 3000, a: 0.001, d: 0.02, gain: 0.2 });
      tone({ type: "sine", f0: 150 * k, f1: 55, a: 0.001, d: 0.075, gain: 0.36 });
    },
    // The hammer falls on an empty chamber: two small metallic clicks, higher and drier than a
    // shot, so that firing while the gun reloads does not sound like a hit on wood.
    empty: () => {
      tone({ type: "square", f0: 1500, f1: 900, a: 0.001, d: 0.022, gain: 0.12, lp: 3800 });
      hiss({ type: "bandpass", f0: 4200, q: 7, a: 0.001, d: 0.016, gain: 0.24 });
      tone({ type: "triangle", f0: 620, f1: 470, t: 0.085, a: 0.001, d: 0.045, gain: 0.15 });
      hiss({ type: "bandpass", f0: 2600, q: 6, t: 0.085, a: 0.001, d: 0.02, gain: 0.16 });
    },
    thunk: () => {
      tone({ type: "triangle", f0: 210, f1: 95, a: 0.001, d: 0.07, gain: 0.3 });
      hiss({ type: "lowpass", f0: 1500, f1: 400, a: 0.001, d: 0.05, gain: 0.18 });
    },
    thud: () => hiss({ type: "lowpass", f0: 700, f1: 160, a: 0.002, d: 0.12, gain: 0.26 }),
    // Run and Gun Demo: an outlaw board slapping up on its hinge, and the cork of its toy gun.
    board: () => {
      tone({ type: "triangle", f0: 320, f1: 140, a: 0.001, d: 0.06, gain: 0.24 });
      hiss({ type: "bandpass", f0: 1100, q: 2, a: 0.001, d: 0.05, gain: 0.2 });
      tone({ type: "triangle", f0: 260, f1: 150, t: 0.07, a: 0.001, d: 0.05, gain: 0.12 });
    },
    cork: () => {
      tone({ type: "sine", f0: 1250, f1: 380, a: 0.001, d: 0.07, gain: 0.3 });
      hiss({ type: "bandpass", f0: 2400, q: 1.4, a: 0.001, d: 0.05, gain: 0.26 });
      for (let i = 0; i < 4; i++) tone({ type: "square", f0: 900 - i * 90, t: 0.08 + i * 0.035, a: 0.001, d: 0.018, gain: 0.04, lp: 2600 });
    },
  };

  function play(name, arg, minGap = 0.04) {
    if (!ready() || !SOUNDS[name]) return;
    const now = ac.currentTime;
    if (now - (last.get(name) ?? -1) < minGap) return;
    last.set(name, now);
    try {
      SOUNDS[name](arg);
    } catch {
      /* a failed voice is not worth breaking the frame */
    }
  }

  // Optional quiet music loop, off by default.
  function scheduleMusic() {
    if (!ac || !music || !musicGame) return;
    const song = SONGS[musicGame];
    if (!song) return;
    const stepDur = 60 / song.bpm / 4;
    if (nextStep < ac.currentTime) nextStep = ac.currentTime + 0.05;
    while (nextStep < ac.currentTime + 0.25) {
      const i = step % 16, t = nextStep - ac.currentTime;
      const b = song.bass[i];
      if (b !== null && b !== undefined) tone({ type: "triangle", f0: song.root * 2 ** (b / 12), t, a: 0.01, d: stepDur * 1.6, gain: 0.16, lp: 900, bus: musicBus });
      const l = song.lead[i];
      if (l !== null && l !== undefined) tone({ type: "square", f0: song.root * 2 ** (l / 12), t, a: 0.01, d: stepDur * 1.2, gain: 0.035, lp: 1800, bus: musicBus });
      if (song.hat & (1 << (15 - i))) hiss({ type: "highpass", f0: 7000, t, a: 0.001, d: 0.03, gain: 0.03, bus: musicBus });
      if (song.kick & (1 << (15 - i))) tone({ type: "sine", f0: 110, f1: 45, t, a: 0.002, d: 0.16, gain: 0.22, bus: musicBus });
      nextStep += stepDur;
      step++;
    }
  }
  function startMusic() {
    if (!ac || musicTimer || !music) return;
    nextStep = ac.currentTime + 0.1;
    musicTimer = setInterval(scheduleMusic, 90);
  }
  function stopMusic() {
    clearInterval(musicTimer);
    musicTimer = null;
  }

  return {
    enable,
    play,
    names,
    get enabled() {
      return !!ac && ac.state === "running";
    },
    setMuted(on) {
      muted = !!on;
      if (master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ac.currentTime, 0.03);
    },
    get muted() {
      return muted;
    },
    setMusic(on) {
      music = !!on;
      if (music) startMusic();
      else stopMusic();
    },
    setGame(id) {
      if (musicGame !== id) step = 0;
      musicGame = id;
    },
    close() {
      stopMusic();
      ac?.close?.().catch?.(() => {});
      ac = null;
    },
  };
}

// =======================================================================================
// Per-game directors: turn state changes into effects and keep per-entity memories.

/** Open START menus. One person's menu is large, at the left. In a race of several, whoever holds a phone
 *  reads the menu there; a gamepad's or keyboard's lies over the infield board, where no car is hidden. */
function drawRacerMenus(ctx, s) {
  const people = s.cars.filter((c) => !c.bot && !c.retired), solo = people.length === 1;
  const source = (c) => s.players.find((p) => p.id === c.id)?.source;
  const open = people.filter((c) => c.menu && c.connected !== false && (solo || !menuOnPhone(c.mode, source(c)))).slice(0, 3);
  if (s.paused) { ctx.fillStyle = "rgba(18,6,10,0.5)"; ctx.fillRect(-2000, -2000, 5280, 4720); }
  const k = solo ? 1 : open.length === 1 ? 0.86 : open.length === 2 ? 0.62 : 0.5, step = 432 * k + 14;
  open.forEach((c, i) => {
    ctx.save();
    ctx.translate(solo ? 72 : 640 - (open.length * step - 14) / 2 + i * step, solo ? 214 : 210);
    ctx.scale(k, k);
    drawMenu(ctx, c, raceMenu(s), { x: 0, y: 0, title: solo ? "Paused" : `${c.name} waits`, foot: menuFoot(c.mode, source(c)), accent: solo ? "#f2c25a" : c.color || "#f2c25a", ink: "#1a0d10", panel: "rgba(28,13,19,0.95)", text: "#fff4d6", soft: "#dcc9a8", font: FONTS.ui });
    ctx.restore();
  });
}
function racerDirector(S) {
  const cars = new Map(); // id -> {angle, steer, rl, rr, emit}
  const pairs = new Map(); // "a|b" -> last bump time
  const skids = []; // {x1, y1, x2, y2, w, color, t}
  let finalLapShown = false;
  return {
    reset() {
      cars.clear();
      pairs.clear();
      skids.length = 0;
      finalLapShown = false;
    },
    diff(prev, next) {
      countdownSounds(S, prev, next);
      if (next.phase !== "play" && next.phase !== "end") return;
      const before = new Map((prev?.cars || []).map((c) => [c.id, c]));
      for (const c of next.cars) {
        const p = before.get(c.id);
        if (!p) continue;
        if (c.boost > (p.boost || 0) + 0.2) {
          S.sound("boost", undefined, 0.08);
          const cos = Math.cos(c.angle), sin = Math.sin(c.angle);
          for (let i = 0; i < 10; i++)
            S.particle({ kind: KIND.GLOW, x: c.x - cos * 28, y: c.y - sin * 28, vx: -cos * rand(80, 220) + rand(-40, 40), vy: -sin * rand(80, 220) + rand(-40, 40), life: rand(0.25, 0.45), size: rand(10, 16), size1: 2, color: pick(["#5ff0ff", "#a8f7ff", "#ffffff"]), drag: 3 });
          S.particle({ kind: KIND.RING, x: c.x - cos * 26, y: c.y - sin * 26, size: 8, size1: 38, life: 0.35, color: "#7ff3ff", width: 3 });
        }
        if (c.lap > p.lap) {
          const leaderLap = Math.max(...next.cars.map((x) => x.lap));
          if (!finalLapShown && c.lap === leaderLap && c.lap === next.laps - 1) {
            finalLapShown = true;
            S.banner("FINAL LAP", { sub: `${c.name} leads the field`, color: "#ffd166", sound: "bell" });
          }
        }
        if ((p.finished === null || p.finished === undefined) && c.finished !== null && c.finished !== undefined) {
          const place = next.cars.filter((x) => x.finished !== null && x.finished !== undefined).length;
          if (place <= 3) S.toast(`${c.name} finishes ${ordinal(place)}!`, c.color);
          S.sound(place === 1 ? "win" : "finish", undefined, 0.2);
          for (let i = 0; i < 30; i++)
            S.particle({ kind: KIND.CHUNK, x: c.x, y: c.y, vx: rand(-200, 200), vy: rand(-220, 120), life: rand(0.6, 1.1), size: rand(5, 8), color: i % 2 ? "#ffffff" : "#16181d", drag: 2.5, spin: rand(-12, 12) });
        }
      }
      // Bumps: pairs that just closed to contact distance.
      for (let i = 0; i < next.cars.length; i++)
        for (let j = i + 1; j < next.cars.length; j++) {
          const a = next.cars[i], b = next.cars[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d > 36.8) continue;
          const pa = before.get(a.id), pb = before.get(b.id);
          if (!pa || !pb) continue;
          const d0 = Math.hypot(pa.x - pb.x, pa.y - pb.y);
          const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (d0 < d + 0.4 || S.now - (pairs.get(key) ?? -9) < 0.7) continue;
          pairs.set(key, S.now);
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const rel = Math.min(1, Math.abs((a.speed || 0) - (b.speed || 0)) / 200 + 0.35);
          for (let k = 0; k < 14; k++) {
            const ang = rand(0, TAU), sp = rand(120, 360);
            S.particle({ kind: KIND.SPARK, x: mx, y: my, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: rand(0.15, 0.35), size: rand(1.5, 2.6), color: pick(["#fff3b0", "#ffd166", "#ffffff"]), drag: 4 });
          }
          S.particle({ kind: KIND.GLOW, x: mx, y: my, life: 0.18, size: 26, size1: 8, color: "#fff1b8" });
          S.flash(`car:${a.id}`, 0.18);
          S.flash(`car:${b.id}`, 0.18);
          S.shake(0.16 * rel);
          S.sound("bump", undefined, 0.09);
        }
      if (next.phase === "end" && prev?.phase !== "end") {
        S.confetti(next.cars.map((c) => c.color));
        if (!next.result?.winner) S.sound("lose");
      }
    },
    update(view, dt) {
      if (view.phase === "countdown") return;
      for (const c of view.cars) {
        let st = cars.get(c.id);
        const cos = Math.cos(c.angle), sin = Math.sin(c.angle);
        // Rear corners of the dodgem drawn by render.mjs.
        const rl = [c.x - cos * 18 + sin * 15, c.y - sin * 18 - cos * 15];
        const rr = [c.x - cos * 18 - sin * 15, c.y - sin * 18 + cos * 15];
        if (!st) {
          cars.set(c.id, { angle: c.angle, steer: 0, rl, rr, emit: 0 });
          continue;
        }
        const angVel = dt > 0 ? angleDiff(c.angle, st.angle) / dt : 0;
        const speedK = 0.35 + 0.65 * clamp((c.speed || 0) / 235, 0, 1.7);
        st.steer = lerp(st.steer, clamp(angVel / (2.5 * speedK), -1, 1), 1 - Math.exp(-dt * 14));
        c.steer = st.steer;
        st.angle = c.angle;
        if (view.phase !== "play" || c.finished !== null && c.finished !== undefined) {
          st.rl = rl;
          st.rr = rr;
          continue;
        }
        const lateral = Math.abs(angVel) * (c.speed || 0);
        const skid = !c.offroad && (((c.speed || 0) > 150 && lateral > 330) || (c.drift && (c.speed || 0) > 100));
        if (skid || (c.offroad && c.speed > 40)) {
          // Rubber (or dirt) lines from the rear wheels, laid in ~5 px segments.
          if (!st.markL) {
            st.markL = st.rl;
            st.markR = st.rr;
          }
          if (Math.hypot(rl[0] - st.markL[0], rl[1] - st.markL[1]) > 5 && skids.length < MAX_SKIDS) {
            const color = c.offroad ? "rgba(84,62,30,0.45)" : "rgba(18,18,22,0.5)";
            skids.push({ x1: st.markL[0], y1: st.markL[1], x2: rl[0], y2: rl[1], color, t: S.now });
            skids.push({ x1: st.markR[0], y1: st.markR[1], x2: rr[0], y2: rr[1], color, t: S.now });
            st.markL = rl;
            st.markR = rr;
          }
        } else st.markL = st.markR = null;
        st.rl = rl;
        st.rr = rr;
        st.emit += dt;
        const speed = c.speed || 0;
        if (c.boost > 0) {
          for (let i = 0; i < 2; i++)
            S.particle({ kind: KIND.GLOW, x: c.x - cos * 28 + rand(-2, 2), y: c.y - sin * 28 + rand(-2, 2), vx: -cos * rand(90, 180), vy: -sin * rand(90, 180), life: rand(0.12, 0.24), size: rand(7, 11), size1: 2, color: pick(["#5ff0ff", "#a8f7ff", "#e8fdff"]), drag: 3 });
        }
        if (c.offroad && speed > 40 && st.emit > 0.05) {
          st.emit = 0;
          for (const w of [rl, rr])
            S.particle({ kind: KIND.PUFF, layer: "ground", x: w[0], y: w[1], vx: -cos * 40 + rand(-25, 25), vy: -sin * 40 + rand(-25, 25), life: rand(0.5, 0.8), size: rand(4, 6), size1: rand(11, 15), color: pick(["#b89a60", "#a2844e", "#8a6a40"]), alpha: 0.55, drag: 2 });
        } else if (skid && st.emit > 0.04) {
          st.emit = 0;
          for (const w of [rl, rr])
            S.particle({ kind: KIND.PUFF, x: w[0], y: w[1], vx: rand(-20, 20), vy: rand(-20, 20), life: rand(0.5, 0.9), size: 5, size1: rand(14, 20), color: "#e9ecef", alpha: 0.42, drag: 1.5 });
        } else if (speed > 80 && st.emit > 0.16) {
          st.emit = 0;
          S.particle({ kind: KIND.PUFF, x: c.x - cos * 28, y: c.y - sin * 28, vx: -cos * 30, vy: -sin * 30, life: 0.45, size: 2.5, size1: 7, color: "#cfd3d8", alpha: 0.35, drag: 2 });
        }
      }
    },
    draw(layer, ctx) {
      if (layer === "hud" && S.view?.cars && S.view.phase !== "end") drawRacerMenus(ctx, S.view);
      if (layer !== "ground" || !skids.length) return;
      // Skid marks fade over four seconds; drawn in alpha buckets to keep it cheap.
      const life = 4;
      let w = 0;
      for (let i = 0; i < skids.length; i++) if (S.now - skids[i].t < life) skids[w++] = skids[i];
      skids.length = w;
      ctx.lineCap = "round";
      for (let bucket = 0; bucket < 4; bucket++) {
        const lo = (bucket / 4) * life, hi = ((bucket + 1) / 4) * life;
        ctx.globalAlpha = 1 - bucket / 4;
        for (const color of ["rgba(18,18,22,0.5)", "rgba(84,62,30,0.45)"]) {
          ctx.strokeStyle = color;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          let any = false;
          for (const k of skids) {
            const age = S.now - k.t;
            if (age < lo || age >= hi || k.color !== color) continue;
            ctx.moveTo(k.x1, k.y1);
            ctx.lineTo(k.x2, k.y2);
            any = true;
          }
          if (any) ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    },
  };
}

function arenaDirector(S) {
  const trails = new Map(); // ship id -> [{x, y, t}]
  const bursts = []; // comic starbursts: {x, y, size, color, t0, dur, seed}
  let critical = false;
  const INK = "#21162e";
  // Orbit Crew is printed on paper, so its explosions are inked starbursts, ink smoke and
  // debris rather than additive light (which would vanish on the light background).
  function boom(x, y, size, color, debris = [INK]) {
    bursts.push({ x, y, size: 30 * size, color, t0: S.now, dur: 0.32 + 0.1 * size, seed: rand(0, TAU) });
    if (bursts.length > 40) bursts.shift();
    S.particle({ kind: KIND.RING, x, y, size: 10 * size, size1: 58 * size, life: 0.36, color: INK, width: 4 });
    for (let i = 0; i < Math.round(5 * size); i++) {
      const a = rand(0, TAU), sp = rand(30, 90);
      S.particle({ kind: KIND.PUFF, x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.35, 0.6), size: rand(6, 11) * Math.sqrt(size), size1: 1, color: INK, alpha: 0.5, drag: 3 });
    }
    for (let i = 0; i < Math.round(8 * size); i++) {
      const a = rand(0, TAU), sp = rand(90, 260) * Math.sqrt(size);
      S.particle({ kind: KIND.CHUNK, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.35, 0.7), size: rand(4, 8), color: pick(debris), drag: 3, spin: rand(-14, 14) });
    }
  }
  return {
    reset() {
      trails.clear();
      bursts.length = 0;
      critical = false;
    },
    diff(prev, next) {
      countdownSounds(S, prev, next);
      if (!prev) return;
      const ships = new Map(next.ships.map((p) => [p.id, p]));
      const prevShips = new Map(prev.ships.map((p) => [p.id, p]));
      // Muzzle flashes for new shots, also during the 3-2-1, when ships can already fly and fire.
      const had = new Set(prev.bullets.map((b) => b.id));
      for (const b of next.bullets) {
        if (had.has(b.id)) continue;
        const owner = ships.get(b.owner);
        const ox = owner ? owner.x + Math.cos(owner.aim) * 24 : b.x, oy = owner ? owner.y + Math.sin(owner.aim) * 24 : b.y;
        S.particle({ kind: KIND.PUFF, x: ox, y: oy, life: 0.08, size: 9, size1: 3, color: "#fff2a8", alpha: 1 });
        const idx = next.ships.findIndex((p) => p.id === b.owner);
        S.sound("zap", 0.85 + (idx % 4) * 0.09, 0.055);
      }
      if (next.phase === "countdown") return;
      // Enemies that were hit or vanished: shot down, rammed, or reached the reactor.
      const alive = new Map(next.enemies.map((e) => [e.id, e]));
      for (const e of prev.enemies) {
        const now = alive.get(e.id);
        if (now) {
          if (now.hp < e.hp) {
            S.flash(`enemy:${e.id}`, 0.12);
            bursts.push({ x: now.x + rand(-6, 6), y: now.y + rand(-6, 6), size: now.kind === "mother" ? 26 : 15, color: "#ffffff", t0: S.now, dur: 0.16, seed: rand(0, TAU) });
            for (let i = 0; i < 4; i++) S.particle({ kind: KIND.CHUNK, x: now.x, y: now.y, vx: rand(-160, 160), vy: rand(-160, 160), life: rand(0.15, 0.3), size: 4, color: "#21162e", drag: 5, spin: rand(-14, 14) });
            S.shake(now.kind === "mother" ? 0.08 : 0.03);
            S.sound("hit", undefined, 0.05);
          }
          continue;
        }
        const atCore = Math.hypot(e.x - next.core.x, e.y - next.core.y) < 46;
        if (e.kind === "mother") {
          boom(e.x, e.y, 3.6, "#ffb21f", [INK, "#ff2f62", "#4b3760"]);
          S.later(0.12, () => boom(e.x + rand(-40, 40), e.y + rand(-40, 40), 2, "#ff2f62", [INK]));
          S.later(0.26, () => boom(e.x + rand(-50, 50), e.y + rand(-50, 50), 1.6, "#ffd84a", [INK]));
          S.particle({ kind: KIND.RING, x: e.x, y: e.y, size: 20, size1: 300, life: 0.8, color: INK, width: 10 });
          S.shake(0.8);
          S.sound("boom", 1.7, 0.05);
          continue;
        }
        const big = e.kind === "gunship" ? 1.5 : e.kind === "charger" ? 1.2 : 1;
        boom(e.x, e.y, big, atCore ? "#ff2f62" : "#ffd84a", [INK, INK, "#ff2f62"]);
        if (!atCore) S.shake(0.09 * big);
        S.sound("boom", 0.55 * big, 0.05);
      }
      // A perfect parry rings bright; a link blast booms and shakes the screen.
      const said = new Set((prev.callouts || []).map((c) => c.n));
      for (const c of next.callouts || []) {
        if (said.has(c.n)) continue;
        // On the paper arena these are inked like the explosions: light would vanish on it.
        if (c.kind === "blast") {
          S.particle({ kind: KIND.RING, x: c.x, y: c.y, size: 20, size1: c.radius || 210, life: 0.45, color: INK, width: 6 });
          boom(c.x, c.y, 1.6, "#7fd4ff");
          S.shake(0.45);
          S.sound("boom", 1.3, 0.05);
          S.sound("shield", 0.7, 0.05);
        } else {
          S.particle({ kind: KIND.RING, x: c.x, y: c.y, size: 10, size1: 56, life: 0.32, color: INK, width: 4 });
          bursts.push({ x: c.x, y: c.y, size: 26, color: "#ffb21f", t0: S.now, dur: 0.3, seed: rand(0, TAU) });
          S.sound("shield", 1.5, 0.05);
          S.sound("chime", undefined, 0.15);
        }
      }
      // Enemy shots: a shield knocking one back flashes and rings.
      const prevBolts = new Map((prev.bolts || []).map((b) => [b.id, b]));
      let fired = false;
      for (const b of next.bolts || []) {
        const before = prevBolts.get(b.id);
        if (!before) fired = true;
        else if (b.reflected && !before.reflected) {
          S.particle({ kind: KIND.RING, x: b.x, y: b.y, size: 10, size1: 46, life: 0.3, color: INK, width: 4 });
          bursts.push({ x: b.x, y: b.y, size: 20, color: "#ffffff", t0: S.now, dur: 0.2, seed: rand(0, TAU) });
          S.sound("shield", undefined, 0.06);
        }
      }
      if (fired) S.sound("zap", 0.42, 0.12);
      // Repair crosses: one that vanished before it ran out was flown through.
      const kits = new Set((next.kits || []).map((k) => k.id));
      for (const k of prev.kits || []) {
        if (kits.has(k.id) || k.life < 0.2) continue;
        S.particle({ kind: KIND.RING, x: next.core.x, y: next.core.y, size: 30, size1: 110, life: 0.6, color: "#2fbf71", width: 6 });
        S.particle({ kind: KIND.RING, x: k.x, y: k.y, size: 8, size1: 40, life: 0.35, color: "#2fbf71", width: 4 });
        S.sound("chime", undefined, 0.2);
      }
      // Reactor hits.
      if (next.core.hp < prev.core.hp) {
        S.flash("core", 0.35);
        S.shake(0.34);
        S.sound("coreHit", undefined, 0.12);
        S.particle({ kind: KIND.RING, x: next.core.x, y: next.core.y, size: 30, size1: 120, life: 0.5, color: "#ff2f62", width: 6 });
        if (next.core.hp <= (next.core.max || 20) * 0.3 && next.core.hp > 0 && !critical) {
          critical = true;
          S.banner("REACTOR IN DANGER", { sub: "Stop them reaching it", color: "#ff6b5b", sound: "alarm", size: 64 });
        }
      }
      if (next.core.hp > (next.core.max || 20) * 0.45) critical = false;
      // Ships.
      for (const p of next.ships) {
        const q = prevShips.get(p.id);
        if (!q) continue;
        if (p.hp < q.hp) {
          S.flash(`ship:${p.id}`, 0.25);
          S.shake(p.hp <= 0 ? 0.45 : 0.2);
          if (p.hp <= 0) {
            boom(q.x, q.y, 1.8, p.color, [INK, p.color, p.color]);
            S.sound("boom", 1.3, 0.05);
            S.toast(`${p.name} is down`, p.color);
          } else S.sound("hurt", undefined, 0.08);
        }
        if (q.respawn > 0 && !(p.respawn > 0) && p.hp > 0) {
          S.particle({ kind: KIND.RING, x: p.x, y: p.y, size: 60, size1: 6, life: 0.4, color: p.color, width: 6 });
          S.particle({ kind: KIND.RING, x: p.x, y: p.y, size: 80, size1: 20, life: 0.5, color: INK, width: 3 });
          S.sound("respawn", undefined, 0.1);
          trails.delete(p.id);
        }
        if (p.dash > 0 && !(q.dash > 0)) S.sound("whoosh", undefined, 0.1);
        if (p.shield && !q.shield && p.hp > 0) {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * TAU;
            S.particle({ kind: KIND.CHUNK, x: p.x + Math.cos(a) * 40, y: p.y + Math.sin(a) * 40, vx: Math.cos(a) * 60, vy: Math.sin(a) * 60, life: 0.3, size: 6, color: p.color, drag: 2, spin: 6 });
          }
          S.sound("shield", undefined, 0.2);
        }
      }
      if (next.enemies.some((e) => e.kind === "mother") && !prev.enemies.some((e) => e.kind === "mother")) S.banner("MOTHERSHIP", { sub: "Shoot it down to win", color: "#ff2f62", sound: "alarm" });
      if (next.between > 0 && !(prev.between > 0) && next.phase === "play") S.banner("WAVE CLEARED", { sub: "Next wave coming", color: "#8fd3c1", sound: "chime", dur: 1.5 });
      if (next.wave > prev.wave) S.banner(`WAVE ${next.wave}`, { sub: next.waveName || "Here they come", color: "#ffb21f", sound: "wave" });
      if (next.phase === "end" && prev.phase !== "end") {
        if (next.result?.won) {
          S.confetti(next.ships.map((p) => p.color));
          S.sound("win");
        } else {
          boom(next.core.x, next.core.y, 3, "#ff2f62", [INK, "#ffb21f", "#ff6a1a"]);
          S.shake(0.8);
          S.sound("boom", 1.6);
          S.sound("lose");
        }
      }
    },
    update(view, dt) {
      for (const p of view.ships) {
        if (!(p.hp > 0) || p.respawn > 0) {
          trails.delete(p.id);
          continue;
        }
        let list = trails.get(p.id);
        if (!list) trails.set(p.id, (list = []));
        const lastPt = list.at(-1);
        if (!lastPt || Math.hypot(p.x - lastPt.x, p.y - lastPt.y) > 1.5) list.push({ x: p.x, y: p.y, t: S.now });
        while (list.length && S.now - list[0].t > 0.32) list.shift();
        if (lastPt && view.phase === "play" && Math.random() < dt * 30) {
          const back = p.aim + Math.PI;
          S.particle({ kind: KIND.PUFF, x: p.x + Math.cos(back) * 26, y: p.y + Math.sin(back) * 26, vx: Math.cos(back) * 50 + rand(-15, 15), vy: Math.sin(back) * 50 + rand(-15, 15), life: 0.3, size: 4, size1: 1, color: INK, alpha: 0.28 });
        }
      }
    },
    draw(layer, ctx) {
      if (layer === "air") {
        for (let i = bursts.length - 1; i >= 0; i--) if (S.now - bursts[i].t0 > bursts[i].dur) bursts.splice(i, 1);
        for (const b of bursts) drawOrbitBurst(ctx, b.x, b.y, b.size, (S.now - b.t0) / b.dur, b.color, b.seed);
        return;
      }
      if (layer !== "trails") return;
      ctx.lineCap = "round";
      for (const [id, list] of trails) {
        if (list.length < 2) continue;
        ctx.strokeStyle = trailColor(id);
        for (let i = 1; i < list.length; i++) {
          const k = i / list.length;
          ctx.globalAlpha = 0.3 * k;
          ctx.lineWidth = 1 + 9 * k;
          ctx.beginPath();
          ctx.moveTo(list[i - 1].x, list[i - 1].y);
          ctx.lineTo(list[i].x, list[i].y);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    },
  };
  function trailColor(id) {
    return S.view?.ships?.find((p) => p.id === id)?.color || "#9fe8ff";
  }
}

function explode(S, x, y, colors, size = 1) {
  S.particle({ kind: KIND.GLOW, x, y, life: 0.3, size: 46 * size, size1: 10, color: colors[0] });
  S.particle({ kind: KIND.GLOW, x, y, life: 0.16, size: 22 * size, size1: 4, color: "#ffffff" });
  S.particle({ kind: KIND.RING, x, y, size: 8, size1: 46 * size, life: 0.38, color: colors[1] || colors[0], width: 4 });
  const n = Math.round(14 * size);
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), sp = rand(80, 300) * Math.sqrt(size);
    S.particle({ kind: KIND.SPARK, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.2, 0.45), size: rand(1.6, 2.8), color: pick(colors), drag: 3.5 });
  }
  for (let i = 0; i < Math.round(6 * size); i++) {
    const a = rand(0, TAU), sp = rand(40, 160);
    S.particle({ kind: KIND.CHUNK, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.4, 0.8), size: rand(3, 6), color: pick(colors), drag: 2.5, spin: rand(-14, 14) });
  }
}

function vampireDirector(S) {
  let lastTick = null;
  return {
    reset() {
      lastTick = null;
    },
    diff(prev, next) {
      if (!prev) {
        S.banner(next.round > 1 ? `DAY ${next.round}` : "MIDNIGHT TABLE", { sub: "Hold your phone's covered screen to see your role", color: "#f3d39a", sound: "bell", family: FONTS.display });
        return;
      }
      if (next.phase !== prev.phase) {
        if (next.phase === "night") S.banner("NIGHT FALLS", { sub: "Everyone chooses someone on their phone", color: "#bcd0ff", sound: "gong", family: FONTS.display });
        else if (next.phase === "day") S.banner(`DAY ${next.round}`, { sub: "Point at your suspect", color: "#ffd27a", sound: "bell", family: FONTS.display });
        else if (next.phase === "verdict") S.sound("drum");
        else if (next.phase === "dawn") S.sound("gong", undefined, 0.2);
        else if (next.phase === "end") {
          S.sound(next.result?.winner === "village" ? "win" : "doom");
          next.players.forEach((p, i) => S.later(0.9 + i * 0.32 + 0.2, () => S.sound("flip", undefined, 0.02)));
          if (next.result?.winner === "village") S.later(1.2, () => S.confetti(["#f3d39a", "#ffffff", "#d4aa5c"]));
        }
      }
      // A finger moves: the arrow grows from the new accuser.
      for (const [who, target] of Object.entries(next.points || {})) {
        if (prev.points?.[who] === target) continue;
        S.mark(`point:${who}`);
        S.sound("ballot", undefined, 0.05);
      }
      if (next.lastCall && !prev.lastCall) S.sound("tick", undefined, 0.1);
      // Someone leaves: their card turns over 1.2 s into the reveal, with dust and a thud.
      const was = new Set(prev.alive), lost = next.players.filter((p) => was.has(p.id) && !next.alive.includes(p.id));
      lost.forEach((p) => {
        S.later(1.2, () => {
          S.mark(`out:${p.id}`);
          const [x, y] = seatPosition(next.players.findIndex((q) => q.id === p.id), next.players.length);
          for (let i = 0; i < 18; i++)
            S.particle({ kind: KIND.PUFF, x: x + rand(-30, 30), y: y + rand(-30, 30), vx: rand(-40, 40), vy: rand(-70, -10), life: rand(0.7, 1.3), size: rand(3, 6), size1: rand(8, 14), color: pick(["#5a4b5e", "#7d6f80", "#3a2f3c"]), alpha: 0.7, drag: 1.5 });
          S.sound(next.known?.[p.id] === "vampire" ? "win" : "doom", undefined, 0.3);
          S.shake(0.14);
        });
      });
    },
    update(view, dt) {
      if (Math.random() < dt * 2.5) {
        const [cx, cy] = [640, 318];
        S.particle({ kind: KIND.GLOW, x: cx + rand(-4, 4), y: cy + rand(-6, 6), vx: rand(-8, 8), vy: rand(-26, -12), life: rand(1.2, 2.2), size: rand(2, 3.5), size1: 0.5, color: "#ffb347", alpha: 0.9 });
      }
      if (view.phase === "day" || view.phase === "night") {
        const left = Math.ceil(view.timer ?? 0);
        if (left !== lastTick) {
          if (lastTick !== null && left <= 5 && left >= 1) S.sound("tick", undefined, 0.2);
          lastTick = left;
        }
      }
    },
    draw() {},
  };
}

function drawingDirector(S) {
  let lastTick = null;
  return {
    reset() {
      lastTick = null;
    },
    diff(prev, next) {
      const artist = next.players.find((p) => p.id === next.artist);
      if (!prev || (next.round > prev.round && next.phase === "pick")) {
        S.banner(`ROUND ${next.round}`, { sub: `${artist?.name || "Someone"} draws · everyone else guesses on their phone`, color: "#f2c14e", sound: "whoosh" });
        return;
      }
      if (next.phase === "play" && prev.phase === "pick") S.sound("whoosh", undefined, 0.2);
      if ((next.canvas?.length || 0) > (prev.canvas?.length || 0)) S.mark("stroke");
      if (prev.canvas?.length && !next.canvas?.length && next.phase === "play") {
        S.sound("swish");
        for (let i = 0; i < 30; i++)
          S.particle({ kind: KIND.PUFF, x: rand(300, 980), y: rand(160, 620), vx: rand(-60, 60), vy: rand(-40, 40), life: rand(0.4, 0.8), size: 3, size1: 8, color: "#d9ccb0", alpha: 0.8, drag: 2 });
      }
      // A letter shows: the tile pops and chimes.
      (next.hint || []).forEach((c, i) => {
        if (c && !prev.hint?.[i] && next.round === prev.round) {
          S.mark(`hint:${i}`);
          S.sound("ding", 1.5, 0.05);
        }
      });
      // A new guess slides in on the left.
      for (const c of next.chatter || []) {
        if ((prev.said || 0) >= c.n) continue;
        S.mark(`said:${c.n}`);
        if (!c.ok) S.sound(c.close ? "blip" : "click", undefined, 0.05);
      }
      for (const id of next.guessed || []) {
        if ((prev.guessed || []).includes(id)) continue;
        const p = next.players.find((q) => q.id === id);
        S.mark(`guess:${id}`);
        S.toast(`${p?.name || "Someone"} guessed it!`, p?.color || "#4cd38a");
        S.sound("ding", undefined, 0.05);
        const i = next.players.findIndex((q) => q.id === id);
        const n = next.players.length, rowH = Math.min(62, (530 - (n - 1) * 8) / Math.max(1, n));
        for (let k = 0; k < 24; k++)
          S.particle({ kind: KIND.CONFETTI, layer: "top", x: 1169, y: 130 + i * (rowH + 8) + rowH / 2, vx: rand(-160, 60), vy: rand(-120, 120), life: rand(0.8, 1.4), size: rand(6, 9), color: pick([p?.color || "#4cd38a", "#f2c14e", "#ffffff"]), grav: 260, drag: 1, spin: rand(-10, 10) });
      }
      if (next.phase === "reveal" && prev.phase !== "reveal") {
        S.sound("stamp");
        S.shake(0.22);
        (next.answer || "").split("").forEach((_, i) => S.later(0.3 + i * 0.08, () => S.sound("flip", undefined, 0.02)));
      }
      if ((next.artifacts || 0) > (prev.artifacts || 0)) {
        S.mark("loot");
        S.later(0.4, () => S.sound("chime"));
      }
      if (next.phase === "end" && prev.phase !== "end") {
        // A solo heist that fails ends on the alarm, not on confetti.
        if (next.solo && !next.result?.won) {
          S.sound("lose");
          S.shake(0.3);
        } else {
          S.confetti(["#f2c14e", "#ffffff", "#4cd38a", "#e7604e"]);
          S.sound("win");
        }
        (next.result?.gallery || []).forEach((_, i) => S.later(0.3 + i * 0.12, () => S.sound("flip", undefined, 0.02)));
      }
    },
    update(view) {
      if (view.phase === "play") {
        const left = Math.ceil(view.timer ?? 0);
        if (left !== lastTick) {
          if (lastTick !== null && left <= 5 && left >= 1) S.sound("tick", undefined, 0.2);
          lastTick = left;
        }
      }
    },
    draw() {},
  };
}

function vaultDirector(S) {
  let shown = null, sel = 0, lastTick = null, blipAt = 0, latest = null;
  return {
    reset() {
      shown = null;
      lastTick = null;
    },
    diff(prev, next) {
      latest = next;
      if (!prev) {
        S.banner("OPEN THE VAULT", { sub: next.solo ? "Match the symbols to the numbers on your phone" : "Read your phone's clues aloud", color: "#7dffb2", sound: "clunk" });
        return;
      }
      if (prev.phase === "sync" && next.phase === "play" && next.twist && next.twist !== "plain")
        S.later(1.8, () => latest?.phase === "play" && latest.locks === next.locks && S.banner(next.twist === "reverse" ? (next.solo ? "RIGHT TO LEFT" : "READ IT BACKWARDS") : "IT ONLY FLASHES", { sub: next.twist === "reverse" ? "This lock reads the symbols the other way" : "Remember the symbols when they show", color: "#ffd166", sound: "whoosh" }));
      // A SCAN also lights an alarm: it gets its own words and costs 10 s, not 5.
      const scanned = next.scan && next.scan.n === next.alarms && next.scan.at !== prev.scan?.at;
      if ((next.alarms || 0) > (prev.alarms || 0) && scanned) {
        S.mark("alarm");
        S.mark("scan");
        S.sound("alarm", 1.3, 0.5);
        S.shake(0.2);
        S.toast(`${next.scan.name} scanned dial ${next.scan.index + 1}: it is ${next.scan.digit}`, "#e8c547");
        S.particle({ kind: KIND.TEXT, layer: "top", x: 818, y: 52, vy: -18, life: 1.5, size: 30, color: "#ffd166", text: "−10 s" });
      } else if ((next.alarms || 0) > (prev.alarms || 0)) {
        S.mark("alarm");
        S.sound("alarm", undefined, 0.5);
        S.shake(0.45);
        const right = (next.lastTry?.right || []).filter(Boolean).length;
        S.toast(right ? `Wrong code · ${right} of 4 dials right` : "Wrong code · no dial right", "#ff5a4a");
        S.particle({ kind: KIND.TEXT, layer: "top", x: 818, y: 52, vy: -18, life: 1.5, size: 30, color: "#ff6b5b", text: "−5 s" });
      }
      if ((next.locks || 0) > (prev.locks || 0)) {
        S.mark("lock");
        S.sound("chime");
        S.sound("clunk");
        S.shake(0.2);
        const i = next.locks - 1, lx = 640 + (i - ((next.goal || 3) - 1) / 2) * 76, ly = 392 - 124;
        for (let k = 0; k < 18; k++) {
          const a = rand(0, TAU), sp = rand(60, 220);
          S.particle({ kind: KIND.SPARK, x: lx, y: ly, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.3, 0.6), size: 2, color: pick(["#4dff88", "#b8ffcf", "#ffffff"]), drag: 3 });
        }
        if (next.phase !== "end") S.banner(`LOCK ${next.locks} OPEN`, { sub: "Everyone presses HOLD for 2 seconds", color: "#7dffb2" });
      }
      if (prev.phase === "sync" && next.phase === "play") {
        S.banner("NEW LOCK", { sub: "+10 seconds on the clock", color: "#4de8ff", sound: "whoosh" });
        S.particle({ kind: KIND.TEXT, layer: "top", x: 818, y: 52, vy: -18, life: 1.5, size: 30, color: "#7dffb2", text: "+10 s" });
      }
      if (next.phase === "end" && prev.phase !== "end") {
        if (next.result?.won) {
          S.sound("clunk");
          S.later(0.4, () => S.sound("win"));
          S.later(1.4, () => S.confetti(["#ffd36b", "#ffffff", "#7dffb2"]));
          for (let k = 0; k < 40; k++) S.later(0.4 + k * 0.03, () => S.particle({ kind: KIND.GLOW, x: rand(450, 830), y: rand(200, 590), vy: rand(-30, -10), life: rand(0.6, 1.2), size: rand(3, 6), size1: 1, color: "#ffe28a" }));
        } else {
          S.sound(next.result?.reason === "alarm" ? "alarm" : "lose", undefined, 0.1);
          if (next.result?.reason !== "alarm") S.sound("lose");
          S.shake(0.5);
        }
      }
    },
    update(view, dt) {
      // Rolling dials: turn the displayed digit toward the real one along the short way.
      const dials = view.dials || [0, 0, 0, 0];
      if (!shown || shown.length !== dials.length) shown = dials.slice();
      for (let i = 0; i < dials.length; i++) {
        const diff = ((((dials[i] - shown[i]) % 10) + 15) % 10) - 5;
        if (Math.abs(diff) < 0.01) {
          shown[i] = dials[i];
          continue;
        }
        const before = Math.round(shown[i]);
        shown[i] += Math.sign(diff) * Math.min(Math.abs(diff), dt * 14);
        if (Math.round(shown[i]) !== before) S.sound("click", undefined, 0.03);
      }
      sel = lerp(sel, view.selected || 0, 1 - Math.exp(-dt * 16));
      view.dials = shown.map((v) => ((v % 10) + 10) % 10);
      view.selectedF = sel;
      if (view.phase === "sync" && (view.sync || 0) > 0.02 && S.now - blipAt > 0.16) {
        blipAt = S.now;
        S.sound("blip", clamp((view.sync || 0) / 2, 0, 1), 0.1);
      }
      if (view.phase !== "end") {
        const left = Math.ceil(view.timer ?? 0);
        if (left !== lastTick) {
          if (lastTick !== null && left <= 10 && left >= 1) S.sound("tick", undefined, 0.2);
          lastTick = left;
        }
      }
    },
    draw() {},
  };
}

function countdownSounds(S, prev, next) {
  if (next.phase === "countdown") {
    const n = Math.ceil(next.countdown - 1e-6);
    if (!prev || prev.phase !== "countdown" || Math.ceil(prev.countdown - 1e-6) !== n) S.sound("beep", undefined, 0.3);
  } else if (prev?.phase === "countdown" && next.phase === "play") {
    S.sound("go");
    S.shake(0.15);
  }
}

function ordinal(n) {
  return n + (n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th");
}

function slalomDirector(S) {
  let shotMax = 0;
  return {
    reset() {
      shotMax = 0;
    },
    diff(prev, next) {
      countdownSounds(S, prev, next);
      if (!prev?.pilots || (next.phase !== "play" && next.phase !== "end")) return;
      const before = new Map(prev.pilots.map((p) => [p.id, p]));
      const fresh = (next.shots || []).filter((b) => b.id > shotMax);
      if (fresh.length) S.sound("zap", 1.35, 0.07);
      shotMax = Math.max(shotMax, ...(next.shots || []).map((b) => b.id));
      for (const p of next.pilots) {
        const o = before.get(p.id);
        if (!o) continue;
        const person = !p.bot;
        // A red dare ring rings a bell over the usual ding.
        if ((p.dared || 0) > (o.dared || 0) && person) S.sound("bell", 1.2, 0.05);
        else if (p.passed > o.passed && person) S.sound("ding", undefined, 0.05);
        if (p.missed > o.missed && person) { S.sound("hurt", undefined, 0.1); S.shake(0.12); }
        if (p.popped > o.popped) S.sound("boom", 0.45, 0.06);
        if ((p.scrape || 0) > (o.scrape || 0) + 0.3 && person) { S.sound("bump"); S.shake(0.25); }
        if ((o.finished === null || o.finished === undefined) && p.finished !== null && p.finished !== undefined) {
          const place = next.pilots.filter((x) => x.finished !== null && x.finished !== undefined).length;
          S.toast(`${p.name} lands ${ordinal(place)} · ${p.passed}/${next.gates.length} rings`, p.color);
          if (person) S.sound(place === 1 ? "win" : "finish", undefined, 0.2);
        }
      }
      if (next.phase === "end" && prev.phase !== "end") {
        S.confetti(next.pilots.map((p) => p.color));
        if (!next.result?.winner) S.sound("lose");
      }
    },
    update() {},
    draw() {},
  };
}

const DIRECTORS = {
  "sky-slalom": slalomDirector,
  "bumper-circuit": racerDirector,
  "orbit-crew": arenaDirector,
  "midnight-table": vampireDirector,
  "ink-heist": drawingDirector,
  "signal-vault": vaultDirector,
};
const NO_DIRECTOR = () => ({ reset() {}, diff() {}, update() {}, draw() {} });

// =======================================================================================
// Banners and toasts (screen space).

function drawBanner(ctx, b, now) {
  const age = now - b.t0;
  if (age < 0 || age > b.dur) return;
  const tin = clamp(age / 0.32, 0, 1), tout = clamp((b.dur - age) / 0.35, 0, 1);
  const alpha = Math.min(1, tin * 1.6) * tout;
  const y = b.y ?? 300;
  ctx.save();
  ctx.globalAlpha = alpha;
  const bandH = 150 * ease.out(tin);
  const band = ctx.createLinearGradient(0, 0, SCREEN_W, 0);
  band.addColorStop(0, "rgba(6,8,14,0)");
  band.addColorStop(0.2, "rgba(6,8,14,0.82)");
  band.addColorStop(0.8, "rgba(6,8,14,0.82)");
  band.addColorStop(1, "rgba(6,8,14,0)");
  ctx.fillStyle = band;
  ctx.fillRect(0, y - bandH / 2, SCREEN_W, bandH);
  ctx.fillStyle = rgba(b.color, 0.9);
  const lineW = SCREEN_W * 0.6 * ease.out(tin);
  ctx.fillRect(640 - lineW / 2, y - bandH / 2, lineW, 3);
  ctx.fillRect(640 - lineW / 2, y + bandH / 2 - 3, lineW, 3);
  const scale = lerp(1.45, 1, ease.back(tin)) * (1 + 0.04 * (1 - tout));
  ctx.translate(640, y - (b.sub ? 14 : 0));
  ctx.scale(scale, scale);
  bigText(ctx, b.text, 0, 0, b.size ?? 76, b.color, { family: b.family ?? FONTS.display, weight: b.family === FONTS.serif ? 700 : 900 });
  ctx.restore();
  if (b.sub) drawText(ctx, b.sub, 640, y + 46, { size: 22, weight: 800, color: "#ffffff", align: "center", alpha, spacing: 0.5 });
}

const TOAST_Y = { "midnight-table": 544 };
function drawToast(ctx, t, now, slot, baseY = 108) {
  const age = now - t.t0;
  if (age < 0 || age > t.dur) return;
  const k = ease.out(clamp(age / 0.25, 0, 1)) * clamp((t.dur - age) / 0.3, 0, 1);
  ctx.save();
  ctx.font = `800 20px ${FONTS.ui}`;
  const w = Math.min(760, ctx.measureText(t.text).width + 64);
  const y = baseY + slot * 50 - (1 - k) * 20;
  ctx.globalAlpha = k;
  ctx.fillStyle = "rgba(8,10,16,0.88)";
  roundRect(ctx, 640 - w / 2, y - 21, w, 42, 21);
  ctx.fill();
  ctx.strokeStyle = t.color;
  ctx.lineWidth = 2;
  roundRect(ctx, 640 - w / 2 + 1, y - 20, w - 2, 40, 20);
  ctx.stroke();
  ctx.fillStyle = t.color;
  ctx.beginPath();
  ctx.arc(640 - w / 2 + 24, y, 7, 0, TAU);
  ctx.fill();
  ctx.restore();
  drawText(ctx, t.text, 640 + 12, y + 1, { size: 20, weight: 800, color: "#ffffff", align: "center", alpha: k, maxWidth: w - 64 });
}

// =======================================================================================
// The scene.

export function createScene(canvas, options = {}) {
  const { audio = true, maxDpr = 2.5, maxPixels = 3840 * 2160 } = options;
  const ctx = canvas.getContext("2d");
  const sound = audio ? createSound() : null;
  const particles = new Particles();
  const snaps = [];
  let seq = 0, consumedSeq = 0, consumed = null;
  let gameId = null, director = NO_DIRECTOR(), lobby = null;
  let running = false, raf = 0, lastFrame = 0;
  const clock = { offset: null, jitter: 0.012, gap: 0.05, lag: null, lastS: null };
  const markers = new Map(), flashes = new Map();
  const banners = [], toasts = [], timers = [];
  let trauma = 0, phase = null, prevPhase = null, phaseStart = 0;
  const stats = { fps: 0, frameMs: 0, frames: 0, windowStart: 0, renderLag: 0, interval: 0 };
  let errorLogged = false;
  // Between push(null) and the next real state the room waits, and the chosen game plays itself behind the
  // lobby's title (attract.mjs), without a sound. `attract: false` keeps the still picture instead.
  let live = false, show = null;
  const calm = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const quiet = sound && new Proxy(sound, {get(target, key) {
    if (!live) {if (key === "enabled") return false; if (key === "muted") return true; if (key === "play") return () => {};}
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  }});
  let rendererId = null, custom = null, loading = null, rendererError = null, destroyed = false, unknownSince = null;

  function selectRenderer(state) {
    const id = state ? (state.renderer || GAMES[state.id]?.definition.renderer || null) : (GAMES[lobby?.gameId]?.definition.renderer || null);
    if (id === rendererId) return id;
    rendererId = id;
    custom?.dispose(); custom = null; loading = null; rendererError = null;
    if (id) {
      const load = RENDERERS.get(id);
      if (!load) {
        // A game's renderer registers itself just after the catalogue loads, which can be after
        // the first frame. Show "Opening the game…" and ask again for a few seconds first.
        unknownSince ??= performance.now();
        if (performance.now() - unknownSince < 3000) {rendererId = null; return id;}
        rendererError = new Error(`Unknown scene renderer: ${id}`); return id;
      }
      unknownSince = null;
      const pending = Promise.resolve().then(load);
      loading = pending;
      pending.then(module => {
        if (destroyed || loading !== pending) return;
        custom = module.createRenderer({sound: quiet, maxPixels: Math.min(maxPixels, 1920 * 1080)});
      }).catch(error => {if (loading === pending) {rendererError = error; console.error('Controller+ 3D scene failed:', error);}});
    }
    return id;
  }

  function drawScene(state, options) {
    if (!selectRenderer(state)) {renderGame(ctx, state, options); return;}
    if (custom) {custom.draw(ctx, state, options); return;}
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#e5ecd9'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#183e37'; ctx.font = '600 24px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(rendererError ? 'Turn on WebGL in your browser, then reload.' : 'Opening the game…', canvas.width / 2, canvas.height / 2); ctx.restore();
  }

  // Services the directors use.
  const S = {
    now: 0,
    view: null,
    particle: (p) => particles.add(p),
    sound: (name, arg, gap) => quiet?.play(name, arg, gap),
    shake: (amount) => {
      if (!live) return;
      trauma = Math.min(1, trauma + amount);
    },
    mark: (key) => markers.set(key, S.now),
    flash: (key, dur = 0.2) => flashes.set(key, { t0: S.now, dur }),
    later: (delay, fn) => timers.push({ at: S.now + delay, fn }),
    banner(text, o = {}) {
      if (!live) return;
      const active = banners.filter((b) => S.now - b.t0 < b.dur);
      const start = active.length ? Math.max(S.now, ...active.map((b) => b.t0 + b.dur * 0.7)) : S.now;
      banners.push({ text, t0: start, dur: o.dur ?? 1.7, color: o.color ?? "#ffd166", sub: o.sub, size: o.size, y: o.y, family: o.family });
      if (o.sound) S.later(start - S.now, () => S.sound(o.sound));
    },
    toast(text, color = "#ffd166") {
      if (phase === "end" || !live) return; // the results screen owns the stage, and so does a lobby's title
      toasts.push({ text, color, t0: S.now, dur: 2.4 });
      if (toasts.length > 6) toasts.shift();
    },
    confetti(colors) {
      if (!live) return;
      const palette = [...new Set([...(colors || []), "#ffd166", "#ffffff"])];
      for (let i = 0; i < 150; i++)
        particles.add({ kind: KIND.CONFETTI, layer: "top", x: rand(0, SCREEN_W), y: rand(-80, -10), vx: rand(-50, 50), vy: rand(80, 220), life: rand(2.4, 3.6), size: rand(8, 13), color: pick(palette), grav: 90, drag: 0.6, spin: rand(-9, 9), rot: rand(0, TAU) });
    },
  };

  function resetRound(state) {
    particles.clear();
    markers.clear();
    flashes.clear();
    banners.length = 0;
    toasts.length = 0;
    timers.length = 0;
    trauma = 0;
    consumed = null;
    phase = null;
    prevPhase = null;
    clock.offset = null;
    clock.lag = null;
    clock.lastS = null;
    if (state && state.id !== gameId) {
      gameId = state.id;
      director = (DIRECTORS[gameId] || NO_DIRECTOR)(S);
      if (live) sound?.setGame(gameId);
    }
    director.reset();
  }

  function clear() {
    snaps.length = 0;
    if (gameId !== null) resetRound(null);
    gameId = null;
    director = NO_DIRECTOR();
  }
  /** The next state of a running game, or null while the room waits for one. */
  function push(state) {
    if (!state) {if (live) {clear(); live = false;} return;}
    if (!live) {clear(); live = true; show = null;}
    take(state);
  }
  /** Lets the waiting game play on by `dt`. With reduced motion it stands still on a good moment. */
  function attract(dt) {
    const id = lobby?.gameId;
    // Rally Court shows people who have joined how their phone moves the racket, so it keeps its own picture then.
    const own = lobby?.players?.length > 0 && !!GAMES[id]?.inputPreview;
    if (options.attract === false || own || !canAttract(id)) {if (snaps.length) clear(); show = null; return;}
    if (show?.id !== id) {clear(); show = createAttract(id); if (calm?.matches) {for (let t = 0; t < 2; t += .1) show.step(.1); take(show.picture());}}
    // It waits for its 3D scene, so that it fades in on the picture rather than behind it.
    if (calm?.matches || snaps.length && selectRenderer(snaps.at(-1).state) && !custom) return;
    show.step(dt);
    take(show.picture());
  }
  function take(state) {
    const now = performance.now() / 1000;
    const S0 = simClock(state);
    const last = snaps.at(-1);
    if (!last || last.state.id !== state.id || S0 < last.S - 1e-3 || S0 - last.S > 3) {
      snaps.length = 0;
      resetRound(state);
    }
    // Clock model: offset ≈ arrival − server time for the quickest recent packets.
    if (clock.lastS === null || S0 > clock.lastS + 1e-4) {
      const o = now - S0;
      if (clock.offset === null) clock.offset = o;
      else if (o < clock.offset) clock.offset += (o - clock.offset) * 0.5;
      else clock.offset += (o - clock.offset) * 0.015;
      clock.jitter = Math.max(o - clock.offset, clock.jitter * 0.98, 0.004);
      if (clock.lastS !== null) {
        const gap = S0 - clock.lastS;
        if (gap < 0.5) clock.gap = Math.max(gap, clock.gap * 0.985);
        stats.interval = lerp(stats.interval || gap, gap, 0.1);
      }
      clock.lastS = S0;
    }
    snaps.push({ S: S0, state, seq: ++seq });
    if (snaps.length > 60) snaps.splice(0, snaps.length - 60);
  }

  function resize() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, maxDpr);
    let w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    if (w * h > maxPixels) {
      const k = Math.sqrt(maxPixels / (w * h));
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  const fx = {
    phaseAge: Infinity,
    prevPhase: null,
    shakeX: 0,
    shakeY: 0,
    since: (key) => (markers.has(key) ? S.now - markers.get(key) : Infinity),
    flash: (key) => {
      const f = flashes.get(key);
      if (!f) return 0;
      const v = 1 - (S.now - f.t0) / f.dur;
      return v > 0 ? v : 0;
    },
    draw: (layer, c) => {
      if (layer === "top") {
        particles.draw(c, "top");
        let slot = 0;
        for (const t of toasts) if (S.now - t.t0 <= t.dur && S.now >= t.t0) drawToast(c, t, S.now, slot++, TOAST_Y[gameId]);
        for (const b of banners) drawBanner(c, b, S.now);
        return;
      }
      director.draw(layer, c);
      if (layer === "ground" || layer === "air") particles.draw(c, layer);
    },
  };

  function frame(ms) {
    raf = requestAnimationFrame(frame);
    const t0 = performance.now();
    const now = ms / 1000;
    const dt = lastFrame ? clamp(now - lastFrame, 0, 0.1) : 1 / 60;
    lastFrame = now;
    S.now = now;
    try {
      resize();
      if (!live) attract(dt);
      // Its 3D scene is loading, or this computer has none: the lobby's own picture.
      const waits = !live && snaps.length > 0, still = waits && selectRenderer(snaps.at(-1).state) && !custom;
      if (!snaps.length || still) {
        if (still) renderGame(ctx, null, { time: now, lobby });
        else drawScene(null, { time: now, lobby });
      } else {
        // Where on the server timeline to draw.
        const latest = snaps.at(-1);
        const targetLag = clock.offset + clock.gap + clock.jitter + 0.01;
        if (clock.lag === null || Math.abs(targetLag - clock.lag) > 0.25) clock.lag = targetLag;
        else clock.lag += clamp(targetLag - clock.lag, -0.05 * dt, 0.05 * dt);
        let renderS = now - clock.lag;
        if (renderS > latest.S) renderS = latest.S;
        if (renderS < snaps[0].S) renderS = snaps[0].S;
        stats.renderLag = latest.S - renderS;
        // Consume every snapshot the timeline has passed, in order, for event detection.
        for (const snap of snaps) {
          if (snap.seq <= consumedSeq || snap.S > renderS) continue;
          if (snap.state.phase !== phase) {
            prevPhase = phase;
            phase = snap.state.phase;
            phaseStart = now;
            if (phase === "end") {
              toasts.length = 0;
              banners.length = 0;
            }
          }
          director.diff(consumed, snap.state);
          consumed = snap.state;
          consumedSeq = snap.seq;
        }
        // Interpolate between the snapshots around renderS.
        let ai = 0;
        for (let i = snaps.length - 1; i >= 0; i--)
          if (snaps[i].S <= renderS) {
            ai = i;
            break;
          }
        const a = snaps[ai], b = snaps[Math.min(ai + 1, snaps.length - 1)];
        const span = b.S - a.S;
        const t = span > 1e-6 ? clamp((renderS - a.S) / span, 0, 1) : 0;
        const view = blend(a.state, b.state, t, span, renderS, a.S, b.S, latest.state);
        S.view = view;
        director.update(view, dt);
        for (let i = timers.length - 1; i >= 0; i--)
          if (timers[i].at <= now) {
            const fn = timers[i].fn;
            timers.splice(i, 1);
            fn();
          }
        particles.update(dt);
        trauma = Math.max(0, trauma - dt * 1.7);
        const shake = 9 * trauma * trauma;
        fx.shakeX = shake * (Math.sin(now * 47.3) * 0.6 + Math.sin(now * 23.1) * 0.4);
        fx.shakeY = shake * (Math.cos(now * 41.7) * 0.6 + Math.sin(now * 19.9) * 0.4);
        fx.phaseAge = phase === null ? Infinity : now - phaseStart;
        fx.prevPhase = prevPhase;
        drawScene(view, waits ? { time: now, fx, gameplayOnly: true } : { time: now, fx });
        if (waits) {
          // The game moves up a little, so that its action is above the title.
          const w = canvas.width, h = canvas.height, lift = Math.round(show.lift * h);
          if (lift) ctx.drawImage(ctx.canvas, 0, lift, w, h - lift, 0, 0, w, h - lift);
          if (show.dark > 0) {ctx.fillStyle = `rgba(7,9,15,${show.dark})`; ctx.fillRect(0, 0, w, h);}
          renderLobbyCard(ctx, lobby, { time: now, floor: 1 - show.lift });
        }
        while (banners.length && S.now - banners[0].t0 > banners[0].dur) banners.shift();
        while (toasts.length && S.now - toasts[0].t0 > toasts[0].dur) toasts.shift();
      }
    } catch (error) {
      if (!errorLogged) {
        errorLogged = true;
        console.error("Controller+ scene frame failed:", error);
      }
    }
    // Frame statistics.
    stats.frameMs = lerp(stats.frameMs || 0, performance.now() - t0, 0.05);
    stats.frames++;
    if (!stats.windowStart) stats.windowStart = now;
    if (now - stats.windowStart >= 1) {
      stats.fps = stats.frames / (now - stats.windowStart);
      stats.frames = 0;
      stats.windowStart = now;
    }
  }

  return {
    canvas,
    push,
    setLobby(info) {
      lobby = info || null;
    },
    start() {
      if (running) return;
      running = true;
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    enableAudio() {
      return sound ? sound.enable() : false;
    },
    setMuted(on) {
      sound?.setMuted(on);
    },
    get muted() {
      return sound ? sound.muted : true;
    },
    get audioEnabled() {
      return !!sound?.enabled;
    },
    setMusic(on) {
      sound?.setMusic(on);
    },
    /** The game that plays itself behind the lobby's title, or null. */
    get attract() {
      return live ? null : show;
    },
    /** The interpolated public state drawn in the latest frame (null in the lobby). */
    get view() {
      return live && snaps.length ? S.view : null;
    },
    /** Forward a press on the shown canvas (in its pixels) or a key to a 3D renderer's own controls,
     *  such as Rally Court's How to play. Returns true when the renderer used it. */
    pointer(x, y) { return !!custom?.pointer?.(x, y); },
    key(event) { return !!custom?.key?.(event); },
    stats() {
      return { fps: Math.round(stats.fps * 10) / 10, frameMs: Math.round(stats.frameMs * 100) / 100, particles: particles.items.length, renderLagMs: Math.round(stats.renderLag * 1000), snapshotIntervalMs: Math.round((stats.interval || 0) * 1000), canvas: `${canvas.width}x${canvas.height}`, renderer: rendererId, loading: !!loading && !custom && !rendererError, error: rendererError?.message || null, ...custom?.stats() };
    },
    /** Stops the loop and closes the audio context. */
    destroy() {
      this.stop();
      destroyed = true;
      custom?.dispose();
      sound?.close();
    },
  };
}
