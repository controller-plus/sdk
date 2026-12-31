import test from 'node:test';
import assert from 'node:assert/strict';
import {surfaceLayout,dashTargets,endTargets,gamepadInstruments,wheelLights,traceDash,tracePod} from '../web/surface-layout.mjs';

import { practiceSurfaceLayout } from "../web/practice-layout.mjs";
import {samplePath,inside,edgeDistance,circlePoints,rectPoints,boundedScreens,boundedInsets,screenInsets} from './layout-geometry.mjs';
import {fitWrappedText} from '../web/surface-layout.mjs';
import {applySurfacePatch} from '../web/surface-patch.mjs';
import {mapSafeArea} from '../web/safe-area.mjs';

const layouts=[['wheel',{gasStays:true}],['wheel',{gasStays:false}],['flight',{}]];
// The closed iPhone Duo, also with a browser's bar: 84 px free beside its round camera, 47 at the other side.
const duo=[[678,466],[678,400]],duoInsets=[{left:84,right:47,bottom:21},{left:47,right:84,bottom:21}].map(insets=>mapSafeArea(insets));
test('L and R: the whole key is tappable, reaches the corner of the screen and stays finger-sized',()=>{
 for(const [w,h] of boundedScreens)for(const insets of boundedInsets)for(const [mode,options]of layouts){
  const L=surfaceLayout(w,h,insets,mode,options),ends=endTargets(L),dash=Object.values(dashTargets(L));
  assert.deepEqual(ends.map(e=>e.id),['shoulder.left','shoulder.right']);
  for(const [i,end]of ends.entries()){
   const key=L.ends[i];
   assert.ok(end.w*L.scale>=44&&end.h*L.scale>=44);
   for(const [x,y]of rectPoints(key,16))assert.ok(x>=end.x&&x<=end.x+end.w&&y>=end.y&&y<=end.y+end.h,'the visible key is tappable');
   // The index finger comes over the corner of the phone.
   assert.ok(end.y===0&&(i?Math.abs(end.x+end.w-L.W)<1e-9:end.x===0));
   for(const other of dash)assert.ok(end.x+end.w<=other.x+1e-7||other.x+other.w<=end.x+1e-7,`L and R keep clear of MENU and CENTER at ${w}x${h}`);
  }
 }
});

