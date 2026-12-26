import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { serveControllerAssets } from '../adapters/node-host.mjs';
import { joinURL } from '../src/protocol.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import * as ink from '../examples/games/drawing.mjs';
import * as vault from '../examples/games/heist.mjs';

const chrome = await findChrome();
const browser = { skip: !chrome && 'Chrome unavailable', timeout: 180000 };
const capture = process.env.CONTROLLER_PLUS_POLISH_CAPTURE_DIR;
const beforeRoot = process.env.CONTROLLER_PLUS_POLISH_BEFORE_ROOT;
const sizes = [[320,568], [390,844], [430,932], [768,1024]];
const shapes = sizes.flatMap(([width,height]) => ['portrait','landscape'].map(orientation => ({width,height,orientation})));
const idOf = s => `${s.width}x${s.height}-${s.orientation}`;
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const check = (value, message) => { if (!beforeRoot || process.env.CONTROLLER_PLUS_POLISH_ASSERT_BEFORE) assert.ok(value, message); };
const desktop = { id: 'older-desktop', kind: 'desktop', title: 'Your computer' };

async function fixture(t, run) {
  const server = http.createServer(async (req,res) => {
    if (req.url === '/api/events') return res.writeHead(204).end();
    if (beforeRoot) {
      const url = new URL(req.url, 'http://localhost');
      const file = url.pathname === '/join' ? 'web/controller.html' : url.pathname.startsWith('/sdk/') ? url.pathname.slice(5) : '';
      if (/^(web|src)\/[a-z0-9.-]+$/.test(file)) try {
        const body = await readFile(path.resolve(beforeRoot,file));
        return res.writeHead(200, {'Content-Type': file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript'}).end(body);
      } catch {}
    }
    if (!await serveControllerAssets(req,res)) res.writeHead(404).end();
  });
  await new Promise(r => server.listen(49638,'127.0.0.1',r));
  const wss = new WebSocketServer({server,path:'/ws'}), frames = [];
  let socket, view = desktop;
  const send = frame => socket?.readyState === 1 && socket.send(JSON.stringify({v:1,...frame}));
  const state = host => send({type:'state',room:{id:'POLISH',name:'Local controller test',host,players:[{id:'p1',name:'Ada',connected:true}]},game:{}});
  wss.on('connection', s => { socket = s; s.on('message',(data,binary) => {
    if (binary) return;
    const frame = JSON.parse(data); frames.push(frame);
    if (frame.type === 'hello') { send({type:'welcome',room:'POLISH',playerId:'p1'}); state(true); send({type:'view',view}); }
    if (frame.type === 'ping') send({type:'pong',at:frame.at});
  }); });
  t.after(async () => { for (const s of wss.clients) s.terminate(); await new Promise(r=>wss.close(r)); server.closeAllConnections(); await new Promise(r=>server.close(r)); });
  if (capture) await mkdir(capture,{recursive:true});
  await withControllerTest({chromePath:chrome}, driver => run({driver,frames,send,state,
    view(value) { view = value; send({type:'view',view}); },
    url:joinURL('http://127.0.0.1:49638','POLISH','local-test-invitation')}));
}
async function shot(p,id) { await settle(p); if (capture) await p.screenshot(path.join(capture,id+'.png')); }
async function record(id,value) { if (capture) await writeFile(path.join(capture,id+'.json'),JSON.stringify(value,null,2)); }
const geometry = `(()=>({viewport:[innerWidth,innerHeight],body:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],form:!!document.querySelector('#private-view:not([hidden]) input'),drawn:!document.getElementById('drawn').hidden,canvases:[...document.querySelectorAll('#drawn canvas')].map(e=>e.getBoundingClientRect().toJSON()),controls:controllerPlusTest.controls().map(({id,rect})=>({id,rect}))}))()`;
const inBounds = ({viewport:[w,h],body,controls}) => body[0]<=w && body[1]<=h && controls.every(({rect:[x,y,cw,ch]})=>x>=-1&&y>=-1&&x+cw<=w+1&&y+ch<=h+1);
async function portrait(p) {
  // A narrow browser window supports true portrait as well as a touch phone's rotated view.
  await p.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await p.evaluate("dispatchEvent(new Event('resize'))"); await settle(p);
}
async function paintWatch(p) {
  await p.evaluate(`(()=>{window.polishPaint=[];const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(text,...args){polishPaint.push({text:String(text),font:this.font,scale:this.getTransform().a});if(polishPaint.length>15000)polishPaint.splice(0,5000);return original.call(this,text,...args)}})()`);
}

test('R1: the older desktop view uses fixed controller hardware, including loss, recovery and exit',browser,async t => {
  await fixture(t,async f => {
    const results=[];
    for (const size of shapes) {
      f.view(desktop);
      const p=await f.driver.openPhone(f.url,{...size,name:'Ada'}); await p.ready(); await portrait(p); await paintWatch(p);
      const id=idOf(size); await shot(p,id+'-desktop-live');
      const live=await p.evaluate(geometry);
      check(live.drawn&&!live.form&&inBounds(live),id+': desktop is a bounded controller without a form');
      if (!beforeRoot) {
        assert.ok(await p.evaluate(`getComputedStyle(document.body).backgroundColor==='rgb(0, 0, 0)'&&[...document.querySelectorAll('#drawn canvas')].every(c=>[[0,0],[c.width-1,0],[0,c.height-1],[c.width-1,c.height-1]].every(([x,y])=>c.getContext('2d').getImageData(x,y,1,1).data[3]===0))`),id+': rounded hardware leaves black around the shell');
        assert.ok(await p.evaluate(`(()=>{const c=document.querySelector('#drawn canvas'),w=c.width,h=c.height,design=w<h?450:Math.max(940,450*w/h);return c.getContext('2d').getImageData(Math.ceil(w*16/design),Math.floor(h/2),1,1).data[3]===255})()`),id+': the gray shell joins every module');
        if(size.orientation==='landscape')assert.ok((await p.controls()).filter(c=>c.id.startsWith('char:')).every(c=>Math.min(c.artwork[2],c.artwork[3])>=24),id+': desktop letters have room beside the trackpad');
        await p.tap('char:a'); await p.tap('char:b');
        // A repeated view preserves the text in the LCD's bundled keyboard editor.
        f.view(desktop); await settle(p); await p.tap('enter:');
        await waitFor(()=>f.frames.some(x=>x.type==='event'&&x.event==='system'&&x.payload?.action==='text'&&x.payload.text==='ab'));
        if (id === '320x568-portrait') {
          await p.evaluate(`(()=>{const key=[...document.querySelectorAll('#drawn button')].find(e=>e.dataset.control.endsWith('/char:a'));for(let i=0;i<260;i++)key.click()})()`);
          await p.tap('enter:');
          await waitFor(()=>f.frames.some(x=>x.event==='system'&&x.payload?.action==='text'&&x.payload.text==='a'.repeat(256)));
        }
        for (const [key,expected] of [['left-click',0],['right-click',1]]) {
          await p.tap(key);
          await waitFor(()=>f.frames.some(x=>x.event==='system'&&x.payload?.action==='click'&&x.payload.button===expected&&x.payload.down===false));
        }
        const {rect:[x,y,w,h]}=await p.control('desktop-trackpad');
        await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:77,x:x+w*.3,y:y+h*.4}]});
        await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:77,x:x+w*.7,y:y+h*.6}]});
        await settle(p); await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await waitFor(()=>f.frames.some(x=>x.event==='system'&&x.payload?.action==='move'&&(x.payload.x||x.payload.y)));
        for (const key of ['Enter','Escape','MediaPrevious','MediaPlayPause','MediaNext','VolumeMute']) {
          await p.tap('key-'+key);
          await waitFor(()=>f.frames.some(x=>x.event==='system'&&x.payload?.action==='key'&&x.payload.key===key&&x.payload.down===false));
        }
        if (id === '390x844-portrait') {
          const before=f.frames.length;
          await p.tap('desktop-trackpad');
          await waitFor(()=>f.frames.slice(before).some(x=>x.event==='system'&&x.payload?.action==='click'&&x.payload.button===0&&x.payload.down===false));
          const fingers=[{id:81,x:x+w*.35,y:y+h*.3},{id:82,x:x+w*.65,y:y+h*.3}];
          await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:fingers});
          await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:fingers.map(t=>({...t,y:t.y+h*.25}))});
          await settle(p); await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await waitFor(()=>f.frames.slice(before).some(x=>x.event==='system'&&x.payload?.action==='scroll'&&x.payload.y>0));
          await p.tap('desktop-gamepad');
          await waitFor(()=>f.frames.slice(before).some(x=>x.event==='desktop-mode'&&x.payload?.enabled===false));
          f.view({...desktop,textInput:false});
          await waitFor(async()=>!(await p.controls()).some(c=>c.id.startsWith('char:')));
          check(inBounds(await p.evaluate(geometry)),id+': pointer-only desktop fits without a keyboard');
          await p.tap('left-click');
          f.view(desktop); await settle(p);
        }
      }
      f.state(false); await waitFor(async()=>(await p.snapshot()).status?.code==='G2'); await shot(p,id+'-desktop-game-gone');
      const gone=await p.evaluate(geometry), count=f.frames.length;
      check(JSON.stringify(live)===JSON.stringify(gone),id+': loss preserves all geometry');
      if (!beforeRoot) {
        const actions=await p.controls();
        check(actions.filter(c=>c.kind!=='menu'&&c.id!=='desktop-exit').every(c=>c.disabled),id+': game actions suspend');
        const point=actions.find(c=>c.id==='left-click').center;
        await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:78,x:point[0],y:point[1]}]});
        await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await settle(p);
        check(!f.frames.slice(count).some(x=>x.event==='system'&&x.payload?.action==='click'),id+': no click on the missing computer');
        check((await p.evaluate('polishPaint')).some(x=>x.text.startsWith('G2')),id+': connection code painted on the existing LCD');
        check(await p.evaluate("getComputedStyle(document.getElementById('status-card')).display==='none'"),id+': no notice over the trackpad');
      }
      f.state(true); f.view(desktop); await settle(p); await shot(p,id+'-desktop-returned');
      check(JSON.stringify(live)===JSON.stringify(await p.evaluate(geometry)),id+': recovery preserves all geometry');
      f.state(false); await settle(p);
      if (!beforeRoot) { await p.tap('desktop-exit'); await waitFor(async()=>!(await p.snapshot()).connected); }
      results.push({id,live,gone}); assert.deepEqual(p.errors(),[],id+': no browser errors'); await p.close();
    }
    await record('desktop-results',results);
  });
});

