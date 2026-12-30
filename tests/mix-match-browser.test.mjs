import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest,waitFor} from '../testing/index.mjs';
const out=process.env.MIX_QA_DIR;
test(process.env.MIX_UI_ONLY==='1'?'browser look menu, colours, saved looks, rollback and legacy layout':'mixed paints: sampled body × button grid, every layout, live browser rows and rollback',{timeout:300000},async t=>{
 if(process.platform==='darwin')assert(Number(execFileSync('memory_pressure',{encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1])>=25);
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<body style="background:#0a0912"><main></main>');if(req.url==='/api/events')return res.writeHead(204).end();if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(49862,'127.0.0.1',r));const host=new ControllerHost({server,origin:'http://127.0.0.1:49862'});host.setDefaultView({id:'mix-test',kind:'gamepad',completeControls:true});
 t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});if(out)await fs.mkdir(out,{recursive:true});
 await withControllerTest({timeoutMs:200000},async driver=>{
  if(process.env.MIX_UI_ONLY!=='1'){
  const page=await driver.openPage('http://127.0.0.1:49862/fixture');
  const result=await page.evaluate(`(async()=>{
   const {FINISHES}=await import('/sdk/web/finish-catalogue.mjs'),{mixTheme,contrast,SWATCHES}=await import('/sdk/web/look-mix.mjs'),{paintShell,paintShoulders,paintControls,paintLCD,paintEffects}=await import('/sdk/web/gamepad-paint.mjs'),{padLayout,screenFit,padViewport}=await import('/sdk/web/gamepad-layout.mjs'),{NEUTRAL,STANDARD_LABELS}=await import('/sdk/src/controls.mjs');
   const l=padLayout({complete:true,screen:screenFit(920,460)}),v=padViewport(920,460,l),canvas=document.createElement('canvas'),back=document.createElement('canvas');canvas.width=back.width=920;canvas.height=back.height=460;const c=canvas.getContext('2d',{willReadFrequently:true}),b=back.getContext('2d',{willReadFrequently:true});
   const errors=[];let cases=0,letters=0,separations=0;
   const hex=d=>'#'+[...d].slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('');
   const draw=(ctx,t,labels)=>{ctx.reset();ctx.fillStyle='#0a0912';ctx.fillRect(0,0,920,460);ctx.setTransform(v.scale,0,0,v.scale,v.x,v.y);paintShoulders(ctx,l,t,NEUTRAL().buttons);paintShell(ctx,l,t,t.bodyId);paintControls(ctx,l,t,NEUTRAL(),labels);paintLCD(ctx,l,t,{name:'TEST'});};
   // Every body with every third set of buttons (69 finishes since the v2 looks), shifted per body so every pair's turn comes.
   const pairs=FINISHES.flatMap((body,bi)=>FINISHES.filter((_,i)=>(i+bi)%3===0).map(buttons=>[body,buttons]));for(const body of SWATCHES)for(const button of SWATCHES)pairs.push([body,Array(4).fill(button).join(',')]);
   for(const [body,buttons]of pairs){const t=mixTheme({body,buttons,screen:'night',effect:'none'});draw(c,t,STANDARD_LABELS);draw(b,t,Object.fromEntries(Object.keys(STANDARD_LABELS).map(id=>[id,''])));
    const pixels=c.getImageData(0,0,920,460).data,background=b.getImageData(0,0,920,460).data;
    for(const [i,point]of l.faces.entries()){if(!point)continue;const x=Math.round(v.x+point[0]*v.scale),y=Math.round(v.y+point[1]*v.scale),r=l.faceRadius*v.scale;let count=0;
     for(let yy=Math.ceil(y-r*.7);yy<y+r*.7;yy++)for(let xx=Math.ceil(x-r*.7);xx<x+r*.7;xx++){const n=(yy*920+xx)*4,ink=hex(pixels.slice(n,n+4));if(ink!==t.labels[i]||hex(background.slice(n,n+4))===ink)continue;count++;letters++;if(contrast(ink,hex(background.slice(n,n+4)))<4.5&&errors.length<20)errors.push({body,buttons,i,reason:'letter'});}
     if(!count&&errors.length<20)errors.push({body,buttons,i,reason:'missing letter'});
     const outside=hex(b.getImageData(Math.round(x+r+6),y,1,1).data);let best=0;for(let dx=Math.floor(r-3);dx<=r+2;dx++)best=Math.max(best,contrast(outside,hex(c.getImageData(x+dx,y,1,1).data)));separations++;if(best<1.6&&errors.length<20)errors.push({body,buttons,i,reason:'edge',best});
    }
    for(const [name,point,radius]of [['dpad',l.dpad,l.arm],['left-stick',l.leftStick,l.cap],['right-stick',l.rightStick,l.cap]]){
     if(!point)continue;const x=Math.round(v.x+point[0]*v.scale),y=Math.round(v.y+point[1]*v.scale),r=radius*v.scale,outside=hex(b.getImageData(Math.round(x+r+6),y,1,1).data);let best=0;for(let dx=Math.floor(r-3);dx<=r+2;dx++)best=Math.max(best,contrast(outside,hex(c.getImageData(x+dx,y,1,1).data)));separations++;if(best<1.6&&errors.length<20)errors.push({body,buttons,name,reason:'control edge',best});
    }cases++;
   }
   return {cases,letters,separations,errors};
  })()`);
  console.log(JSON.stringify(result));assert.deepEqual(result.errors,[]);assert.equal(result.cases,1843);assert(result.letters>10000);await page.close();
  }
  const phone=await driver.openPhone(host.credentials().joinURL,{name:'Mix phone',width:844,height:390,orientation:'landscape'});await phone.ready();
  const rows=()=>phone.evaluate('window.controllerPlusTest.settings()');
  if(process.env.MIX_CAPTURE_FIXTURE)await fs.writeFile(process.env.MIX_CAPTURE_FIXTURE,JSON.stringify({schema:1,version:'0.9.0',source:{commit:execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),component:'web/controller.mjs; actual browser settings report'},settings:await rows()},null,2)+'\n');assert((await rows()).some(r=>r.id==='look-buttons'));
  await phone.setSetting('look-buttons','lagoon');assert.equal((await rows()).find(r=>r.id==='finish').value,'mix');assert.equal(await phone.evaluate("localStorage.getItem('controller-look')"),null);
  // The look stands in its own list: the first press on a row of the menu chooses it, the second opens it.
  const look="document.getElementById('settings-button').click();for(let i=0;i<2;i++)[...document.querySelectorAll('.menu-spoken button')].find(b=>b.textContent.includes('. Look,')).click();";
  await phone.evaluate(`(()=>{${look}return true;})()`);assert.match(await phone.evaluate("document.querySelector('.menu-spoken').textContent"),/Body.*Buttons.*Screen.*Effect.*Surprise me.*Save this look/);
  await phone.evaluate("[...document.querySelectorAll('.menu-spoken button')].find(b=>b.textContent.includes('. Effect,')).click()");await phone.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');if(out)await phone.screenshot(out+'/browser-look-menu.png');await phone.evaluate("document.getElementById('close-options').click()");
  if(out)await phone.screenshot(out+'/browser-mix-preview.png');await waitFor(async()=>((await rows()).find(r=>r.id==='finish').value)==='classic',{timeoutMs:6000});
  if(out)await phone.screenshot(out+'/browser-preview-ended.png');
  await phone.evaluate(`(()=>{${look}const body=[...document.querySelectorAll('.menu-spoken button')].find(b=>b.textContent.includes('. Body,'));body.click();body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));return true;})()`);
  assert.equal(await phone.evaluate("document.querySelectorAll('.look-dialog .look-swatches button').length"),16);
  await phone.evaluate("(()=>{document.querySelector('.look-dialog input').value='#336699';document.querySelector('.look-dialog form').requestSubmit();document.getElementById('close-options').click();return true;})()");
  assert.equal((await rows()).find(r=>r.id==='look-body').value,'#336699');
  await phone.setSetting('look-body','cobalt');await phone.setSetting('look-save','save');await phone.evaluate("(()=>{const f=document.querySelector('.look-dialog form');f.querySelector('input').value='Blue lemonade';f.requestSubmit();})()");assert.equal((await rows()).find(r=>r.id==='finish').looks[0].name,'Blue lemonade');
  await phone.setSetting('finish','brick');assert.equal((await rows()).find(r=>r.id==='look-body').value,'brick');
  for(const mode of ['wheel','flight','remote','gamepad']){await phone.setSetting('mode',mode);await phone.setSetting('look-buttons','sunflower');await phone.setSetting('look-screen','paper');if(out)await phone.screenshot(out+'/browser-mix-'+mode+'.png');}
  await phone.setSetting('finish','classic');await phone.reload();await phone.ready();assert.equal((await rows()).find(r=>r.id==='finish').looks[0].name,'Blue lemonade');await phone.evaluate("(()=>{localStorage.setItem('controller-skin','classic_dual');localStorage.setItem('controller-layout','auto');return true;})()");await phone.reload();await phone.ready();assert.equal((await rows()).find(r=>r.id==='layout').value,'full');await phone.setSetting('layout','classic');await phone.evaluate(`(()=>{${look}for(let i=0;i<7;i++){const row=[...document.querySelectorAll('.menu-spoken button')].find(b=>b.textContent.includes('. Finish,'));row.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));}document.getElementById('close-options').click();return true;})()`);assert.equal((await rows()).find(r=>r.id==='layout').value,'full');assert((await phone.controls()).some(c=>c.id==='stick.left'));assert.deepEqual(phone.errors(),[]);await phone.close();
 });
});
