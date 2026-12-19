import test from 'node:test';
import assert from 'node:assert/strict';
import {surfaceLayout,wheelFit,wheelPaddles,dashTargets,gamepadInstruments,wheelLights,traceDash,tracePod} from '../web/surface-layout.mjs';

import {samplePath,inside,edgeDistance,circlePoints,rectPoints,boundedScreens,boundedInsets,screenInsets} from './layout-geometry.mjs';
import {fitWrappedText} from '../web/surface-layout.mjs';
import {applySurfacePatch} from '../web/surface-patch.mjs';

test('QA-03: gear targets follow the drawn paddle tips throughout steering and stay finger-sized',()=>{
 for(const [w,h] of boundedScreens)for(const insets of boundedInsets){
  const L=surfaceLayout(w,h,insets,'wheel');
  for(let steer=-1;steer<=1;steer+=.1)for(const [i,p]of wheelPaddles(L,steer).entries()){
   assert.equal(p.id,i?'shoulder.right':'shoulder.left');assert.ok(2*p.r*L.scale>=44);
   // Sample the actual 18-unit rounded cap from paintWheelRim, including its
   // outermost tip, then turn that artwork by the current steering angle.
   const angle=([196,-16][i]+steer*45)*Math.PI/180;
   const tip=[L.cx+Math.cos(angle)*(L.R+20),L.cy+Math.sin(angle)*(L.R+20)];
   for(let a=0;a<Math.PI*2;a+=.1){
    const x=tip[0]+18*Math.cos(a),y=tip[1]+18*Math.sin(a);
    assert.ok(Math.hypot(x-p.center[0],y-p.center[1])<=p.r+1e-6,'the visible cap is tappable');
   }
  }
 }
});

test('surface patches validate atomically, clear fields and retain node identity',()=>{
  const key={id:'jump',label:'Jump',badge:'1',selected:true},lcd={id:'question',type:'lcd',title:'Round one',text:'Ready?'};
  const root={type:'column',children:[lcd,{type:'keys',keys:[key]}]},surface={v:1,id:'round',root};
  assert.equal(applySurfacePatch(surface,{surface:'other',keys:{jump:{badge:'2'}}}),false);
  assert.equal(applySurfacePatch(surface,{surface:'round',parts:{question:{text:'New text'}},keys:{jump:{selected:'yes'}}}),false);
  assert.equal(lcd.text,'Ready?','invalid patches change nothing');
  assert.equal(applySurfacePatch(surface,{surface:'round',parts:{question:{title:null,text:'Next question'}},keys:{jump:{badge:null,selected:false,disabled:true,color:'#123456'}}}),true);
  assert.equal(surface.root,root);assert.equal(root.children[0],lcd);assert.equal(root.children[1].keys[0],key);
  assert.equal(lcd.title,undefined);assert.equal(key.badge,undefined);assert.equal(key.selected,false);assert.equal(key.disabled,true);
  assert.equal(applySurfacePatch(surface,{surface:'round',keys:{jump:{event:'different'}}}),false,'patches cannot change actions');
});

test('text wraps and shrinks without narrowing letters below 60% or losing words',()=>{
  const measure=(text,size)=>[...text].length*size*.6;
  const wrapped=fitWrappedText('Which planet has the most moons?',180,180,30,measure);
  assert.ok(wrapped.lines.length>1);assert.equal(wrapped.size,30);assert.equal(wrapped.scaleX,1);
  for(const word of ['WHICH PLANET HAS THE MOST MOONS IN OUR SOLAR SYSTEM TODAY?','WWWWWWWWWWWWWW','one two three four five six seven eight nine'])for(const [w,h,maxLines]of [[90,25,2],[200,95,Infinity],[32,12,2]]){
    const fit=fitWrappedText(word,w,h,30,measure,{maxLines});
    assert.equal(fit.lines.join(' '),word);assert.ok(fit.width<=w+1e-6&&fit.height<=h+1e-6);assert.ok(fit.lines.length<=maxLines);
    assert.ok(fit.size>0&&fit.scaleX>=.6-1e-6);
  }
});

