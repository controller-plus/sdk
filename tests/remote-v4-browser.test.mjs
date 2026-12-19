import test from 'node:test';
import assert from 'node:assert/strict';
import {remoteLayout} from '../web/remote-layout.mjs';
import {findChrome} from '../testing/index.mjs';
import {faceSizes,withRemoteFace,sizeFace,settleFace} from './remote-v4-fixture.mjs';

test('Remote v4 preserves portrait face sizes when rotated and clears the rounded deck by 16px',()=>{
  for(const [short,long] of [[390,844],[430,932],[320,568]])for(const hand of ['right','left'])for(const buttons of [1,2])for(const stick of [false,true]){
    const portrait=remoteLayout(short-40,long-24,{hand,buttons,stick});
    const landscape=remoteLayout(long-48,short-24,{hand,buttons,stick});
    for(const [id,c] of Object.entries(landscape.controls)){
      assert.ok(Math.abs(c.size-portrait.controls[id].size)<.01,`${short}x${long}/${hand}/${buttons}/${stick}/${id}: portrait size ${portrait.controls[id].size}, rotated ${c.size}`);
      const d=landscape.deck,r=d.radius,outer=c.size/2+c.rim+16;
      for(let i=0;i<120;i++){
        const x=c.x+Math.cos(i*Math.PI/60)*outer,y=c.y+Math.sin(i*Math.PI/60)*outer;
        const dx=Math.max(d.x+r-x,0,x-d.x-d.width+r),dy=Math.max(d.y+r-y,0,y-d.y-d.height+r);
        assert.ok(x>=d.x&&x<=d.x+d.width&&y>=d.y&&y<=d.y+d.height&&dx*dx+dy*dy<=r*r,`${id}: 16px beyond collar fits rounded deck`);
      }
    }
  }
});

const chrome=await findChrome();
test('Remote v4 inactive pages retain their live anchors, footer, boxed drag reticle and soft glass', {skip:!chrome&&'Chrome unavailable',timeout:60000}, async()=>{
  await withRemoteFace(async p=>{
    for(const [width,height] of faceSizes)for(const hand of ['right','left']){
      await sizeFace(p,width,height);
      const livePages=[];
      for(const page of [0,1,2]){
        await p.evaluate(`face.mount(${JSON.stringify({hand,state:'live',page})})`);await settleFace(p);
        livePages.push(await p.evaluate(`(()=>{const r=document.querySelector('.remote-aim'),box=e=>e.getBoundingClientRect().toJSON();return {values:box(r.querySelector('.remote-motion-values')),title:r.querySelector('.remote-motion-title').textContent,reticle:!!r.querySelector('.remote-dot')&&!r.querySelector('.remote-dot').hidden&&getComputedStyle(r.querySelector('.remote-dot')).display!=='none'};})()`));
      }
      for(const state of ['off','blocked','stopped'])for(const page of [0,1,2]){
        // The stopped state uses the real sample watchdog once per size/hand.
        if(page===0)await p.evaluate(`face.mount(${JSON.stringify({hand,state})})`);
        else await p.evaluate("document.querySelector('.remote-view').click()");
        await settleFace(p);
        const g=await p.evaluate(`(()=>{
          const root=document.querySelector('.remote-aim'),box=e=>e?.getBoundingClientRect().toJSON(),shown=e=>!!e&&getComputedStyle(e).display!=='none'&&!e.hidden;
          const off=root.querySelector('.remote-motion-off'),dot=root.querySelector('.remote-dot');
          return {glass:box(root),off:box(off),lines:[...off.children].map(box),reticle:box(dot),reticleShown:shown(dot),page:root.dataset.page,
            title:root.querySelector('.remote-motion-title').textContent,number:root.querySelector('.remote-motion-page').textContent,
            footer:box(root.querySelector('.remote-motion-footer')),values:box(root.querySelector('.remote-motion-values')),
            readings:[...root.querySelectorAll('.remote-motion-values em')].map(e=>e.textContent),background:getComputedStyle(root).backgroundImage,
            traces:[...root.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))};
        })()`);
        const label=`${width}x${height}/${hand}/${state}/${page}`;
        assert.equal(g.number,`${page+1}/3`,label);
        assert.ok(g.background.includes('0.02'),label+': softer scan lines');
        if(page===0){
          assert.ok(g.reticleShown,label+': inactive PHONE 3D has a reticle before a drag');
          assert.equal(g.reticle.width,24);assert.equal(g.reticle.height,24);
          assert.ok(Math.abs(g.reticle.x+12-g.glass.x-g.glass.width/2)<.5,label+': centred reticle');
          assert.ok(Math.abs(g.lines[2].bottom-(g.glass.bottom-11))<1,label+': recovery sits on live footer baseline');
        } else {
          assert.equal(g.reticleShown,false,label+': no graph reticle');
          assert.deepEqual(g.readings,['--','--','--']);assert.deepEqual(g.traces,['','','']);
          assert.ok(g.lines[0].top-g.values.bottom>=2&&g.lines[0].top-g.values.bottom<=5,label+': recovery directly below live readings');
        }
        assert.ok(g.lines[2].bottom<=g.glass.bottom-7,label+': recovery fits glass');
        const live=livePages[page];
        assert.equal(live.title,g.title);assert.equal(live.reticle,false,label+': live reticle hidden');
        if(page>0)assert.deepEqual(live.values,g.values,label+': live X/Y/Z anchors unchanged');
      }
    }
    for(const [short,long] of [[390,844],[430,932],[320,568]]){
      const faces=[];
      for(const [width,height] of [[short,long],[long,short]]){
        await sizeFace(p,width,height);await p.evaluate('face.mount()');await settleFace(p);
        faces.push(await p.evaluate("[...document.querySelectorAll('.remote-key')].map(e=>{const s=getComputedStyle(e);return {size:e.getBoundingClientRect().width,font:s.fontSize,weight:s.fontWeight}})"));
      }
      assert.deepEqual(faces[1],faces[0],`${short}x${long}: rendered face sizes and legend weight survive rotation`);
    }
    await sizeFace(p,390,844);await p.evaluate('face.mount()');await settleFace(p);
    const aim=await p.evaluate("document.querySelector('.remote-aim').getBoundingClientRect().toJSON()");
    const x=aim.x+aim.width*.75,y=aim.y+aim.height*.4;
    await p.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
    await p.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
    const dragged=await p.evaluate("({axes:faceInput.axes.slice(2,4),left:document.querySelector('.remote-dot').style.left,top:document.querySelector('.remote-dot').style.top})");
    assert.ok(Math.abs(dragged.axes[0]-.5)<.01&&Math.abs(dragged.axes[1]+.2)<.01,'drag keeps existing wire values');
    assert.equal(dragged.left,'71.5%');assert.equal(dragged.top,'42.2%');
    await p.evaluate("document.querySelector('[data-remote-control=calibrate]').click()");
    assert.deepEqual(await p.evaluate('faceInput.axes.slice(2,4)'),[0,0]);
    assert.equal(await p.evaluate("document.querySelector('.remote-dot').style.left"),'50%');
  });
});
