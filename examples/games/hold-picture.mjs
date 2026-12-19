// How to aim the phone at the screen, for the screens that line a gun up (Shooter Demo and Run
// and Gun Demo). Two cards side by side show a person aiming the phone at the target the game asks
// for: one from the hip, one held up like a gun. Players line the gun up the way they will play,
// from where they will play, because these shots teach the game where the screen is from there.

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif', GOLD = '#ffd75e', PAPER = '#fff8ea';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

/** A closed smooth outline through points (a Catmull-Rom curve). */
function smooth(ctx, pts) {
  const n = pts.length, at = i => pts[(i + n) % n];
  ctx.beginPath(); ctx.moveTo(...pts[0]);
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  ctx.closePath();
}
/** A limb from a to b that narrows from `wa` across to `wb`, with round ends. */
function capsule(ctx, a, b, wa, wb) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, turn = Math.atan2(ny, nx);
  ctx.beginPath();
  ctx.moveTo(a[0] + nx * wa / 2, a[1] + ny * wa / 2); ctx.lineTo(b[0] + nx * wb / 2, b[1] + ny * wb / 2);
  ctx.arc(b[0], b[1], wb / 2, turn, turn - Math.PI, true);
  ctx.lineTo(a[0] - nx * wa / 2, a[1] - ny * wa / 2);
  ctx.arc(a[0], a[1], wa / 2, turn - Math.PI, turn - Math.PI * 2, true);
  ctx.closePath();
}
/** Where the elbow of an arm from shoulder `s` to wrist `h` goes (upper arm `a`, forearm `b`
 *  long): of the two places it could be, the lower and further back one. */
function elbow(s, h, a, b) {
  const dx = h[0] - s[0], dy = h[1] - s[1], reach = Math.min(Math.hypot(dx, dy), a + b - .01);
  const base = Math.atan2(dy, dx), bend = Math.acos(clamp((a * a + reach * reach - b * b) / (2 * a * reach), -1, 1));
  const [e1, e2] = [base + bend, base - bend].map(t => [s[0] + Math.cos(t) * a, s[1] + Math.sin(t) * a]);
  const score = e => (e[1] - s[1]) + .6 * (e[0] - s[0]);
  return score(e1) > score(e2) ? e1 : e2;
}
const toward = (from, to, length) => {const dx = to[0] - from[0], dy = to[1] - from[1], d = Math.hypot(dx, dy) || 1; return [from[0] + dx / d * length, from[1] + dy / d * length];};

