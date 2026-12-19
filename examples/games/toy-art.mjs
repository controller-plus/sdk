// Toy art shared by Shooter Demo and Run and Gun Demo: the prize crate that holds the 200-shot
// toy. Drawn like a fairground prize box (bright paint, a cream border, stars), never like an
// ammunition box.
export const PRIZE_COLOURS = ['#d8452f', '#fff4dc', '#ffd24a'];

/** Paints the prize crate's face on a canvas of `w` by `h` (256 by 168 is the size it is made at). */
export function paintPrizeCrate(c, w, h, font) {
  const [red, cream, gold] = PRIZE_COLOURS;
  c.fillStyle = red; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#b5341f'; c.lineWidth = 3; for (const y of [h / 3, 2 * h / 3]) {c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();}
  c.strokeStyle = cream; c.lineWidth = 14; c.beginPath(); c.roundRect(9, 9, w - 18, h - 18, 10); c.stroke();
  c.fillStyle = cream; c.font = `800 46px ${font}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('GATLING', w / 2, h * .36);
  for (let i = 0; i < 5; i++) {
    const x = w / 2 + (i - 2) * 34, y = h * .7, r = i === 2 ? 17 : 13;
    c.fillStyle = gold; c.beginPath();
    for (let k = 0; k < 10; k++) {const a = -Math.PI / 2 + k * Math.PI / 5, d = k % 2 ? r * .45 : r; c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);}
    c.closePath(); c.fill();
  }
}
