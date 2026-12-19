import test from 'node:test';
import assert from 'node:assert/strict';
import {createMotionGlass} from '../web/remote-motion-glass.mjs';
import {browserOrientation} from '../src/remote.mjs';

// Exercise the production SVG renderer at 60 Hz without a sensor or a wall clock.
class Node {
  children = []; attrs = {}; dataset = {}; style = {setProperty(){}};
  classes = new Set(); classList = {toggle:(c,on=!this.classes.has(c))=>{if(on)this.classes.add(c);else this.classes.delete(c);return on;},add:(...c)=>c.forEach(x=>this.classes.add(x)),remove:(...c)=>c.forEach(x=>this.classes.delete(x)),contains:c=>this.classes.has(c)};
  append(e) { if(e.parent)e.parent.children.splice(e.parent.children.indexOf(e),1);this.children.push(e);e.parent=this; }
  setAttribute(k,v) { this.attrs[k]=String(v); }
  toggleAttribute(k,on) { if(on)this.attrs[k]='';else delete this.attrs[k]; }
}
function glass(t) {
  const saved = Object.fromEntries(['document','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]]));
  let render;
  globalThis.document={createElement:()=>new Node(),createElementNS:()=>new Node()};
  globalThis.requestAnimationFrame=fn=>{render=fn;return 1;};globalThis.cancelAnimationFrame=()=>{};
  t.after(()=>Object.entries(saved).forEach(([k,v])=>{if(v===undefined)delete globalThis[k];else globalThis[k]=v;}));
  const root=new Node(),view=createMotionGlass(root);
  view.resize(338,253);
  const all=n=>[n,...n.children.flatMap(all)],nodes=all(root);
  const labels=nodes.filter(n=>n.attrs['data-axis']),tips=nodes.filter(n=>n.attrs.class==='remote-axis-tip');
  return {labels,tips,pose(q) { view.sample(0,{orientation:q,gyro:[0,0,0],accel:[0,0,0]});render();return labels.map(n=>['x','y'].map(k=>Number(n.attrs[k]))); }};
}

test('axis labels stay continuous through noisy slow turns and old placement boundaries',t=>{
  const g=glass(t);let maximum=0;
  for(const beta of [-90,0,30,60,90,135])for(const gamma of [-60,0,60]){
    let previous;
    for(let frame=0;frame<3600;frame++){
      const noise=.3*Math.sin(frame*2.39),q=browserOrientation({alpha:frame*.1+noise,beta:beta+noise*.5,gamma:gamma-noise*.5});
      const positions=g.pose(q);
      if(previous)for(let i=0;i<3;i++)maximum=Math.max(maximum,Math.hypot(...positions[i].map((v,j)=>v-previous[i][j])));
      previous=positions;
    }
  }
  assert.ok(maximum<=3,`largest movement per <=1-degree frame: ${maximum}`);
  t.diagnostic(`64,800 noisy poses; largest label step ${maximum.toFixed(3)} units`);
});

test('an axis pointing at the viewer fades its label and tip instead of relocating them',t=>{
  const g=glass(t),toward=[.4330127,-.75,.5];
  // Rotation from device X onto the projection camera's viewing direction.
  const q=[0,-toward[2],toward[1],1+toward[0]],length=Math.hypot(...q);
  g.pose(q.map(v=>v/length));
  assert.equal(Number(g.labels[0].attrs.opacity),0);
  assert.equal(Number(g.tips[0].attrs.opacity),0);
  g.pose([0,0,0,1]);
  assert.equal(Number(g.labels[0].attrs.opacity),1);
  assert.equal(Number(g.tips[0].attrs.opacity),1);
});
