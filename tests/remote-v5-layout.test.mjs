import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceRemoteLayout } from "../web/practice-layout.mjs";
import {remoteBacking,remoteLayout,remoteOutline,remoteSmallKeys} from '../web/remote-layout.mjs';

// Points along the body's outline, from its SVG path data (M H V L Q C).
function outlinePoints(width,height){
  const points=[];let at=[0,0];
  const curve=to=>{for(let n=1;n<=40;n++){let q=[at,...to];while(q.length>1)q=q.slice(1).map((p,i)=>[0,1].map(k=>q[i][k]+(p[k]-q[i][k])*n/40));points.push(q[0]);}at=to.at(-1);};
  for(const [,command,data] of remoteOutline(width,height).matchAll(/([MHVLQC])([^MHVLQCZ]*)/g)){
    const n=data.trim().split(/\s+/).map(Number);
    if(command==='M')at=n;else if(command==='H')curve([[n[0],at[1]]]);else if(command==='V')curve([[at[0],n[0]]]);
    else curve(Array.from({length:n.length/2},(_,i)=>[n[2*i],n[2*i+1]]));
  }
  return points;
}
// How far a point lies outside a box with round corners (less than zero: inside it).
function outside([x,y],box,radius){
  const dx=Math.abs(x-box.x-box.width/2)-box.width/2+radius,dy=Math.abs(y-box.y-box.height/2)-box.height/2+radius;
  return Math.hypot(Math.max(dx,0),Math.max(dy,0))+Math.min(Math.max(dx,dy),0)-radius;
}

test('Swing is the largest key at the resting thumb, mirrored with the holding hand',()=>{
  for(const [width,height]of [[350,820],[796,366],[280,544],[280,536],[497,287],[884,406]])for(const hand of ['right','left'])for(const stick of [false,true])for(const buttons of [1,2]){
    const L=remoteLayout(width,height,{hand,stick,buttons}),{a,b}=L.controls;
    if(b){
      // Without a stick the first key is a trigger: 150 units against the second key's 80, and
      // its deck reaches the edge of the hand that holds the phone.
      assert.ok(Math.abs(a.size/b.size-(stick?124:150)/80)<1e-6,`${width}x${height}: ${stick?124:150}-unit primary against 80-unit secondary`);
      if(!stick&&!L.landscape)assert.ok(Math.abs(hand==='right'?width-26-(L.deck.x+L.deck.width):L.deck.x-26)<1e-6,'the trigger deck sits against the side of the hand');
      assert.ok((a.x-b.x)*(hand==='right'?1:-1)>0,'primary toward the holding hand');
      // Upright the primary key is the lower one. A trigger on a phone held sideways (like a gun,
      // on its long edge) is the upper one, at the top and against the hand's end: the thumb
      // comes over the top edge there.
      if(!stick&&L.landscape){
        assert.ok(a.y<b.y,'a sideways trigger is the upper key');
        assert.ok(L.deck.y<=12+1e-6,`${width}x${height}: the trigger deck sits at the top (${L.deck.y})`);
        assert.ok(a.y-a.size/2<=height*.2,`${width}x${height}: the trigger starts within a fifth of the height from the top`);
      } else assert.ok(a.y>=b.y,'primary at the lower thumb position');
    }
    const controls=Object.values(L.controls);
    for(let i=0;i<controls.length;i++)for(const other of controls.slice(i+1)){
      const c=controls[i];assert.ok(Math.hypot(c.x-other.x,c.y-other.y)>=c.size/2+c.rim+other.size/2+other.rim+4*L.scale,'collars stay apart');
    }
    if(!L.landscape&&stick)assert.ok(L.controls.stick.y<Math.min(a.y,b?.y ?? a.y),'stick above the face keys');
    for(const c of Object.values(L.controls)){
      assert.ok(c.size>=44-1e-6,'44-unit minimum');
      const d=L.deck,r=d.radius,outer=c.size/2+c.rim+16;
      for(let n=0;n<120;n++){
        const x=c.x+Math.cos(n*Math.PI/60)*outer,y=c.y+Math.sin(n*Math.PI/60)*outer;
        const dx=Math.max(d.x+r-x,0,x-d.x-d.width+r),dy=Math.max(d.y+r-y,0,y-d.y-d.height+r);
        assert.ok(x>=d.x&&x<=d.x+d.width&&y>=d.y&&y<=d.y+d.height&&dx*dx+dy*dy<=r*r+1e-6,'16-unit rounded deck clearance');
      }
    }
  }
});

test('an upright thumb pad leans toward the holding hand, or sits in the middle where it is wider',()=>{
  for(let width=280;width<=1024;width+=2)for(const height of [480,568,700,844,932,1024,1366])for(const hand of ['right','left'])for(const [buttons,stick]of [[1,false],[1,true],[2,true]]){
    const {deck,landscape}=remoteLayout(width,height,{hand,buttons,stick});if(landscape)continue;
    const left=deck.x,right=width-deck.x-deck.width,label=`${width}x${height} ${hand} ${buttons} ${stick}`;
    assert.ok(Math.min(left,right)>=26-1e-6,`${label}: ${Math.min(left,right)}`);
    assert.ok((hand==='right'?left-right:right-left)>=-1e-6,`${label}: toward the hand`);
  }
});

