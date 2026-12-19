import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {typeScriptCompiler} from './typecheck-helper.mjs';
import {createRemoteHand, updateRemoteHand, centerRemoteHand, multiplyQuaternion, rotateVector} from '../src/remote.mjs';

export const rx = a => [Math.sin(a/2),0,0,Math.cos(a/2)];
export const rz = a => [0,0,Math.sin(a/2),Math.cos(a/2)];
const up = rx(Math.PI/2), norm = v => Math.hypot(...v), sub = (a,b) => a.map((v,i)=>v-b[i]);
const near = (a,b,tolerance=1e-9) => assert.ok(norm(sub(a,b))<tolerance, `${a} vs ${b}`);
export const sample = (time, orientation=up, worldAcceleration=[0,0,0], gyro=[0,0,0]) => ({time,input:{motion:{orientation,gyro,
  accel:rotateVector(orientation.map((v,i)=>i<3?-v:v),worldAcceleration.map(v=>v/9.80665))}}});

test('the Remote subpath types cover JSON state, host inputs, metres, hand and CENTER', t => {
  const compiler=typeScriptCompiler(t);
  if(!compiler)return;
  const result=spawnSync(process.execPath,[compiler,'-p',fileURLToPath(new URL('./remote-hand-tsconfig.json',import.meta.url))],{encoding:'utf8'});
  assert.equal(result.status,0,result.stdout+result.stderr);
});

test('adult arm proportions, upright handle, backhand across the chest, extension, down and exact left mirror', () => {
  const poses=[up,multiplyQuaternion(up,rz(Math.PI/2)),[0,0,0,1],rx(-Math.PI/2)];
  const right=poses.map(q=>updateRemoteHand(createRemoteHand(),sample(0,q)));
  assert.ok(right[0].phone[0]>.19 && right[0].phone[1]>.3);
  assert.ok(right[1].phone[0]<-.2,'backhand crosses the body');
  assert.ok(right[2].phone[1]>.63,'pointing forward extends the arm');
  assert.ok(right[3].phone[2]<-.5,'down lowers the hand');
  for(let i=0;i<poses.length;i++) {
    const q=poses[i], mirror=[q[0],-q[1],-q[2],q[3]];
    const left=updateRemoteHand(createRemoteHand({hand:'left'}),sample(0,mirror));
    for(const key of ['shoulder','elbow','wrist','phone'])near(left[key],[-right[i][key][0],right[i][key][1],right[i][key][2]]);
    near([norm(sub(right[i].elbow,right[i].shoulder)),norm(sub(right[i].wrist,right[i].elbow)),norm(sub(right[i].phone,right[i].wrist))],[.30,.27,.08]);
    near(updateRemoteHand(createRemoteHand({scale:1.4}),sample(0,q)).phone,right[i].phone.map(v=>v*1.4));
  }
});

test('joint limits keep each segment in front of the chest and the elbow on its natural bend side', () => {
  for(let pitch=-Math.PI;pitch<Math.PI;pitch+=.21)for(let yaw=-Math.PI;yaw<Math.PI;yaw+=.23){
    const s=updateRemoteHand(createRemoteHand(),sample(0,multiplyQuaternion(rz(yaw),rx(pitch))));
    const a=sub(s.elbow,s.shoulder),b=sub(s.wrist,s.elbow);
    assert.ok(norm(sub(s.wrist,s.shoulder))<.57);
    assert.ok(norm(sub(s.wrist,s.shoulder))>=.16-1e-9);
    assert.ok(a[0]*b[1]-a[1]*b[0] < .1,'no reversed lateral elbow');
    for(const [start,end] of [[s.shoulder,s.elbow],[s.elbow,s.wrist],[s.wrist,s.phone]])for(let t=0;t<=1;t+=.1){
      const p=start.map((v,i)=>v+(end[i]-v)*t);
      assert.ok(Math.abs(p[0])>=.16 || p[1]>=.07,'arm clears the chest');
    }
  }
});

