// A loopback-only example-game host built entirely from the public SDK.
import http from 'node:http';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {NEUTRAL} from '../src/controls.mjs';

export async function startPartyGame(game,{seed=11,options={}}={}){
 let state=null,modes={},closed=false;
 const inputs=new Map(),inputEvents=[],events=[],errors=[];
 const server=http.createServer(async(req,res)=>{
  if(await serveControllerAssets(req,res))return;
  if(req.url==='/snapshot'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(state?.public||null));return;}
  if(req.url==='/keyboard'&&req.method==='POST'){
   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024){res.writeHead(413).end();return;}}
   const data=JSON.parse(raw),input=NEUTRAL();
   for(const [key,button] of Object.entries({ArrowUp:12,ArrowDown:13,ArrowLeft:14,ArrowRight:15,' ':0,Shift:1,Backspace:1,Enter:9}))if(data.keys?.includes(key))input.buttons[button]=1;
   if(state?.public.players.some(p=>p.id===data.id)){inputs.set(data.id,input);inputEvents.push({playerId:data.id,input});tick(1/60);}
   res.writeHead(204).end();return;
  }
  if(req.url!=='/'){res.writeHead(404).end();return;}
  const def=game.definition,entry=def.id==='midnight-table'?'vampire':'drawing';
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(`<!doctype html><meta charset="utf-8"><title>${def.name}</title><style>*{box-sizing:border-box}body{margin:0;background:#000;color:#ddd;font:16px system-ui}main{max-width:1280px;margin:auto}canvas{display:block;width:100%;aspect-ratio:16/9}aside{padding:12px 24px;color:#d8d2c4;line-height:1.5}p{margin:4px 0}b{color:#fff}</style><main><canvas id="game" width="1280" height="720"></canvas><aside><p><b>${def.name}</b> · ${def.modes.join(' / ')}</p><p>${def.instructions.surface}</p><p>${def.instructions.gamepad}</p><p>Phone features: ${def.features.join(', ')}.</p></aside></main><script type="module">import {render} from '/sdk/examples/games/${entry}.mjs';const ctx=document.querySelector('canvas').getContext('2d');async function refresh(){const s=await(await fetch('/snapshot')).json();if(s){render(ctx,s,{time:performance.now()/1000});window.phase=s.phase;window.round=s.round;window.snapshotKey=JSON.stringify(s);}}await refresh();setInterval(refresh,100);const held=new Set();window.keyboardSeat=null;function send(){if(window.keyboardSeat)fetch('/keyboard',{method:'POST',body:JSON.stringify({id:window.keyboardSeat,keys:[...held]})});}addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' ','Shift','Backspace','Enter'].includes(e.key)){e.preventDefault();held.add(e.key);send();}});addEventListener('keyup',e=>{held.delete(e.key);send();});</script>`);
 });
 let port;
 for(port=49680;port<49690;port++){
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});break;}
  catch(error){if(error.code!=='EADDRINUSE')throw error;}
 }
 if(!server.listening)throw Error('No free party-game test port');
 const origin=`http://127.0.0.1:${server.address().port}`,host=new ControllerHost({server,origin,game:game.definition,maxPlayers:8});
 host.on('error',e=>errors.push(e.message));
 const sync=force=>{if(state)game.syncControllers(state,host,{modes,force});};
 function tick(dt=1/30){if(state){game.step(state,Object.fromEntries(inputs),dt);sync(false);}}
 host.on('join',({playerId})=>{
  if(state&&!state.public.players.some(p=>p.id===playerId))host.setView(playerId,{kind:'waiting',title:game.definition.name,text:'You join the next game.'});
  else sync(true);
 });
 host.on('leave',({playerId})=>{inputs.delete(playerId);tick(0);sync(false);});
 host.on('input',({playerId,input})=>{inputs.set(playerId,input);inputEvents.push({playerId,input});tick(1/60);});
 host.on('event',({playerId,event,payload})=>{
  if(!state||event==='feedback-result')return;
  const accepted=game.event(state,playerId,event,payload);events.push({playerId,event,payload,accepted});sync(false);
 });
 return {host,origin,events,errors,inputs,inputEvents,get state(){return state;},
  start(seats,viewModes={}){modes=viewModes;state=game.create(seats,seed,options);sync(true);return state;},
  tick,advance(){game.advance(state);sync(false);},sync,
  async close(){if(closed)return;closed=true;await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
 };
}
