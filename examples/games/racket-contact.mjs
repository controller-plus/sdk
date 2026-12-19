import {multiplyQuaternion, rotateVector} from '../../src/remote.mjs';
import {HEAD_HEIGHT, HEAD_LEVER, SCENE_SCALE} from './racket-pose.mjs';

// A little more than the visible .51 x .66 m hoop, including the ball's radius.
const WIDTH = .66, HEIGHT = .81;
export const POSE_DELAY = .025;
const dot = (a,b) => a.reduce((n,v,i)=>n+v*b[i],0);
const conjugate = ([x,y,z,w]) => [-x,-y,-z,w];
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

function between(a,b,t) {
  let q=b.q, cosine=dot(a.q,q);
  if(cosine<0){q=q.map(v=>-v);cosine=-cosine;}
  const angle=Math.acos(Math.min(1,cosine)), sine=Math.sin(angle);
  const mix=sine<1e-6 ? a.q.map((v,i)=>v+(q[i]-v)*t) : a.q.map((v,i)=>(v*Math.sin((1-t)*angle)+q[i]*Math.sin(t*angle))/sine);
  const norm=Math.hypot(...mix);
  const delta=multiplyQuaternion(q,conjugate(a.q)), length=Math.hypot(...delta.slice(0,3));
  const rate=Math.min(40,2*Math.atan2(length,Math.max(0,delta[3]))/Math.max(.001,b.t-a.t));
  const lerp = key => a[key] && b[key] ? a[key].map((v,i)=>v+(b[key][i]-v)*t) : undefined;
  return {q:mix.map(v=>v/norm),omega:length<1e-8?[0,0,0]:delta.slice(0,3).map(v=>v/length*rate),
    hand:lerp('hand'), elbow:lerp('elbow'), velocity:lerp('velocity'),
    sceneVelocity:a.hand && b.hand ? sub(b.hand,a.hand).map(v=>v/(b.t-a.t)) : [0,0,0]};
}
export function poseAt(samples,time) {
  if(!samples.length)return null;
  for(let i=1;i<samples.length;i++) {
    if(time<=samples[i].t && time>=samples[i-1].t) return between(samples[i-1],samples[i],(time-samples[i-1].t)/(samples[i].t-samples[i-1].t));
  }
  // Just past the newest sample (host timers and phone clocks never tick in step), hold the
  // newest pose but keep the motion the last two samples measured; never turn a moving
  // racket into a still one. Older gaps and times before the history have no motion.
  const last=samples.at(-1);
  if(time>last.t && time-last.t<=.05 && samples.length>1) {
    const moving=between(samples.at(-2),last,1);
    return {...last,omega:moving.omega,velocity:moving.velocity??last.velocity,sceneVelocity:moving.sceneVelocity};
  }
  const sample=time<samples[0].t?samples[0]:last;
  return {...sample,omega:[0,0,0],velocity:[0,0,0],sceneVelocity:[0,0,0]};
}

/** Continuous ball/face contact, subdivided to at most 2 ms; q is slerped in sample time. */
export function sweptContact(ball,start,dt,samples,wrist) {
  const probe = elapsed => {
    const pose=poseAt(samples,start+elapsed-POSE_DELAY);
    if(!pose)return null;
    const offset=rotateVector(pose.q,[0,HEAD_HEIGHT,0]),head=offset.map((v,i)=>v+(pose.hand || wrist)[i]);
    const normal=rotateVector(pose.q,[0,0,1]),side=rotateVector(pose.q,[1,0,0]),up=rotateVector(pose.q,[0,1,0]);
    const point=[ball.x+ball.vx*elapsed,ball.y+ball.vy*elapsed-2.75*elapsed**2,ball.z+ball.vz*elapsed];
    const relative=sub(point,head),velocity=[ball.vx,ball.vy-5.5*elapsed,ball.vz];
    const sceneHeadVelocity=cross(pose.omega,offset).map((v,i)=>v+pose.sceneVelocity[i]);
    const headVelocity=cross(pose.omega,rotateVector(pose.q,[0,HEAD_LEVER,0])).map((v,i)=>v+(pose.velocity?.[i] || 0));
    const normalSpeed=dot(sub(velocity,sceneHeadVelocity),normal);
    return {elapsed,point,head,normal,headVelocity,velocity:velocity.map(v=>v/SCENE_SCALE),normalSpeed,distance:dot(relative,normal),outline:(dot(relative,side)/WIDTH)**2+(dot(relative,up)/HEIGHT)**2};
  };
  let previous=probe(0);
  if(!previous)return null;
  const count=Math.ceil(dt/.002);
  for(let i=0;i<=count;i++) {
    const current=probe(dt*i/count);
    if(i && previous.distance*current.distance<0) {
      const fraction=previous.distance/(previous.distance-current.distance);
      const contact=probe(previous.elapsed+(current.elapsed-previous.elapsed)*fraction);
      if(contact.outline<=1)return contact;
    }
    // Ball thickness plus 18 ms of approach time tolerates small network/timing errors.
    // A receding ball and an off-head sweep still miss; a gesture never grants a hit.
    const allowance=.14+Math.min(.2,Math.abs(current.normalSpeed)*.018);
    if(current.outline<=1 && Math.abs(current.distance)<=allowance && current.distance*current.normalSpeed<=0 && Math.abs(current.normalSpeed)>.15)return current;
    previous=current;
  }
  return null;
}

export function reflectedShot(contact) {
  const {normal,headVelocity,velocity}=contact,relative=sub(velocity,headVelocity);
  const impact=Math.abs(dot(relative,normal));
  // Reflect in the moving head's frame, then return to the court's frame.
  let outgoing=relative.map((v,i)=>v-1.75*dot(relative,normal)*normal[i]+headVelocity[i]);
  const speed=Math.hypot(...outgoing);
  if(speed>42)outgoing=outgoing.map(v=>v*42/speed);
  const total=Math.hypot(...outgoing),headSpeed=Math.hypot(...headVelocity);
  let shot=dot(velocity,normal)>0?'Forehand':'Backhand';
  if(headSpeed<1.2)shot='Block';
  else if(outgoing[1]>total*.42)shot='Lob';
  else if(Math.abs(outgoing[0])>total*.3)shot='Cross-court';
  else if(outgoing[1]<-total*.15)shot='Low drive';
  return {velocity:outgoing.map(v=>v*SCENE_SCALE),speed:Math.hypot(...outgoing)*3.6,shot,power:Math.max(0,Math.min(1,(impact-2)/16)),headVelocity,normal};
}
