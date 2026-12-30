import { display, canvas, label, colors } from '/display.mjs';
const ctx = canvas();
await display(state => {
  ctx.fillStyle = '#173c39'; ctx.fillRect(0, 0, 900, 560);
  ctx.lineWidth = 110; ctx.strokeStyle = '#354652'; ctx.beginPath(); ctx.ellipse(450, 280, 290, 170, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2; ctx.strokeStyle = '#d5d8a6'; ctx.setLineDash([14, 14]); ctx.beginPath(); ctx.ellipse(450, 280, 290, 170, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? '#111820' : '#fff'; ctx.fillRect(737, 225 + i * 18, 18, 18); }
  label(ctx, 'THREE LAPS', 382, 265, 24); label(ctx, 'Tilt or drag · Gas · BOOST', 342, 302, 19, '#a8c4c1');
  state.players.forEach((p, i) => {
    const a = p.distance / state.length * Math.PI * 2, lane = p.lane * 35;
    const x = 450 + Math.cos(a) * (290 + lane), y = 280 + Math.sin(a) * (170 + lane);
    ctx.save(); ctx.translate(x, y); ctx.rotate(a + Math.PI / 2); if (p.boosting) { ctx.fillStyle = '#5cc8ff'; ctx.beginPath(); ctx.moveTo(-9, 22); ctx.lineTo(0, 46); ctx.lineTo(9, 22); ctx.fill(); }
    ctx.fillStyle = colors[i % 2]; ctx.fillRect(-13, -22, 26, 44);
    ctx.fillStyle = '#162b38'; ctx.fillRect(-9, -11, 18, 12); ctx.restore(); label(ctx, p.id, x + 20, y, 16);
  });
  document.querySelector('#score').textContent = state.players.map(p => `${p.id}: ${p.laps >= 3 ? 'Finished' : `lap ${p.laps + 1}/3`} · speed: ${Math.round(p.speed)}`).join('   |   ');
});
