// The v2 looks in a real browser: polished metal at the still look is the designed picture, its light
// follows the tilt within bounds, gold keys glint only when tilted, and camo draws the same every time.
// LOOKS_V2_OUT=/absolute/folder also saves each v2 look at rest and each metal at five tilts (classic layout).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {serveControllerAssets} from '../adapters/node-host.mjs';
const require=createRequire(import.meta.url);let puppeteer;try{puppeteer=require('puppeteer-core');}catch{try{puppeteer=require('/opt/homebrew/lib/node_modules/puppeteer-core');}catch{}}
const OUT=process.env.LOOKS_V2_OUT||'';
const METALS=['gold','chrome','solid-gold','rose-gold','black-gold','gunmetal'];
const TILTS=[['rest',0,0],['roll-left',-1,0],['roll-right',1,0],['lean-back',0,1],['lean-forward',0,-1]];

test('v2 looks: still metal, moving light, gold key glints and steady camo',{skip:!puppeteer,timeout:240000},async t=>{
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<link rel="stylesheet" href="/sdk/web/gamepad.css"><style>body{margin:0;background:#000}.test-pad{position:relative;width:920px;height:460px}</style><div id="root"></div>');if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const dir=await fs.mkdtemp(path.join(os.tmpdir(),'looks-v2-'));
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,userDataDir:dir,args:['--use-mock-keychain','--password-store=basic','--enable-automation','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const page=await browser.newPage();await page.setViewport({width:960,height:500,deviceScaleFactor:OUT?2:1});
 await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
 await page.evaluate(async()=>{
  const {createGamepad}=await import('/sdk/web/gamepad.mjs'),cat=await import('/sdk/web/finish-catalogue.mjs'),paint=await import('/sdk/web/gamepad-paint.mjs'),tilt=await import('/sdk/web/look-tilt.mjs'),{STANDARD_LABELS}=await import('/sdk/src/controls.mjs');
  const raf=window.requestAnimationFrame.bind(window);
  window.settle=()=>new Promise(r=>raf(()=>raf(()=>raf(r))));
  window.lib={createGamepad,cat,paint,tilt,STANDARD_LABELS};
  window.make=async(skin,extra={})=>{document.getElementById('root').replaceChildren();const host=document.createElement('div');host.className='test-pad';document.getElementById('root').append(host);
   const view=createGamepad({element:host,skin,animation:false,labels:()=>STANDARD_LABELS,insets:()=>({left:0,right:0,bottom:0}),...extra});await document.fonts.ready;await settle();
   // Drawn: every layer has the shell's transform once the pad has painted after its last resize (a busy machine takes a few frames more).
   const at=n=>host.querySelector('.pad-'+n).getContext('2d').getTransform();for(let i=0;i<120&&!['shoulders','controls','effects'].every(n=>at(n).a===at('shell').a&&at(n).e===at('shell').e);i++)await settle();await settle();return {host,view};};
    window.composite=host=>{const all=[...host.children].filter(c=>c.tagName==='CANVAS');const c=document.createElement('canvas');c.width=all[0].width;c.height=all[0].height;const ctx=c.getContext('2d');for(const layer of all)ctx.drawImage(layer,0,0,c.width,c.height);return ctx.getImageData(0,0,c.width,c.height).data;};
 });
 // 1. At the still look the metal's light, now on the moving layer, is the picture the shell used to paint.
 const still=await page.evaluate(async metals=>{const out=[];for(const id of metals){const {host,view}=await make(id);const a=composite(host);
  const [shell,,,effects]=['shell','shoulders','controls','effects'].map(n=>host.querySelector('.pad-'+n));const l=view.layout,theme=lib.cat.padTheme(id);
  const ctx=shell.getContext('2d');lib.paint.paintMetalLight(ctx,l,theme,lib.tilt.REST_LIGHT);effects.getContext('2d').save();const e=effects.getContext('2d');e.resetTransform();e.clearRect(0,0,effects.width,effects.height);
  const b=composite(host);let worst=0,changed=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d>worst)worst=d;if(d>2)changed++;}
  out.push({id,worst,changed});view.destroy();}return out;},METALS);
 // Two canvases composite with their own rounding: a few channel values may differ by more than 2 levels.
 for(const r of still)assert.ok(r.changed<=40,`${r.id}: ${r.changed} channel values differ from the shell-painted still look (worst ${r.worst})`);
 // 2. The light follows the tilt and stays within bounds: the body never washes out or goes dark.
 const moved=await page.evaluate(async({metals,tilts})=>{const out=[];for(const id of metals){const {host,view}=await make(id);const l=view.layout;
  const inBody=(()=>{const c=document.createElement('canvas');const shell=host.querySelector('.pad-shell');c.width=shell.width;c.height=shell.height;const ctx=c.getContext('2d');ctx.setTransform(shell.getContext('2d').getTransform());ctx.fillStyle='#fff';ctx.fill(l.outline||lib.paint.bodyPath(l));return ctx.getImageData(0,0,c.width,c.height).data;})();
  const stats=data=>{let n=0,sum=0,white=0;for(let i=0;i<data.length;i+=4){if(inBody[i+3]<255)continue;const y=.299*data[i]+.587*data[i+1]+.114*data[i+2];n++;sum+=y;if(y>=250)white++;}return {mean:sum/n,white:white/n};};
  const effects=()=>{const e=host.querySelector('.pad-effects');return e.getContext('2d').getImageData(0,0,e.width,e.height).data;};
  const restData=composite(host),rest=stats(restData),restLight=effects();const row={id,rest,tilts:[]};
  const changed=data=>{let n=0,c=0;for(let i=0;i<data.length;i+=4){if(inBody[i+3]<255)continue;n++;const d=Math.abs(.299*(data[i]-restData[i])+.587*(data[i+1]-restData[i+1])+.114*(data[i+2]-restData[i+2]));if(d>=3)c++;}return c/n;};
  for(const [name,x,y] of tilts){view.setLight({x,y,mx:0,my:0});await settle();const data=composite(host);const s=stats(data);row.tilts.push({name,...s,moved:changed(data)});}
  view.setLight(null);await settle();const back=effects();row.back=restLight.every((v,i)=>v===back[i]);out.push(row);view.destroy();}return out;},{metals:METALS,tilts:TILTS});
 for(const r of moved){
  for(const s of r.tilts){
   assert.ok(s.white<=Math.max(.12,r.rest.white+.06),`${r.id} ${s.name}: ${(s.white*100).toFixed(1)}% of the body is washed out (still: ${(r.rest.white*100).toFixed(1)}%)`);
   assert.ok(Math.abs(s.mean-r.rest.mean)<=16,`${r.id} ${s.name}: brightness ${s.mean.toFixed(1)} against ${r.rest.mean.toFixed(1)} still`);
   if(s.name!=='rest')assert.ok(s.moved>=.05,`${r.id} ${s.name}: the light moved on only ${(s.moved*100).toFixed(1)}% of the body`);else assert.equal(s.moved,0);
  }
  assert.ok(r.back,`${r.id}: the light is back at the still look`);
 }
 console.log(JSON.stringify(moved.map(r=>({id:r.id,rest:r.rest.mean.toFixed(1),tilts:r.tilts.map(s=>s.name+':'+s.mean.toFixed(1)+'/'+(s.white*100).toFixed(1)+'%/'+(s.moved*100).toFixed(0)+'%').join(' ')}))));
 // 3. Gold keys glint only when the phone tilts; other keys never.
 const keys=await page.evaluate(async()=>{const out={};for(const id of ['royal','gold-camo','chrome']){const {host,view}=await make(id);const controls=host.querySelector('.pad-controls'),read=()=>controls.getContext('2d').getImageData(0,0,controls.width,controls.height).data;
  // Two repaints at the still pose (only the sheen's move differs), then a tilt. The first painting may predate a font.
  view.setLight({x:0,y:0,mx:.4,my:.2});await settle();const a=read();view.setLight({x:0,y:0,mx:-.3,my:0});await settle();const b=read();view.setLight({x:.8,y:.4,mx:0,my:0});await settle();const c=read();
  // Only the keys: the screen beside them may change between two paintings (its hint pages and lights).
  const l=view.layout,m=document.createElement('canvas');m.width=controls.width;m.height=controls.height;const mc=m.getContext('2d');mc.setTransform(controls.getContext('2d').getTransform());mc.fillStyle='#fff';
  for(const c of l.faces.filter(Boolean)){mc.beginPath();mc.arc(c[0],c[1],l.faceRadius+6,0,Math.PI*2);mc.fill();}mc.beginPath();mc.arc(l.dpad[0],l.dpad[1],l.arm+6,0,Math.PI*2);mc.fill();
  const keysOnly=mc.getImageData(0,0,m.width,m.height).data;
  const diff=(p,q)=>{let n=0;for(let i=0;i<p.length;i++)if(keysOnly[i-i%4+3]===255&&p[i]!==q[i])n++;return n;};out[id]={rest:diff(a,b),tilted:diff(a,c)};view.destroy();}return out;});
 assert.deepEqual([keys.royal.rest,keys['gold-camo'].rest,keys.chrome.rest,keys.chrome.tilted],[0,0,0,0]);
 assert.ok(keys.royal.tilted>200&&keys['gold-camo'].tilted>200,JSON.stringify(keys));
 // 4. Camo, pixel camo and their colours draw the same every time.
 const steady=await page.evaluate(async()=>{const out={};for(const id of ['camo','blue-camo','pixel-camo','pixel-cube','pop-camo']){const one=await make(id);const a=composite(one.host);one.view.destroy();const two=await make(id);const b=composite(two.host);two.view.destroy();out[id]=a.every((v,i)=>v===b[i]);}return out;});
 assert.ok(Object.values(steady).every(Boolean),JSON.stringify(steady));
 if(!OUT)return;
 await fs.mkdir(path.join(OUT,'sdk','rest'),{recursive:true});await fs.mkdir(path.join(OUT,'sdk','tilt'),{recursive:true});
 const v2=await page.evaluate(()=>[...lib.cat.FINISH_SHELVES.slice(1,4).flatMap(s=>s.finishes),'teal-pop','plum-mustard','forest','coral']);
 for(const id of v2){await page.evaluate(id=>make(id),id);const el=await page.$('.test-pad');await el.screenshot({path:path.join(OUT,'sdk','rest',id+'.png')});}
 for(const id of METALS)for(const [name,x,y] of TILTS){await page.evaluate(async({id,x,y})=>{const {view}=await make(id);view.setLight({x,y,mx:0,my:0});await settle();},{id,x,y});const el=await page.$('.test-pad');await el.screenshot({path:path.join(OUT,'sdk','tilt',`${id}-${name}.png`)});}
});