test('R2: portrait demo keys retain physical proportions and real game actions',browser,async t => {
  await fixture(t,async f => {
    const results=[];
    const roster=[{id:'p1',name:'Ada'}],drawing=ink.create(roster,7),heist=vault.create(roster,7);
    const artists=ink.create([...roster,{id:'p2',name:'Ben'}],7);
    // Both rounds past the word pick: Inky picks by itself; the person picks their first word.
    ink.step(drawing,{},2);ink.event(artists,artists.public.artist,'pick',{index:0});
    const demos=[['ink-heist',ink.view(drawing,'p1')],['signal-vault',vault.view(heist,'p1')],['ink-heist-artist',ink.view(artists,artists.public.artist)]];
    for (const size of shapes) for (const [name,view] of demos) {
      f.view(view);
      const p=await f.driver.openPhone(f.url,{...size,name:'Ada'}); await p.ready(); await portrait(p);
      const id=idOf(size)+'-'+name; await shot(p,id);
      const g=await p.evaluate(geometry);
      const parts=await p.evaluate(`(()=>{const c=controllerPlusTest.controls();return c.filter(x=>x.kind==='board'||x.id==='open'||/^d[0-9]$/.test(x.id)).map(x=>{const r=x.artwork||x.rect;return {...x,ratio:Math.max(r[2],r[3])/Math.min(r[2],r[3])}})})()`);
      const ordinary=parts.filter(c=>c.id.startsWith('char:')||/^d[0-9]$/.test(c.id));
      check(name==='ink-heist-artist'||ordinary.length>0,id+': real demo keyboard is present');
      check(ordinary.every(c=>c.ratio<=1.6),id+': letter and number keys keep their shape');
      check(parts.filter(c=>c.id==='open').every(c=>c.ratio<=3.3),id+': OPEN remains a physical paddle');
      check(inBounds(g),id+': every control stays inside the viewport');
      if (!beforeRoot) {
        if (name==='ink-heist') {
          const before=f.frames.length; await p.tap('char:a'); await p.tap('enter:');
          await waitFor(()=>f.frames.slice(before).some(x=>x.type==='event'&&x.event.startsWith('guess-')&&x.payload?.text==='a'));
        } else if(name==='signal-vault') {
          await p.tap('d7'); await waitFor(()=>f.frames.some(x=>x.event==='digit'&&x.payload?.value===7));
          await p.tap('open'); await waitFor(()=>f.frames.some(x=>x.event==='submit'));
        } else {
          const area=(await p.controls()).find(c=>c.kind==='canvas'),[x,y,w,h]=area.rect,before=f.frames.length;
          await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:79,x:x+w*.2,y:y+h*.2}]});
          await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:79,x:x+w*.7,y:y+h*.7}]});
          await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await waitFor(()=>f.frames.slice(before).some(x=>x.type==='event'&&x.event.startsWith('stroke')&&x.payload?.points?.length>=2));
        }
      }
      results.push({id,geometry:g,keys:parts}); assert.deepEqual(p.errors(),[],id+': no browser errors'); await p.close();
    }
    await record('demo-results',results);
  });
});

