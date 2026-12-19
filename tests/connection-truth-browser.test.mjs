import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest,waitFor} from '../testing/index.mjs';

test('a computer refusal uses its own words once on the real browser controller', {timeout:30000},async t=>{
 const server=http.createServer(async(req,res)=>{if(await serveControllerAssets(req,res))return;res.writeHead(204).end();});
 // Any free port: a fixed one collided with other work on this machine (12 Nov 2026).
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:'http://127.0.0.1:'+server.address().port,game:{id:'Controller+.desktop',name:'Your computer'}});
 host.setDefaultView({kind:'gamepad',desktop:true,title:'Your computer'});
 try{await withControllerTest({},async driver=>{
  const phone=await driver.openPhone(host.credentials().joinURL);await phone.ready();
  const player=[...host.players.values()][0];
  for(let i=0;i<4;i++)player.socket.send(JSON.stringify({v:1,type:'error',code:'text_unavailable',message:'This computer cannot type text from the phone.'}));
  await waitFor(async()=> (await phone.snapshot()).status?.code==='C1');
  const state=await phone.snapshot();
  assert.equal(state.status.text,'This computer cannot type text from the phone.');
  assert.equal(state.status.action,'');
  assert.equal(state.details.filter(x=>x.code==='C1').length,1);
 });}finally{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('legacy desktop key bursts are paced and every key reaches the host', {timeout:30000},async()=>{
 const {surface,keys}=await import('../src/surface.mjs');
 const server=http.createServer(async(req,res)=>{if(await serveControllerAssets(req,res))return;res.writeHead(204).end();});
 // Any free port: a fixed one collided with other work on this machine (12 Nov 2026).
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:'http://127.0.0.1:'+server.address().port,game:{id:'Controller+.desktop',name:'Your computer'}});
 host.setDefaultView({kind:'surface',desktop:true,surface:surface({id:'desktop/keyboard',root:keys([{id:'enter',label:'Enter',event:'trackpad-key',payload:{key:'enter'}}])}).surface});
 const received=[];host.on('event',f=>{if(f.event==='trackpad-key')received.push(Date.now())});
 try{await withControllerTest({},async driver=>{
  const phone=await driver.openPhone(host.credentials().joinURL);await phone.ready();
  const targets=await phone.controls();const enter=targets.find(c=>c.id.includes('enter'));assert(enter,JSON.stringify(targets));
  for(let i=0;i<25;i++)await phone.tap(enter.id);
  await waitFor(()=>received.length===25);
  assert(received.slice(1).every((t,i)=>t-received[i]>=40),JSON.stringify(received.map((t,i)=>i?t-received[i-1]:0)));
  assert.equal((await phone.snapshot()).error,null);
 });}finally{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
