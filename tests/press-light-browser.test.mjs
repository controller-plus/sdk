// A press's light (Kaan, 21 Dec 2026: "when I press a button - the effects should radiate from
// under the buttons - over the controller - ... includin the buttonpad"): the ring a face button
// throws is drawn on a layer of its own over the wells and the button pad (fixtures) and under
// every cap and the screen (controls), inside the shell and its flaps, as on iPhone and Android.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
const require=createRequire(import.meta.url);let puppeteer;try{puppeteer=require('puppeteer-core');}catch{try{puppeteer=require('/opt/homebrew/lib/node_modules/puppeteer-core');}catch{}}

test('the stylesheet stacks the press layer over the fixtures and under the controls',()=>{
  const css=fs.readFileSync(new URL('../web/gamepad.css',import.meta.url),'utf8');
  const z=name=>{const m=css.match(new RegExp(`\\.pad-${name} \\{ z-index: (-?\\d+); \\}`));assert(m,name);return Number(m[1]);};
  const control=Number(css.match(/\.pad-control \{[^}]*z-index: (\d+)/)[1]);
  const order=[z('glow'),z('shoulders'),z('shell'),z('effects'),z('fixtures'),z('press'),z('controls'),control];
  assert.deepEqual(order,[...order].sort((a,b)=>a-b));assert.equal(new Set(order).size,order.length,'no two layers share a place');
});

test('a face press lights only the press layer, inside the shell and its flaps',{skip:!puppeteer,timeout:90000},async t=>{
  if(process.platform==='darwin')assert(Number(execFileSync('memory_pressure',{encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1])>=25,'at least 25% free memory before Chrome');
  const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<link rel="stylesheet" href="/sdk/web/gamepad.css"><style>.test-pad{position:relative;width:920px;height:460px}</style><div id="root"></div>');if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const dir=fs.mkdtempSync(path.join(os.tmpdir(),'press-light-'));
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,pipe:true,userDataDir:dir,
    args:['--use-mock-keychain','--password-store=basic','--enable-automation','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});});
  const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/fixture`);
  const result=await page.evaluate(async()=>{
    const {createGamepad}=await import('/sdk/web/gamepad.mjs'),{NEUTRAL}=await import('/sdk/src/controls.mjs');
    const {padLayout,padSilhouette}=await import('/sdk/web/gamepad-layout.mjs'),{paintPressLight}=await import('/sdk/web/gamepad-paint.mjs');
    // Every frame is drawn at one moment, half way through the ring's life, so the finish's own
    // light is the same on both pads and only the press can differ.
    let clock=1000;const now=()=>clock;performance.now=now;
    const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=cb=>raf(()=>cb(now()));
    const settle=()=>new Promise(r=>raf(()=>raf(()=>raf(r))));
    const out={};
    for(const skin of ['flamingo','chrome','neon']){
      const pads=[true,false].map(press=>{const host=document.createElement('div');host.className='test-pad';document.getElementById('root').append(host);
        return {press,host,view:createGamepad({element:host,skin,complete:true,animation:true})};});
      await document.fonts.ready;await settle();
      out.order=[...pads[0].host.querySelectorAll('canvas')].map(c=>c.className.replace('pad-canvas pad-',''));
      out.z=Object.fromEntries([...pads[0].host.querySelectorAll('canvas')].map(c=>[c.className.replace('pad-canvas pad-',''),Number(getComputedStyle(c).zIndex)]));
      const south=NEUTRAL();south.buttons[0]=1;
      clock=1000;pads[0].view.update(south);clock=1250;await settle();
      const pixels=(p,name)=>{const c=p.host.querySelector('.pad-'+name);return c.getContext('2d').getImageData(0,0,c.width,c.height).data;};
      const same=name=>{const a=pixels(pads[0],name),b=pixels(pads[1],name);let n=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])n++;return n;};
      const lit=(p,name)=>{const a=pixels(p,name);let n=0;for(let i=3;i<a.length;i+=4)if(a[i])n++;return n;};
      out[skin]={changedEffects:same('effects'),changedFixtures:same('fixtures'),changedShell:same('shell'),pressLit:lit(pads[0],'press'),otherLit:lit(pads[1],'press')};
      clock=1700;await settle();out[skin].afterLit=lit(pads[0],'press');
      for(const p of pads){p.view.destroy?.();p.host.remove();}
    }
    // The silhouette's parts overlap where the flaps run behind the shell: there the light is the
    // same as on the shell alone or on a flap alone, never doubled or cut out.
    const l=padLayout({complete:true}),[body,...flaps]=padSilhouette(l);
    const c=document.createElement('canvas');c.width=Math.ceil(l.width);c.height=Math.ceil(l.height);const ctx=c.getContext('2d');
    const inside=(p,x,y)=>ctx.isPointInPath(p,x,y);
    const find=test=>{for(let y=2;y<l.height;y+=3)for(let x=2;x<l.width;x+=3)if(test(x,y))return [x,y];return null;};
    const both=find((x,y)=>inside(body,x,y)&&flaps.some(f=>inside(f,x,y))),flapOnly=find((x,y)=>!inside(body,x,y)&&flaps.some(f=>inside(f,x,y)));
    const shellOnly=[l.width/2,l.height/2],outsideAll=find((x,y)=>!inside(body,x,y)&&!flaps.some(f=>inside(f,x,y)));
    // A ring half way through its life whose left edge runs through the point.
    const alpha=at=>{ctx.clearRect(0,0,c.width,c.height);paintPressLight(ctx,l,[{center:[at[0]+30,at[1]],radius:20,color:'#40ff60',time:0}],250);return ctx.getImageData(Math.round(at[0]),Math.round(at[1]),1,1).data[3];};
    out.union={both:both&&alpha(both),flapOnly:flapOnly&&alpha(flapOnly),shellOnly:alpha(shellOnly),outside:outsideAll&&alpha(outsideAll),found:[both,flapOnly,outsideAll].map(Boolean)};
    return out;
  });
  // The press layer is over the wells and the button pad, under every cap and the screen.
  assert.deepEqual(result.order,['glow','shoulders','shell','effects','fixtures','press','controls']);
  assert(result.z.fixtures<result.z.press&&result.z.press<result.z.controls,JSON.stringify(result.z));
  for(const skin of ['flamingo','chrome','neon']){
    const r=result[skin];
    assert(r.pressLit>200,`${skin}: the press lights its layer (${r.pressLit} pixels)`);
    assert.equal(r.otherLit,0,`${skin}: an unpressed pad's press layer stays clear`);
    assert.equal(r.changedEffects,0,`${skin}: the finish's own layer, under the fixtures, carries no press light`);
    assert.equal(r.changedFixtures,0,`${skin}: the fixtures are untouched`);
    assert.equal(r.changedShell,0,`${skin}: the shell is untouched`);
    assert.equal(r.afterLit,0,`${skin}: the press layer is cleared once the ring has faded`);
  }
  const u=result.union;
  assert.deepEqual(u.found,[true,true,true],'the complete pad has a flap behind the shell, a flap past it and room outside both');
  assert(u.shellOnly>60,`a ring on the shell is lit (${u.shellOnly})`);
  assert(Math.abs(u.both-u.shellOnly)<=8,`lit once where a flap runs behind the shell (${u.both} against ${u.shellOnly})`);
  assert(Math.abs(u.flapOnly-u.shellOnly)<=8,`lit on a flap past the shell (${u.flapOnly} against ${u.shellOnly})`);
  assert.equal(u.outside,0,'nothing outside the controller');
});