export function push(intervals=[10]) {
  let s=createRemoteHand(),t=0,i=0;
  const initial=s.phone;
  s=updateRemoteHand(s,sample(0));
  // Raised-cosine velocity integrates to exactly 0.3 m and starts/ends at rest.
  while(t<400){t=Math.min(400,t+intervals[i++%intervals.length]);s=updateRemoteHand(s,sample(t,up,[0,.3*2*Math.PI/.4**2*Math.sin(2*Math.PI*t/400),0]));}
  return {state:s,forward:s.phone[1]-initial[1]};
}
test('a 0.3 m translation over 0.4 s without rotation moves at least 0.2 m', () => {
  for(const intervals of [[1000/60],[10]]) {
    const {state,forward}=push(intervals);assert.ok(forward>=.2,`forward ${forward}`);
    assert.ok(norm(state.velocity)>.1);assert.equal(state.still,false);
    assert.deepEqual(state.orientation,up);
  }
});

test('an arm-only sweep adds under 1 cm and reports true speed within 5% at 60 and 100 Hz', () => {
  const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*x*(10+x*(-15+6*x));};
  const h=.0001;
  for(const hz of [60,100])for(const duration of [.3,.6,1]) {
    const pose=t=>{
      const q=multiplyQuaternion(rx(Math.PI/2-.8+.6*smooth((t-.5)/duration)),rz(-.35));
      return {q,p:updateRemoteHand(createRemoteHand(),sample(0,q)).phone};
    };
    let state=createRemoteHand(),error=0,midError=null;
    for(let i=0;i<hz*(1.7+duration);i++) {
      const t=i/hz,a=pose(t-h),b=pose(t),c=pose(t+h);
      const acceleration=b.p.map((v,j)=>(a.p[j]-2*v+c.p[j])/(h*h));
      const delta=multiplyQuaternion(a.q.map((v,j)=>j<3?-v:v),c.q),length=norm(delta.slice(0,3));
      const gyro=length<1e-12?[0,0,0]:delta.slice(0,3).map(v=>v*2*Math.atan2(length,delta[3])/(2*h*length));
      state=updateRemoteHand(state,sample(1000+t*1000,b.q,acceleration,gyro));
      error=Math.max(error,norm(sub(state.phone,b.p)));
      const truth=c.p.map((v,j)=>(v-a.p[j])/(2*h));
      if(norm(truth)>.5)assert.ok(Math.abs(norm(state.velocity)/norm(truth)-1)<.05,`${hz} Hz / ${duration}s speed: ${norm(state.velocity)} vs ${norm(truth)}`);
      if(Math.abs(t-(.5+duration/2))<.5/hz)midError=norm(sub(state.velocity,truth))/norm(truth);
    }
    assert.ok(error<.01,`${hz} Hz / ${duration}s false displacement ${error}`);
    assert.ok(midError<.05,`${hz} Hz / ${duration}s midpoint velocity error ${midError}`);
  }
});

test('sparse orientation, gyro and accel arrays reset the window without poisoning JSON state', () => {
  const active=push().state;
  for(const [key,length] of [['orientation',4],['gyro',3],['accel',3]])for(let missing=-1;missing<length;missing++) {
    const event=sample(410),bad=missing<0?new Array(length):[...event.input.motion[key]];
    if(missing>=0)delete bad[missing];
    event.input.motion[key]=bad;
    const state=updateRemoteHand(active,event);
    near(state.deviation,[0,0,0]);near(state.velocity,[0,0,0]);
    const numbers=value=>typeof value==='number'?[value]:value&&typeof value==='object'?Object.values(value).flatMap(numbers):[];
    assert.ok(numbers(state).every(Number.isFinite),`${key} hole ${missing}`);
    assert.deepEqual(JSON.parse(JSON.stringify(state)),state);
  }
});