test('LCDs wrap long names without losing graphemes or splitting ordinary words',()=>{
  const measure=(text,size)=>[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)].length*size*.6;
  for(const name of ['MMMMWWWWMMMMWWWWMMMMWWWW','A\u0301'.repeat(24),'👩‍🚀'.repeat(24)]){
    const text='WAITING FOR '+name,fit=fitWrappedText(text,250,500,78,measure,{breakWords:true});
    assert.equal(fit.lines.join('').replace(/\s/g,''),text.replace(/\s/g,''));
    assert.ok(fit.lines.some(line=>line.includes('WAITING')),'ordinary words remain whole');
    assert.ok(fit.scaleX>=.6-1e-6&&fit.width<=250+1e-6&&fit.height<=500+1e-6);
    assert.ok(fit.lines.length>1);
    for(const line of fit.lines)assert.ok(!/^\p{M}|^\u200d|\u200d$/u.test(line),'grapheme clusters stay intact');
  }
});

for(const [width,height]of boundedScreens)for(const insets of screenInsets([width,height]))for(const mode of ['wheel','flight'])test(`${mode} bounded modules and controls ${width}x${height}, safe ${!!insets.left}`,()=>{
  const L=surfaceLayout(width,height,insets,mode),b=L.bounds;
  assert.ok(Math.abs(L.W*L.scale-width)<1e-8&&Math.abs(L.H*L.scale-height)<1e-8);
  const dash=samplePath(p=>traceDash(L,p)),pods=L.pods.map((_,i)=>samplePath(p=>tracePod(L,i,p))),modules=[dash,...pods];
  if(mode==='flight')modules.push(rectPoints(L.plate,34));
  for(const module of modules)for(const [x,y]of module)assert.ok(x>=b.left-1e-6&&x<=b.right+1e-6&&y>=8-1e-6&&y<=b.bottom+1e-6,`module outside at ${x},${y}`);
  for(let i=0;i<modules.length;i++)for(let j=i+1;j<modules.length;j++)for(const point of modules[i])assert.ok(!inside(modules[j],point),`modules ${i} / ${j} overlap at ${point}`);
  for(const name of ['menu','select','start','center']){
    const r=L[name];for(const point of rectPoints(r,Math.min(r.w,r.h)/2))assert.ok(inside(dash,point),`${name} on dash`);
    for(const point of rectPoints({x:r.center[0]-26,y:r.center[1]+24,w:52,h:14}))assert.ok(inside(dash,point),`${name} label on dash`);
  }
  for(const [,x,y,r]of L.keys)for(const point of circlePoints([x,y],r+6))assert.ok(pods.some(p=>inside(p,point)),`key on console at ${point}`);
  const onPod=(index,points,name,clearance=5.9)=>{for(const point of points){assert.ok(inside(pods[index],point),`${name} outside console at ${point}`);assert.ok(edgeDistance(pods[index],point)>=clearance,`${name} edge clearance at ${point}`);}};
  if(mode==='wheel'){
    assert.deepEqual([L.brake.w,L.brake.h,L.gas.w,L.gas.h],[106,254,106,266]);
    for(const [i,r]of [L.brake,L.gas].entries()){
      onPod(i,rectPoints({x:r.x-12,y:r.y-12,w:r.w+24,h:r.h+24},30),'pedal recess');
      const label=L.pedalLabels[i];
      onPod(i,rectPoints({x:label.x-(i?24:35),y:label.y-7,w:i?48:70,h:14}),'pedal label');
      assert.ok(label.y-7-(r.y+r.h+12)>=6,'label clears the pedal recess');
      assert.ok(label.spacing>=1.2,'printed labels have tracking');
      const keys=L.keys.filter(k=>(k[1]<L.cx)===(i===0)),top=Math.min(...keys.map(k=>k[2])),bottom=Math.max(...keys.map(k=>k[2])),x=keys[0][1];
      onPod(i,rectPoints({x:x-46,y:top-46,w:92,h:bottom-top+92},46),'key recess');
    }
    assert.ok(L.R>0&&L.R<=182);
    const sweptTop=Math.max(L.R,Math.sin(61*Math.PI/180)*(L.R+20)+18);
    assert.ok(L.cy+L.R<=L.bounds.bottom+1e-6,'full steering sweep clears the bottom');
    assert.ok(L.cy-sweptTop>=L.bezel.y+L.bezel.h+6-1e-6,'full steering sweep clears the LCD');
  }else{
    assert.deepEqual([L.lever.w,L.lever.h,L.fire.r],[34,232,58]);
    const r=L.lever;
    onPod(0,rectPoints({x:r.x-40,y:r.y-26,w:r.w+80,h:r.h+52},30),'throttle well');
    for(const y of [r.y,r.y+r.h])onPod(0,rectPoints({x:r.x+r.w/2-62,y:y-24,w:124,h:48},22),'throttle grip');
    onPod(1,circlePoints([L.fire.x,L.fire.y],L.fire.r+16),'fire collar');
    const label=L.throttleLabel;onPod(0,rectPoints({x:label.x-48,y:label.y-6,w:96,h:12}),'throttle label');
    assert.ok(L.plateSize>=200&&L.plateSize<=300);
    for(const x of [-1,1])for(const y of [-1,1])for(const point of circlePoints([L.cx+x*L.screwOffset,L.cy+y*L.screwOffset],8))assert.ok(inside(modules[3],point),'screw stays on instrument plate');
  }
});
test('instrument values are accepted only from a gamepad view with strict types',()=>{
  for(const v of [null,{}, {kind:'surface',instruments:{rpm:1,shift:true,stall:true}}, {kind:'gamepad',instruments:{rpm:true,shift:1,stall:'true'}}])assert.deepEqual(gamepadInstruments(v),{rpm:null,shift:false,stall:false,lcd:null,attitude:null});
  for(const rpm of [NaN,Infinity,-.1,1.1,'0.5'])assert.equal(gamepadInstruments({kind:'gamepad',instruments:{rpm}}).rpm,null);
  assert.deepEqual(gamepadInstruments({kind:'gamepad',instruments:{rpm:.7,shift:true,stall:true}}),{rpm:.7,shift:true,stall:true,lcd:null,attitude:null});
});
test('shift lights use RPM or the gas pedal; shift flashes require game telemetry',()=>{
  const none=gamepadInstruments(null),i=gamepadInstruments({kind:'gamepad',instruments:{rpm:.3}});
  assert.equal(wheelLights(none,.7).filter(Boolean).length,7);
  assert.equal(wheelLights(i,1).filter(Boolean).length,3);
  assert.equal(wheelLights(none,1,{blink:false}).filter(Boolean).length,10,'full gas never creates a shift flash');
  assert.equal(wheelLights({...none,shift:true},0,{blink:true}).filter(Boolean).length,10);
  assert.equal(wheelLights({...none,shift:true},1,{blink:false}).filter(Boolean).length,0);
  assert.deepEqual(wheelLights(none,0,{attract:true,chase:2}),[false,false,true,false,false,false,false,true,false,false]);
  assert.equal(wheelLights({...none,rpm:0},0,{attract:true}).filter(Boolean).length,0,'actual zero RPM suppresses idle decoration');
  assert.equal(wheelLights(none,0).filter(Boolean).length,0,'no idle chase during a game');
  assert.equal(none.stall,false,'neutral or extreme player inputs cannot invent a stall');
});

