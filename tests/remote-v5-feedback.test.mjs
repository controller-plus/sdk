import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import {FeedbackPlayer} from '../web/feedback.mjs';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {connectGame} from '../examples/games/common.mjs';
import {GAMES} from '../examples/games/index.mjs';
import {lobbyView} from '../examples/games/tennis-host.mjs';
import {asSurface,viewFor} from '../src/surface.mjs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';

test('game feedback defaults on, including missing fields in old saved preferences',t=>{
  const previous=globalThis.localStorage;t.after(()=>{if(previous===undefined)delete globalThis.localStorage;else globalThis.localStorage=previous;});
  for(const [saved,expected]of [[null,{sound:true,vibration:true}],['{}',{sound:true,vibration:true}],['{"sound":false}',{sound:false,vibration:true}],['{"vibration":false}',{sound:true,vibration:false}]]){
    globalThis.localStorage={getItem:()=>saved};
    const player=new FeedbackPlayer({endpoint:'ws://127.0.0.1:49426/ws',scope:'test'});
    assert.deepEqual(player.preferences,expected);
  }
});

test('standard bindings declare feedback use and compatibility conversion preserves the hint',()=>{
  const events=new EventEmitter(),views=new Map(),host={players:new Map([['p',{id:'p',source:'phone',connected:true}]]),
    on:(name,fn)=>{events.on(name,fn);return()=>events.off(name,fn);},view:(id,view)=>views.set(id,view),state(){},stopFeedback(){}};
  const g={public:{players:[{id:'p'}]},secret:{}},module={definition:{features:['lcd','rumble','sound']},event(){},step(){},view:()=>({kind:'gamepad'})};
  const binding=connectGame(host,g,module,{autoStart:false});
  assert.deepEqual(views.get('p').feedback,['rumble','sound']);binding.close();
  const legacy={kind:'choices',title:'Quiz',choices:[{id:'one',label:'One'}],feedback:['rumble','sound']};
  assert.deepEqual(asSurface(legacy).feedback,legacy.feedback);
  assert.deepEqual(viewFor(legacy,{platform:'web'}).feedback,legacy.feedback);
  assert.equal(viewFor(null,{platform:'web'}),null,'an absent view remains absent');
  const oldDrawing={kind:'drawing',feedback:'Try another word'};
  assert.equal(viewFor({kind:'surface',surface:{v:1,id:'ink',root:{type:'lcd'}},feedback:['sound'],legacy:oldDrawing},{platform:'ios',version:'0.1.0'}).feedback,oldDrawing.feedback,'old drawing feedback text survives a fallback');
});

test('demo bindings and the Rally lobby pass their declared feedback to phones',()=>{
  assert.deepEqual(lobbyView().feedback,['rumble','sound']);
  for(const [id,module] of Object.entries(GAMES)){
    const events=new EventEmitter(),views=new Map(),host={players:new Map([['p',{id:'p',source:'phone',connected:true}]]),
      on:(name,fn)=>{events.on(name,fn);return()=>events.off(name,fn);},view:(id,view)=>views.set(id,view),state(){},stopFeedback(){},rumble(){},feedback(){}};
    const game=module.create([{id:'p',name:'Ada'}],3),binding=module.connect(host,game,{autoStart:false});
    assert.deepEqual(views.get('p')?.feedback,['rumble','sound'].filter(c=>module.definition.features.includes(c)),id);binding.close();
  }
});

const chrome=await findChrome();
test('LCD warns at game start and on legacy cues, once per game, then restores game lines', {skip:!chrome&&'Chrome unavailable',timeout:30000},async t=>{
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(49426,'127.0.0.1',r);});
  const host=new ControllerHost({server,origin:'http://127.0.0.1:49426'});
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  const remote={kind:'remote',title:'Feedback game',stick:false,buttons:[{id:'face.south',label:'Swing'}],modes:['remote'],instruments:{lcd:['RACKET DEMO','GET READY','SWING TO PLAY']}};
  host.setDefaultView(remote);
  await withControllerTest({chromePath:chrome},async driver=>{
    const p=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Ada'}),seat=await p.ready();
    assert.deepEqual(await p.evaluate("['sound','vibration'].map(c=>document.getElementById(c+'-toggle').checked)"),[true,true]);
    await p.setSetting('game-rumble',false);
    host.setView(seat.playerId,{...remote,feedback:['rumble']});
    await waitFor(()=>p.evaluate("document.querySelector('.remote-notice').textContent==='RUMBLE IS OFF'"));
    const captures=process.env.PLAYTEST_BROWSER_CAPTURE_DIR;
    if(captures){await mkdir(captures,{recursive:true});await p.screenshot(path.join(captures,'remote-rumble-off.png'));}
    assert.deepEqual(await p.evaluate("[...document.querySelectorAll('.remote-readout-line')].filter(e=>!e.hidden).map(e=>e.textContent)"),remote.instruments.lcd,'warning leaves all game rows visible');
    await waitFor(()=>p.evaluate("document.querySelector('.remote-notice').textContent==='MENU > SOUND AND VIBRATION'"),{timeoutMs:3500});
    assert.deepEqual((await p.evaluate("controllerPlusTest.menuRows()")).filter(r=>['Game rumble','Game sounds'].includes(r.title)).map(r=>r.list),['Sound and vibration','Sound and vibration'],'both switches stand where the notice sends the player');
    await waitFor(()=>p.evaluate("!document.getElementById('status-text').textContent.includes('RUMBLE IS OFF')"),{timeoutMs:4500});
    host.setView(seat.playerId,{...remote,feedback:['rumble']});
    await new Promise(r=>setTimeout(r,120));
    assert.equal(await p.evaluate("document.getElementById('status-text').textContent.includes('RUMBLE IS OFF')"),false,'same game does not repeat the notice');
    await p.setSetting('game-sounds',false);
    host.setView(seat.playerId,{kind:'gamepad',title:'Older game',instruments:{lcd:['OLD GAME','GET READY']}});
    await waitFor(async()=>(await p.snapshot()).viewKind==='gamepad');
    host.playFeedback(seat.playerId,'game.hit',{id:'legacy-feedback'});
    await waitFor(()=>p.evaluate("document.getElementById('status-text').textContent.includes('SOUND IS OFF')"));
    if(captures)await p.screenshot(path.join(captures,'legacy-feedback-off.png'));
    const frame=(await p.feedback()).find(f=>f.id==='legacy-feedback');
    assert.ok(frame,'cue reached the phone through the public feedback path');
    assert.equal(frame.output.soundEnabled,false);assert.equal(frame.output.vibrationEnabled,false);
    assert.deepEqual(p.errors(),[]);
  });
});