test('R5: terminal Remote instructions put Disconnect in MENU and preserve CENTER',async()=>{
  const doc=await readFile(new URL('../docs/status-codes.md',import.meta.url),'utf8');
  assert.doesNotMatch(doc,/Remote motion slot/i);
  assert.match(doc,/Terminal failures[^\n]+MENU → DISCONNECT on Remote/);
  assert.match(doc,/On Remote, CENTER keeps its name and action/);
});

test('Flight draws the supplied south action, invalidates its cache and restores FIRE', browser, async t => {
  await fixture(t, async f => {
    const base = {kind: 'gamepad', title: 'Flight test', modes: ['flight', 'gamepad']};
    f.view(base);
    const p = await f.driver.openPhone(f.url, {width:390, height:844, orientation:'landscape', name:'Ada'});
    await p.ready();
    await waitFor(async () => (await p.snapshot()).mode === 'flight');
    await p.evaluate(`(() => {
      window.flightInk = [];
      const ctx = CanvasRenderingContext2D.prototype, draw = ctx.fillText;
      ctx.fillText = function (word, ...args) {
        if (['FIRE', 'BOOST', 'AIRBRAKE'].includes(word)) window.flightInk.push(word);
        return draw.call(this, word, ...args);
      };
    })()`);
    for (const action of ['BOOST', 'AIRBRAKE', null]) {
      await p.evaluate('window.flightInk.length = 0');
      f.view(action ? {...base, faceLabels: {
        'face.south':action, 'face.east':'BRAKE', 'face.west':'HORN', 'face.north':'CAM'
      }} : base);
      await waitFor(async () => ((await p.snapshot()).view.faceLabels?.['face.south'] ?? null) === action);
      await settle(p);
      const south = (await p.controls()).find(k => k.id === 'face.south');
      assert.equal(south.label, action ?? 'Fire');
      assert.equal(await p.evaluate('window.flightInk.at(-1)'), action ?? 'FIRE');
      await shot(p, 'flight-' + (action ?? 'default'));
    }
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('The compact sports pad displays the entire shot hint on short LCDs', browser, async t => {
  await fixture(t, async f => {
    const base = {kind:'gamepad', title:'Practice', modes:['gamepad'], completeControls:true, labels:'standard',
      parts:{left:'stick',right:'buttons-4',shoulders:'lr-triggers'},
      faceLabels:{'face.south':'SHOOT','face.east':'SHOVE','face.west':'PASS','face.north':'TEAMS'}};
    for (const [width,height] of [[390,844],[320,568]]) {
      f.view(base);
      const p = await f.driver.openPhone(f.url, {width,height,orientation:'landscape',name:'Ada'});
      await p.ready();
      await settle(p);
      await p.evaluate(`(() => {
        const proto = CanvasRenderingContext2D.prototype, draw = proto.fillText;
        window.hintInk = [];
        proto.fillText = function (s,...args) {
          if (s.startsWith('Release at') || s.startsWith('Hold for')) window.hintInk.push(s);
          return draw.call(this,s,...args);
        };
      })()`);
      for (const hint of ['Release at the top','Hold for slap shot']) {
        f.view({...base,instruments:{lcd:['Practice','P1 Phone',hint]}});
        await waitFor(async () => (await p.snapshot()).view?.instruments?.lcd?.[2] === hint);
        await settle(p);
        await shot(p, 'hint-' + width + '-' + hint.split(' ')[0]);
        assert.equal(await p.evaluate('window.hintInk.at(-1)'),hint);
      }
      assert.deepEqual(p.errors(),[]);
      await p.close();
    }
  });
});