// The person, in profile facing left, in hundredths of their height with the feet at 0: an adult
// seven and a half heads tall in a long-sleeved shirt and jeans. Flat colours, the far side a
// shade darker, no outlines. The phone is a little larger than life so that it reads from a sofa.
const SKIN = '#e9b48e', SKIN_FAR = '#cd9571', HAIR = '#3a2417', SHIRT = '#2f8f9d', SHIRT_FAR = '#22707b', JEANS = '#41618c', JEANS_FAR = '#2f486b', SHOE = '#2b2a31', SOLE = '#ebe5da';
const HEAD = [[0, -6.9], [3.9, -5.9], [5.8, -3.4], [6, .6], [4.5, 3.9], [1.4, 5.6], [-1.4, 6.2], [-3.9, 6.3], [-5, 5], [-5.1, 3.3], [-5.4, 2.2], [-6.6, 1.5], [-5.8, -.5], [-5.8, -1.9], [-5, -4.6], [-2.9, -6.5]];
const HAIR_CAP = [[-5.3, -3.4], [-4.4, -6.4], [-.4, -7.7], [4.3, -6.8], [6.6, -3.6], [6.7, .4], [5.6, 3.4], [4, 2.4], [2.9, -.6], [-.4, -3], [-3.2, -3]];
const TORSO = [[-2.8, -84.4], [-5.6, -80.8], [-6.9, -75.4], [-6.3, -70], [-5.6, -63.5], [-5.8, -58], [-5.4, -54.4], [6.2, -54.4], [5.4, -60], [5.9, -67], [7.1, -75], [6.1, -81.4], [3, -85.2]];
const HIPS = [[-5.6, -55.5], [-5.4, -51.4], [-4.2, -47.8], [3.4, -47.6], [6.6, -49.8], [7, -53.6], [6.2, -55.8]];
const FOOT = [[2.2, -1.4], [2.9, 1.6], [2.6, 4.5], [-10.4, 4.5], [-10.9, 3], [-9.2, 1.4], [-4.4, 0], [-1.6, -1.6]];
const PHONE = {length: 11, height: 5};
function leg(ctx, hip, knee, ankle, color) {
  ctx.fillStyle = color;
  capsule(ctx, hip, knee, 10.4, 6.8); ctx.fill(); capsule(ctx, knee, ankle, 6.8, 4.2); ctx.fill();
  // The calf, fuller behind the shin.
  const calf = [knee[0] + (ankle[0] - knee[0]) * .32 + .5, knee[1] + (ankle[1] - knee[1]) * .32];
  ctx.beginPath(); ctx.ellipse(calf[0], calf[1], 3.3, 6.5, Math.atan2(ankle[0] - knee[0], knee[1] - ankle[1]), 0, Math.PI * 2); ctx.fill();
  smooth(ctx, FOOT.map(([fx, fy]) => [ankle[0] + fx, ankle[1] + fy])); ctx.fillStyle = SHOE; ctx.fill();
  ctx.fillStyle = SOLE; ctx.beginPath(); ctx.roundRect(ankle[0] - 10.6, ankle[1] + 3.7, 13.1, .9, .4); ctx.fill();
}
function arm(ctx, shoulder, wrist, color) {
  const at = elbow(shoulder, wrist, 17.5, 15.5), end = toward(at, wrist, Math.min(15.5, Math.hypot(wrist[0] - at[0], wrist[1] - at[1])));
  ctx.fillStyle = color; capsule(ctx, shoulder, at, 5.4, 4.3); ctx.fill(); capsule(ctx, at, end, 4.3, 3.4); ctx.fill();
  return end;
}
/**
 * The person standing with their feet at (x, y), `tall` pixels high, facing left (dir 1) or right
 * (-1), aiming the phone at `aim` (a point on the screen): `pose` 'hip' holds it at the waist,
 * 'gun' up in front of the eyes with the arms out. `flash` (0 to 1) as FIRE is pressed. Returns
 * the far end of the phone.
 */
