import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {withControllerTest, waitFor} from '../testing/index.mjs';
import {startRacketHost} from '../examples/games/racket-host.mjs';
import * as racket from '../examples/games/racket.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {aimedPhone, playSeason} from '../testing/racket-season.mjs';

function pictures() {
  const frames = {};
  const keep = (name, s) => {frames[name] ??= structuredClone(s);};
  playSeason('keys-lit', {seconds:8, onFrame(g) {
    const s = g.public;
    if (s.ball?.phase === 'incoming' && !s.hitId) {
      if (s.ball.age < .1) keep('01-feed', s);
      if (s.arrival?.remaining < .35) keep('02-meeting-ring', s);
    }
    if (s.lastHit && !s.wallHit) {
      keep('03-contact', s);
      if (s.time - s.lastHit.at > .2) keep('04-flight', s);
    }
    if (s.wallHit?.lit) {
      keep('05-lit-target-points', s);
      if (s.time - s.wallHit.at > .3) keep('06-return', s);
    }
  }});
  for (const [name, kind, turn, rise] of [['07-net','NET',0,-85], ['08-wide','WIDE',75,0], ['09-long','LONG',0,85], ['10-miss','MISS',0,0]]) {
    const g = racket.create([{id:'p', name:'Player'}], 117, {mode:kind === 'MISS' ? 'keyboard' : 'remote'});
    for (let i = 0; i < 1200 && !g.public.outcome; i++) {
      const wrong = g.public.ball?.phase === 'incoming' && g.public.arrival?.remaining < .45;
      const p = kind === 'MISS' ? NEUTRAL() : aimedPhone(wrong ? turn * Math.PI / 180 : 0, wrong ? rise * Math.PI / 180 : 0);
      racket.step(g, {p}, 1 / 120);
    }
    assert.equal(g.public.outcome?.kind, kind, name);
    keep(name, g.public);
  }
  assert.equal(Object.keys(frames).length, 10);
  return frames;
}

