import { display, canvas, label, colors, count } from '/display.mjs';
const ctx = canvas();
await display(state => {
  ctx.fillStyle = '#23516e'; ctx.fillRect(0, 0, 900, 560); ctx.fillStyle = '#325b51'; ctx.fillRect(0, 355, 900, 205);
  ctx.strokeStyle = '#9ddbe7'; ctx.lineWidth = 7; ctx.beginPath(); ctx.ellipse(450, 280, 320, 160, 0, 0, Math.PI * 2); ctx.stroke();
  label(ctx, 'Fly through the central ring', 285, 45, 24);
  state.players.forEach((p, i) => {
    ctx.save(); ctx.translate(p.x, p.y); ctx.fillStyle = colors[i % 2]; ctx.beginPath(); ctx.moveTo(0, -25); ctx.lineTo(24, 18); ctx.lineTo(0, 8); ctx.lineTo(-24, 18); ctx.closePath(); ctx.fill(); ctx.restore();
    label(ctx, p.id, p.x + 28, p.y, 17);
    if (p.stall) label(ctx, 'STALL · raise throttle', 30, 490 + i * 28, 19, '#ffd090');
  });
  document.querySelector('#score').textContent = state.players.map(p => `${p.id}: ${count(p.rings, 'ring')} · distance: ${Math.floor(p.distance)}`).join('   |   ');
});
