import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { STATUS_CODES } from '../web/status.mjs';
import { remoteLayout, remoteSmallKeys } from '../web/remote-layout.mjs';

const chrome = await findChrome();
const settle = phone => phone.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const remoteView = (id, extra = {}) => ({ id, kind: 'remote', stick: false, buttons: [{ id: 'face.south', label: 'Swing' }, { id: 'face.east', label: 'Lob' }], ...extra });
async function fixture(t, run) {
  if(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR)await mkdir(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR,{recursive:true});
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/events') return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(r => server.listen(49641, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: 'http://127.0.0.1:49641' });
  host.setDefaultView(remoteView('initial'));
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, driver => run(driver, host));
}
async function show(phone, host, playerId, value) {
  host.setView(playerId, value);
  await waitFor(async () => (await phone.snapshot()).view?.id === value.id);
  await settle(phone);
}

// Sample the real SVG silhouette, including the wells. Bounding boxes alone missed Lob's rim.
const geometry = `(() => {
  const el = document.getElementById('remote'), outline = el.querySelector('.remote-outline');
  const scale = Number(el.style.getPropertyValue('--remote-scale')), inverse = outline.getScreenCTM().inverse();
  const inside = (x,y) => outline.isPointInFill(new DOMPoint(x,y).matrixTransform(inverse));
  const visible = e => !e.hidden && !!e.getClientRects().length;
  const nodes = [...el.querySelectorAll('[data-remote-control],.remote-lcd')].filter(visible);
  const card = document.getElementById('status-card'); if(visible(card)) nodes.push(...[card.querySelector('.status-glass'), ...card.querySelectorAll('button:not([hidden])')].filter(visible));
  const deck = el.querySelector('.remote-deck').getBoundingClientRect(), radius = parseFloat(getComputedStyle(el.querySelector('.remote-deck')).borderTopLeftRadius);
  const inDeck = (x,y) => { const dx=Math.max(deck.left+radius-x,0,x-(deck.right-radius)),dy=Math.max(deck.top+radius-y,0,y-(deck.bottom-radius));return x>=deck.left+1&&x<=deck.right-1&&y>=deck.top+1&&y<=deck.bottom-1&&dx*dx+dy*dy<=(radius-1)**2; };
  const controls = nodes.map(e => {
    const r = e.getBoundingClientRect(), id = e.dataset.remoteControl || e.id || (e.classList.contains('status-glass') ? 'status-lcd' : 'lcd');
    const circle = /^face\./.test(id) || id === 'stick.left';
    const rim = id === 'stick.left' ? 6 * scale : circle ? 10 * scale : 0;
    const cx=r.x+r.width/2,cy=r.y+r.height/2,radius=r.width/2+rim;
    const points = circle ? Array.from({length:96},(_,i)=>[cx+Math.cos(i*Math.PI/48)*radius,cy+Math.sin(i*Math.PI/48)*radius])
      : [[r.left+5,r.top+5],[r.right-5,r.top+5],[r.left+5,r.bottom-5],[r.right-5,r.bottom-5]];
    // A trigger (the first of two keys without a stick) reaches for the edge of the hand: it keeps
    // the least margin, 30 units beyond its collar. Every other key keeps 0.3 of its diameter.
    const trigger = id === 'face.south' && nodes.some(n => n.dataset.remoteControl === 'face.east') && !nodes.some(n => n.dataset.remoteControl === 'stick.left');
    const clearance = radius + (trigger ? 30 * scale - 2 : r.width * .3);
    const roomy = !circle || Array.from({length:120},(_,i)=>inDeck(cx+Math.cos(i*Math.PI/60)*clearance,cy+Math.sin(i*Math.PI/60)*clearance)).every(Boolean);
    return {id,circle,cx,cy,radius,roomy,x:r.x,y:r.y,w:r.width,h:r.height,inside:points.every(p=>inside(...p)),hit:circle?e.contains(document.elementFromPoint(cx,cy)):true};
  });
  const cap = el.querySelector('.remote-stick:not([hidden]) .remote-stick-cap');
  return { controls, scale, cap: cap && [cap.offsetWidth, cap.offsetHeight], routeFit: (()=>{const r=el.querySelector('.remote-route'),lcd=el.querySelector('.remote-lcd');return r.scrollWidth<=r.clientWidth&&lcd.scrollHeight<=lcd.clientHeight&&[...lcd.querySelectorAll('span:not(.remote-lamp)')].every(e=>e.scrollWidth<=e.clientWidth||(e.matches('.remote-nickname,.remote-route-name')&&getComputedStyle(e).textOverflow==='ellipsis'&&getComputedStyle(e).overflow==='hidden'&&e.clientWidth>0&&lcd.getAttribute('aria-label').includes(e.textContent)))})(), scroll:scrollY, innerHeight, shell:el.getBoundingClientRect().toJSON(), card:card.hidden?null:{scrollWidth:card.querySelector('.status-glass').scrollWidth,clientWidth:card.querySelector('.status-glass').clientWidth} };
})()`;
function check(g, label) {
  assert.equal(g.scroll, 0, label + ': page does not scroll');
  assert.ok(g.routeFit, label + ': connected route and measured ping fit the main LCD');
  assert.ok(g.shell.top >= 0 && g.shell.bottom <= g.innerHeight + .5, label + ': shell fits');
  if (g.cap) assert.ok(Math.abs(g.cap[0] - g.cap[1]) <= 1, `${label}: the stick's cap is round: ${g.cap}`);
  for (const c of g.controls) {
    assert.ok(c.inside, `${label}: ${c.id}, including its collar, is inside the shaped shell: ${JSON.stringify(c)}`);
    assert.ok(c.w >= 44 && c.h >= 44, `${label}: ${c.id} has a 44px target`);
    assert.ok(c.roomy, `${label}: ${c.id} keeps 0.3 of its diameter (a trigger: 30 units) clear of the rounded deck edge, beyond the collar`);
    assert.ok(c.hit, `${label}: ${c.id} is not covered`);
  }
  for (let i=0; i<g.controls.length; i++) for (const b of g.controls.slice(i+1)) {
    const a=g.controls[i];
    const overlap = a.circle && b.circle ? Math.hypot(a.cx-b.cx,a.cy-b.cy) < a.radius+b.radius+4*g.scale
      : a.x < b.x+b.w-.5 && a.x+a.w > b.x+.5 && a.y < b.y+b.h-.5 && a.y+a.h > b.y+.5;
    assert.ok(!overlap, `${label}: ${a.id} and ${b.id} stay apart`);
  }
  if(g.card)assert.ok(g.card.scrollWidth <= g.card.clientWidth + 1, label + ': status does not spill sideways');
}

