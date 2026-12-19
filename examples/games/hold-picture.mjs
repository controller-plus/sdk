// How to aim the phone at the screen, for the screens that line a gun up (Shooter Demo and Run
// and Gun Demo). Two cards side by side show a person aiming the phone at the target the game asks
// for: one from the hip, one held up like a gun. Players line the gun up the way they will play,
// from where they will play, because these shots teach the game where the screen is from there.

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif', GOLD = '#ffd75e', PAPER = '#fff8ea';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

// Load only when a player reaches the line-up. The target and instructions work while the picture loads.
let poseSheet;
function illustration() {
  if (!poseSheet && typeof Image !== 'undefined') {
    poseSheet = new Image();
    poseSheet.decoding = 'async';
    poseSheet.src = new URL('../../assets/instructions/phone-poses.webp', import.meta.url).href;
  }
  return poseSheet?.complete && poseSheet.naturalWidth > 0 ? poseSheet : null;
}

function drawCard(ctx, {x, y, w, h, panel, caption, aim, side}) {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, Math.min(9, h * .06));
  ctx.clip();
  ctx.fillStyle = '#eed9b3';
  ctx.fillRect(0, 0, w, h);
  const footer = Math.min(h * .25, Math.max(20, h * .15));
  const pictureHeight = h - footer;
  const sheet = illustration();
  ctx.save();
  if (side < 0) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  if (sheet) {
    const sourceWidth = sheet.naturalWidth / 2;
    const scale = Math.min(w / sourceWidth, pictureHeight / sheet.naturalHeight);
    const width = sourceWidth * scale, height = sheet.naturalHeight * scale;
    ctx.translate((w - width) / 2, (pictureHeight - height) / 2);
    ctx.drawImage(sheet, panel * sourceWidth, 0, sourceWidth, sheet.naturalHeight, 0, 0, width, height);
    // The small television in each illustration mirrors the current target on the real screen.
    ctx.scale(width, height);
    ctx.beginPath();
    ctx.moveTo(.073, .405); ctx.lineTo(.216, .438); ctx.lineTo(.216, .693); ctx.lineTo(.073, .725);
    ctx.closePath(); ctx.fillStyle = '#375d77'; ctx.fill();
    const u = side < 0 ? 1 - aim[0] : aim[0];
    const tx = .078 + u * .132, top = .412 + u * .033, bottom = .716 - u * .032;
    ctx.translate(tx, top + aim[1] * (bottom - top));
    ctx.scale(1 / width, 1 / height);
    rings(ctx, Math.max(2, Math.min(width, height) * .025));
  } else {
    ctx.translate(w / 2, pictureHeight / 2);
    rings(ctx, Math.min(w, pictureHeight) * .16);
  }
  ctx.restore();
  ctx.fillStyle = '#22383b';
  ctx.fillRect(0, pictureHeight, w, footer);
  ctx.font = `700 ${Math.max(9, Math.round(footer * .55))}px ${FONT}`;
  ctx.fillStyle = PAPER; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(caption, w / 2, pictureHeight + footer / 2, w - 8);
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
  const title = 'Choose a grip. Stay in that spot as you play.';
  loud(ctx, title, width / 2, cards.title, fit(title, (compact ? 19 : 22) * k));
  // The target the people aim at follows the game's, swinging over as a new one comes up.
  const ease = t => 1 - (1 - clamp(t, 0, 1)) ** 3, swing = ease((now - stageAt) / .45), from = spots[Math.max(0, step - 1)], to = spots[step];
  const aim = [from[0] + (to[0] - from[0]) * swing, from[1] + (to[1] - from[1]) * swing];
  ['From the hip', 'At chest height'].forEach((caption, panel) => {
    drawCard(ctx, {x: cards.x + panel * (cards.w + cards.gap), y: cards.y, w: cards.w, h: cards.h, panel, caption, aim, side});
  });
  ctx.restore();
}
