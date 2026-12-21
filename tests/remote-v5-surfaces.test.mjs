import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {GAMES} from '../examples/games/index.mjs';
import {privateSurface} from '../web/private-views.mjs';
import {normalizeSurface,surfaceFit,layoutSurface,keyGrid} from '../src/surface.mjs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';

const sizes=[[390,844],[844,390],[320,568],[932,430]];
const players=Array.from({length:8},(_,i)=>({id:'p'+i,name:['Ada','Ben','Cy','Dee','Eli','Fay','Gia','Hal'][i]}));
export function playtestViews(){
  const ink=GAMES['ink-heist'],drawing=ink.create(players,3),artist=drawing.public.artist,picking=ink.view(drawing,artist);ink.event(drawing,artist,'pick',{index:0});
  const table=GAMES['midnight-table'],roles=table.create(players,3);
  const vault=GAMES['signal-vault'],lock=vault.create(players,3);
  return [['ink-pick',picking],['ink-draw',ink.view(drawing,artist)],['ink-guess',ink.view(drawing,players.find(p=>p.id!==artist).id)],
    ...['day','night'].map(phase=>{roles.public.phase=phase;return ['table-'+phase,table.view(roles,'p0')];}),
    ['vault',vault.view(lock,'p0')],
    ['legacy-draw',{id:'legacy-draw',kind:'drawing',title:'Ink Heist',phase:'play',artist:true,prompt:'Rocket',colors:['#222222','#ff3030','#ffff00','#00aa88','#3366ff','#aa33cc']}],
    ['legacy-guess',{id:'legacy-guess',kind:'drawing',title:'Ink Heist',phase:'play',artist:false,text:'Guess the word'}],
    ['legacy-role',{id:'legacy-role',kind:'secret-role',title:'Midnight Table',role:'vampire',text:'Choose a player',choices:players.slice(1).map(p=>({...p,label:p.name,event:'vote'}))}],
    ['legacy-keypad',{id:'legacy-keypad',kind:'keypad',title:'Signal Vault',phase:'play',text:'Tap a dial, then its number'}]];
}

test('landscape game surfaces reserve real space for every tool and action key',()=>{
  // With and without the 22 px origin strip that a phone browser shows above game screens.
  for(const [w,h]of sizes)for(const strip of [0,22])for(const [name,view]of playtestViews()){
    const fit=surfaceFit(Math.max(w,h),Math.min(w,h)-strip),L=layoutSurface(normalizeSurface(view.surface || privateSurface(view).surface),fit);
    for(const p of L.parts)if(p.node.type==='keyboard')
      assert.ok(p.rect[3]>=4*44/fit.scale+41-1e-6,`${name}/${w}x${h}/strip ${strip}: four keyboard rows of 44 px (${(p.rect[3]-41)*fit.scale/4})`);
    for(const p of L.parts)if(p.node.type==='keys')for(const k of keyGrid(p.node,p.rect)){
      const size=Math.min(...k.rect.slice(2))*fit.scale;
      assert.ok(size>=44-1e-6,`${name}/${w}x${h}/strip ${strip}/${k.key.id}: artwork ${size}`);
      // Full-size preferences are for the whole screen; under the strip a key keeps its 44 px.
      if(strip)continue;
      if(k.key.id==='commit')assert.ok(size>=57,`${name}: full-size confirm key`);
      if(k.key.id.startsWith('p-'))assert.ok(size>=55,`${name}/${w}x${h}: names use full-size keys (${size})`);
    }
    for(const p of L.parts.filter(p=>p.node.type==='canvas'&&p.node.enabled)){
      assert.ok(p.rect[2]*fit.scale>=220&&p.rect[3]*fit.scale>=146,`${name}: useful drawing paper`);
    }
  }
});

