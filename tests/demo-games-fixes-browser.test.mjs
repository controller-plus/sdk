import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import * as orbit from '../examples/games/arena.mjs';
import * as vault from '../examples/games/heist.mjs';
import * as midnight from '../examples/games/vampire.mjs';
import * as racer from '../examples/games/racer.mjs';
import {NEUTRAL} from '../src/controls.mjs';

const captures=process.env.DEMO_GAMES_FIX_CAPTURES;
const chrome=await findChrome();
const html=`<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000}canvas{display:block;width:100vw;height:100vh;object-fit:contain}</style><canvas width="1280" height="720"></canvas><script type="module">
import * as orbit from '/sdk/examples/games/arena.mjs';import * as vault from '/sdk/examples/games/heist.mjs';import * as midnight from '/sdk/examples/games/vampire.mjs';import * as racer from '/sdk/examples/games/racer.mjs';
const modules=Object.fromEntries([orbit,vault,midnight,racer].map(m=>[m.definition.id,m])),ctx=document.querySelector('canvas').getContext('2d'),fillText=ctx.fillText.bind(ctx);
ctx.fillText=(text,...args)=>{window.drawnText.push(String(text));fillText(text,...args)};
async function draw(){const s=await fetch('/frame').then(r=>r.json());if(s){window.drawnText=[];modules[s.id].render(ctx,s);window.frame=s;}setTimeout(draw,50)}draw();
const held=new Set(),map={ArrowUp:12,ArrowDown:13,ArrowLeft:14,ArrowRight:15,Space:0,ShiftLeft:1,KeyX:2,KeyY:3};
function send(){fetch('/keyboard',{method:'POST',body:JSON.stringify([...held])})}
addEventListener('keydown',e=>{if(e.code in map){e.preventDefault();held.add(map[e.code]);send()}});addEventListener('keyup',e=>{if(e.code in map){e.preventDefault();held.delete(map[e.code]);send()}});
</script>`;

async function fixture(){
 let game=null,mod=null,roster=[],options={},seed=7,replays=0;
 const inputs=new Map(),errors=[],log=[];
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/game'){res.writeHead(200,{'Content-Type':'text/html'}).end(html);return;}
  if(req.url==='/frame'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(game?.public||null));return;}
  if(req.url==='/keyboard'&&req.method==='POST'){
   let text='';for await(const chunk of req)text+=chunk;
   const input=NEUTRAL();for(const index of JSON.parse(text))input.buttons[index]=1;inputs.set('keyboard',input);res.writeHead(204).end();return;
  }
  if(await serveControllerAssets(req,res))return;res.writeHead(404).end();
 });
 for(let port=49670;port<49680;port++){
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve()})});break;}
  catch(error){if(error.code!=='EADDRINUSE')throw error;}
 }
 if(!server.listening)throw Error('No free local regression-test port');
 const origin=`http://127.0.0.1:${server.address().port}`,host=new ControllerHost({server,origin,maxPlayers:6});
 function sync(){
  if(!game)return;
  for(const p of game.public.players)if(!p.bot&&host.players.get(p.id)?.connected!==false&&host.players.has(p.id))host.setView(p.id,mod.view(game,p.id,{mode:'gamepad'}));
  host.publish(game.public);
 }
 function start(module,players,settings={}){mod=module;roster=players;options=settings;game=mod.create(roster,seed++,options);sync();return game;}
 host.on('input',({playerId,input})=>{
  const before=inputs.get(playerId);inputs.set(playerId,input);log.push({playerId,buttons:input.buttons,axes:input.axes});
  if(game?.public.phase==='end'&&input.buttons[9]>.5&&!(before?.buttons[9]>.5)){replays++;start(mod,roster,options);}
 });
 host.on('error',error=>errors.push(error.message));
 return {host,origin,inputs,log,errors,get game(){return game},get replays(){return replays},start,sync,
  advance(seconds){for(let left=seconds;left>1e-9&&game.public.phase!=='end';left-=1/60)mod.step(game,Object.fromEntries(inputs),Math.min(left,1/60));sync();},
  async close(){await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 };
}
async function capture(name,page,phone){
 if(!captures)return;await mkdir(captures,{recursive:true});await delay(120);
 await page.screenshot(path.join(captures,name+'-game.png'));await phone.screenshot(path.join(captures,name+'-phone.png'));
}
async function tap(app,phone,id,index){
 await phone.press(id);await waitFor(()=>app.inputs.get(phone.playerId)?.buttons[index]>.5);app.advance(.065);
 await delay(65);await phone.release(id);await waitFor(()=>app.inputs.get(phone.playerId)?.buttons[index]<.5);app.advance(.065);await delay(65);
}

