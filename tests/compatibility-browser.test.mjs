import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';

const chrome=await findChrome();
const sources=[{label:'current',root:path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')},...JSON.parse(process.env.COMPATIBILITY_WEB_SOURCES||'[]')];
test('browser update text remains visible for every recorded desktop welcome', {skip:!chrome&&'Chrome is not installed'},async t=>{
  let assets=serveControllerAssets,selected,active;
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await assets(req,res))res.writeHead(404).end();
  });
  const wss=new WebSocketServer({server});
  wss.on('connection',socket=>{
    active=socket;
    socket.once('message',()=>{
      for(const frame of selected.frames.filter(f=>f.direction==='host')){
        if(frame.json?.type==='update-required')break;
        if(frame.json && frame.json.type!=='error')socket.send(JSON.stringify(frame.json));
      }
    });
  });
  await new Promise(r=>server.listen(49864,'127.0.0.1',r));
  t.after(async()=>{for(const socket of wss.clients)socket.terminate();await new Promise(r=>wss.close(r));server.closeAllConnections();await new Promise(r=>server.close(r));});
  const names=(await fs.readdir(new URL('./compatibility/fixtures/',import.meta.url))).filter(n=>n.startsWith('desktop-')&&n.endsWith('.json')).sort();
  await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
    for(const source of sources){
      assets=(await import(pathToFileURL(path.join(source.root,'adapters/node-host.mjs')))).serveControllerAssets;
      for(const name of names){
        selected=JSON.parse(await fs.readFile(new URL('./compatibility/fixtures/'+name,import.meta.url),'utf8'));
        const phone=await driver.openPhone('http://127.0.0.1:49864/join#v=1&room=MATURE&token=compatibility-placeholder',{name:'Compatibility',mode:'gamepad'});
        try{
          await phone.ready();
          await phone.send('Network.setBlockedURLs',{urls:['*://controller.plus/*','*://*.controller.plus/*']});
          for(const frame of selected.frames.filter(f=>f.direction==='host'&&f.injected))if(frame.json)active.send(JSON.stringify(frame.json));
          active.close(4003,'app_update_required');
          await waitFor(async()=>{const d=await phone.diagnostics();return d.current?.code==='V1';});
          const d=await phone.diagnostics(),line=await phone.evaluate("document.getElementById('join-message').textContent");
          assert.match(line,/update/i,source.label+' '+name);assert.match(line,/controller/i);
          assert.equal(d.current.code,'V1');assert.deepEqual(phone.errors(),[],source.label+' '+name);
        }finally{await phone.close();}
      }
    }
  });
});
