import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {replayLookSettings} from '../testing/compatibility/look-settings-replay.mjs';
import {Session} from '../src/client.mjs';
const recording=JSON.parse(await fs.readFile(new URL('../testing/compatibility/look-settings-0.9.0.json',import.meta.url),'utf8'));
const settings=recording.settings;
test('this release includes a real browser settings report with source provenance',()=>{
 assert.equal(recording.version,'0.9.0');assert.match(recording.source.commit,/^[0-9a-f]{40}$/);
 for(const id of ['look-body','look-buttons','look-screen','look-effect','look-surprise','look-save'])assert(settings.some(r=>r.id===id));
 assert.equal(settings.find(r=>r.id==='look-body').custom,'color');assert.equal(settings.find(r=>r.id==='look-buttons').custom,'colors4');
});
test('new looks replay against the previous SDK host through settings negotiation',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mix-compat-')),archive=path.join(directory,'old.tar'),root=new URL('../',import.meta.url);
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 execFileSync('git',['archive','27f42fa','--output',archive],{cwd:root});execFileSync('tar',['-xf',archive,'-C',directory]);await fs.symlink(await fs.realpath(new URL('../node_modules',import.meta.url)),path.join(directory,'node_modules'));
 const {ControllerHost}=await import(pathToFileURL(path.join(directory,'adapters/node-host.mjs'))),server=http.createServer();await new Promise(r=>server.listen(49863,'127.0.0.1',r));const host=new ControllerHost({server,origin:'http://127.0.0.1:49863'});
 try{const cred=host.credentials(),token=new URLSearchParams(new URL(cred.joinURL).hash.slice(1)).get('token');const result=await replayLookSettings({...cred,room:host.room,token,settings});assert.deepEqual(result.errors,[]);assert.equal(result.settingsSent,false);assert.equal(host.players.get(result.playerId).input.buttons[0],1);}
 finally{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('the browser transport does not send appearance rows to a host without settings negotiation',()=>{
 const sent=[],session=new Session({endpoint:'ws://127.0.0.1:49863/ws',room:'REPLAY',token:'compatibility-placeholder',peer:false});session.ready=true;session.settingsFrames=false;session.ws={readyState:1,send:raw=>sent.push(JSON.parse(raw)),close(){}};
 session.reportSettings(settings);assert.deepEqual(sent,[]);session.close();
});