test('the safe area turns with the page, and a camera never takes more than 70 px at a side',()=>{
  const phone={top:59,right:0,bottom:34,left:0},closedDuo={top:84,right:0,bottom:47,left:21};
  assert.deepEqual([0,90,-90].map(turn=>mapSafeArea(phone,turn)),[{left:0,right:0,bottom:34},{left:59,right:34,bottom:0},{left:34,right:59,bottom:0}]);
  assert.deepEqual([90,-90].map(turn=>mapSafeArea(closedDuo,turn)),[{left:70,right:47,bottom:21},{left:47,right:70,bottom:0}]);
  assert.deepEqual(mapSafeArea({left:84,right:47,bottom:21}),{left:70,right:47,bottom:21});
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

for(const [width,height]of [...boundedScreens,...duo])for(const insets of width===678?duoInsets:screenInsets([width,height]))for(const [mode,options]of layouts)test(`${mode} bounded modules and controls ${width}x${height}, safe ${!!insets.left}${options.gasStays===false?', gas springs back':''}`,()=>{
  const L=surfaceLayout(width,height,insets,mode,options),b=L.bounds;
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
  for(const r of L.ends)for(const point of rectPoints({x:r.x-4,y:r.y-4,w:r.w+8,h:r.h+8},20))assert.ok(inside(dash,point),`L and R lie on the dash at ${point}`);
  const onPod=(index,points,name,clearance=5.9)=>{for(const point of points){assert.ok(inside(pods[index],point),`${name} outside console at ${point}`);assert.ok(edgeDistance(pods[index],point)>=clearance,`${name} edge clearance at ${point}`);}};
  const well=r=>rectPoints({x:r.x-8,y:r.y-8,w:r.w+16,h:r.h+16},25),overlap=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
  const field=c=>({x:c.center[0]-c.r,y:c.center[1]-c.r,w:c.r*2,h:c.r*2});
  // Whatever is printed there, also at its full width, stays clear of the console's round corner.
  const printed=(label,i)=>onPod(i,rectPoints({x:label.x-label.maxWidth/2,y:label.y-5,w:label.maxWidth,h:10}),'printed name',2.9);
  assert.ok(L.cross.arm<L.cross.r,'the D-pad lies inside its dish');
  if(mode==='wheel'){
    assert.deepEqual([L.brake.w,L.brake.h,L.gas.w,L.gas.h],[76,243,76,243]);
    assert.equal(L.gasStays,options.gasStays);
    // The gas stays: the D-pad lies under the left thumb and the four buttons under the right one,
    // which is free. A pedal keeps that thumb busy, so the buttons lie under the left one.
    const buttons=options.gasStays?1:0;
    onPod(1-buttons,circlePoints(L.cross.center,L.cross.r),'D-pad dish');onPod(buttons,rectPoints(L.dish,L.dish.radius),'button dish');
    // The dish is a tall capsule: straight sides, and half a circle at each end.
    for(const [,x,y,r]of L.keys)assert.ok(Math.hypot(x-L.dish.x-L.dish.radius,y-Math.min(Math.max(y,L.dish.y+L.dish.radius),L.dish.y+L.dish.h-L.dish.radius))+r<=L.dish.radius+1e-6,'the four buttons lie inside their dish');
    for(const [i,r]of [L.brake,L.gas].entries()){
      onPod(i,well(r),'pedal recess');
      const label=L.pedalLabels[i];
      printed(label,i);
      assert.ok(label.y-7-(r.y+r.h+8)>=6,'label clears the pedal recess');
      assert.ok(label.spacing>=1.2,'printed labels have tracking');
      assert.ok(!overlap(r,i===buttons?L.dish:field(L.cross)),'a pedal never lies on the field beside it');
    }
    assert.ok(L.gasTravel>=150&&Math.abs(L.gasTravel+L.gasPlate-L.gas.h)<1e-9,'the gas has the whole slot to slide in');
    assert.ok(L.R>0&&L.R<=182);
    assert.ok(L.cy+L.R<=L.bounds.bottom+1e-6,'the rim clears the bottom');
    assert.ok(L.cy-L.R>=L.bezel.y+L.bezel.h+6-1e-6,'the rim clears the LCD');
  }else{
    assert.deepEqual([L.well.w,L.well.h,L.lever.h,L.brakeRoom,L.fire.r],[76,243,141,46,58]);
    const r=L.lever,zero=r.y+r.h;
    onPod(0,well(L.well),'throttle well');
    // The grip stays in its well from full power down to the end of the brake.
    for(const y of [r.y,zero,zero+L.brakeRoom])assert.ok(y-22>=L.well.y&&y+22<=L.well.y+L.well.h,'throttle grip');
    onPod(0,circlePoints(L.cross.center,L.cross.r),'D-pad dish');
    assert.ok(!overlap(L.well,field(L.cross)),'the throttle never lies on the D-pad');
    onPod(1,rectPoints(L.dish,L.dish.radius),'button dish');
    assert.ok(L.fire.x-L.fire.r-16>=L.dish.x+L.dish.w,'FIRE keeps clear of the other buttons');
    onPod(1,circlePoints([L.fire.x,L.fire.y],L.fire.r+16),'fire collar');
    const label=L.throttleLabel;printed(label,0);
    assert.ok(label.y-6>=L.well.y+L.well.h+8,'label clears the throttle well');
    assert.ok(L.plateSize>=160&&L.plateSize<=300);
    if([874,915].includes(width))assert.equal(L.dial,1,'a phone with a notch keeps the whole instrument');
    assert.ok(L.R+14*L.dial<=L.plateSize/2+.5,'the ring stays on its plate');
    assert.ok(Math.hypot(L.screwOffset,L.screwOffset)-8*L.dial>=L.R+14*L.dial,'the ring covers no screw');
    for(const x of [-1,1])for(const y of [-1,1])for(const point of circlePoints([L.cx+x*L.screwOffset,L.cy+y*L.screwOffset],8))assert.ok(inside(modules[3],point),'screw stays on instrument plate');
  }
});
test('instrument values are accepted only from a gamepad view with strict types',()=>{
  for(const v of [null,{}, {kind:'surface',instruments:{rpm:1,shift:true,stall:true}}, {kind:'gamepad',instruments:{rpm:true,shift:1,stall:'true',charge:{'trigger.right':1}}}])assert.deepEqual(gamepadInstruments(v),{rpm:null,shift:false,stall:false,lcd:null,attitude:null,charge:null});
  for(const rpm of [NaN,Infinity,-.1,1.1,'0.5'])assert.equal(gamepadInstruments({kind:'gamepad',instruments:{rpm}}).rpm,null);
  assert.deepEqual(gamepadInstruments({kind:'gamepad',instruments:{rpm:.7,shift:true,stall:true}}),{rpm:.7,shift:true,stall:true,lcd:null,attitude:null,charge:null});
  assert.deepEqual(gamepadInstruments({kind:'gamepad',instruments:{charge:{'face.south':.4}}}).charge,{'face.south':.4});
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

test('the rim stays clear of the LCD, the floor and both consoles on phones and tablets',()=>{
  for(const [w,h]of [...boundedScreens,[740,360],[932,430],[1024,768],[1366,1024]])for(const insets of [{},{left:59,right:59,bottom:21}])for(const [mode,options]of layouts)if(mode==='wheel'){
    const L=surfaceLayout(w,h,insets,mode,options);
    assert.ok(L.R<=182&&L.R>=112,`${w}x${h}: the wheel stays big enough to read`);
    assert.ok(L.cy-L.R>=L.bezel.y+L.bezel.h+6-1e-6&&L.cy+L.R<=L.bounds.bottom+1e-6);
    // A D-shaped rim that turns is bounded by its full circle.
    for(const pod of L.pods)assert.ok(pod.x>=L.cx?pod.x>=L.cx+L.R+1:pod.x+pod.w<=L.cx-L.R-1,`${w}x${h}: a turning rim never touches a console`);
  }
});

/** What a thumb touches, in the design's units: every key of a mode as a list of [name, shape]. */
function touchShapes(L,mode){
  const circle=(x,y,r)=>({x:x-r,y:y-r,w:2*r,h:2*r,round:[x,y,r]}),dash=dashTargets(L),out=Object.entries(dash);
  for(const end of endTargets(L))out.push([end.id,end]);
  for(const [id,x,y,r]of L.keys)out.push([id,circle(x,y,r)]);
  out.push(['dpad',circle(...L.cross.center,L.cross.r)]);
  if(mode==='wheel')out.push(['brake',L.brake],['gas',L.gas],['wheel',circle(L.cx,L.cy,L.R)]);
  else out.push(['throttle',L.well],['fire',circle(L.fire.x,L.fire.y,L.fire.r)],['instrument',L.plate]);
  return out;
}
test('no key lies on another one, in both Gas layouts and in Flight',()=>{
  const gap=(a,b)=>{
    if(a.round&&b.round)return Math.hypot(a.round[0]-b.round[0],a.round[1]-b.round[1])-a.round[2]-b.round[2];
    if(b.round)[a,b]=[b,a];
    const [x,y,r]=a.round??[a.x+a.w/2,a.y+a.h/2,0];
    if(a.round)return Math.hypot(Math.max(b.x-x,0,x-b.x-b.w),Math.max(b.y-y,0,y-b.y-b.h))-r;
    return Math.max(b.x-a.x-a.w,a.x-b.x-b.w,b.y-a.y-a.h,a.y-b.y-b.h);
  };
  for(const [w,h]of [[568,320],[640,360],...duo,[844,390],[932,430]])for(const insets of [{},{left:59,right:59,bottom:21},...duoInsets])for(const [mode,options]of layouts){
    const L=surfaceLayout(w,h,insets,mode,options),keys=touchShapes(L,mode);
    for(let i=0;i<keys.length;i++)for(let j=i+1;j<keys.length;j++)assert.ok(gap(keys[i][1],keys[j][1])>=-1e-7,`${w}x${h} ${mode} ${options.gasStays}: ${keys[i][0]} and ${keys[j][0]} overlap by ${-gap(keys[i][1],keys[j][1])}`);
    for(const [name,r]of keys)assert.ok(r.x>=-1e-7&&r.y>=-1e-7&&r.x+r.w<=L.W+1e-7&&r.y+r.h<=L.H+1e-7,`${name} is on the screen`);
  }
});
test('dash hit rectangles reach 44px without sharing space',()=>{
  for(const [w,h]of [[667,375],[740,360],[844,390],[932,430],[1024,768],[1366,1024]])for(const mode of ['wheel','flight']){
    const L=surfaceLayout(w,h,{},mode),hits=Object.values(dashTargets(L));
    for(const r of hits)assert.ok(r.w*L.scale>=44-1e-7&&r.h*L.scale>=44-1e-7);
    for(let i=0;i<hits.length;i++)for(const s of hits.slice(i+1)){const r=hits[i];assert.ok(r.x+r.w<=s.x+1e-7||s.x+s.w<=r.x+1e-7);}
  }
});

test('Practice keeps each pedal, fits the glass between equal consoles and clears the dash keys', () => {
  for (const [w,h,dpr] of [[568,320,2],[844,390,3],[874,402,3],[1024,768,2]]) for (const mode of ['wheel','flight']) {
    const base = surfaceLayout(w,h,{left:44,bottom:21},mode,{cockpit:{left:[],right:[]}});
    const keys = (mode === 'wheel' ? [0,1] : [0,1,2]).map(slot => ({slot}));
    const l = practiceSurfaceLayout(base,dpr,keys), [a,b] = l.pods, f = l.bezel;
    assert.equal(a.w,b.w);
    assert.ok(a.w >= 222 && a.w <= 250 && f.x-a.x-a.w >= 7.5 && b.x-f.x-f.w >= 7.5);
    assert.equal(Math.round(l.glass.h*l.scale*dpr),128*l.z);
    assert.ok(mode === 'wheel' ? l.cy-l.R >= f.y+f.h+13 : l.plate.y >= f.y+f.h+7);
    for (const [i,k] of l.big.entries()) {
      const pod = k.slot ? b : a;
      assert.ok(k.x-k.r >= pod.x+9 && k.x+k.r <= pod.x+pod.w-9);
      assert.ok(k.y-k.r >= pod.y+86 && k.y+k.r <= pod.y+pod.h-9);
      for (const other of l.big.slice(i+1)) assert.ok(Math.hypot(k.x-other.x,k.y-other.y) > k.r+other.r);
      const pedal = mode === 'wheel' ? k.slot ? 'gas' : 'brake' : !k.slot && 'lever';
      if (pedal) {
        assert.deepEqual(l[pedal],base[pedal]);
        assert.ok(k.slot ? k.x+k.r < l[pedal].x : k.x-k.r > l[pedal].x+l[pedal].w);
      }
    }
  }
});
