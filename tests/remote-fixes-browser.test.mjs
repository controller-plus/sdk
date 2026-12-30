import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {withRemoteFixes,orientations,settle} from './remote-fixes-fixture.mjs';
const dir=process.env.REMOTE_FIXES_CAPTURE_DIR;
const save=async(p,name)=>{if(dir){await mkdir(dir,{recursive:true});await p.screenshot(path.join(dir,name+'.png'));}};
const record=async(name,data)=>{if(dir){await mkdir(dir,{recursive:true});await writeFile(path.join(dir,name+'.json'),JSON.stringify(data,null,2));}};
const held=[Math.SQRT1_2,0,0,Math.SQRT1_2];
const resize=(p,width,height)=>p.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});

test('Remote fixes in headless Chrome',{timeout:180000},async t=>{
 await withRemoteFixes(async(p,{driver,host})=>{
  let pixels=[];
  await t.test('screen pixels follow the front over 512 spread orientations',async()=>{
   await p.evaluate('fixture.showGlass()');
   const poses=orientations();
   for(let i=0;i<poses.length;i+=64)pixels.push(...await p.evaluate(`(async()=>{const out=[];for(const q of ${JSON.stringify(poses.slice(i,i+64))})out.push({q,...await fixture.pixels(q)});return out;})()`));
   const checked=pixels.filter(r=>Math.abs(r.depth)>.3);
   const failures=checked.filter(r=>{const lit=r.spots.filter(c=>c[0]>205&&c[1]>218&&c[3]>200).length;return r.depth>0?lit===0:lit!==0;});
   await record('phone-pixels',{orientations:pixels.length,fronts:checked.filter(r=>r.depth>0).length,backs:checked.filter(r=>r.depth<0).length,failures});
   assert.ok(checked.filter(r=>r.depth>0).length>80);assert.ok(checked.filter(r=>r.depth<0).length>80);assert.deepEqual(failures,[]);
  });
  await t.test('only camera-facing box sides are painted',async()=>{
   assert.equal(pixels.length,512);
   const failures=pixels.filter(r=>r.sides.length>3||[[0,5],[1,3],[2,4]].some(([a,b])=>r.sides.includes(a)&&r.sides.includes(b))||r.sides.includes(5)!==(r.depth>1e-9));
   await record('phone-sides',{orientations:pixels.length,failures:failures.length});assert.equal(failures.length,0);
  });
  await t.test('CENTERED plates fit all three pages at 212, 280 and 370 pixels',async()=>{
   const checks=[];
   for(const width of [212,280,370])for(let page=0;page<3;page++){
    await p.evaluate(`(()=>{document.getElementById('glass').style.width='${width}px';document.getElementById('glass').style.height='200px';glass.resize(${width},200);glass.sample(0,{orientation:${JSON.stringify(held)},gyro:[0,0,0],accel:[0,0,0]});return true;})()`);await settle(p);
    const data=await p.evaluate(`(()=>{const root=document.getElementById('glass'),box=e=>e.getBoundingClientRect().toJSON(),visible=e=>!!e&&!!e.getClientRects().length;const plates=[...root.querySelectorAll('.remote-centred-plate')].filter(visible),plate=plates[0];return {width:${width},page:${page},glass:box(root),plates:plates.length,text:plate?.textContent,plate:plate&&box(plate),background:plate&&getComputedStyle(plate).backgroundColor,color:plate&&getComputedStyle(plate).color,time:visible(root.querySelector('.remote-motion-duration'))&&root.querySelector('.remote-motion-duration').textContent,others:[...root.querySelectorAll('.remote-motion-title,.remote-motion-page,.remote-motion-range')].filter(visible).map(box)};})()`);
    checks.push(data);
    await p.evaluate('glass.next()');
   }
   await record('plates',checks);
   for(const c of checks){const label=`${c.width}/${c.page}`;assert.equal(c.plates,1,label);assert.equal(c.text,'CENTERED',label);assert.equal(c.background,'rgb(32, 51, 35)');assert.equal(c.color,'rgb(184, 198, 162)');assert.ok(c.plate.left>=c.glass.left&&c.plate.right<=c.glass.right&&c.plate.top>=c.glass.top&&c.plate.bottom<=c.glass.bottom,label);assert.notEqual(c.time,'−4s → NOW');for(const r of c.others)assert.ok(c.plate.right<=r.left||r.right<=c.plate.left||c.plate.bottom<=r.top||r.bottom<=c.plate.top,label+': no overlap');}
  });
  await t.test('both LCDs show centre without a game, with turn hints and pictures',async()=>{
   await p.evaluate("(()=>{document.getElementById('glass').style.display='none';document.getElementById('remote').style.display='';return fixture.mount();})()");await settle(p);
   for(const lean of [0,10,25,40,-25]){
    await p.evaluate(`fixture.sample(10,0,${90+lean})`);await settle(p);await save(p,`phone-lean-${lean}`);
   }
   const failures=[];
   for(const connected of [false,true]){
    await p.evaluate(`fixture.mount({connected:${connected}})`);await p.evaluate('fixture.sample(0)');await settle(p);
    for(let page=0;page<3;page++){
     const data=await p.evaluate(`(()=>{const aim=document.querySelector('#remote .remote-aim'),lamp=document.querySelector('.remote-centre');return {centred:aim.dataset.centred,lamp:lamp.textContent,state:lamp.dataset.state,background:getComputedStyle(lamp).backgroundColor,plates:[...aim.querySelectorAll('.remote-centred-plate')].filter(e=>e.getClientRects().length).map(e=>e.textContent)};})()`);
     if(data.centred!=='true'||data.lamp!=='CENTERED'||data.background!=='rgb(32, 51, 35)'||JSON.stringify(data.plates)!=='["CENTERED"]')failures.push({connected,page,...data});
     if(!connected)await save(p,`centered-page-${page+1}`);
     await p.evaluate("document.querySelector('.remote-view').click()");await settle(p);
    }
   }
   await save(p,'top-lcd-lit');
   await p.evaluate('fixture.sample(10,-30,90)');await settle(p);await save(p,'turn-hint-left');
   const left=await p.evaluate("document.querySelector('#remote .remote-motion-footer').textContent");
   await p.evaluate('fixture.sample(10,30,90)');await settle(p);await save(p,'turn-hint-right');
   const right=await p.evaluate("document.querySelector('#remote .remote-motion-footer').textContent");
   await p.evaluate('fixture.sample(10,0,45)');await settle(p);await save(p,'top-lcd-unlit');
   const upright=await p.evaluate("document.querySelector('#remote .remote-motion-footer').textContent");
   await record('live-centre',{failures,left,right,upright});assert.deepEqual(failures,[]);assert.equal(left,'← TURN, OR TAP CENTER');assert.equal(right,'TURN, OR TAP CENTER →');assert.equal(upright,'HOLD UPRIGHT TO CENTER');
  });
  await t.test('real sensor samples give one quiet hold tick and none when muted or previewing',async()=>{
   const runs=[];
   for(const options of [{},{haptics:0},{demonstration:true}]){
    await p.evaluate(`fixture.mount(${JSON.stringify(options)})`);
    const result=await p.evaluate(`(()=>{fixture.sample(0);fixture.sample(50);fixture.sample(50);fixture.sample(49);const before=vibrations.length;fixture.sample(1);fixture.sample(50);const held=vibrations.length;fixture.sample(10,0,45);fixture.sample(10);fixture.sample(100);fixture.sample(10,0,45);const swing=vibrations.length;fixture.sample(10);fixture.sample(150);const rearmed=vibrations.length;fixture.stop();return {before,held,swing,rearmed,ticks:centreTicks};})()`);
    runs.push({options,...result});
   }
   await settle(p);await record('hold-feedback',runs);
   assert.deepEqual(runs[0],{options:{},before:0,held:1,swing:1,rearmed:2,ticks:2});
   assert.equal(runs[1].rearmed,0);assert.equal(runs[2].ticks,0);
   assert.equal(await p.evaluate("document.querySelector('.remote-centre').dataset.state"),'dark');
  });
  await t.test('both LCDs follow the sample centre result after CENTER resets hysteresis',async()=>{
   await p.evaluate('fixture.mount()');
   await p.evaluate('(()=>{fixture.sample(0);fixture.sample(50,0,75);return true;})()');await settle(p);
   assert.equal(await p.evaluate("document.querySelector('.remote-centre').dataset.state"),'lit','15 degrees stays inside an existing centre');
   await p.evaluate("document.querySelector('[data-remote-control=calibrate]').click()");
   await p.evaluate('fixture.sample(50,0,75)');await settle(p);
   assert.equal(await p.evaluate("document.querySelector('.remote-centre').dataset.state"),'dark','CENTER starts a new 12-degree entry test');
   assert.equal(await p.evaluate("document.querySelector('#remote .remote-aim').dataset.centred"),'false');
  });
  await t.test('the swing notice cannot cover CENTERED',async()=>{
   await p.evaluate('fixture.mount()');await p.evaluate('(()=>{fixture.sample(0);return fixture.swing();})()');await settle(p);
   const notice=()=>p.evaluate("(()=>{const e=document.querySelector('.remote-flash'),s=getComputedStyle(e);return {text:e.textContent,visible:Number(s.opacity)>0&&s.display!=='none'&&s.visibility!=='hidden'};})()");
   assert.match((await notice()).text,/^SWING /,'the real motion detector emitted a swing');
   await save(p,'centered-after-swing');assert.equal((await notice()).visible,false,'CENTERED stays visible after the swing');
   await p.evaluate('fixture.sample(10,0,45)');await settle(p);
   assert.equal((await notice()).visible,true,'the existing swing notice still works away from centre');
   await p.evaluate('fixture.stop()');
  });
  await t.test('Get Pro remains in settings through Remote portrait and Gamepad landscape both ways',async()=>{
   const phone=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,orientation:'portrait',name:'QA'});await phone.ready();
   await phone.setSetting('button-sound','off');await phone.setSetting('mode','remote');await phone.tap('options');await settle(phone);
   const words=()=>phone.evaluate("[...document.querySelectorAll('.remote-menu-row,.menu-spoken button')].map(e=>e.textContent)");
   // Get Pro stands in Help and more: the first press on a row chooses it, the second opens it.
   const help=async()=>{for(let i=0;i<2;i++)await phone.evaluate("(()=>{[...document.querySelectorAll('.remote-menu-row,.menu-spoken button')].find(e=>/help and more/i.test(e.textContent)).click();return true})()");await settle(phone);return (await words()).filter(s=>/get pro/i.test(s)).length;};
   assert.equal(await help(),1);await save(phone,'settings-remote-portrait');
   await phone.setSetting('mode','gamepad');await phone.rotate('landscape');await settle(phone);
   assert.equal(await phone.evaluate("!!document.querySelector('.menu-spoken button')"),true,'Gamepad settings rebuild their parts');
   assert.equal(await help(),1);
   await phone.evaluate("(()=>{const b=[...document.querySelectorAll('.menu-spoken button')].find(e=>/get pro/i.test(e.textContent));b.click();})()");await settle(phone);await save(phone,'settings-after-remote-to-gamepad');
   await phone.setSetting('mode','remote');await phone.rotate('portrait');await settle(phone);
   assert.equal(await phone.evaluate("!!document.querySelector('.remote-menu-row')"),true,'Remote settings rebuild their parts');
   assert.equal(await help(),1);await save(phone,'settings-back-to-remote');
   assert.deepEqual(phone.errors(),[]);await phone.close();
  });
  assert.deepEqual(p.errors(),[]);
 });
});