test('Remote collars, controls and status fit the shaped shell across phone and tablet layouts in both orientations', { skip: !chrome && 'Chrome unavailable', timeout: 240000 }, async t => {
  await fixture(t, async (driver, host) => {
    let serial=0, cases=0;const measurements=[];
    const codes = [null,'M1','M2','M3','M4','M5','N1','N3','N4','D1','C1','X8'];
    for (const [width,height] of [[320,568],[375,667],[390,844],[430,932],[768,1024]]) for(const orientation of ['portrait','landscape']) {
      const phone=await driver.openPhone(host.credentials().joinURL,{width,height,orientation,name:'WWWWMMMMWWWWMMMMWWWWMMMM'}), {playerId}=await phone.ready();
      await phone.evaluate(`import('/sdk/src/client.mjs').then(({Session})=>{const emit=Session.prototype.emit;Session.prototype.emit=function(event,value){if(event==='connection')value={...value,label:'Developer server · Mobile data',pingLabel:'9999 ms'};return emit.call(this,event,value)}})`);
      await waitFor(()=>phone.evaluate("/9999 ms/i.test(document.querySelector('.remote-route').textContent)"),{timeoutMs:5000});
      await phone.setSetting('tilt',true);await phone.orientation({alpha:0,beta:0,gamma:0});
      for (const hand of ['right','left']) {
        await phone.setSetting('hand',hand);
        for (const stick of ['off','on']) {
          await phone.setSetting('stick',stick);
          for (const buttons of ['one','two']) {
            await phone.setSetting('buttons',buttons);
            for (const code of codes) {
              const message=code==='X8'?'A long game notice. '.repeat(8):code?STATUS_CODES[code].join(' '):'';
              const notice=code?{code,text:message.length<=160?message:STATUS_CODES[code][0],level:'warning'}:null;
              await show(phone,host,playerId,remoteView('geometry-'+serial++,{instruments:{lcd:['GAME READOUT','SCORE 15-30','12345678901234567890']},...(notice?{notice}:{})}));
              if(!code){
                // Capturing the preceding layouts can outlast the sensor watchdog. Supply
                // both live streams again, as a phone does, before checking its ready LCD.
                await waitFor(async()=>{
                  await phone.orientation({alpha:0,beta:0,gamma:0});
                  await phone.deviceMotion({acceleration:{x:0,y:0,z:0},rotationRate:{alpha:0,beta:0,gamma:0}});
                  await settle(phone);return !await phone.evaluate("document.querySelector('.remote-ready').hidden");
                },{timeoutMs:1000,message:`${width}x${height}/${orientation}/${hand}/${stick}/${buttons}: fresh sensor streams show the ready LCD`});
              }
              const label=`${width}x${height}/${orientation}/${hand}/${stick}/${buttons}/${code || 'ready'}`,g=await phone.evaluate(geometry);
              check(g,label);measurements.push({label,...g});cases++;
              if(!code)for(const [name,box]of Object.entries(remoteSmallKeys(remoteLayout(g.shell.width,g.shell.height,{hand,buttons:buttons==='one'?1:2,stick:stick==='on'}),hand))){
                const c=g.controls.find(c=>c.id===({center:'calibrate',view:'remote.view',motion:'remote.motion',menu:'options'})[name]);
                for(const [want,actual]of [[box.x,c.x-g.shell.x],[box.y,c.y-g.shell.y],[box.width,c.w],[box.height,c.h]])assert.ok(Math.abs(want-actual)<.1,`${label}: ${name} stands where the layout says: ${JSON.stringify([box,c])}`);
              }
              if(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR && code==='M1')await phone.screenshot(path.join(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR,`${width}x${height}-${orientation}-${hand}-${stick}-${buttons}.png`));
              if(code==='M1') assert.ok(await phone.evaluate("document.getElementById('status-motion').getBoundingClientRect().height>=44"));
            }
          }
        }
      }
      if(width===375 && orientation==='portrait'){
        await phone.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));return true;})()");
        await settle(phone);const g=await phone.evaluate(geometry),label='small phone: offline with a long game notice';check(g,label);measurements.push({label,...g});
        assert.equal(await phone.evaluate("document.getElementById('view-notice').hidden"),false);
        if(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR)await phone.screenshot(path.join(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR,'offline-and-notice-375.png'));
      }
      assert.deepEqual(phone.errors(),[]);await phone.close();host.remove(playerId);
    }
    assert.equal(cases,960);
    if(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR)await writeFile(path.join(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR,'geometry.json'),JSON.stringify(measurements,null,2)+'\n');
  });
});

