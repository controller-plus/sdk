import { display, colors, count } from '/display.mjs';

const meta = await (await fetch('/meta.json')).json();
await new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = meta.localPhaser ? '/phaser.js' : 'https://cdn.jsdelivr.net/npm/phaser@3.90.0/dist/phaser.min.js';
  script.onload = resolve; script.onerror = () => reject(new Error('Could not load Phaser 3.90.0.'));
  document.head.append(script);
});
const stage = document.querySelector('#stage'); stage.replaceChildren();
let scene, state;
new Phaser.Game({ type: Phaser.CANVAS, width: 900, height: 560, parent: stage, backgroundColor: '#142a38',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: { create() { scene = this; this.art = this.add.graphics(); this.labels = this.add.text(26, 24, 'Collect the gold disc', { fontSize: '22px', color: '#d5edf4' }); },
    update() {
      if (!state || !scene) return;
      const g = this.art; g.clear(); g.lineStyle(1, 0x294553);
      for (let x = 0; x < 900; x += 50) g.lineBetween(x, 0, x, 560);
      for (let y = 0; y < 560; y += 50) g.lineBetween(0, y, 900, y);
      g.fillStyle(0xffd16f); g.fillCircle(state.coin.x, state.coin.y, 12);
      state.players.forEach((p, i) => {
        g.fillStyle(Phaser.Display.Color.HexStringToColor(colors[i % 2]).color); g.fillCircle(p.x, p.y, 22);
        g.lineStyle(3, 0xffffff, .6); g.strokeCircle(p.x, p.y, 22);
      });
    } } });
await display(value => {
  state = value;
  document.querySelector('#score').textContent = value.players.map(p => `${p.id}: ${count(p.score, 'disc')} · ${count(p.dashes, 'dash', 'dashes')}`).join('   |   ');
});