test('the thumb pad and both screens stay clear of the bright rim of the body, upright and sideways',()=>{
  // The rim is 5 pixels wide, half of it inside the outline. With two keys the pad once covered it.
  let least=Infinity;
  for(const [across,along]of [[320,568],[360,640],[375,553],[375,667],[360,780],[375,812],[390,844],[393,852],[412,915],[430,932],[440,956],[600,960],[820,1180]])
    for(const [width,height]of [[Math.min(520,across-40),along-24],[Math.min(520,across-40),along-124],[Math.min(1120,along-48),across-24]]){
      if(height<280||height>width&&height<500)continue;const points=outlinePoints(width,height);
      for(const hand of ['right','left'])for(const buttons of [1,2])for(const [stick,stickHand]of [[false,'same'],[true,'same'],[true,'other']]){
        const {deck,header,aim}=remoteLayout(width,height,{hand,buttons,stick,stickHand});
        for(const [name,box,radius]of [['pad',deck,deck.radius],['status screen',header,14],['motion screen',aim,14]]){
          const room=Math.min(...points.map(p=>outside(p,box,radius)));least=Math.min(least,room);
          assert.ok(room>=5,`${width}x${height} ${hand}, ${buttons} keys${stick?`, stick (${stickHand})`:''}: the ${name} has ${room.toFixed(1)} pixels to the edge of the body`);
        }
      }
    }
  console.log(`least room to the edge of the body: ${least.toFixed(1)} pixels`);
});

test('a finish leaves the body plain only under each part, in that part\'s own shape',()=>{
  // One rectangle for everything showed as dark corners behind the round thumb pad and keys.
  for(const [width,height]of [[350,820],[335,529],[796,366],[884,406]])for(const hand of ['right','left'])for(const stickHand of ['same','other']){
    const l=remoteLayout(width,height,{hand,buttons:2,stick:true,stickHand}),plain=remoteBacking(l,width,height,hand),label=`${width}x${height} ${hand} ${stickHand}`;
    const parts=[{...l.header,radius:14},{...l.aim,radius:14},l.deck,...Object.values(remoteSmallKeys(l,hand)).map(k=>({...k,radius:k.height/2}))],name=plain.at(-1);
    assert.deepEqual(plain.slice(0,-1),parts,label);
    assert.ok(name.y>l.deck.y+l.deck.height&&name.y+name.height<=height-3,`${label}: the plate under CONTROLLER+ is below the pad and inside the body`);
    const points=outlinePoints(width,height),inside=Math.min(...points.map(p=>outside(p,name,name.radius)));assert.ok(inside>=4,`${label}: ${inside}`);
  }
});

test('a stick for the other thumb sits in the top corner of the far end of a phone held sideways, with room round it',()=>{
  // Kaan, 13 November 2026: the stick goes in the corner, as large as a controller's, the screens
  // and keys moved over to make room; usability before looks.
  for(const [width,height]of [[796,366],[884,406],[619,351]])for(const hand of ['right','left'])for(const buttons of [1,2]){
    const keys=remoteLayout(width,height,{hand,buttons,stick:false}),L=remoteLayout(width,height,{hand,buttons,stick:true,stickHand:'other'}),{a,b,stick}=L.controls,tag=`${width}x${height} ${hand} ${buttons}`;
    assert.ok(L.pad,tag+': the stick sits apart, in its corner');
    // The keys are laid out as without a stick (the trigger at the top by the hand), at the same size where there is room.
    assert.ok(L.scale<=keys.scale+1e-9&&(width<800||Math.abs(L.scale-keys.scale)<1e-9),tag);
    assert.ok(Math.abs(a.size/keys.controls.a.size-L.scale/keys.scale)<1e-9,tag);
    // The stick: the very corner of the far end from the keys, 100 pixels or more across.
    const r=stick.size/2,near=hand==='right'?stick.x-r:width-stick.x-r;
    assert.ok((stick.x<a.x)===(hand==='right'),tag+': the stick is at the other end from the keys');
    assert.ok(near<=30&&stick.y-r<=26&&stick.size>=100,tag+`: in the corner (${near}, ${stick.y-r}, ${stick.size})`);
    // Nothing comes within 40 pixels of its well; the screens and keys keep apart from each other.
    const well={x:stick.x-r-40,y:stick.y-r-40,width:stick.size+80,height:stick.size+80},apart=(p,q)=>p.x+p.width<=q.x+1e-6||q.x+q.width<=p.x+1e-6||p.y+p.height<=q.y+1e-6||q.y+q.height<=p.y+1e-6;
    for(const box of [L.header,L.keys,L.aim,L.deck])assert.ok(apart(well,box),tag+': 40 pixels clear of the stick');
    assert.ok(apart(L.pad,L.header)&&apart(L.pad,L.aim)&&apart(L.pad,L.deck)&&apart(L.header,L.deck)&&apart(L.aim,L.deck),tag+': nothing overlaps');
    for(const box of [L.header,L.aim,L.deck])assert.ok(box.x>=21.99&&box.x+box.width<=width-21.99&&box.y>=9.99&&box.y+box.height<=height-9.99,tag+': inside the body');
    assert.ok(L.header.width>=200-1e-6&&L.keys.width>=200-1e-6&&(L.keys.width-18)/4>=44,tag+': the status rail keeps its four keys');
    for(const c of [a,b].filter(Boolean))assert.ok(c.size>=44,tag);
  }
  // Too short for it sideways (568 by 320 with two keys), or too narrow upright: the stick stays on the keys' deck.
  for(const [width,height,buttons]of [[520,296,2],[250,600,2]]){
    const L=remoteLayout(width,height,{buttons,stick:true,stickHand:'other'});
    assert.equal(L.pad,undefined);assert.deepEqual(L,remoteLayout(width,height,{buttons,stick:true}));
  }
});