test('a browser phone at 30 state updates per second moves the drawn racket on at least 90% of frames', {timeout:90000}, async () => {
  const app = await startRacketHost({manual:true, port:49228});
  const output = process.env.RACKET_FRAME_OUTPUT;
  let timer;
  try {await withControllerTest({timeoutMs:20000}, async driver => {
    const phone = await driver.openPhone(app.host.credentials().joinURL, {name:'Frame test'});
    const seat = await phone.ready();
    await phone.evaluate(`(()=>{
      document.documentElement.classList.remove('welcoming');
      DeviceOrientationEvent.requestPermission=async()=>'granted';
      DeviceMotionEvent.requestPermission=async()=>'granted';
      document.getElementById('motion-button').click();
    })()`);
    await waitFor(async () => (await phone.motion())?.tilt === 'on');
    await phone.orientation({alpha:0,beta:90,gamma:0});
    await phone.deviceMotion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});
    await waitFor(() => app.inputs.get(seat.playerId)?.motion?.orientation);
    await phone.tap('calibrate');
    app.game.public.nextFeed = 999;
    let ticks = 0;
    timer = setInterval(() => {app.binding.tick(1/30); ticks++;}, 1000/30);
    await phone.evaluate(`(()=>{
      const start=performance.now();
      window.turning=setInterval(()=>{
        const t=(performance.now()-start)/1000;
        controllerPlusTest.orientation({alpha:(360-t*8%360)%360,beta:90,gamma:0});
        controllerPlusTest.motion({rotationRate:{alpha:-8,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});
      },1000/60);
    })()`);
    const page = await driver.openPage(app.origin + '/frame', {width:2710, height:1522});
    await page.evaluate(`(async()=>{
      const {createRacketRenderer}=await import('/sdk/examples/games/racket-scene.mjs');
      document.body.innerHTML='';document.body.style='margin:0;overflow:hidden';
      const c=document.createElement('canvas');c.width=2710;c.height=1522;document.body.append(c);
      const ctx=c.getContext('2d'),renderer=createRacketRenderer();
      let current=await fetch('/frame').then(r=>r.json()),busy=false,rows=[],running=true;
      const poll=setInterval(async()=>{if(busy)return;busy=true;try{current=await fetch('/frame').then(r=>r.json());}finally{busy=false;}},1000/60);
      function draw(t){
        if(!running)return;
        const begin=performance.now();renderer.render(ctx,current,{time:t/1000});const renderMs=performance.now()-begin;
        const stats=renderer.stats();rows.push({at:t,stateTime:current.time,renderMs,scriptMs:performance.now()-begin,racket:stats.racket,surface:stats.surface});
        requestAnimationFrame(draw);
      }
      requestAnimationFrame(draw);
      window.frameQA={reset(){rows=[];},finish(){running=false;clearInterval(poll);return rows;},renderer,ctx,canvas:c};
    })()`);
    await page.evaluate('new Promise(r=>setTimeout(r,1500))');
    await page.send('Performance.enable');
    const before = await page.send('Performance.getMetrics'), tickStart = ticks;
    await page.evaluate('frameQA.reset()');
    await page.evaluate('new Promise(r=>setTimeout(r,6000))');
    const rows = await page.evaluate('frameQA.finish()'), after = await page.send('Performance.getMetrics');
    const tickCount = ticks - tickStart;
    clearInterval(timer); timer = null;
    await phone.evaluate('clearInterval(window.turning)');
    let moving = 0, repeated = 0, movingRepeated = 0;
    for (let i=1; i<rows.length; i++) {
      const moved = Math.hypot(...rows[i].racket.orientation.map((v,j)=>v-rows[i-1].racket.orientation[j])) > 1e-7;
      moving += moved ? 1 : 0;
      if (rows[i].stateTime === rows[i-1].stateTime) {repeated++; movingRepeated += moved ? 1 : 0;}
    }
    const percentile = (key, fraction) => rows.map(r=>r[key]).sort((a,b)=>a-b)[Math.floor((rows.length-1)*fraction)];
    const metric = (m, name) => m.metrics.find(v=>v.name===name).value;
    const report = {chrome:await driver.cdp.send('Browser.getVersion'),canvas:[2710,1522],surface:rows[0].surface,
      frames:rows.length,seconds:(rows.at(-1).at-rows[0].at)/1000,stateTicks:tickCount,uniqueStates:new Set(rows.map(r=>r.stateTime)).size,
      movingFrames:moving,changedFraction:moving/(rows.length-1),repeatedStateFrames:repeated,movingRepeatedFrames:movingRepeated,
      renderMs:{median:percentile('renderMs',.5),p95:percentile('renderMs',.95)},
      frameScriptMs:{median:percentile('scriptMs',.5),p95:percentile('scriptMs',.95)},
      totalScriptMsPerFrame:(metric(after,'ScriptDuration')-metric(before,'ScriptDuration'))*1000/rows.length};
    if (output) {await mkdir(output,{recursive:true});await writeFile(path.join(output,'frames.json'),JSON.stringify({report,rows},null,2)+'\n');}
    assert.ok(rows.length > 120, JSON.stringify(report));
    assert.ok(report.changedFraction >= .9, JSON.stringify(report));
    assert.ok(repeated > 20 && movingRepeated/repeated >= .9, JSON.stringify(report));
    assert.ok(tickCount >= 170 && tickCount <= 190, JSON.stringify(report));
    assert.ok(rows.every(r=>r.surface[0] <= 1920));
    const scenes = pictures(), evidence = [];
    if (output) await mkdir(path.join(output,'pictures'),{recursive:true});
    for (const [name,s] of Object.entries(scenes)) {
      await page.evaluate('frameQA.renderer.dispose()');
      const drawn = await page.evaluate(`(async()=>{
        const {createRacketRenderer}=await import('/sdk/examples/games/racket-scene.mjs');
        const q=frameQA;q.renderer=createRacketRenderer();const words=[],fill=q.ctx.fillText;
        q.ctx.fillText=function(text,...args){words.push(String(text));return fill.call(this,text,...args);};
        try{q.renderer.render(q.ctx,${JSON.stringify(s)},{time:${s.time}});}finally{q.ctx.fillText=fill;}
        return {...q.renderer.stats(),words};
      })()`);
      evidence.push({name,state:s,drawn});
      if (name==='01-feed') assert.equal(drawn.meetingRing.visible,false);
      if (name==='02-meeting-ring') {assert.equal(drawn.meetingRing.visible,true);assert.equal(drawn.meetingRing.tube,.011);}
      if (name==='05-lit-target-points') assert.ok(drawn.words.includes('+'+s.wallHit.points));
      for (const label of ['RALLY','SCORE','BEST']) assert.ok(drawn.words.includes(label));
      if (output) await page.screenshot(path.join(output,'pictures',name+'.png'));
    }
    // Frozen snapshots extrapolate for at most 50 ms; pause draws the state itself.
    const clampProof = await page.evaluate(`(()=>{
      const q=frameQA,s=${JSON.stringify({...app.game.public, paused:false})};s.time+=1;
      const poses=[];for(const t of [0,.05,.2]){q.renderer.render(q.ctx,s,{time:t});poses.push(q.renderer.stats().racket);}
      return poses;
    })()`);
    assert.deepEqual(clampProof[1],clampProof[2]);
    const ballProof = await page.evaluate(`(()=>{
      const q=frameQA,s=${JSON.stringify(scenes['04-flight'])};s.time+=10;
      const positions=[];for(const t of [1,1.016,1.05,1.2]){q.renderer.render(q.ctx,s,{time:t});positions.push(q.renderer.stats().ball);}
      s.paused=true;q.renderer.render(q.ctx,s,{time:1.3});positions.push(q.renderer.stats().ball);
      return positions;
    })()`);
    assert.notDeepEqual(ballProof[0],ballProof[1]);assert.notDeepEqual(ballProof[1],ballProof[2]);
    assert.deepEqual(ballProof[2],ballProof[3]);assert.deepEqual(ballProof[0],ballProof[4]);
    if (output) await writeFile(path.join(output,'pictures.json'),JSON.stringify(evidence,null,2)+'\n');
    console.log(JSON.stringify(report));
    assert.deepEqual(page.errors(),[]);assert.deepEqual(phone.errors(),[]);assert.deepEqual(app.errors,[]);
    await page.evaluate('frameQA.renderer.dispose()');
    const latest = await page.evaluate(`(async()=>{
      const {createScene}=await import('/sdk/examples/games/scene.mjs');
      const scene=createScene(frameQA.canvas,{audio:false});
      const state=${JSON.stringify(scenes['04-flight'])};
      scene.push(state);scene.start();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const newest={...state,time:state.time+1/30,aimPoint:[3.8,2.1]};scene.push(newest);
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const result={time:scene.view.time,aim:scene.view.aimPoint,expected:newest.time};scene.destroy();return result;
    })()`);
    assert.equal(latest.time,latest.expected);assert.deepEqual(latest.aim,[3.8,2.1]);
  });} finally {clearInterval(timer);await app.close();}
});