test('Remote LCD shows three validated game lines, updates and clears, including gamepad instruments', { skip: !chrome && 'Chrome unavailable', timeout: 30000 }, async t => {
  await fixture(t,async(driver,host)=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:375,height:667,name:'Ada'}),{playerId}=await phone.ready();
    const lcd=['GAMES 1-0','POINT 30-15','12345678901234567890'];
    await show(phone,host,playerId,remoteView('score',{instruments:{lcd}}));
    const values=()=>phone.evaluate("[...document.querySelectorAll('.remote-readout-line')].map(e=>e.textContent)");
    assert.deepEqual(await values(),lcd);
    assert.ok(await phone.evaluate("document.querySelector('.remote-lcd').getAttribute('aria-label').includes('Game screen: GAMES 1-0')"));
    assert.ok(await phone.evaluate("[...document.querySelectorAll('.remote-readout-line')].every(e=>e.scrollWidth<=e.clientWidth)"),'20 ASCII characters fit');
    if(process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR){
      const dir=process.env.CONTROLLER_PLUS_REMOTE_LOOK_CAPTURE_DIR;await mkdir(dir,{recursive:true});
      for(const hand of ['right','left']){await phone.setSetting('hand',hand);await settle(phone);await phone.screenshot(path.join(dir,`score-375-${hand}.png`));}
    }
    await show(phone,host,playerId,remoteView('score-next',{instruments:{lcd:['MATCH WON']}}));assert.deepEqual(await values(),['MATCH WON','','']);
    await show(phone,host,playerId,remoteView('score-invalid',{instruments:{lcd:['bad\ntext']}}));assert.deepEqual(await values(),['','','']);
    await show(phone,host,playerId,remoteView('score-missing'));assert.deepEqual(await values(),['','','']);
    await phone.setSetting('mode','remote');
    await show(phone,host,playerId,{id:'gamepad-score',kind:'gamepad',instruments:{lcd:['LAP 1/3','TIME 01:23']}});
    assert.deepEqual(await values(),['LAP 1/3','TIME 01:23','']);
    host.instruments(playerId,{lcd:['LAP 2/3']});await waitFor(async()=>(await values())[0]==='LAP 2/3');
    host.instruments(playerId,{lcd:null});await waitFor(async()=>(await values()).every(x=>x===''));
    const tree=await phone.send('Accessibility.getFullAXTree');
    assert.ok(tree.nodes.some(n=>!n.ignored&&n.name?.value?.startsWith('Connection details. Ada')));
    assert.deepEqual(phone.errors(),[]);
  });
});
