import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';

const chrome = await findChrome(), captures = process.env.REMOTE_V3_CAPTURE_DIR;
const sizes = [[320,568],[390,844],[430,932],[568,320],[844,390],[932,430]];
const view = {kind:'remote', stick:false, buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Feed'}], instruments:{lcd:['RACKET DEMO','MOTION ON','SWING / FEED']}};
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
async function fixture(t, run) {
  const server = http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(49408,'127.0.0.1',resolve);});
  const host = new ControllerHost({server,origin:'http://127.0.0.1:49408'});
  host.setDefaultView(view);
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},driver=>run(driver,host));
}
const options = {skip:!chrome&&'Chrome unavailable',timeout:45000};
async function enable(p) {
  await p.evaluate("(()=>{DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');return true;})()");
  await p.tap('remote.motion');await settle(p);
}
async function sample(p, sharedCapture = false, offset = 0) {
  // A live turn must change the pose too, or the sensor is considered frozen.
  await p.orientation({alpha:offset*4,beta:offset*12,gamma:-offset*6});
  const gyro=sharedCapture?[Math.sin(8),Math.cos(12),Math.sin(16)].map(v=>v*180/Math.PI):[90,-45,0];
  const accel=sharedCapture?[Math.sin(12)*.2,Math.cos(8)*.3,Math.sin(16)*.4].map(v=>v*9.80665):[2.4516625,-4.903325,0];
  await p.deviceMotion({rotationRate:{beta:gyro[0],gamma:gyro[1],alpha:gyro[2]},acceleration:{x:accel[0],y:accel[1],z:accel[2]}});
  await settle(p);
}
const state = p => p.evaluate("({words:[...document.querySelector('.remote-motion-off').children].filter(e=>!e.hidden).map(e=>e.textContent),live:document.querySelector('.remote-aim').dataset.live,pressed:document.getElementById('status-motion').getAttribute('aria-pressed')})");

test('F1: fresh joins and input neutralization retain the actual motion recovery state', options, async t=>{
  await fixture(t,async(driver,host)=>{
    const p=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Player'});await p.ready();await settle(p);
    const off=['MOTION OFF','Tap MOTION to turn on.','Drag here to aim.'];
    assert.deepEqual((await state(p)).words,off,'a fresh visible join has no return action');
    await p.setSetting('hand','left');await settle(p);assert.deepEqual((await state(p)).words,off);
    await p.tap('options');await p.evaluate("document.getElementById('close-options').click()");await settle(p);assert.deepEqual((await state(p)).words,off);
    await enable(p);assert.equal((await state(p)).words[0],'STARTING MOTION');
    await p.setSetting('buttons','one');await settle(p);assert.equal((await state(p)).words[0],'STARTING MOTION');
    await sample(p);assert.equal((await state(p)).live,'true');
    const refresh=()=>p.evaluate("(()=>{const e=document.getElementById('remote-hand');e.value=e.value==='right'?'left':'right';e.dispatchEvent(new Event('change'));return true;})()");
    await refresh();await settle(p);assert.equal((await state(p)).live,'true','neutral controls do not erase live display samples');
    await waitFor(async()=>(await state(p)).words[0]==='MOTION STOPPED',{timeoutMs:1800});
    await refresh();await settle(p);assert.equal((await state(p)).words[0],'MOTION STOPPED');
    await p.setSetting('tilt',false);
    await p.evaluate("DeviceMotionEvent.requestPermission=()=>Promise.resolve('denied')");await p.tap('remote.motion');await settle(p);
    await p.setSetting('hand','left');await settle(p);assert.equal((await state(p)).words[0],'MOTION BLOCKED');
    assert.deepEqual(p.errors(),[]);
  });
});

test('F3: molded keys use readable legends and gold means live samples only', options, async t=>{
  await fixture(t,async(driver,host)=>{
    const p=await driver.openPhone(host.credentials().joinURL,{name:'Player'});await p.ready();
    const paint=()=>p.evaluate("[...document.querySelectorAll('.remote-keys button')].map(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {text:e.textContent,font:parseFloat(s.fontSize),weight:Number(s.fontWeight),radius:parseFloat(s.borderRadius),background:s.backgroundImage,color:s.color,w:r.width,h:r.height,pressed:e.getAttribute('aria-pressed')}})");
    const initial=await paint();
    assert.ok(initial.every(e=>e.font>=10&&e.weight>=700&&e.radius>=20&&e.w>=44&&e.h>=44),JSON.stringify(initial));
    assert.equal(await p.evaluate("!!document.querySelector('.remote-grip')"),false,'hand choice belongs in MENU');
    await enable(p);assert.equal((await state(p)).pressed,'false');
    const starting=(await paint())[2];await sample(p);const live=(await paint())[2];
    assert.notEqual(live.background,starting.background,'live MOTION visibly latches');assert.equal(live.color,'rgb(32, 51, 35)');
    assert.equal(live.pressed,'true');
    await p.tap('remote.view');await sample(p);await p.tap('calibrate');await sample(p);
    for(const e of await paint())if(['VIEW','CENTER'].includes(e.text))assert.notEqual(e.pressed,'true');
    await waitFor(async()=>(await state(p)).pressed==='false',{timeoutMs:1800});
    assert.equal((await paint())[2].background,starting.background,'stopped samples clear the gold state');
    assert.deepEqual(p.errors(),[]);
  });
});