test('0.05 g bias is quiet below 2 cm; three seconds in motion stays below 0.35 m and settles within a second', () => {
  let quiet=createRemoteHand(),moving=createRemoteHand(),strong=createRemoteHand(),maximum=0,strongMaximum=0;
  for(let t=0;t<=3000;t+=10){
    quiet=updateRemoteHand(quiet,sample(t,up,[.05*9.80665,0,0]));
    moving=updateRemoteHand(moving,sample(t,up,[.05*9.80665,0,0],[0,0,.5]));
    strong=updateRemoteHand(strong,sample(t,up,[.5*9.80665,0,0],[0,0,.5]));
    strongMaximum=Math.max(strongMaximum,norm(strong.deviation));assert.ok(norm(strong.deviation)<=.35+1e-9);
    assert.ok(norm(quiet.deviation)<.02);maximum=Math.max(maximum,norm(moving.deviation));
    assert.ok(norm(moving.deviation)<=.35+1e-9);
  }
  assert.equal(quiet.still,true);near(quiet.driftVelocity,[0,0,0]);assert.ok(maximum>.1);
  assert.ok(strongMaximum>.349,'exercise the actual deviation cap');
  near(quiet.velocity,[0,0,0]);
  for(let t=3010;t<=4000;t+=10)moving=updateRemoteHand(moving,sample(t));
  assert.equal(moving.still,true);assert.ok(norm(moving.deviation)<.001);
  near(moving.driftVelocity,[0,0,0]);
});

test('gaps, duplicate and backwards times, missing accel or gyro and CENTER restart integration', () => {
  const active=push().state;
  for(const next of [sample(651),sample(400),sample(399),{time:410,input:{motion:{orientation:up,gyro:[0,0,0]}}},{time:410,input:{motion:{orientation:up,accel:[0,0,0]}}}]){
    const reset=updateRemoteHand(active,next);near(reset.deviation,[0,0,0]);near(reset.velocity,[0,0,0]);near(reset.driftVelocity,[0,0,0]);
    const resumed=updateRemoteHand(reset,sample(next.time+10));assert.ok(norm(resumed.deviation)<.001);
  }
  const centered=centerRemoteHand(active);near(centered.deviation,[0,0,0]);assert.equal(centered.time,null);
  near(updateRemoteHand(centered,sample(5000)).velocity,[0,0,0]);
});

test('irregular 30–120 Hz agrees with 100 Hz within 2.5 cm, pure updates and JSON replay are exact', () => {
  near(push([1000/30,1000/120,1000/60,1000/90]).state.phone,push().state.phone,.025);
  let a=createRemoteHand(),b=JSON.parse(JSON.stringify(a));
  for(let t=0;t<1200;t+=10){const event=sample(t,multiplyQuaternion(up,rz(Math.sin(t/300)*.8)),[Math.sin(t/150),0,0],[.4,0,0]);
    const previous=a,old=JSON.stringify(a),raw=JSON.stringify(event);a=updateRemoteHand(a,event);b=updateRemoteHand(JSON.parse(JSON.stringify(b)),event);
    assert.equal(JSON.stringify(a),JSON.stringify(b));assert.equal(JSON.stringify(previous),old);assert.equal(JSON.stringify(event),raw);assert.notEqual(JSON.stringify(a),old);
  }
  assert.throws(()=>createRemoteHand({hand:'other'}));assert.throws(()=>createRemoteHand({scale:0}));
  assert.throws(()=>updateRemoteHand(a,sample(NaN)));
});

test('a stroke towards the chest cannot pull the phone or arm through the body', () => {
  for(let a=-3;a<3;a+=.4)for(let b=-3;b<3;b+=.4)for(const deviation of [[.35,0,0],[-.35,0,0],[0,.35,0],[0,-.35,0],[0,0,.35],[0,0,-.35]]){
    const frame=sample(0,multiplyQuaternion(rz(a),rx(b)),[0,0,0],[1,0,0]);
    let state=updateRemoteHand(createRemoteHand(),frame);
    state=updateRemoteHand({...state,deviation},{...frame,time:10});
    assert.ok(norm(state.deviation)<=.35+1e-8);
    assert.ok(norm(sub(state.wrist,state.shoulder))>=.16-1e-9,'elbow cannot overfold');
    near([norm(sub(state.elbow,state.shoulder)),norm(sub(state.wrist,state.elbow)),norm(sub(state.phone,state.wrist))],[.30,.27,.08]);
    for(const [start,end] of [[state.shoulder,state.elbow],[state.elbow,state.wrist],[state.wrist,state.phone]])for(let t=0;t<=1;t+=.1){
      const p=start.map((v,i)=>v+(end[i]-v)*t);
      assert.ok(Math.abs(p[0])>=.16 || p[1]>=.07,'measured stroke clears chest');
    }
  }
});
