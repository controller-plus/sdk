import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {FINISHES,FINISH_SHELVES,FREE_FINISHES,PAD_THEMES,FINISH_PALETTES,finishName} from '../web/finish-catalogue.mjs';
const require=createRequire(import.meta.url);let puppeteer;try{puppeteer=require('puppeteer-core');}catch{try{puppeteer=require('/opt/homebrew/lib/node_modules/puppeteer-core');}catch{}}
test('finish catalogue assigns every finish once and retains free choices',()=>{
 assert.equal(FINISHES.length,69);assert.equal(new Set(FINISHES).size,FINISHES.length);
 // The v2 looks (20 Dec 2026): Camo, Metal and Mixes come first after the free shelf; see-through and alive last.
 assert.deepEqual(FINISH_SHELVES.map(s=>s.name),['Free','Camo','Metal','Mixes','Throwback','Pop','Pastel','Materials','See-through','Alive']);
 assert.deepEqual(FINISH_SHELVES[1].finishes,['camo','blue-camo','desert-camo','snow-camo','urban-camo','pixel-camo','pixel-blue','night-camo','pink-camo']);
 assert.deepEqual(FINISH_SHELVES[2].finishes,['gold','chrome','solid-gold','rose-gold','black-gold','gunmetal']);
 assert.deepEqual(FINISH_SHELVES[3].finishes,['cube-camo','gold-camo','pixel-cube','royal','pop-camo']);
 assert.deepEqual(FINISH_SHELVES[5].finishes.slice(-4),['teal-pop','plum-mustard','forest','coral']);
 for(const shelf of FINISH_SHELVES.slice(1)){assert.equal(shelf.pro,true);for(const id of shelf.finishes)assert(!FREE_FINISHES.has(id),id);}
 assert.equal(finishName('black-gold'),'Black & Gold');assert.equal(finishName('plum-mustard'),'Plum');assert.equal(finishName('gold'),'Gold');assert.equal(finishName('chrome'),'Chrome');assert.equal(finishName('pixel-camo'),'Pixel Camo');
 // Gold and Chrome keep their ids and names and are polished metal now.
 for(const id of ['gold','chrome','solid-gold','rose-gold','black-gold','gunmetal'])assert.equal(PAD_THEMES[id].texture,'metal',id);
 for(const id of ['pixel-camo','pixel-blue','pixel-cube'])assert.equal(PAD_THEMES[id].texture,'digital',id);
 for(const id of ['blue-camo','desert-camo','snow-camo','urban-camo','night-camo','pink-camo','cube-camo','pop-camo'])assert.equal(PAD_THEMES[id].pattern.length,4,id);
 assert.deepEqual(FINISHES.filter(id=>PAD_THEMES[id].keyMetal),['solid-gold','black-gold','gold-camo','royal']);
 assert.deepEqual(FINISH_SHELVES[0].finishes,['classic','brick','graphite','snow','sand','slate','olive']);
 for(const id of ['classic','classic_dual','graphite','snow','brick','sand','slate','olive'])assert(FREE_FINISHES.has(id));
 for(const id of FINISHES){assert(PAD_THEMES[id]);if(FINISH_PALETTES[id]?.pro===false)assert(FREE_FINISHES.has(id));}
 for(const id of ['sand','slate','olive']){assert.equal(PAD_THEMES[id].fx,'none');assert.equal(new Set(PAD_THEMES[id].buttons).size,1);}
});
test('all animated SDK finishes leave every control unchanged in every pad layout, idle and held',{skip:!puppeteer,timeout:420000},async t=>{
 if(process.platform==='darwin')assert(Number(execFileSync('memory_pressure',{encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1])>=25,'at least 25% free memory before Chrome');
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<link rel="stylesheet" href="/sdk/web/gamepad.css"><style>.test-pad{position:relative;width:920px;height:460px}</style><div id="root"></div>');if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(49861,'127.0.0.1',r));const dir=await fs.mkdtemp(path.join(os.tmpdir(),'looks-pixels-'));
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,protocolTimeout:400000,userDataDir:dir,args:['--use-mock-keychain','--password-store=basic','--enable-automation','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:49861/fixture');
 const result=await page.evaluate(async()=>{
  const {createGamepad}=await import('/sdk/web/gamepad.mjs'),{FINISHES,PAD_THEMES}=await import('/sdk/web/finish-catalogue.mjs'),{NEUTRAL,STANDARD_LABELS}=await import('/sdk/src/controls.mjs'),{padTargets,dpadTargets,padViewport}=await import('/sdk/web/gamepad-layout.mjs');
  const {mixTheme,EFFECTS}=await import('/sdk/web/look-mix.mjs');
  const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=cb=>raf(()=>cb(3200));
  const settle=()=>new Promise(r=>raf(()=>raf(()=>raf(r))));const errors=[];let cases=0,samples=0,bodyChanges=0;
  const layouts=[['classic',{}],['two-sticks',{complete:true}],['stacked-triggers',{complete:true,triggerStyle:'stacked'}],['one-stick',{analog:true}],['two-buttons',{twoButtons:true}],['compact-dpad',{compact:{move:'dpad',buttons:[{id:'face.south',label:'A'},{id:'face.east',label:'B'}],start:true}}],['compact-stick',{compact:{move:'stick',buttons:[{id:'face.south',label:'A'}],start:true}}],['compact-buttons',{compact:{move:'none',buttons:[{id:'face.south',label:'A'}],start:false}}],['console',{console:true}],
   // Built from parts (gamepad-parts.mjs): the six, two nines with triggers beside the screen, the mirrored two sticks, a D-pad pair, the compact body.
   ['parts-six',{parts:{left:'dpad',right:'buttons-6',shoulders:'none'}}],['parts-nines',{parts:{left:'buttons-9',right:'buttons-9',shoulders:'lr-triggers'}}],
   ['parts-mirrored',{parts:{left:'stick-buttons',right:'stick-dpad',shoulders:'lr-triggers'}}],['parts-two-dpads',{parts:{left:'dpad',right:'dpad',shoulders:'lr'}}],
   ['parts-compact',{parts:{left:'stick',right:'buttons-6',shoulders:'none'},compact:{start:true}}]];
  function composite(host){const c=document.createElement('canvas');c.width=920;c.height=460;const ctx=c.getContext('2d');for(const layer of [...host.querySelectorAll('canvas')].sort((a,b)=>(+getComputedStyle(a).zIndex||0)-(+getComputedStyle(b).zIndex||0)))ctx.drawImage(layer,0,0,920,460);return ctx;}
  for(const skin of [...FINISHES.filter(id=>PAD_THEMES[id].fx!=='none'),...EFFECTS.filter(id=>id!=='none').map(id=>'mix:'+id)])for(const [name,options]of layouts)for(const held of [false,true]){
   const input=NEUTRAL();if(held)for(const i of [0,4,6,8,9,10,12])input.buttons[i]=1;
   const pair=[];for(const animation of [false,true]){const host=document.createElement('div');host.className='test-pad';document.getElementById('root').append(host);const view=createGamepad({element:host,skin,...(skin.startsWith('mix:')?{theme:mixTheme({body:'atomic',buttons:'sunflower',screen:'paper',effect:skin.slice(4)})}:{}),...options,animation,labels:()=>STANDARD_LABELS,insets:()=>({left:0,right:0,bottom:0})});view.update(input);pair.push({host,view});}
   await document.fonts.ready;await settle();const [off,on]=pair.map(p=>composite(p.host)),l=pair[0].view.layout,v=padViewport(920,460,l);
   const points=[...padTargets(l).filter(t=>t.kind!=='dpad').map(t=>[t.id,...t.center]),...dpadTargets(l).map(t=>[t.id,...t.center]),['lcd',l.lcd[0]+20,l.lcd[1]+20],['bezel',l.lcd[0]+5,l.lcd[1]+l.lcd[3]/2],['dish',l.face[0],l.face[1]]];
   if(l.hasDpad)points.push(['dpad-recess',l.dpad[0]+l.recess*.85,l.dpad[1]]);
   // Every part's recess, dish, plate and well, and every cap of it.
   for(const e of l.pods||[]){points.push([e.part+'-recess',e.center[0]+(e.plate?e.plate.half*.9:e.radius*.85),e.center[1]]);for(const c of e.caps||[])points.push([e.part+'-cap',...c.center]);}
   for(const c of [l.leftStick,l.rightStick].filter(Boolean))points.push(['stick-well',c[0]+l.well*.9,c[1]]);
   for(const [id,x,y]of points){const px=Math.round(v.x+x*v.scale),py=Math.round(v.y+y*v.scale);if(px<1||py<1||px>918||py>458)continue;const a=off.getImageData(px-1,py-1,3,3).data,b=on.getImageData(px-1,py-1,3,3).data;samples++;if(a.some((v,i)=>v!==b[i]))errors.push({skin,layout:name,held,control:id,at:[px,py]});}
   const a=off.getImageData(0,0,920,460).data,b=on.getImageData(0,0,920,460).data;if(a.some((v,i)=>v!==b[i]))bodyChanges++;
   cases++;pair.forEach(p=>{p.view.destroy();p.host.remove();});
  }
  return {cases,samples,bodyChanges,errors:errors.slice(0,30),errorCount:errors.length};
 });
 console.log(JSON.stringify(result));assert.equal(result.errorCount,0);assert(result.bodyChanges>0,'body effects were actually visible');
});