test('F3: status has a split heading, upper-right lamp, known route and all three readable game lines', options, async t=>{
  await fixture(t,async(driver,host)=>{
    const p=await driver.openPhone(host.credentials().joinURL,{width:320,height:568,name:'Player'});await p.ready();
    const result=await p.evaluate(`(()=>{
      const root=document.querySelector('.remote'),lcd=root.querySelector('.remote-lcd'),heading=root.querySelector('.remote-heading'),name=root.querySelector('.remote-name'),lamp=root.querySelector('.remote-lamp');
      const box=e=>e.getBoundingClientRect().toJSON(),r=box(lcd),l=box(lamp);
      return {heading:heading?.textContent,name:name.textContent,right:l.x>r.x+r.width*.8,top:l.y<r.y+25,
        headingAtStart:Math.abs(heading.parentElement.offsetTop-parseFloat(getComputedStyle(lcd).paddingTop))<=1,
        lines:[...root.querySelectorAll('.remote-readout-line')].map(e=>({text:e.textContent,visible:!e.hidden,font:parseFloat(getComputedStyle(e).fontSize)}))};
    })()`);
    assert.equal(result.heading,'REMOTE');assert.equal(result.name,'Player · P1');assert.ok(result.right&&result.top);assert.ok(result.headingAtStart,'the heading starts at the top padding of the LCD');
    assert.deepEqual(result.lines.map(e=>e.text),view.instruments.lcd);assert.ok(result.lines.every(e=>e.visible&&e.font>=10));
    // Exercise the actual status renderer with a route but no invented measurement,
    // and a short notice that must not replace any supplied game line.
    const status=await p.evaluate(`(async()=>{
      const {createRemote}=await import('/sdk/web/remote.mjs');
      const el=document.createElement('div');document.body.append(el);
      const remote=createRemote({element:el,read:()=>null,onChange:()=>{},onEvent:()=>{},onMotion:()=>{},onStatus:()=>{}});
      remote.setView(${JSON.stringify(view)});remote.setStatus({connected:true,route:'LOCAL · —',name:'Player',player:1,notice:true,hint:'GET READY'});
      const route=el.querySelector('.remote-route').textContent,visible=!el.querySelector('.remote-readout').hidden;
      remote.destroy();el.remove();return {route,visible};
    })()`);
    assert.deepEqual(status,{route:'LOCAL',visible:true});
  });
});

