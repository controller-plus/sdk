import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withControllerTest } from '../testing/index.mjs';

const vectors = JSON.parse(await readFile(new URL('../testing/trackpad-vectors.json',import.meta.url)));
const root = fileURLToPath(new URL('..',import.meta.url));
const closeEnough = (actual,expected,id) => {
  assert.equal(actual.length,expected.length,`${id}: ${JSON.stringify(actual)}`);
  for(let i=0;i<expected.length;i++) {
    assert.deepEqual(actual[i].slice(0,2),expected[i].slice(0,2),`${id} event ${i}`);
    assert.deepEqual(Object.keys(actual[i][2]).sort(),Object.keys(expected[i][2]).sort(),id);
    for(const [k,v] of Object.entries(expected[i][2])) typeof v==='number' ? assert(Math.abs(actual[i][2][k]-v)<1e-7,`${id} ${k}: ${actual[i][2][k]} != ${v}`) : assert.equal(actual[i][2][k],v,id);
  }
};
test('recorded trackpad sequences through the painted browser surface', {timeout:120000}, async t => {
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/')return res.end('<style>body{margin:0}#surface{width:940px;height:700px;position:relative}canvas{position:absolute;inset:0}</style><div id="surface"></div>');
  const rel=decodeURIComponent(req.url.split('?')[0]).slice(1),file=path.resolve(root,rel);
  if(!file.startsWith(root))return res.writeHead(403).end();
  try{res.setHeader('Content-Type',file.endsWith('.json')?'application/json':'text/javascript');res.end(await readFile(file));}catch{res.writeHead(404).end();}
 });
 await new Promise(r=>server.listen(Number(process.env.TRACKPAD_TEST_PORT||49520),'127.0.0.1',r));
 try {await withControllerTest({timeoutMs:30000},async driver=>{
  const page=await driver.openPage(`http://127.0.0.1:${server.address().port}/`,{width:940,height:700});
  await page.evaluate(`(async()=>{
    window.createSurfaceView=(await import('/web/surface.mjs')).createSurfaceView;
    window.realNow=performance.now.bind(performance);window.now=0;
    Object.defineProperty(performance,'now',{value:()=>window.now,configurable:true});
    window.serial=0;window.timers=new Map();window.frames=new Map();
    window.setTimeout=(fn,ms=0)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id};
    window.clearTimeout=id=>timers.delete(id);
    window.requestAnimationFrame=fn=>{const id=++serial;frames.set(id,fn);return id};
    window.cancelAnimationFrame=id=>frames.delete(id);
    window.replay=fixture=>{
      now=0;timers.clear();frames.clear();const events=[];
      const element=document.querySelector('#surface');let destroyed=false;
      const pad={type:'trackpad',event:'pointer',clickEvent:'click',scrollEvent:'scroll',...(fixture.legacy?{}:{touchEvent:'touch'})};
      const view=createSurfaceView({element,insets:()=>({}),onEvent:(e,p)=>events.push([now,e,p])});
      const show=id=>view.show({kind:'surface',surface:{v:1,id,root:pad}});
      show('fixture');const target=view.targets().find(t=>t.kind==='trackpad');
      const live=element.querySelectorAll('canvas')[1],points=new Map();
      live.setPointerCapture=()=>{}; // Synthetic recorded PointerEvents have no OS pointer capture.
      for(const [t,op,id,x,y] of fixture.steps){
        now=t;
        if(['down','move','up'].includes(op)){
          if(op!=='up')points.set(id,[target.center[0]+x,target.center[1]+y]);
          const [clientX,clientY]=points.get(id);
          live.dispatchEvent(new PointerEvent('pointer'+op,{pointerId:id,clientX,clientY,pointerType:'touch',bubbles:true}));
          if(op==='up')points.delete(id);
        } else if(op==='flush'){const callbacks=[...frames.values()];frames.clear();for(const fn of callbacks)fn(now);}
        else if(op==='tick'){const due=[...timers].filter(([,v])=>v.at<=now);for(const [id,v] of due){timers.delete(id);v.fn();}}
        else if(op==='surface-loss')show('replacement');
        else if(op==='same-surface-loss')view.show({kind:'surface',surface:{v:1,id:'fixture',root:{type:'lcd',text:'Ready'}}});
        else if(op==='disable'){pad.enabled=false;show('fixture');}
        else if(op==='reroute'){pad.event='other';show('fixture');}
        else if(op==='destroy'){if(!destroyed){view.destroy();destroyed=true;}}
        else if(op==='disconnect')view.setConnection({},true);
        else if(op==='cancel')window.dispatchEvent(new Event('blur'));
      }
      const result=structuredClone(events);if(!destroyed)view.destroy();return result;
    };
  })()`);
  for(const fixture of vectors.cases) await t.test(fixture.id,async()=>closeEnough(await page.evaluate(`replay(${JSON.stringify(fixture)})`),fixture.events,fixture.id));
  await t.test('trusted multi-touch uses pointer capture and decides right click on the last lift',async()=>{
    const trusted=await driver.openPage(`http://127.0.0.1:${server.address().port}/`,{width:940,height:700});
    const [x,y]=await trusted.evaluate(`(async()=>{
      const {createSurfaceView}=await import('/web/surface.mjs');window.events=[];
      window.view=createSurfaceView({element:document.querySelector('#surface'),insets:()=>({}),onEvent:(e,p)=>events.push([e,p])});
      view.show({kind:'surface',surface:{v:1,id:'trusted',root:{type:'trackpad',touchEvent:'touch'}}});
      return view.targets().find(t=>t.kind==='trackpad').center;
    })()`);
    await trusted.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
    const first={x,y,id:1},second={x:x+30,y,id:2};
    await trusted.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first]});
    await trusted.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first,second]});
    await trusted.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[second]});
    assert.deepEqual(await trusted.evaluate('events'),[['touch',{fingers:1}],['touch',{fingers:2}],['touch',{fingers:1}]]);
    await trusted.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.deepEqual(await trusted.evaluate('events.slice(-3)'),[['touch',{fingers:0}],['click',{button:2,down:true}],['click',{button:2,down:false}]]);
    assert.deepEqual(trusted.errors(),[]);await trusted.close();
  });
  assert.deepEqual(page.errors(),[]);
 });}finally{await new Promise(r=>server.close(r));}
});