test('held upright, the stick for the other thumb is in the top corner too, as large, with the small keys beside it',()=>{
  // Kaan, 13 November 2026, with an arrow from the deck's stick to the top left corner: "is it too
  // hard to make this change you bastard ... and a regular size joystick".
  for(const [width,height]of [[353,792],[365,800],[335,627],[390,820]])for(const hand of ['right','left'])for(const buttons of [1,2]){
    const below=remoteLayout(width,height,{hand,buttons,stick:false}),L=remoteLayout(width,height,{hand,buttons,stick:true,stickHand:'other'}),{a,b,stick}=L.controls,tag=`${width}x${height} ${hand} ${buttons}`;
    assert.equal(L.landscape,false);assert.ok(L.pad,tag+': the stick sits apart');
    const r=stick.size/2,near=hand==='right'?stick.x-r:width-stick.x-r;
    assert.ok(near<=30&&stick.y-r<=26,tag+`: in the top ${hand==='right'?'left':'right'} corner (${near}, ${stick.y-r})`);
    assert.ok(stick.size>=Math.min(150,width*.38),tag+`: a controller's stick (${stick.size})`);
    // The four small keys stand two by two beside it, 40 pixels clear of its well, each 52 or more wide.
    assert.equal(L.keys.columns,2);assert.ok((L.keys.width-8)/2>=52-1e-9&&L.keys.height===96,tag);
    const well={x:stick.x-r-40,y:stick.y-r-40,width:stick.size+80,height:stick.size+80},apart=(p,q)=>p.x+p.width<=q.x+1e-6||q.x+q.width<=p.x+1e-6||p.y+p.height<=q.y+1e-6||q.y+q.height<=p.y+1e-6;
    for(const box of [L.header,L.keys,L.aim,L.deck])assert.ok(apart(well,box),tag+': 40 pixels clear of the stick');
    // The status screen keeps its whole width under them; the aim glass and the keys' deck follow, inside the body.
    assert.ok(L.header.y>=stick.y+r+8&&Math.abs(L.header.width-below.header.width)<1e-9,tag+': the status screen keeps its width');
    assert.ok(L.aim.y>=L.header.y+L.header.height&&L.deck.y>=L.aim.y+L.aim.height&&L.deck.y+L.deck.height<=height-10,tag+': screens, then the keys, all inside');
    assert.ok(L.aim.height>=128,tag+': a useful aim glass');
    // FIRE (and CALIBRATE) as without the stick: low by the hand.
    assert.ok((a.x>width/2)===(hand==='right')&&a.size>=44,tag+': FIRE by the hand');
    for(const c of [a,b].filter(Boolean))assert.ok(c.size>=44,tag);
  }
});


test('Practice glass clears the three keys and both mirrored decks keep a 100px trigger', () => {
  for (const [w,h,dpr] of [[280,544,2],[350,820,3],[464,290,2],[520,296,2],[826,378,3]]) {
    const right = practiceRemoteLayout(w,h,'right',dpr), left = practiceRemoteLayout(w,h,'left',dpr);
    assert.ok(Math.abs(right.controls.a.x + left.controls.a.x - w) < .01);
    for (const l of [right,left]) {
      assert.equal(Math.round(l.glass.w*dpr),l.z*160);
      assert.equal(Math.round(l.glass.h*dpr),l.z*144);
      assert.equal(l.keys.y,l.bezel.y+l.bezel.h+8);
      assert.deepEqual(Object.keys(remoteSmallKeys(l)),['center','close','menu']);
      assert.ok(l.controls.a.size >= 99.99 && l.deck.y+l.deck.height < h);
      assert.ok(l.landscape ? l.deck.x+l.deck.width < l.keys.x || l.keys.x+l.keys.width < l.deck.x : l.keys.y+l.keys.height < l.deck.y);
    }
  }
});