function drawPerson(ctx, x, y, tall, dir, pose, aim, now, flash) {
  const k = tall / 100, gun = pose === 'gun', breathe = Math.sin(now * 1.7 + (gun ? 1.3 : 0)) * .22;
  ctx.save(); ctx.translate(x, y); ctx.scale(k * dir, k);
  const target = [(aim[0] - x) / (k * dir), (aim[1] - y) / k];
  const grip = gun ? [-27.5, -85.5 + breathe] : [-14, -59 + breathe];
  const angle = Math.atan2(target[1] - grip[1], target[0] - grip[0]), along = [Math.cos(angle), Math.sin(angle)], down = [along[1], -along[0]];
  // down must point below the phone whichever way it aims.
  if (down[1] < 0) {down[0] = -down[0]; down[1] = -down[1];}
  const local = (u, v) => [grip[0] + along[0] * u + down[0] * v, grip[1] + along[1] * u + down[1] * v];
  const L = PHONE.length, H = PHONE.height, shoulderNear = [.4, -79.5 + breathe], shoulderFar = [1.4, -80 + breathe];
  // Behind: the far leg, a step back, and the far arm to the gun hand round the phone's near end.
  leg(ctx, [1.6, -50], [3.1, -27], [4.6, -4.5], JEANS_FAR);
  const wristFar = arm(ctx, shoulderFar, local(-1.2, 1.5), SHIRT_FAR);
  ctx.fillStyle = SKIN_FAR; smooth(ctx, [wristFar, local(-.6, -1.8), local(1.8, -1.2), local(2.2, 2.2), local(.4, 3.2)]); ctx.fill();
  // The body: hips and the near leg a step forward, the shirt, the neck and the head.
  ctx.fillStyle = JEANS; smooth(ctx, HIPS); ctx.fill();
  leg(ctx, [-.6, -50], [-2.6, -27], [-3.6, -4.5], JEANS);
  ctx.fillStyle = SHIRT; smooth(ctx, TORSO.map(([px, py]) => [px, py + breathe * .6])); ctx.fill();
  const tilt = gun ? -.12 : -.03, headAt = gun ? [-1.7, -92.6 + breathe] : [-.5, -93.1 + breathe];
  ctx.fillStyle = SKIN; capsule(ctx, [.6, -84 + breathe], [headAt[0] + .5, headAt[1] + 4], 4.4, 4.2); ctx.fill();
  ctx.save(); ctx.translate(...headAt); ctx.rotate(tilt);
  smooth(ctx, HEAD); ctx.fillStyle = SKIN; ctx.fill();
  smooth(ctx, HAIR_CAP); ctx.fillStyle = HAIR; ctx.fill();
  ctx.fillStyle = SKIN_FAR; ctx.beginPath(); ctx.ellipse(1.7, .7, 1.15, 1.7, -.15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2a1a12'; ctx.beginPath(); ctx.ellipse(-3.5, -.7, .5, .62, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // The phone on its long edge, its screen towards us: the Remote held like a gun, FIRE at the
  // top by the hand and the stick at the far end.
  ctx.save(); ctx.transform(along[0], along[1], down[0], down[1], grip[0], grip[1]);
  ctx.fillStyle = '#26242b'; ctx.beginPath(); ctx.roundRect(-1.6, -H / 2 - .35, L + .7, H + .7, 1.3); ctx.fill();
  ctx.fillStyle = '#ddd8cc'; ctx.beginPath(); ctx.roundRect(-1.25, -H / 2, L, H, 1); ctx.fill();
  ctx.fillStyle = '#b9c8a2'; ctx.fillRect(2.4, -H / 2 + .6, L - 7.4, 1.5); ctx.fillRect(2.4, .3, L - 7.4, 1.6);
  ctx.fillStyle = '#f2b632'; ctx.beginPath(); ctx.arc(.55, -.85, 1.05, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d64a45'; ctx.beginPath(); ctx.arc(.55, 1.45, .6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3d3a40'; ctx.beginPath(); ctx.arc(L - 3.2, -.95, 1.05, 0, Math.PI * 2); ctx.fill();
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,236,170,${flash})`; ctx.beginPath();
    for (let i = 0; i < 10; i++) {const a = i * Math.PI / 5, r = i % 2 ? 1.2 : 3.2 * (.6 + flash * .4); ctx.lineTo(L + .4 + Math.cos(a) * r, Math.sin(a) * r);}
    ctx.fill();
  }
  ctx.restore();
  // In front: the gun hand's thumb on FIRE, and the near arm, its hand under the phone by the gun
  // hand, as a two-handed grip.
  ctx.fillStyle = SKIN; capsule(ctx, local(-.9, -1.9), local(.9, -1.2), 1.7, 1.5); ctx.fill();
  const wristNear = arm(ctx, shoulderNear, local(1.4, 4.3), SHIRT);
  smooth(ctx, [wristNear, local(1.6, 1.9), local(4.4, 2.1), local(5.6, 3.4), local(3.6, 4.9)]); ctx.fillStyle = SKIN; ctx.fill();
  ctx.restore();
  const tip = local(L - .6, 0);
  return [x + tip[0] * k * dir, y + tip[1] * k];
}
function target(ctx, x, y, r) {
  [['#fff8ea', 1], ['#c8402f', .72], ['#fff8ea', .46], ['#c8402f', .2]].forEach(([fill, s]) => {ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r * s, 0, Math.PI * 2); ctx.fill();});
}
/**
 * One card: a screen on a stand showing the line-up's targets, the one to shoot in red, and the
 * person aiming the phone at it, a dashed line from the phone to the target. (x, y, w, h) is the
 * card; `aim` the target to shoot, as fractions of the screen; `side` -1 mirrors it for a left hand.
 */
function drawCard(ctx, {x, y, w, h, pose, caption, spots, step, aim, now, flash, side}) {
  ctx.save();
  ctx.shadowColor = '#0008'; ctx.shadowBlur = h * .08; ctx.shadowOffsetY = h * .025;
  ctx.fillStyle = '#f4ead8'; ctx.beginPath(); ctx.roundRect(x, y, w, h, h * .07); ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.strokeStyle = '#cdb894'; ctx.lineWidth = Math.max(1, h * .008); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, h * .07); ctx.clip();
  // The screen, on the side the person faces.
  const tw = w * .4, th = tw * 9 / 16, tx = side > 0 ? x + w * .05 : x + w * .95 - tw, ty = y + h * .1, frame = th * .07;
  ctx.fillStyle = '#26242b'; ctx.beginPath(); ctx.roundRect(tx - frame, ty - frame, tw + frame * 2, th + frame * 2, frame * 1.2); ctx.fill();
  ctx.fillRect(tx + tw / 2 - frame * .8, ty + th + frame, frame * 1.6, th * .16); ctx.beginPath(); ctx.roundRect(tx + tw / 2 - tw * .16, ty + th * 1.14 + frame, tw * .32, frame * 1.1, frame * .5); ctx.fill();
  const glass = ctx.createLinearGradient(tx, ty, tx, ty + th); glass.addColorStop(0, '#dcecef'); glass.addColorStop(1, '#b9d3d8');
  ctx.fillStyle = glass; ctx.fillRect(tx, ty, tw, th);
  const on = ([u, v]) => [tx + u * tw, ty + v * th], r = th * .11;
  spots.forEach((spot, i) => {
    if (i === step) return;
    const [sx, sy] = on(spot);
    if (i < step) {ctx.globalAlpha = .55; target(ctx, sx, sy, r * .55); ctx.globalAlpha = 1;}
    else {ctx.strokeStyle = '#6f8f95'; ctx.lineWidth = Math.max(1, r * .14); ctx.setLineDash([r * .3, r * .3]); ctx.beginPath(); ctx.arc(sx, sy, r * .7, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);}
  });
  const [ax, ay] = on(aim);
  target(ctx, ax, ay, r * (1 + flash * .12));
  if (flash > 0) {ctx.strokeStyle = `rgba(255,214,94,${flash})`; ctx.lineWidth = r * .22; ctx.beginPath(); ctx.arc(ax, ay, r * (1.9 - flash * .7), 0, Math.PI * 2); ctx.stroke();}
  // The person, and the line from the phone to the target.
  const far = drawPerson(ctx, side > 0 ? x + w * .8 : x + w * .2, y + h * .955, h * .9, side, pose, [ax, ay], now, flash);
  ctx.save(); ctx.lineCap = 'round'; ctx.setLineDash([h * .035, h * .035]); ctx.lineDashOffset = now * h * .2;
  const end = toward([ax, ay], far, r * 1.25);
  for (const [color, width] of [['#2b1d14', h * .022], [GOLD, h * .011]]) {ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(...far); ctx.lineTo(...end); ctx.stroke();}
  ctx.restore();
  // What the card shows, under the screen.
  let size = h * .105; ctx.font = `800 ${Math.round(size)}px ${FONT}`;
  const wide = ctx.measureText(caption).width; if (wide > tw * 1.1) {size *= tw * 1.1 / wide; ctx.font = `800 ${Math.round(size)}px ${FONT}`;}
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#2b1d14';
  ctx.fillText(caption, tx + tw / 2, y + h * .74);
  ctx.restore();
}

/** Words that read on any picture: light on a dark edge. */
function loud(ctx, value, x, y, size, color = PAPER, align = 'center') {
  ctx.font = `800 ${Math.round(size)}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size * .2); ctx.strokeStyle = '#2b1a12'; ctx.strokeText(value, x, y); ctx.fillStyle = color; ctx.fillText(value, x, y);
}
function rings(ctx, r) {
  [['#fff8ea', 1], ['#c8402f', .8], ['#fff8ea', .58], ['#c8402f', .36], ['#fff8ea', .14]].forEach(([fill, k]) => {ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(0, 0, r * k, 0, Math.PI * 2); ctx.fill();});
}
/**
 * The screen that lines a gun up: one target at a time (the middle, then the corner targets),
 * the words for it, and at the foot of the screen two cards: a person aiming the phone at that
 * target from the hip, and the same person holding it up like a gun. The target to shoot is a
 * fairground target on a stick that pops up, sways, and is closed in on by four brackets; it
 * jolts each time the people on the cards fire, so that aiming and firing read as one thing.
 * `field` is the 16:9 playfield on the screen; `stage` is the game's ('centre', 'corner1', ...)
 * and `stageAt` the time (seconds, as `now`) it began; `targets` the corner targets; `side` 1 for
 * a right hand (the people face left), -1 for a left hand. `pad` is kept for callers; the cards
 * are the same with or without a stick.
 */
