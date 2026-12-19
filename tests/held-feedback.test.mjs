import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest} from '../testing/index.mjs';
import {heldFeedbackMatrix} from '../testing/paint-feedback.mjs';

test('held controls keep their own lit face and rim in every SDK finish and layout',{timeout:180000},async t=>{
 if(process.platform==='darwin')assert(Number(execFileSync('memory_pressure',{encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1])>=25);
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<body style="background:#0a0912"></body>');if(!await serveControllerAssets(req,res))res.writeHead(404).end();});await new Promise(r=>server.listen(49865,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 await withControllerTest({timeoutMs:150000},async driver=>{const page=await driver.openPage('http://127.0.0.1:49865/fixture');const result=await page.evaluate('('+heldFeedbackMatrix.toString()+')('+JSON.stringify({capture:!!process.env.LOOKS_POLISH_QA_DIR})+')');if(process.env.LOOKS_POLISH_QA_DIR){const pictures=await page.evaluate('window.feedbackPictures||{}');for(const [name,data]of Object.entries(pictures))await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+'/sdk-'+name+'.png',Buffer.from(data,'base64'));}console.log(JSON.stringify({...result,errors:result.errors.slice(0,12)}));if(process.env.LOOKS_POLISH_QA_DIR)await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+'/sdk-held.json',JSON.stringify(result,null,2)+'\n');assert.equal(result.errorCount,0);await page.close();});
});

test('Remote CSS fittings retain held feedback on every finish and both hands',{timeout:180000},async t=>{
 if(process.platform==='darwin')assert(Number(execFileSync('memory_pressure',{encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1])>=25);
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture')return res.writeHead(200,{'Content-Type':'text/html'}).end('<link rel="stylesheet" href="/sdk/web/remote.css"><style>body{margin:0;background:#0a0912}.remote{width:350px!important;height:740px!important;inset:20px!important}</style><div id="status-card"><button id="status-motion">MOTION</button></div><button class="remote-ready">Ready</button><div class="remote-hint"></div><main id="remote"></main>');if(!await serveControllerAssets(req,res))res.writeHead(404).end();});await new Promise(r=>server.listen(49866,'127.0.0.1',r));t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 await withControllerTest({timeoutMs:150000},async driver=>{
  const page=await driver.openPage('http://127.0.0.1:49866/fixture',{width:390,height:780});
  const finishes=await page.evaluate(`(async()=>{const {createRemote}=await import('/sdk/web/remote.mjs');const {padTheme,FINISHES}=await import('/sdk/web/finish-catalogue.mjs');window.theme=padTheme;window.preferences={'controller-remote-buttons':'2','controller-remote-stick':'on','controller-remote-hand':'right'};window.remote=createRemote({element:document.getElementById('remote'),read:key=>preferences[key],onChange(){},onEvent(){},onMotion(){},onStatus(){},onMenu(){},onDetails(){},onMotionHelp(){}});remote.setVisible(true);remote.setPaused(false);const raf=requestAnimationFrame;window.requestAnimationFrame=cb=>raf(()=>cb(3200));return FINISHES;})()`);
  const result={cases:0,controls:0,minimum:1,errors:[]};
  for(const finish of finishes)for(const hand of ['left','right']){
   await page.evaluate(`(()=>{preferences['controller-remote-hand']=${JSON.stringify(hand)};document.querySelectorAll('.pressed').forEach(e=>e.classList.remove('pressed'));remote.refresh();remote.setTheme(theme(${JSON.stringify(finish)}),true);return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`);
   const rects=await page.evaluate(`(()=>{const keys=[...document.querySelectorAll('.remote-key,.remote-small,.remote-stick-cap')];return keys.map(e=>{const r=e.getBoundingClientRect();return {id:e.closest('[data-remote-control]').dataset.remoteControl,x:r.x,y:r.y,w:r.width,h:r.height,round:e.classList.contains('remote-key')||e.classList.contains('remote-stick-cap')};});})()`);
   const before=await page.send('Page.captureScreenshot',{format:'png'});
   await page.evaluate(`(()=>{document.querySelectorAll('.remote-key,.remote-small,.remote-stick').forEach(e=>e.classList.add('pressed'));return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})()`);
   const after=await page.send('Page.captureScreenshot',{format:'png'});
   const checks=await page.evaluate(`(async()=>{const images=await Promise.all(${JSON.stringify([before.data,after.data])}.map(async data=>{const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();const c=document.createElement('canvas');c.width=390;c.height=780;c.getContext('2d').drawImage(img,0,0);return c.getContext('2d').getImageData(0,0,390,780).data;}));return ${JSON.stringify(rects)}.map(r=>{let pixels=0,changed=0;for(let y=Math.ceil(r.y+3);y<r.y+r.h-3;y++)for(let x=Math.ceil(r.x+3);x<r.x+r.w-3;x++){if(r.round&&((x-r.x-r.w/2)/(r.w/2-3))**2+((y-r.y-r.h/2)/(r.h/2-3))**2>1)continue;const n=(y*390+x)*4;pixels++;if(Math.max(...[0,1,2].map(k=>Math.abs(images[0][n+k]-images[1][n+k])))>=12)changed++;}return {id:r.id,pixels,ratio:changed/pixels};});})()`);
   for(const check of checks){result.controls++;result.minimum=Math.min(result.minimum,check.ratio);if(check.ratio<.06||check.pixels<10)result.errors.push({finish,hand,...check});}result.cases++;
   if(process.env.LOOKS_POLISH_QA_DIR&&finish==='lava')for(const [name,data]of [['idle',before.data],['held',after.data]])await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+`/sdk-remote-${hand}-${name}.png`,Buffer.from(data,'base64'));
  }
  console.log(JSON.stringify({...result,errors:result.errors.slice(0,12)}));if(process.env.LOOKS_POLISH_QA_DIR)await fs.writeFile(process.env.LOOKS_POLISH_QA_DIR+'/sdk-remote-held.json',JSON.stringify(result,null,2)+'\n');assert.deepEqual(result.errors,[]);await page.close();
 });
});
