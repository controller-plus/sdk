import {EventEmitter} from 'node:events';
import * as racket from '../examples/games/racket.mjs';
import {feedPose} from '../examples/games/racket-pose.mjs';
import {multiplyQuaternion,rotateVector,createRemoteHand,updateRemoteHand} from '../src/remote.mjs';
import {NEUTRAL} from '../src/controls.mjs';

export const rx = a => [Math.sin(a/2),0,0,Math.cos(a/2)];
export const input = (q,gyro=[0,0,0],accel=[0,0,0]) => ({...NEUTRAL(),motion:{orientation:multiplyQuaternion(rx(Math.PI/2),q),gyro,accel}});
const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),mul=(a,k)=>a.map(v=>v*k);
const inverse=q=>[-q[0],-q[1],-q[2],q[3]];
function kinematics(pose,t) {
  const h=.0001,a=pose(t-h),b=pose(t),c=pose(t+h);
  const acceleration=mul(add(sub(a.p,mul(b.p,2)),c.p),1/(h*h));
  let delta=multiplyQuaternion(inverse(a.q),c.q);if(delta[3]<0)delta=mul(delta,-1);
  const length=Math.hypot(...delta.slice(0,3));
  const gyro=length<1e-12?[0,0,0]:mul(delta.slice(0,3),2*Math.atan2(length,delta[3])/(2*h*length));
  return {...NEUTRAL(),motion:{orientation:b.q,gyro,accel:mul(rotateVector(inverse(b.q),acceleration),1/9.80665)}};
}
/** A rigid forearm rotates about a fixed elbow; sensors follow that physical phone. */
export function physicalSwing({side='forehand',speed=12,hand='right',arrival=1.52,kind='plain',forearmFraction=speed>20?.15:1}={}) {
  const ref=feedPose(side),forearm=sub(ref.estimate.wrist,ref.estimate.elbow);
  const face=kind==='lob'?rx(.4):kind==='angled'?[0,Math.sin(.2),0,Math.cos(.2)]:[0,0,0,1];
  const base=multiplyQuaternion(ref.estimate.orientation,face),duration=3.75/speed;
  const pose=t=>{
    const x=Math.max(0,Math.min(1,(t-arrival+duration/2)/duration)),smooth=x*x*x*(10+x*(-15+6*x)),angle=1-2*smooth;
    const q=multiplyQuaternion(rx(angle),base);
    return {q,p:add(add(ref.estimate.elbow,rotateVector(rx(angle*forearmFraction),forearm)),rotateVector(q,[0,.08,0]))};
  };
  return t=>{
    const sample=kinematics(pose,t);
    if(hand==='left') {
      const m=sample.motion,q=m.orientation;
      m.orientation=[q[0],-q[1],-q[2],q[3]];m.accel=[-m.accel[0],m.accel[1],m.accel[2]];m.gyro=[m.gyro[0],-m.gyro[1],-m.gyro[2]];
    }
    return sample;
  };
}
/** An exact arm-model path, useful when testing orientation without extra translation. */
export const modelSample=(orientation,t)=>kinematics(time=>{
  const q=orientation(time),p=updateRemoteHand(createRemoteHand(),{time:0,input:{motion:{orientation:q,gyro:[0,0,0],accel:[0,0,0]}}}).phone;
  return {q,p};
},t);
export function browserAngles([x,y,z,w]) {
  let beta=Math.asin(Math.max(-1,Math.min(1,2*(y*z+w*x))))*180/Math.PI;
  let alpha=Math.atan2(-2*(x*y-w*z),1-2*(x*x+z*z))*180/Math.PI;
  let gamma=Math.atan2(-2*(x*z-w*y),1-2*(x*x+y*y))*180/Math.PI;
  if(Math.abs(gamma)>90+1e-7){beta=beta>=0?180-beta:-180-beta;alpha+=180;gamma+=gamma>0?-180:180;}
  return {alpha:(alpha%360+360)%360,beta,gamma:Math.max(-90,Math.min(90,gamma))};
}
export class Host extends EventEmitter {
  players=new Map([['p',{id:'p',name:'Player',connected:true,input:NEUTRAL()}]]);
  on(...args){super.on(...args);return()=>this.off(...args);}
  view(){}state(){}stopFeedback(){}feedback(){}rumble(){}
}
export function naturalSwing({side='forehand',hz=100,speed=12,hand='right',kind='plain',capture=false}={}) {
  const host=new Host(),game=racket.create([{id:'p',name:'Player'}],117,{hand}),binding=racket.connect(host,game,{autoStart:false});
  game.public.ready=true;game.public.nextFeed=99;game.public.nextSide=side;
  const path=physicalSwing({side,speed,hand,kind}),frames=[];
  function emit(t,feed=false){const p=path(t);p.buttons[1]=feed?1:0;host.emit('input',{playerId:'p',input:p,time:1000+t*1000});binding.tick(1/hz);if(capture)frames.push(structuredClone(game.public));}
  emit(0,true);
  const initial=structuredClone(game.public);
  for(let i=1;i<hz*2;i++) {
    const t=i/hz;
    emit(t);
    if(game.public.lastHit)break;
  }
  binding.close();return {game,initial,frames};
}