export function drawLineup(ctx, {field, width, height, compact, unit, now, stage, stageAt = 0, targets, side = 1, pad = false, names = []}) {
  const onField = (u, v) => [field.x + u * field.w, field.y + v * field.h];
  const spots = [[.5, .5], ...targets], step = stage === 'centre' ? 0 : Number(stage.slice(6)) || 0;
  const k = compact ? Math.max(unit, width / 620) : unit, r = 46 * k, press = (now * .9) % 1;
  ctx.save();
  ctx.fillStyle = '#1a0f0a80'; ctx.fillRect(0, 0, width, height);
  // Targets already shot keep a small mark with a hole in it; those to come are a faint ring.
  spots.forEach(([u, v], i) => {
    const [x, y] = onField(u, v);
    if (i < step) {ctx.save(); ctx.globalAlpha = .9; ctx.translate(x, y); rings(ctx, 20 * k); ctx.fillStyle = '#1a0f0a'; ctx.beginPath(); ctx.arc(3 * k, -2 * k, 5 * k, 0, Math.PI * 2); ctx.fill(); ctx.restore();}
    else if (i > step) {ctx.strokeStyle = '#fff8ea59'; ctx.lineWidth = 3 * k; ctx.setLineDash([8 * k, 8 * k]); ctx.beginPath(); ctx.arc(x, y, 30 * k, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);}
  });
  // The target to shoot: up on its stick with a bounce, swaying, closed in on, jolted by FIRE.
  {
    const [x, y] = onField(...spots[step]), age = Math.max(0, now - stageAt), up = age < .5 ? 1 + 1.7 * (age / .5 - 1) ** 3 + .7 * (age / .5 - 1) ** 2 : 1;
    const jolt = press < .2 ? 1 - press / .2 : 0, sway = Math.sin(now * 2.4) * .06 - jolt * .1, foot = y + r * 1.9;
    ctx.save(); ctx.translate(x, foot); ctx.rotate(sway); ctx.scale(clamp(up, .05, 1.2), clamp(up, .05, 1.2));
    ctx.fillStyle = '#5b3a24'; ctx.strokeStyle = '#2b1a12'; ctx.lineWidth = 3 * k;
    ctx.beginPath(); ctx.roundRect(-5 * k, -r * 1.9, 10 * k, r * 1.9, 4 * k); ctx.fill(); ctx.stroke();
    ctx.translate(0, -r * 1.9); ctx.scale(1 - jolt * .1, 1 - jolt * .1);
    ctx.shadowColor = '#000a'; ctx.shadowBlur = r * .35; rings(ctx, r); ctx.shadowColor = 'transparent';
    ctx.lineWidth = 3 * k; ctx.strokeStyle = '#2b1a12'; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    if (jolt > 0) {ctx.fillStyle = '#1a0f0a'; ctx.beginPath(); ctx.arc(r * .12, -r * .08, r * .1, 0, Math.PI * 2); ctx.fill();}
    ctx.restore();
    if (press < .2) {const f = press / .2; ctx.strokeStyle = `rgba(255,236,180,${1 - f})`; ctx.lineWidth = 5 * k; ctx.beginPath(); ctx.arc(x, y, r * (1.05 + f * .7), 0, Math.PI * 2); ctx.stroke();}
    // Four brackets close in on it, again and again: aim here.
    const close = (now * 1.15) % 1, d = r * (2.2 - close * .95), arm = r * .42;
    ctx.globalAlpha = .25 + .75 * Math.sin(close * Math.PI); ctx.strokeStyle = GOLD; ctx.lineWidth = 5 * k; ctx.lineCap = 'round';
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {ctx.beginPath(); ctx.moveTo(x + sx * d, y + sy * (d - arm)); ctx.lineTo(x + sx * d, y + sy * d); ctx.lineTo(x + sx * (d - arm), y + sy * d); ctx.stroke();}
    ctx.globalAlpha = 1;
  }
  // One sentence, above the middle of the screen where no target is.
  const [wx, wy] = compact ? [width / 2, Math.max(150 * k, field.y - 150 * k)] : onField(.5, .19);
  // Words as large as they are meant to be, smaller where the screen is too narrow for them.
  const fit = (words, size) => {ctx.font = `800 ${Math.round(size)}px ${FONT}`; const w = ctx.measureText(words).width * 1.06; return w > width - 24 ? size * (width - 24) / w : size;};
  const headline = step === 0 ? 'Point your phone at the target' : `Now the ${names[step - 1] || 'next'} target`;
  loud(ctx, `TARGET ${step + 1} OF ${spots.length}`, wx, wy - 52 * k, 17 * k, GOLD);
  loud(ctx, headline, wx, wy, fit(headline, (compact ? 28 : step === 0 ? 40 : 42) * k));
  loud(ctx, 'and press FIRE', wx, wy + 50 * k, fit('and press FIRE', (compact ? 26 : 34) * k));
  const why = step === 0 ? 'These shots show the game where your screen is' : 'Missed one? CALIBRATE on your phone starts again';
  loud(ctx, why, wx, wy + 90 * k, fit(why, 16 * k), '#e6d3b8');
  // How to hold it: the same person from the hip and up like a gun, aiming at this target. Between
  // the lower corner targets, or under the playfield on a narrow screen.
  let cards;
  if (compact) {
    const gap = 12 * k, top = field.y + field.h + 52 * k, w = (width - gap * 3) / 2;
    cards = {x: gap, y: top, w, h: Math.max(60 * k, Math.min(w * .72, height - top - gap)), gap, title: top - 22 * k};
  } else {
    const [x0, y0] = onField(.215, .7), [x1, y1] = onField(.785, .985), gap = 22 * unit;
    cards = {x: x0, y: y0, w: (x1 - x0 - gap) / 2, h: y1 - y0, gap, title: onField(.5, .668)[1]};
  }
  const title = 'Hold it the way you\'ll play, from where you\'ll play';
  loud(ctx, title, width / 2, cards.title, fit(title, (compact ? 19 : 22) * k));
  // The target the people aim at follows the game's, swinging over as a new one comes up.
  const ease = t => 1 - (1 - clamp(t, 0, 1)) ** 3, swing = ease((now - stageAt) / .45), from = spots[Math.max(0, step - 1)], to = spots[step];
  const aim = [from[0] + (to[0] - from[0]) * swing, from[1] + (to[1] - from[1]) * swing];
  const flash = press < .2 ? 1 - press / .2 : 0;
  [['hip', 'From the hip'], ['gun', 'Up like a gun']].forEach(([pose, caption], i) => drawCard(ctx, {x: cards.x + i * (cards.w + cards.gap), y: cards.y, w: cards.w, h: cards.h, pose, caption, spots, step, aim, now, flash: swing < 1 ? 0 : flash, side}));
  ctx.restore();
}
