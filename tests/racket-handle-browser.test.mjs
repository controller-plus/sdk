import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {findChrome, withControllerTest} from '../testing/index.mjs';
import {startRacketHost} from '../examples/games/racket-host.mjs';
import {naturalSwing} from './racket-hand-fixture.mjs';

test('TV handle grip stays central, turns about the hand, and clears every panel', {timeout: 90000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Chrome is not installed.');
  const app = await startRacketHost({manual: true, port: 49223});
  const captures = process.env.RACKET_CAPTURE_DIR;
  try {await withControllerTest({chromePath: chrome}, async driver => {
    const page = await driver.openPage(app.origin + '/frame', {width: 1280, height: 720});
    const proof = await page.evaluate(`(async () => {
      const demo = await import('/sdk/examples/games/racket.mjs');
      const {createRacketRenderer} = await import('/sdk/examples/games/racket-scene.mjs');
      const {browserOrientation, multiplyQuaternion} = await import('/sdk/src/remote.mjs');
      document.body.innerHTML = ''; document.body.style = 'margin:0;overflow:hidden;background:#183c36';
      const canvas = document.createElement('canvas'); document.body.append(canvas);
      canvas.width = 1280; canvas.height = 720;
      const renderer = createRacketRenderer(), ctx = canvas.getContext('2d');
      const upright = browserOrientation({alpha:0,beta:90,gamma:0});
      const rz = a => [0,0,Math.sin(a/2),Math.cos(a/2)];
      const poses = [
        ['upright', upright], ['left', multiplyQuaternion(upright, rz(Math.PI/6))],
        ['right', multiplyQuaternion(upright, rz(-Math.PI/6))], ['face-up',[0,0,0,1]],
        ['point-at-tv',[0,Math.SQRT1_2,0,Math.SQRT1_2]],
        ['turn-90',multiplyQuaternion(rz(Math.PI/2),upright)]
      ];
      const result = [];
      for (const [name, orientation] of poses) {
        const game = demo.create([{id:'p',name:'Player'}], 1);
        demo.step(game, {p:{axes:[.8,-.8,.9,-.9],buttons:Array(16).fill(0),motion:{orientation,gyro:[0,0,0],accel:[0,0,0]}}}, 1/60);
        renderer.render(ctx, game.public, {time:0});
        result.push({name, ...renderer.stats()});
      }
      const fallback = demo.create([{id:'p',name:'Player'}],1);
      demo.step(fallback,{p:{axes:[.9,-.8,0,0],buttons:Array(16).fill(0)}},1/60);
      renderer.render(ctx,fallback.public,{time:1});
      demo.step(fallback,{p:{axes:[.9,-.8,.9,-.9],buttons:Array(16).fill(0),motion:{orientation:upright,gyro:[0,0,0],accel:[0,0,0]}}},1/60);
      renderer.render(ctx,fallback.public,{time:1.001});
      result.push({name:'motion after touch',...renderer.stats()});
      window.handleTest = {demo, renderer, canvas, ctx, upright};
      window.drawHandle = (w,h) => {
        canvas.width=w;canvas.height=h;
        const g=demo.create([{id:'p',name:'Player'}],1);
        demo.step(g,{p:{axes:[0,0,0,0],buttons:Array(16).fill(0),motion:{orientation:upright,gyro:[0,0,0],accel:[0,0,0]}}},1/60);
        renderer.render(ctx,g.public,{time:0});return renderer.stats();
      };
      window.drawShot = (state,w,h) => {
        canvas.width=w;canvas.height=h;
        renderer.render(ctx,state,{time:state.time});
        return {hit:state.lastHit,lcd:demo.view({public:state},'p').instruments.lcd,...renderer.stats()};
      };
      window.drawHandle(1280,720);return result;
    })()`);
    const upright = proof[0].racket;
    assert.ok(upright, 'renderer reports the actual drawn racket');
    assert.ok(Math.abs(upright.head[0] - 640) < 20, 'upright head is centred horizontally');
    assert.ok(upright.head[1] > 360 && upright.head[1] < 570, 'raised camera looks over the racket toward the wall');
    assert.ok(upright.top[1] < upright.head[1] && upright.head[1] < upright.wrist[1], 'top edge points up from the hand');
    for (const pose of proof) {
      const r = pose.racket;
      assert.ok(r.wrist.every(Number.isFinite), pose.name + ': inferred hand');
      for (const [x,y,w,h] of pose.panels) {
        assert.ok(r.head[0]<x || r.head[0]>x+w || r.head[1]<y || r.head[1]>y+h, pose.name + ': head clears panels');
        assert.ok(x+w<=pose.viewport.x || x>=pose.viewport.x+pose.viewport.width, 'panels stay outside the ball path');
      }
    }
    assert.ok(proof[1].racket.head[0] < upright.head[0], 'left tilt moves head left');
    assert.ok(proof[1].racket.worldHand[0] < upright.worldHand[0], 'the hand moves across the body');
    assert.ok(proof[2].racket.head[0] > upright.head[0], 'right tilt moves head right');
    assert.ok(proof[3].racket.face[1] < proof[3].racket.head[1], 'face-up strings point up on screen');
    assert.ok(proof[4].racket.face[0] > proof[4].racket.head[0], 'edge-on face points right');
    assert.ok(proof[5].racket.face[0] > proof[5].racket.head[0], '90-degree turn points face right');
    if (captures) {
      await mkdir(captures,{recursive:true});
      await page.screenshot(path.join(captures,'tv-1280x720-handle-guide.png'));
      await page.send('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
      const large = await page.evaluate('window.drawHandle(1920,1080)');
      await page.screenshot(path.join(captures,'tv-1920x1080-handle-guide.png'));
      await writeFile(path.join(captures,'handle-poses.json'),JSON.stringify({poses:proof,large},null,2));
    }
    const shots=[];
    for(const [name,width,height] of [['Lob',1280,720],['Lob',1920,1080],['Cross-court',1280,720]]) {
      await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      const state=naturalSwing({kind:name==='Lob'?'lob':'angled'}).game.public;
      const shot=await page.evaluate(`window.drawShot(${JSON.stringify(state)},${width},${height})`);
      assert.equal(shot.hit.shot,state.lastHit.shot);assert.equal(shot.contactFlash,true,'strings flash on contact');
      assert.equal(shot.lcd[0],`${state.lastHit.shot.toUpperCase()} - POWER ${Math.round(state.lastHit.power*100)}`);assert.match(shot.lcd[1],/RALLY \d+ SCORE \d+/);
      shots.push(shot);
      if(captures)await page.screenshot(path.join(captures,`tv-${width}x${height}-${name.toLowerCase()}.png`));
    }
    if(captures)await writeFile(path.join(captures,'shot-rendering.json'),JSON.stringify(shots,null,2));
    const modeLabels=await page.evaluate(`(()=>{
      const {demo,renderer,ctx,canvas}=window.handleTest,draw=ctx.fillText,labels=[];
      canvas.width=1280;canvas.height=720;
      try {
        for(const [mode,receiving] of [['gamepad',false],['keyboard',false],['remote',false],['remote',true]]) {
          const words=[],game=demo.create([{id:'p',name:'Player'}],1,{mode});
          game.public.motion.receiving=receiving;game.public.ready=true;
          ctx.fillText=function(text,...args){words.push(String(text));return draw.call(this,text,...args);};
          renderer.render(ctx,game.public,{time:0});labels.push(words);
        }
      } finally {ctx.fillText=draw;}
      return labels;
    })()`);
    for(const [index,label] of ['GAMEPAD','KEYBOARD','TOUCH','MOTION ON'].entries())
      assert.ok(modeLabels[index].includes(label),`TV names the actual controller: ${label}`);
    assert.deepEqual(page.errors(), []);
    await page.evaluate('handleTest.renderer.dispose()');
  });} finally {await app.close();}
});