test('the rim and rounded paddle tips fit throughout the steering sweep on phones and tablets',()=>{
  for(const [w,h]of [...boundedScreens,[740,360],[932,430],[1024,768],[1366,1024]])for(const insets of [{},{left:59,right:59,bottom:21}])for(const lock of [10,45,67.5,90]){
    const L=surfaceLayout(w,h,insets,'wheel');
    const fit=wheelFit(182,306+Math.max(0,(L.H-460)/2),124,L.bounds.bottom,lock),R=fit.R;
    assert.ok(R<=182&&R>0);
    for(let turn=-lock;turn<=lock;turn+=.5){
      // The swept D-rim is bounded by its full circle; each paddle tip is a real 18-unit cap.
      assert.ok(fit.cy-R>=130-1e-6&&fit.cy+R<=L.bounds.bottom+1e-6);
      for(const a of [196,-16]){
        const y=fit.cy+Math.sin((a+turn)*Math.PI/180)*(R+20);
        assert.ok(y-18>=130-1e-6,`${w}x${h} paddle at ${turn} clears LCD`);
        assert.ok(y+18<=L.bounds.bottom+1e-6,`${w}x${h} paddle at ${turn} clears floor`);
      }
    }
  }
});
test('dash hit rectangles reach 44px without sharing space',()=>{
  for(const [w,h]of [[667,375],[740,360],[844,390],[932,430],[1024,768],[1366,1024]])for(const mode of ['wheel','flight']){
    const L=surfaceLayout(w,h,{},mode),hits=Object.values(dashTargets(L));
    for(const r of hits)assert.ok(r.w*L.scale>=44-1e-7&&r.h*L.scale>=44-1e-7);
    for(let i=0;i<hits.length;i++)for(const s of hits.slice(i+1)){const r=hits[i];assert.ok(r.x+r.w<=s.x+1e-7||s.x+s.w<=r.x+1e-7);}
  }
});
