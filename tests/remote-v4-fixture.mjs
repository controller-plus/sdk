import http from 'node:http';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest} from '../testing/index.mjs';

export const faceSizes = [[390,844],[844,390],[320,568],[932,430]];
export const faceView = {kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Feed'}],instruments:{lcd:['RACKET DEMO','MOTION ON','SWING / FEED']}};
export const settleFace = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');

// A drawing fixture using the production Remote, real sensor events and a fixed
// connection readout. No transport timing or host state can change a capture.
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">
<link rel="stylesheet" href="/sdk/web/controller.css"><link rel="stylesheet" href="/sdk/web/remote.css">
<html class="playing-remote"><body><div id="turn"><main id="play"><div id="remote"></div></main></div>
<div id="status-card"><button id="status-motion">MOTION</button></div><span class="remote-ready" hidden></span><span class="remote-hint" hidden></span>
<script type="module">
import {createRemote} from '/sdk/web/remote.mjs';
let remote;
DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');
DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');
window.face={
  async mount({hand='right',state='off',page=0,stick=false,buttons=2}={}){
    remote?.destroy();
    DeviceMotionEvent.requestPermission=()=>Promise.resolve(state==='blocked'?'denied':'granted');
    remote=createRemote({element:document.getElementById('remote'),read:key=>({'controller-remote-hand':hand,'controller-remote-stick':stick?'on':'off','controller-remote-buttons':String(buttons)})[key]??null,
      onChange:value=>window.faceInput=value,onEvent:()=>{},onMotion:()=>{},onStatus:()=>{},onMenu:()=>{},onDetails:()=>{}});
    remote.setView(${JSON.stringify(faceView)});
    remote.setStatus({connected:true,name:'PLAYER',player:1,route:'LOCAL · 12 ms',link:'ok'});
    remote.setVisible(true);remote.setPaused(false);
    if(state!=='off')await remote.toggleMotion();
    if(state==='live'||state==='stopped')this.sample();
    if(state==='stopped')await new Promise(r=>setTimeout(r,1250));
    for(let i=0;i<page;i++)document.querySelector('.remote-view').click();
    return true;
  },
  sample(){
    const base=performance.now()-4000;
    for(let n=0;n<=80;n++){
      const t=n/20,k=180/Math.PI;
      // Integrate the same test rotation rates for the orientation sensor.
      dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha:(1-Math.cos(t*4))*k/4,beta:(1-Math.cos(t*2))*k/2,gamma:Math.sin(t*3)*k/3}));
      const e=new DeviceMotionEvent('devicemotion',{rotationRate:{beta:Math.sin(t*2)*k,gamma:Math.cos(t*3)*k,alpha:Math.sin(t*4)*k},
        acceleration:{x:Math.sin(t*3)*.2*9.80665,y:Math.cos(t*2)*.3*9.80665,z:Math.sin(t*4)*.4*9.80665}});
      Object.defineProperty(e,'timeStamp',{value:base+n*50});dispatchEvent(e);
    }
    return true;
  }
};
</script>`;

export async function withRemoteFace(run, {sourceDir} = {}) {
  const requests=[];
  const server=http.createServer(async(req,res)=>{
    requests.push(req.url);
    if(req.url==='/face')return res.writeHead(200,{'Content-Type':'text/html'}).end(html);
    const file=req.url.match(/^\/sdk\/web\/(remote-layout\.mjs|remote\.css|remote-motion-glass\.mjs|remote\.mjs)$/)?.[1];
    if(sourceDir&&file)return res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':'text/javascript'}).end(await readFile(path.join(sourceDir,file)));
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(49424,'127.0.0.1',resolve);});
  try {
    return await withControllerTest({tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
      const version=await driver.cdp.send('Browser.getVersion');
      const page=await driver.openPage('http://127.0.0.1:49424/face',{width:390,height:844});
      await page.waitFor("typeof face==='object'");
      // Keep the entire four-second sensor history inside the event clock.
      await page.evaluate('new Promise(r=>setTimeout(r,Math.max(0,4100-performance.now())))');
      const result=await run(page,{driver,version,requests});
      assert.deepEqual(page.errors(),[]);
      return result;
    });
  } finally {server.closeAllConnections();await new Promise(r=>server.close(r));}
}

export async function sizeFace(page,width,height) {
  await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await settleFace(page);
}