test('F3: missing readings stay visible above recovery; phone model, floor, axes and time footer agree', options, async t=>{
  await fixture(t,async(driver,host)=>{
    const p=await driver.openPhone(host.credentials().joinURL,{width:568,height:320,orientation:'landscape',name:'Player'});await p.ready();
    await p.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:0,bottom:21,left:47,right:0}});await settle(p);
    assert.ok(await p.evaluate("(()=>{const glass=document.querySelector('.remote-aim').getBoundingClientRect(),last=document.querySelector('.remote-motion-off').lastChild.getBoundingClientRect();return glass.bottom-last.bottom<=16})()"),'inactive PHONE 3D uses a recovery footer');
    await p.tap('remote.view');await settle(p);
    const missing=await p.evaluate(`(()=>{
      const root=document.querySelector('.remote-aim'),off=root.querySelector('.remote-motion-off').firstChild.getBoundingClientRect();
      return [...root.querySelectorAll('.remote-motion-values em')].map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent,clear:r.bottom<=off.top};});
    })()`);
    assert.deepEqual(missing,[{text:'--',clear:true},{text:'--',clear:true},{text:'--',clear:true}]);
    await enable(p);await sample(p);
    assert.equal(await p.evaluate("document.querySelector('.remote-motion-duration').textContent"),'−4s → NOW');
    const zero=await p.evaluate("(()=>{const z=document.querySelector('.remote-motion-zero').getBoundingClientRect(),p=document.querySelector('.remote-motion-plot').getBoundingClientRect();return z.right<=p.left})()");assert.ok(zero,'zero sits outside plot');
    await p.tap('remote.view');await p.tap('remote.view');await sample(p);
    const model=await p.evaluate(`(()=>{
      const root=document.querySelector('.remote-pose');return {down:root.querySelector('.remote-down-label')?.textContent,
        grid:(root.querySelector('.remote-motion-grid').getAttribute('d').match(/M/g)||[]).length,
        labels:[...root.querySelectorAll('.remote-axes text')].map(e=>({axis:e.textContent,weight:Number(e.getAttribute('font-weight')),size:Number(e.getAttribute('font-size'))})),
        screen:root.querySelector('.remote-phone-screen')?.getAttribute('fill'),tips:root.querySelectorAll('.remote-axis-tip').length};
    })()`);
    assert.equal(model.down,'DOWN');assert.equal(model.grid,10);assert.equal(model.screen,'#dce9bf');assert.equal(model.tips,3);assert.ok(model.labels.every(e=>e.weight>=700&&e.size===11));
    const projection=await p.evaluate(`(()=>{
      const root=document.querySelector('.remote-pose'),numbers=e=>e.getAttribute('d').match(/-?\\d+(?:\\.\\d+)?/g).map(Number);
      return {axes:[...root.querySelectorAll('.remote-axis-line')].map(numbers),screen:numbers(root.querySelector('.remote-phone-screen')),floor:numbers(root.querySelector('.remote-motion-grid'))};
    })()`);
    const scale=(projection.screen[2]-projection.screen[0])/(.7*.8660254),origin=projection.axes[0].slice(0,2);
    for(const [i,basis] of [[.8660254,.25],[.5,-.4330127],[0,-.8660254]].entries())for(let j=0;j<2;j++)
      assert.ok(Math.abs(projection.axes[i][j+2]-origin[j]-basis[j]*1.35*scale)<.04,'axes extend 1.35 world units');
    assert.ok(Math.abs(projection.floor[1]-origin[1]-(-.9*.25+.9*.4330127+.8660254)*scale)<.04,'floor is at world Z −1');
    const fixedFloor=await p.evaluate("document.querySelector('.remote-pose .remote-motion-grid').getAttribute('d')");
    await p.orientation({alpha:90,beta:90,gamma:0});await p.deviceMotion({rotationRate:{beta:0,gamma:0,alpha:0},acceleration:{x:0,y:0,z:0}});await settle(p);
    assert.equal(await p.evaluate("document.querySelector('.remote-pose .remote-motion-grid').getAttribute('d')"),fixedFloor,'floor stays fixed while the phone rotates');
    assert.deepEqual(p.errors(),[]);
  });
});

