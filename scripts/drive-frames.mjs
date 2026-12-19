#!/usr/bin/env node
// Frame-time check for Car Demo and Bumper Circuit, hosted the way controller.plus/play hosts them:
// the game runs in the tab at 30 Hz, createScene draws into an offscreen canvas, and the shown
// canvas gets module.render(ctx, view, {fx}) every animation frame. A scripted driver plays.
//
//   node scripts/drive-frames.mjs --game car-demo --seconds 60 --out frames.json --shots dir
//
// Options: --game car-demo|bumper-circuit, --host play|scene (scene: the scene draws straight
// into the shown canvas, as examples/games/demo.html does), --seconds, --width, --height, --dpr,
// --bots (Bumper Circuit CPU racers), --port (a free local port), --label.
// Prints one JSON summary. Use a quiet machine: frame times measure the whole browser.
import http from 'node:http';
import path from 'node:path';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {withControllerTest, findChrome} from '../testing/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, list) => {
  if (value.startsWith('--')) pairs.push([value.slice(2), list[i + 1]?.startsWith('--') || list[i + 1] === undefined ? '1' : list[i + 1]]);
  return pairs;
}, []));
const game = args.game || 'car-demo', hostKind = args.host || 'play', seconds = Number(args.seconds || 60);
const width = Number(args.width || 1920), height = Number(args.height || 1080), dpr = Number(args.dpr || 1);
const bots = Number(args.bots ?? 3), port = Number(args.port || 49700), warmup = Number(args.warmup || 3);
const shots = args.shots ? path.resolve(args.shots) : null, label = args.label || game;
// --root serves another checkout of the kit (for example an older commit), to compare.
const served = args.root ? path.resolve(args.root) + path.sep : root;

const page = `<!doctype html><meta charset="utf-8"><title>Frames</title>
<style>html,body{margin:0;overflow:hidden;background:#000}canvas{display:block;width:100vw;height:100vh}</style>
<canvas id="game"></canvas><script type="module" src="/frames-page.mjs"></script>`;