const chrome=await findChrome(),capture=process.env.PLAYTEST_BROWSER_CAPTURE_DIR;
test('game screens always turn to landscape after Remote, and rotated touches hit their keys', {skip:!chrome&&'Chrome unavailable',timeout:90000},async t=>{
  const server=http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise((r,j)=>{server.once('error',j);server.listen(49425,'127.0.0.1',r);});
  const host=new ControllerHost({server,origin:'http://127.0.0.1:49425'}),events=[];
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  host.setDefaultView({kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'}],modes:['remote']});
  host.on('event',e=>events.push(e));
  if(capture)await mkdir(capture,{recursive:true});
  await withControllerTest({chromePath:chrome},async driver=>{
    const p=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Ada'}),seat=await p.ready();
    await p.setSetting('mode','remote');
    const measurements=[];
    for(const [width,height]of sizes){
      await p.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      for(const [name,view]of playtestViews()){
        host.setView(seat.playerId,view);
        await waitFor(()=>p.evaluate(`(()=>{const v=controllerPlusTest.snapshot().view;return ${view.surface ? `v?.surface?.id===${JSON.stringify(view.surface.id)}` : `v?.id===${JSON.stringify(view.id)}`};})()`),{message:`${name}: new view arrived`});
        await p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
        const turn=await p.evaluate('Number(document.documentElement.dataset.turn)||0');
        assert.equal(Math.abs(turn),height>width?90:0,`${name}/${width}x${height}: landscape even after Remote`);
        const controls=await p.controls();
        for(const c of controls){
          assert.ok(Math.min(...c.rect.slice(2))>=44-.01,`${name}/${width}x${height}/${c.id}: touch size`);
          if(c.artwork)assert.ok(Math.min(...c.artwork.slice(2))>=44-.01,`${name}/${width}x${height}/${c.id}: painted key size`);
          assert.ok(c.rect[0]>=-.1&&c.rect[1]>=-.1&&c.rect[0]+c.rect[2]<=width+.1&&c.rect[1]+c.rect[3]<=height+.1,`${name}: on screen`);
        }
        measurements.push({name,width,height,turn,controls});
        if(capture)await p.screenshot(path.join(capture,`${name}-${width}x${height}.png`));
        if(name==='ink-draw'){
          const paper=controls.find(c=>c.kind==='canvas'),[x,y,w,h]=paper.rect;
          const point=([u,v])=>turn===90?[x+w*(1-v),y+h*u]:turn===-90?[x+w*v,y+h*(1-u)]:[x+w*u,y+h*v];
          const from=point([.25,.3]),to=point([.75,.7]),before=events.length;
          await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:2,x:from[0],y:from[1]}]});
          await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:2,x:to[0],y:to[1]}]});
          await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await waitFor(()=>events.slice(before).some(e=>e.event.startsWith('stroke-')));
          const stroke=events.slice(before).find(e=>e.event.startsWith('stroke-')).payload.points;
          for(const [actual,wanted]of [[stroke[0],[.25,.3]],[stroke.at(-1),[.75,.7]]])
            assert.ok(actual.every((v,i)=>Math.abs(v-wanted[i])<.02),`${width}x${height}: rotated drawing coordinates`);
        }
      }
    }
    const privateView={id:'legacy-vote',kind:'choices',title:'Midnight Table',text:'Choose a player',choices:[{id:'ben',label:'Ben',event:'vote'}]};
    await p.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    host.setView(seat.playerId,privateView);
    await waitFor(async()=>(await p.controls()).some(c=>c.label==='Ben'));
    const before=events.length;
    const key=(await p.controls()).find(c=>c.label==='Ben');
    await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x:key.center[0],y:key.center[1]}]});
    await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await waitFor(()=>events.slice(before).some(e=>e.event==='vote'&&e.payload.target==='ben'));
    assert.deepEqual(p.errors(),[]);
    if(capture)await writeFile(path.join(capture,'surfaces.json'),JSON.stringify(measurements,null,2)+'\n');
  });
});