test('the connected controller sends contact cancellation while its surface is suspended',{timeout:30000},async t=>{
 const {ControllerHost,serveControllerAssets}=await import('../adapters/node-host.mjs');
 const {surface,trackpad}=await import('../src/surface.mjs');
 const {waitFor}=await import('../testing/index.mjs');
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/api/events')return res.writeHead(204).end();
  if(!await serveControllerAssets(req,res))res.writeHead(404).end();
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:'http://127.0.0.1:'+server.address().port}),events=[];
 host.on('join',({playerId})=>host.setView(playerId,surface({id:'contact',root:trackpad({touchEvent:'touch'})})));
 host.on('event',e=>events.push(e));
 t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 await withControllerTest({timeoutMs:30000},async driver=>{
  const phone=await driver.openPhone(host.credentials().joinURL,{name:'Contact test'});
  const seat=await phone.ready();await waitFor(async()=>(await phone.controls()).some(c=>c.kind==='trackpad'));
  const target=(await phone.controls()).find(c=>c.kind==='trackpad'),[x,y]=target.center;
  await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]});
  await waitFor(()=>events.some(e=>e.event==='touch'&&e.payload.fingers===1));
  const state={v:1,...host.state()};state.room.host=false;
  [...host.sockets].find(ws=>ws.playerId===seat.playerId).send(JSON.stringify(state));
  await waitFor(()=>events.some(e=>e.event==='touch'&&e.payload.cancelled===true),{timeoutMs:1500,message:'cancelled contact was blocked by surface suspension'});
  assert.deepEqual(events.filter(e=>e.event==='touch').map(e=>e.payload),[{fingers:1},{fingers:0,cancelled:true}]);
  assert.deepEqual(phone.errors(),[]);
 });
});
