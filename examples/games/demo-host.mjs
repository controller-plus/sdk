// Local phone/keyboard host for the two free roam demos. No relay or account required.
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import {ControllerHost, serveControllerAssets} from '../../adapters/node-host.mjs';
import {NEUTRAL} from '../../src/controls.mjs';
import * as plane from './plane-demo.mjs';
import * as car from './car-demo.mjs';

export async function startDemoHost({gameId = 'plane-demo', firstPort = 49200, lastPort = 49299, manual = false, seed = 17} = {}) {
  if(firstPort<49200||lastPort>49299||lastPort<firstPort)throw new RangeError('Use ports 49200–49299.');
  const module = gameId==='plane-demo'?plane:gameId==='car-demo'?car:null;
  if(!module)throw new Error('Choose plane-demo or car-demo.');
  const events=new EventEmitter(),rumble=[],errors=[];
  let origin='',host,binding,game,keyboard=true,closing;
  const body=async req=>{let text='';for await(const chunk of req){text+=chunk;if(text.length>4096)throw new Error('Input is too large.');}return JSON.parse(text||'{}');};
  const json=(res,value,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));
  const server=http.createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,origin||'http://localhost');
      if(req.headers.origin&&req.headers.origin!==origin)return json(res,{error:'Use this local host.'},403);
      if(url.pathname==='/'){res.writeHead(302,{Location:'/sdk/examples/games/demo.html'}).end();return;}
      if(url.pathname==='/demo/frame')return json(res,{game:game.public,joinURL:host.credentials().joinURL,keyboard});
      if(url.pathname==='/qr.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'}).end(await host.qrSVG());return;}
      if(url.pathname==='/demo/keyboard'&&req.method==='POST') {
        const input=await body(req);
        if(!Array.isArray(input.axes)||input.axes.length!==4||!Array.isArray(input.buttons)||input.buttons.length!==16||
          input.axes.some(n=>!Number.isFinite(n)||n< -1||n>1)||input.buttons.some(n=>!Number.isFinite(n)||n<0||n>1))return json(res,{error:'Invalid input.'},400);
        if(keyboard)binding.inputs.keyboard=input;
        return json(res,{ok:true});
      }
      if(url.pathname==='/favicon.ico'||url.pathname==='/api/events'){res.writeHead(204).end();return;}
      if(await serveControllerAssets(req,res))return;
      res.writeHead(404).end('Not found.');
    }catch(error){json(res,{error:error.message},400);}
  });
  const adapter={
    get players(){return new Map([...host.players,...(keyboard?[['keyboard',{id:'keyboard',name:'You',connected:true,input:NEUTRAL()}]]:[])]);},
    on(type,fn){events.on(type,fn);return()=>events.off(type,fn);},
    setView(id,view){if(id!=='keyboard')host.setView(id,view);},
    instruments(id,patch){if(id!=='keyboard')return host.instruments(id,patch);},
    state(value){host.publish(value);},
    playFeedback(id,cue,options){if(id!=='keyboard')return host.playFeedback(id,cue,options);},
    rumble(id,options){rumble.push({playerId:id,...options});if(rumble.length>128)rumble.shift();if(id!=='keyboard')host.rumble(id,options);},
    stopFeedback(id){if(id!=='keyboard')host.stopFeedback(id);}
  };
  function start(id='keyboard',name='You') {
    binding?.close();keyboard=id==='keyboard';game=module.create([{id,name}],seed);
    binding=module.connect(adapter,game,{autoStart:!manual});
    return game;
  }
  try {
    for(let port=firstPort;port<=lastPort;port++)try{
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
      origin=`http://127.0.0.1:${server.address().port}`;break;
    }catch(error){if(error.code!=='EADDRINUSE')throw error;}
    if(!server.listening)throw new Error('No free demo port.');
    host=new ControllerHost({server,origin,maxPlayers:1,game:{id:module.definition.id,name:module.definition.name,controls:module.definition.controls}});
    host.on('join',value=>{if(keyboard||value.playerId!==game.public.vehicle.id)start(value.playerId,value.name||'You');events.emit('join',value);});
    for(const type of ['input','event','status','leave','removed'])host.on(type,value=>events.emit(type,value));
    host.on('error',error=>errors.push(error.message));
    start();
    return {module,host,origin,rumble,errors,get game(){return game;},get binding(){return binding;},
      get joinURL(){return host.credentials().joinURL;},
      advance(seconds=1/60){for(let left=seconds;left>1e-8;left-=1/60)binding.tick(Math.min(left,1/60));binding.sync();},
      close(){return closing||=(async()=>{binding?.close();await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));})();}};
  }catch(error){binding?.close();await host?.close();server.closeAllConnections();server.close();throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const app=await startDemoHost({gameId:process.argv[2]||'plane-demo'});
  console.log(`${app.module.definition.name}: ${app.origin}/`);
  console.log(`Phone: ${app.joinURL}`);
  const close=async()=>{await app.close();process.exit(0);};
  process.on('SIGINT',close);process.on('SIGTERM',close);
}
