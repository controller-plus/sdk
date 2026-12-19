import http from 'node:http';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {serveControllerAssets,ControllerHost} from '../adapters/node-host.mjs';
import {withControllerTest} from '../testing/index.mjs';

export const settle=p=>p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
export function orientations() {
  let seed=0x9E3779B97F4A7C15n;
  const next=()=>{seed=BigInt.asUintN(64,seed*6364136223846793005n+1442695040888963407n);return Number(seed>>11n)/2**53*2-1;};
  const out=[];
  while(out.length<512){const q=Array.from({length:4},next),n=Math.hypot(...q);if(n>.2&&n<=1)out.push(q.map(v=>v/n));}
  return out;
}
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">
<link rel="stylesheet" href="/sdk/web/controller.css"><link rel="stylesheet" href="/sdk/web/remote.css">
<html class="playing-remote"><body><div id="turn"><main id="play"><div id="remote"></div></main></div>
<div id="status-card"><button id="status-motion">MOTION</button></div><span class="remote-ready" hidden></span><span class="remote-hint" hidden></span>
<div id="glass" class="remote-aim" style="display:none;left:0;top:0;border:0;width:370px;height:260px"></div>
<script type="module">
import {createRemote} from '/sdk/web/remote.mjs';
import {createMotionGlass} from '/sdk/web/remote-motion-glass.mjs';
import {createPressFeedback} from '/sdk/web/press-feedback.mjs';
import {rotateVector} from '/sdk/src/remote.mjs';
window.rotateVector=rotateVector;
window.glass=createMotionGlass(document.getElementById('glass'));glass.resize(370,260);
let remote,t=0;
DeviceOrientationEvent.requestPermission=DeviceMotionEvent.requestPermission=async()=> 'granted';
window.fixture={
 async mount({connected=false,demonstration=false,haptics=2}={}){
  remote?.destroy();window.vibrations=[];window.centreTicks=0;
  const feedback=createPressFeedback({read:key=>key==='controller-press-haptics'?String(haptics):key==='controller-press-sound'?'off':null,write:()=>{},vibrate:ms=>vibrations.push(ms)});
  window.remote=remote=createRemote({element:document.getElementById('remote'),read:()=>null,onChange:v=>window.latest=v,onEvent:()=>{},onMotion:()=>{},onStatus:()=>{},onMenu:()=>{},onDetails:()=>{},demonstration,
   onCentre:()=>{centreTicks++;feedback.tap('small');}});
  remote.setStatus({connected,name:'PLAYER',player:1,route:'LOCAL · 12 ms',link:connected?'ok':'off'});
  remote.setVisible(true);remote.setPaused(false);await remote.toggleMotion();t=performance.now();return true;
 },
 sample(dt=50,alpha=0,beta=90,gamma=0){
  dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha,beta,gamma}));
  const e=new DeviceMotionEvent('devicemotion',{rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});
  t+=dt;Object.defineProperty(e,'timeStamp',{value:t});dispatchEvent(e);return true;
 },
 stop(){remote.setPaused(true);},
 swing(){
  // Keep the transient notice alive while checking both visibility states and taking its picture.
  const schedule=window.setTimeout;
  window.setTimeout=(callback,ms,...args)=>schedule.call(window,callback,ms===350?60000:ms,...args);
  try {for(const [dt,speed] of [[50,7],[80,7],[70,0],[100,0]]){
   const e=new DeviceMotionEvent('devicemotion',{rotationRate:{alpha:speed*180/Math.PI,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});
   t+=dt;Object.defineProperty(e,'timeStamp',{value:t});dispatchEvent(e);
  }} finally {window.setTimeout=schedule;}
  return true;
 },
 showGlass(){document.getElementById('remote').style.display='none';document.getElementById('glass').style.display='block';},
 async pixels(q){
  glass.sample(0,{orientation:q,gyro:[0,0,0],accel:[0,0,0]});
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const svg=document.querySelector('#glass svg').cloneNode(true);svg.setAttribute('xmlns','http://www.w3.org/2000/svg');svg.setAttribute('width',370);svg.setAttribute('height',260);
  const style=document.createElementNS('http://www.w3.org/2000/svg','style');style.textContent='[hidden]{display:none}';svg.prepend(style);
  const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));await image.decode();
  const c=document.createElement('canvas');c.width=370;c.height=260;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);
  const scale=Math.min((370-36)/2.7,(260-44)/2.9),depth=rotateVector(q,[0,0,1]).reduce((s,v,i)=>s+v*[.4330127,-.75,.5][i],0);
  const spots=[[.2,-.42,.078],[-.2,-.42,.078]].map(v=>{const [x,y,z]=rotateVector(q,v);return [...ctx.getImageData(Math.round(185+(.8660254*x+.5*y)*scale),Math.round(22+1.35*scale+(.25*x-.4330127*y-.8660254*z)*scale),1,1).data];});
  return {depth,spots,sides:[...document.querySelectorAll('#glass [data-face]')].filter(e=>!e.hasAttribute('hidden')).map(e=>Number(e.dataset.face))};
 }
};
</script>`;

export async function withRemoteFixes(run) {
 const port=Number(process.env.REMOTE_FIXES_PORT||49431),baseline=process.env.REMOTE_FIXES_SOURCE;
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/fixture')return res.writeHead(200,{'content-type':'text/html'}).end(html);
  if(baseline&&/^\/sdk\/web\/[\w.-]+$/.test(req.url)){
   try{const b=await readFile(path.join(baseline,req.url.slice(5)));return res.writeHead(200,{'content-type':req.url.endsWith('.css')?'text/css':'text/javascript'}).end(b);}catch(e){if(e.code!=='ENOENT')throw e;}
  }
  if(!await serveControllerAssets(req,res))res.writeHead(404).end();
 });
 await new Promise((r,j)=>{server.once('error',j);server.listen(port,'127.0.0.1',r);});
 const host=new ControllerHost({server,origin:`http://127.0.0.1:${port}`});
 try{return await withControllerTest({tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const page=await driver.openPage(`http://127.0.0.1:${port}/fixture`,{width:390,height:844});await page.waitFor('window.fixture');await settle(page);
  return run(page,{driver,host});
 });}finally{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
}