// Runs in the page. Everything the harness measures happens here.
const pageModule = `
const q=new URLSearchParams(location.search),id=q.get('game'),hostKind=q.get('host'),bots=Number(q.get('bots'));
// Every animation callback is timed; callbacks in one frame share its timestamp.
const cpu=new Map(),nativeRaf=requestAnimationFrame.bind(window);
window.requestAnimationFrame=cb=>nativeRaf(t=>{const s=performance.now();try{cb(t);}finally{cpu.set(t,(cpu.get(t)||0)+performance.now()-s);}});
const {createScene}=await import('/sdk/examples/games/scene.mjs');
const {GAMES}=await import('/sdk/examples/games/index.mjs');
const {NEUTRAL}=await import('/sdk/src/controls.mjs');
const {racerTrack}=await import('/sdk/examples/games/render.mjs');
// Car Demo's own road when the kit has one, else the shared demo road.
const world=await import('/sdk/examples/games/car-drive.mjs').catch(()=>import('/sdk/examples/games/demo-world.mjs'));
const module=GAMES[id],canvas=document.getElementById('game'),ctx=canvas.getContext('2d');
let sceneCanvas=canvas,scene;
if(hostKind==='play'){
  sceneCanvas=document.createElement('canvas');
  scene=createScene({getContext:(...a)=>sceneCanvas.getContext(...a),get clientWidth(){return canvas.clientWidth;},get clientHeight(){return canvas.clientHeight;},
    get width(){return sceneCanvas.width;},set width(v){sceneCanvas.width=v;},get height(){return sceneCanvas.height;},set height(v){sceneCanvas.height=v;}},{audio:false});
} else scene=createScene(canvas,{audio:false,maxDpr:1});
scene.start();
const names=['Nova','Jet','Comet','Blaze','Echo','Orbit','Rex'];
const human={id:'p1',name:'Kaan'},players=[human,...Array.from({length:id==='bumper-circuit'?bots:0},(_,i)=>({id:'cpu'+i,name:names[i],bot:true}))];
const listeners={};
const fakeHost={players:new Map([[human.id,{id:human.id,name:human.name,connected:true,input:NEUTRAL(),motion:{tilt:'on',receiving:true},source:'phone'}]]),
  on(type,fn){(listeners[type]||=new Set()).add(fn);return()=>listeners[type].delete(fn);},
  setView(){},instruments(){return true;},state(){},playFeedback(){},rumble(){},stopFeedback(){}};
let state,binding,seed=7,roundTime=0,endedFor=0,rounds=0;
function startRound(){binding?.close();state=module.create(players,seed++);binding=module.connect(fakeHost,state,{autoStart:false});roundTime=0;endedFor=0;rounds++;}
startRound();
const clampUnit=v=>Math.max(-1,Math.min(1,v)),wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
// A steady test driver: full gas, follows the road, boosts, visits the dunes and comes back.
function carInput(s,t){
  const p=s.vehicle,input=NEUTRAL(),phase=t%20,ahead=p.z+Math.cos(p.yaw)*28,offset=phase>11&&phase<16?42:0;
  const tx=world.roadX(ahead)+offset,want=Math.atan2(tx-p.x,ahead-p.z),err=wrap(want-p.yaw);
  input.axes[0]=clampUnit(-err*2.6);input.buttons[7]=1;
  if(phase>5&&phase<7.5)input.buttons[0]=1;
  if((t>.5&&t<.6)||(t>1&&t<1.1))input.buttons[5]=1;
  return input;
}
function racerInput(s,t){
  const c=s.cars.find(c=>c.id===human.id),input=NEUTRAL();if(!c)return input;
  let tx,ty;
  if(s.track?.points&&racerTrack){
    // The kit's spline circuit: aim at the centre line a little ahead.
    const T=racerTrack(),k=((c.s|0)+20)%T.n;tx=T.x[k];ty=T.y[k];
  } else {
    const T=s.track,a=Math.atan2((c.y-T.cy)/T.ry,(c.x-T.cx)/T.rx)+.18;tx=T.cx+T.rx*Math.cos(a);ty=T.cy+T.ry*Math.sin(a);
  }
  const err=wrap(Math.atan2(ty-c.y,tx-c.x)-c.angle);
  input.axes[0]=clampUnit(err*2.3);input.buttons[7]=1;if(Math.abs(err)<.2&&t%4<.3)input.buttons[0]=1;
  return input;
}
let tickedAt=performance.now(),playTime=0;
setInterval(()=>{
  const now=performance.now(),dt=Math.min(.1,(now-tickedAt)/1000);tickedAt=now;if(!(dt>0))return;
  playTime+=dt;roundTime+=dt;
  if(state.public.phase==='end'){endedFor+=dt;if(endedFor>3)startRound();}
  else {binding.inputs[human.id]=id==='car-demo'?carInput(state.public,roundTime):racerInput(state.public,roundTime);binding.tick(dt);}
  scene.push(structuredClone(state.public));
},1000/30);
const top={draw(layer,context){if(layer==='top'){context.save();context.setTransform(1,0,0,1,0,0);context.drawImage(sceneCanvas,0,0);context.restore();}}};
function paint(time){
  if(hostKind==='play'){
    if(canvas.width!==sceneCanvas.width)canvas.width=sceneCanvas.width;
    if(canvas.height!==sceneCanvas.height)canvas.height=sceneCanvas.height;
    const view=scene.view,m=view&&GAMES[view.id];
    if(m?.render)m.render(ctx,view,{time:time/1000,fx:top});else ctx.drawImage(sceneCanvas,0,0);
  }
  requestAnimationFrame(paint);
}
requestAnimationFrame(paint);
const gl=document.createElement('canvas').getContext('webgl2'),info=gl?.getExtension('WEBGL_debug_renderer_info');
window.stall=ms=>{const end=performance.now()+ms;while(performance.now()<end);};
window.frames$={gpu:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl?.getParameter(gl.RENDERER)||'none',
  get rounds(){return rounds;},get playTime(){return playTime;},stats:()=>scene.stats(),view:()=>scene.view,
  record(seconds){return new Promise(resolve=>{
    // Wall-clock callback starts, not the rAF argument: headless Chrome keeps that nominal.
    const stamps=[],keys=[];let start=null;
    function sample(t){const now=performance.now();if(start===null)start=now;stamps.push(now);keys.push(t);if(now-start<seconds*1000)nativeRaf(sample);else resolve(summary(stamps,keys));}
    nativeRaf(sample);
  });}};
function pct(list,p){const s=[...list].sort((a,b)=>a-b);return s.length?s[Math.min(s.length-1,Math.floor(p*(s.length-1)))]:0;}
function summary(stamps,keys){
  const gaps=stamps.slice(1).map((t,i)=>t-stamps[i]),work=keys.slice(1).map(t=>cpu.get(t)||0),elapsed=(stamps.at(-1)-stamps[0])/1000;
  const r=n=>Math.round(n*100)/100;
  return {frames:gaps.length,seconds:r(elapsed),fps:r(gaps.length/elapsed),frameMs:{avg:r(gaps.reduce((a,b)=>a+b,0)/gaps.length),p50:r(pct(gaps,.5)),p95:r(pct(gaps,.95)),p99:r(pct(gaps,.99)),max:r(Math.max(...gaps))},
    over33:gaps.filter(g=>g>33.4).length,over20:gaps.filter(g=>g>20).length,
    cpuMs:{avg:r(work.reduce((a,b)=>a+b,0)/work.length),p95:r(pct(work,.95)),p99:r(pct(work,.99)),max:r(Math.max(...work))},
    worst:gaps.map((g,i)=>[r(g),r(work[i]),r((stamps[i+1]-stamps[0])/1000)]).sort((a,b)=>b[0]-a[0]).slice(0,8),
    canvas:[canvas.width,canvas.height],sceneCanvas:[sceneCanvas.width,sceneCanvas.height]};
}
`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/frames.html') return res.writeHead(200, {'Content-Type': 'text/html'}).end(page);
  if (url.pathname === '/frames-page.mjs') return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(pageModule);
  if (url.pathname.startsWith('/sdk/')) {
    const file = path.join(served, decodeURIComponent(url.pathname.slice(5)));
    if (!file.startsWith(served)) return res.writeHead(403).end();
    try {
      const body = await readFile(file), type = file.endsWith('.mjs') || file.endsWith('.js') ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
      return res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'}).end(body);
    } catch {return res.writeHead(404).end();}
  }
  res.writeHead(404).end();
});
await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', resolve);});
const chromePath = await findChrome();
if (!chromePath) throw new Error('Chrome was not found. Set CHROME_PATH.');
let result;
try {
  await withControllerTest({chromePath, timeoutMs: (seconds + warmup + 60) * 1000}, async driver => {
    const tab = await driver.openPage(`http://127.0.0.1:${port}/frames.html?game=${game}&host=${hostKind}&bots=${bots}`, {width, height});
    if (dpr !== 1) await tab.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: dpr, mobile: false});
    await tab.waitFor('!!window.frames$ && !!window.frames$.view()', {timeoutMs: 20000});
    await new Promise(resolve => setTimeout(resolve, warmup * 1000));
    if (shots) await mkdir(shots, {recursive: true});
    const pictures = [];
    const snap = async name => {if (shots) {const file = path.join(shots, `${label}-${name}.png`); await tab.screenshot(file); pictures.push(file);}};
    await snap('start');
    // Self-check: --stall 25 blocks the page for 25 ms once a second; those frames must show.
    if (args.stall) await tab.evaluate(`void setInterval(()=>stall(${Number(args.stall)}),1000)`);
    const recording = tab.evaluate(`frames$.record(${seconds})`);
    const times = args.at ? args.at.split(',').map(Number) : [8, 20];
    for (const at of times) if (shots && at < seconds) setTimeout(() => snap(`t${at}`).catch(() => {}), at * 1000);
    const frames = await recording;
    const stats = await tab.evaluate('frames$.stats()'), gpu = await tab.evaluate('frames$.gpu'), rounds = await tab.evaluate('frames$.rounds');
    result = {label, game, host: hostKind, size: [width, height], dpr, bots: game === 'bumper-circuit' ? bots : 0, gpu, rounds, ...frames, scene: stats, pictures, errors: tab.errors()};
    await tab.close();
  });
} finally {server.close();}
const text = JSON.stringify(result, null, 2);
if (args.out) await writeFile(args.out, text);
console.log(text);