test('QA-03/04/05/06/11/14: real browser touches, keyboard taps, race countdown and compact rematches',{skip:!chrome&&'Chrome is not installed',timeout:90000},async()=>{
 const app=await fixture();
 try{await withControllerTest({chromePath:chrome},async driver=>{
  const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Pilot',orientation:'landscape',width:844,height:390});
  const seat=await phone.ready();phone.playerId=seat.playerId;
  const roster=[{id:seat.playerId,name:'Pilot'}],page=await driver.openPage(app.origin+'/game',{width:1280,height:720});

  let g=app.start(racer,roster);
  await waitFor(async()=>(await phone.snapshot()).view?.title===racer.definition.name);
  await phone.setSetting('mode','wheel');
  for(const orientation of ['landscape','portrait']){
   await phone.rotate(orientation);await waitFor(async()=>(await phone.controls()).some(c=>c.id==='shoulder.right'));
   await phone.slide('trigger.right',.8);await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[7]>.7);
   for(const steer of [0,.8,-.8]){
    if(steer)await phone.stick(steer,0,'wheel');else await phone.release('wheel');
    // Bumper Circuit's gears change by themselves from 1; the paddles shift by hand.
    await tap(app,phone,'shoulder.right',5);assert.equal(g.public.cars[0].gear,2);
    assert.ok(app.inputs.get(seat.playerId).buttons[7]>.7,'shifting retains the held gas pedal');
    await tap(app,phone,'shoulder.left',4);assert.equal(g.public.cars[0].gear,1);
   }
   await capture('wheel-paddles-'+orientation,page,phone);await phone.release();app.advance(.05);
  }

  await phone.setSetting('mode','gamepad');
  g=app.start(vault,[...roster,{id:'keyboard',name:'Keyboard'}],{controller:'gamepad'});
  await waitFor(async()=>(await phone.snapshot()).view?.title==='Signal Vault');
  for(let i=0;i<4;i++)await tap(app,phone,'dpad.right',15);
  assert.equal(g.public.dials[0],4);await capture('vault-four-fast-taps',page,phone);
  for(let i=0;i<4;i++){
   await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
   await waitFor(()=>app.inputs.get('keyboard')?.buttons[15]===1);app.advance(.065);await delay(65);
   await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
   await waitFor(()=>app.inputs.get('keyboard')?.buttons[15]===0);app.advance(.065);await delay(65);
  }
  assert.equal(g.public.dials[0],8,'four more real keyboard taps all arrive');

  for(const module of [orbit,midnight,vault])for(const orientation of ['landscape','portrait']){
   await phone.rotate(orientation);g=app.start(module,roster,module===orbit?{limit:.05}:{controller:'gamepad'});
   if(module===orbit)app.advance(3.2);
   else if(module===vault){for(let i=0;i<5;i++)vault.event(g,seat.playerId,'submit',{});app.sync();}
   else{for(let i=0;i<50&&g.public.phase!=='end';i++)midnight.advance(g);app.sync();}
   assert.equal(g.public.phase,'end');
   await waitFor(async()=>(await phone.snapshot()).view?.phase==='end'&&(await phone.controls()).some(c=>c.id==='menu.start'));
   await capture(module.definition.id+'-replay-'+orientation,page,phone);
   const before=app.replays;await phone.press('menu.start');await waitFor(()=>app.replays===before+1);await phone.release();
   assert.notEqual(app.game.public.phase,'end');await waitFor(async()=>!(await phone.controls()).some(c=>c.id==='menu.start'));
  }

  // Hold only the actual FIRE touch, with the default CPU partner. The loss comes
  // from ordinary combat, without a scripted end or modified health.
  g=app.start(orbit,[...roster,{id:'cpu',name:'Wing',bot:true}]);
  await waitFor(async()=>(await phone.snapshot()).view?.title==='Orbit Crew');
  await page.waitFor("window.frame?.id==='orbit-crew' && window.frame.phase==='countdown'");
  const opening=(await page.evaluate('window.drawnText')).join(' ');
  assert.match(opening,/Stick FLY FIRE SHOOT/,'the opening line names the phone keys');
  await phone.press('face.south');await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[0]===1);
  app.advance(7.3);await capture('orbit-blast-warning',page,phone);app.advance(180);
  assert.equal(g.public.result.won,false);await waitFor(async()=>(await phone.snapshot()).view?.phase==='end');
  await capture('orbit-fire-only-loss',page,phone);await phone.release();

  g=app.start(racer,[...roster,...[1,2,3].map(i=>({id:'cpu'+i,name:['Nova','Bolt','Moss'][i-1],bot:true}))]);
  await phone.setSetting('mode','wheel');
  for(let i=0;i<50&&!g.public.firstFinisher;i++)app.advance(1);
  assert.ok(g.public.firstFinisher);assert.equal(g.public.phase,'play');
  await page.waitFor("window.drawnText?.some(t=>/finished first/.test(t))");
  await capture('bumper-first-finisher',page,phone);
  app.advance(g.public.finishDeadline-g.public.time-.5);
  await waitFor(async()=>(await phone.snapshot()).view?.instruments?.lcd[2]==='FINISH IN 1S');
  await capture('bumper-finish-last-second',page,phone);app.advance(.6);
  assert.equal(g.public.result.reason,'finish-window');assert.equal(g.public.result.scores.find(p=>p.id===seat.playerId).dnf,true);
  await page.waitFor("window.drawnText?.some(t=>/DNF/.test(t))");await capture('bumper-dnf',page,phone);
  assert.deepEqual(app.errors,[]);assert.deepEqual(phone.errors(),[]);assert.deepEqual(page.errors(),[]);
  if(captures)await writeFile(path.join(captures,'browser-regressions.json'),JSON.stringify({replays:app.replays,inputs:app.log,race:g.public,errors:app.errors},null,2));
  await page.close();await phone.close();
 });}finally{await app.close();}
});
