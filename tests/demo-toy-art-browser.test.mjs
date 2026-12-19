// The gun games draw toys, and the sight is always seen whole. Real pixels of the two shooters'
// own pages in headless Chrome, driven by the keyboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {startShooterHost} from '../examples/games/shooter-host.mjs';
import * as runAndGun from '../examples/games/run-and-gun.mjs';
import {paintPrizeCrate, PRIZE_COLOURS} from '../examples/games/toy-art.mjs';

const chrome = await findChrome();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const hold = (app, buttons) => {const input = NEUTRAL(); for (const i of buttons) input.buttons[i] = 1; app.binding.inputs.keyboard = input;};
async function play(app, seconds, buttons = []) {
  for (let t = 0; t < seconds; t += 1 / 30) {hold(app, buttons); app.advance(1 / 30); if (Math.round(t * 30) % 6 === 0) await delay(4);}
  hold(app, []);
}
// Colours in a box of the page's canvas, as fractions of its size: the blaster's toy teal, against
// the neutral greys and near-blacks of gun metal (measured: the old revolver was a tenth of this
// box, the sand and the town have neither).
const palette = box => `(() => {const c=document.querySelector('canvas'),x=Math.round(c.width*${box[0]}),y=Math.round(c.height*${box[1]}),
  w=Math.round(c.width*${box[2]}),h=Math.round(c.height*${box[3]}),d=c.getContext('2d').getImageData(x,y,w,h).data;let toy=0,metal=0,all=0;
  for(let i=0;i<d.length;i+=4){const [r,g,b]=[d[i],d[i+1],d[i+2]],hi=Math.max(r,g,b),lo=Math.min(r,g,b);all++;
    if(g>r+50&&b>r+40)toy++; else if(hi-lo<30&&hi<180)metal++;}
  return {toy:toy/all,metal:metal/all};})()`;

test('Run and Gun Demo holds a toy blaster: bright toy colours at the foot of the screen, no gun metal',
  {skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 120000}, async () => {
  const app = await startShooterHost({manual: true, port: Number(process.env.TOY_ART_TEST_PORT || 49241), game: runAndGun});
  try {await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
    const page = await driver.openPage(app.origin + '/sdk/examples/games/shooter.html', {width: 1280, height: 720});
    await play(app, 3.8);
    assert.equal(app.game.public.stage, 'play');
    await page.waitFor(`window.shooterFrame?.stage==='play' && window.shooterStats?.gun==='revolver'`); await delay(200);
    const blaster = await page.evaluate(palette([.656, .736, .203, .264]));
    assert.ok(blaster.toy > .05, 'the blaster is drawn in toy colours: ' + JSON.stringify(blaster));
    assert.ok(blaster.metal < .02, 'no grey gun metal at the foot of the screen: ' + JSON.stringify(blaster));
    Object.assign(app.game.public, {gun: 'gatling', ammo: 200, crate: false});
    await play(app, .6, [0]);
    await page.waitFor(`window.shooterStats?.gun==='gatling'`); await delay(200);
    const drum = await page.evaluate(palette([.6, .7, .3, .3]));
    assert.ok(drum.metal < .02, 'the 200-shot toy has no gun metal either: ' + JSON.stringify(drum));
  });} finally {await app.close();}
});

test('Shooter Demo: aimed into the top right corner, the sight is drawn whole and over the score panel',
  {skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 120000}, async () => {
  const app = await startShooterHost({manual: true, port: Number(process.env.TOY_ART_TEST_PORT_2 || 49242)});
  try {await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
    const page = await driver.openPage(app.origin + '/sdk/examples/games/shooter.html', {width: 1280, height: 720});
    await play(app, 3.8);
    await play(app, 2.5, [12, 15]);
    const aim = app.game.public.aim;
    assert.ok(aim[0] > .97 && aim[1] < .03, 'the arrow keys took the aim into the corner: ' + aim);
    await waitFor(async () => (await page.evaluate('window.shooterStats?.sight'))?.[0] > 1100);
    const {sight, crosshair} = await page.evaluate('window.shooterStats');
    const r = 17 * 1.5;
    assert.ok(crosshair[0] > 1280 - r || crosshair[1] < r, 'the aim itself is at the edge');
    assert.ok(sight[0] + r <= 1280 && sight[1] - r >= 0, 'the whole sight is on the screen: ' + sight);
    // The sight's red centre dot is drawn on top: the dark score panel sits under it.
    const dot = await page.evaluate(`Array.from(document.querySelector('canvas').getContext('2d').getImageData(${Math.round(sight[0])},${Math.round(sight[1])},1,1).data)`);
    assert.ok(dot[0] > 180 && dot[1] < 110, 'the centre of the sight is its red dot: ' + dot);
  });} finally {await app.close();}
});

test('The prize crate is painted in its three toy colours and stars, with no cartridges', () => {
  const fills = new Set(), shapes = [];
  const ctx = new Proxy({}, {
    set(target, key, value) {if (key === 'fillStyle' || key === 'strokeStyle') fills.add(value); target[key] = value; return true;},
    get(target, key) {if (key in target) return target[key]; return () => {shapes.push(key);};},
  });
  paintPrizeCrate(ctx, 256, 168, 'sans-serif');
  for (const colour of PRIZE_COLOURS) assert.ok(fills.has(colour), colour);
  assert.ok(![...fills].some(c => ['#727d48', '#3f4728', '#e9b949', '#b8862d'].includes(c)), 'no olive box or brass rounds: ' + [...fills]);
  assert.ok(shapes.filter(s => s === 'lineTo').length >= 50, 'five stars are drawn');
});