test('F3: six sizes preserve the full status, deck clearance, large keys, both hands and all recovery pages', { ...options, timeout:180000 }, async t=>{
  await fixture(t,async(driver,host)=>{
    const measurements=[],states=[];
    if(captures)await mkdir(captures,{recursive:true});
    for(const [width,height] of sizes)for(const paired of [true,false]){
      const url=new URL(host.credentials().joinURL);if(!paired)url.hash='';
      const p=await driver.openPhone(url.href,{width,height,orientation:width>height?'landscape':'portrait',name:'Player'});
      let seat;if(paired)seat=await p.ready();else{await waitFor(()=>p.evaluate("typeof controllerPlusTest==='object'"));await p.evaluate("document.getElementById('entry-remote').click()");}
      await settle(p);
      for(const hand of ['right','left']){
        await p.setSetting('hand',hand);await p.setSetting('tilt',false);await settle(p);
        const g=await p.evaluate(`(()=>{
          const root=document.querySelector('.remote'),deck=root.querySelector('.remote-deck').getBoundingClientRect(),radius=parseFloat(getComputedStyle(root.querySelector('.remote-deck')).borderRadius),scale=Number(root.style.getPropertyValue('--remote-scale'));
          const inside=(x,y)=>{const dx=Math.max(deck.left+radius-x,0,x-deck.right+radius),dy=Math.max(deck.top+radius-y,0,y-deck.bottom+radius);return x>=deck.left&&x<=deck.right&&y>=deck.top&&y<=deck.bottom&&dx*dx+dy*dy<=radius*radius;};
          return {heading:root.querySelector('.remote-heading')?.textContent,name:root.querySelector('.remote-name').textContent,route:root.querySelector('.remote-route').textContent,
            lcdFits:root.querySelector('.remote-lcd').scrollHeight<=root.querySelector('.remote-lcd').clientHeight,
            legendsFit:[...root.querySelectorAll('.remote-keys button')].every(e=>{const c=document.createElement('canvas').getContext('2d');c.font=getComputedStyle(e).font;return c.measureText(e.textContent).width<=e.clientWidth-6;}),
            lines:[...root.querySelectorAll('.remote-readout-line')].filter(e=>!e.hidden).map(e=>e.textContent),
            keys:[...root.querySelectorAll('.remote-key:not([hidden])')].map(e=>{const r=e.getBoundingClientRect(),cx=r.x+r.width/2,cy=r.y+r.height/2,outer=r.width/2+10*scale+16;return {size:r.width,clear:Array.from({length:120},(_,i)=>inside(cx+Math.cos(i*Math.PI/60)*outer,cy+Math.sin(i*Math.PI/60)*outer)).every(Boolean)};}),
            controls:controllerPlusTest.controls().map(c=>({id:c.id,rect:c.rect,hit:document.elementFromPoint(...c.center)?.closest('[data-remote-control]')?.dataset.remoteControl===c.id}))};
        })()`);
        const id=`${width}x${height}-${hand}-${paired?'paired':'unpaired'}`;measurements.push({id,...g});
        assert.equal(g.heading,'REMOTE',id);assert.equal(g.name,paired?'Player · '+seat.playerId.toUpperCase():'Player',id);assert.ok(g.lcdFits,id);
        assert.ok(g.legendsFit,id+': every key legend fits at its actual font');
        if(paired)assert.deepEqual(g.lines,view.instruments.lcd,id);else assert.equal(g.route,'NO GAME CONNECTED');
        assert.ok(g.keys.every(k=>k.clear),id+': 16px beyond collars clears rounded deck');
        // Two keys and no stick: a 150-unit trigger and an 80-unit second key, within 2% of full size here.
        if(width===390&&height===844)assert.ok(g.keys[0].size>=147&&g.keys[1].size>=78,`roomy screens use the trigger and second key at nearly full size: ${g.keys.map(k=>k.size)}`);
        for(const c of g.controls){const [x,y,w,h]=c.rect;assert.ok(w>=44&&h>=44&&c.hit&&x>=0&&y>=0&&x+w<=width+.5&&y+h<=height+.5,id+': '+c.id);}
        for(const mode of ['off','blocked','starting','live','stopped']){
          if(mode==='blocked'){
            await p.evaluate("(()=>{DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');DeviceMotionEvent.requestPermission=()=>Promise.resolve('denied');return true;})()");
            if (paired) await p.tap('remote.motion');
            else await p.evaluate("document.getElementById('motion-button').click()");
          }
          if(mode==='starting'){
            await p.evaluate(`(()=>{DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');document.getElementById('${paired?'status-motion':'motion-button'}').click();document.getElementById('motion-retry').click();return true;})()`);
          }
          if(mode==='stopped')await waitFor(async()=>(await state(p)).words[0]==='MOTION STOPPED',{timeoutMs:2000});
          if(mode==='live'&&captures){
            await waitFor(async()=>await p.now()>=4000,{timeoutMs:4500});
            await p.evaluate(`(()=>{
              const base=performance.now()-4000;
              for(let n=0;n<=500;n++){const t=n/125,k=180/Math.PI;
                controllerPlusTest.orientation({alpha:(1-Math.cos(t*4))*k/4,beta:(1-Math.cos(t*2))*k/2,gamma:Math.sin(t*3)*k/3});
                controllerPlusTest.motion({t:base+n*8,rotationRate:{beta:Math.sin(t*2)*k,gamma:Math.cos(t*3)*k,alpha:Math.sin(t*4)*k},acceleration:{x:Math.sin(t*3)*.2*9.80665,y:Math.cos(t*2)*.3*9.80665,z:Math.sin(t*4)*.4*9.80665}});}
              return true;
            })()`);
          }
          for(const page of ['pose','gyro','accel']){
            if(mode==='live')await sample(p,!!captures,['pose','gyro','accel'].indexOf(page)+1);
            await settle(p);
            const label=id+'-'+mode+'-'+page;
            assert.equal(await p.evaluate("document.querySelector('.remote-aim').dataset.page"),page,label);
            const s=await state(p);assert.equal(s.live,mode==='live'?'true':'false',label);
            if(mode!=='live')assert.equal(s.words[0],({off:'MOTION OFF',blocked:'MOTION BLOCKED',starting:'STARTING MOTION',stopped:'MOTION STOPPED'})[mode],label);
            if(mode!=='live'&&page!=='pose')assert.ok(await p.evaluate("(()=>{const r=document.querySelector('.remote-motion-off').getBoundingClientRect();return [...document.querySelectorAll('.remote-motion-values em')].every(e=>e.textContent==='--'&&e.getBoundingClientRect().bottom<=r.top)})()"),label+': visible dashes');
            if(captures){
              states.push({label,...s,glass:await p.evaluate("document.querySelector('.remote-aim').getBoundingClientRect().toJSON()")});
              await p.screenshot(path.join(captures,label+'.png'));
            }
            await p.tap('remote.view');
          }
        }
      }
      assert.deepEqual(p.errors(),[]);await p.close();if(seat)host.remove(seat.playerId);
    }
    if(captures){await writeFile(path.join(captures,'measurements.json'),JSON.stringify(measurements,null,2)+'\n');await writeFile(path.join(captures,'states.json'),JSON.stringify(states,null,2)+'\n');}
  });
});
