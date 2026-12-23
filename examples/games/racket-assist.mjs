// Wall rally. The racket's angle chooses a spot on the practice wall, the game helps the shot
// land there, the wall sends the ball back to the player, and a swing only adds power.
import {rotateVector} from '../../src/remote.mjs';
import {SCENE_SCALE,HEAD_LEVER,headPosition} from './racket-pose.mjs';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const DEG=Math.PI/180;
export const ASSIST={reach:.9,fade:.45,plane:3.2,early:.25,late:.2,keyEarly:.65,keyLate:.2};
/**
 * Side rule for a motion racket, in metres across the court (x only), measured from the
 * player's own racket head (before any help) to where the ball arrives. Up to `full` the
 * game closes the gap; between `full` and `miss` the help fades; past `miss` there is no
 * contact at all, so a racket held on the forehand side cannot meet a backhand ball.
 * Forehand and backhand feeds arrive about 0.86 m apart, so the wrong side is always past `miss`.
 */
export const SIDE={full:.4,miss:.6};
/** Across-court gap in metres between the player's own racket head and the ball. */
export function sideGap(point,head){return Math.abs(point[0]-head.x)/SCENE_SCALE;}
export const GRAVITY=5.5,FLOOR=.1,BOUNCE=.64;
/** The practice wall's face, the net, and the three painted targets. Scene units. */
export const COURT={wall:-13.38,wallHalf:7.5,wallTop:4,net:-2.6,netTop:1.05,
  targets:[[-3.8,2.1],[0,2.1],[3.8,2.1]],ring:.62};
/** How far the face may turn before a shot is a fault. Inside these, every shot reaches the wall. */
export const AIM={side:20*DEG,rise:22*DEG,wide:60*DEG,net:-38*DEG,long:48*DEG};

/** One physics step, shared by the game and by every prediction so they cannot disagree. */
export function fly(b,dt) {
  b.x+=b.vx*dt;b.z+=b.vz*dt;b.y+=b.vy*dt-GRAVITY/2*dt*dt;b.vy-=GRAVITY*dt;
  if(b.y<FLOOR){b.y=FLOOR;b.vy=Math.abs(b.vy)*BOUNCE;b.bounces=(b.bounces||0)+1;}
}
/** Where and when an incoming ball reaches the player's plane, bounce included. Cached on the ball. */
export function arrival(ball,time) {
  if(!ball || ball.phase!=='incoming' || ball.vz<=0)return null;
  if(!ball.arrival) {
    const b={x:ball.x,y:ball.y,z:ball.z,vx:ball.vx,vy:ball.vy,vz:ball.vz};let t=0;
    while(b.z<ASSIST.plane && t<6){fly(b,1/240);t+=1/240;}
    ball.arrival={at:time+t,point:[b.x,b.y,ASSIST.plane]};
  }
  return ball.arrival;
}
export function assistRacket(s,dt) {
  const recent=s.lastHit && s.time-s.lastHit.at<.08;
  const a=arrival(s.ball,s.time) || (recent?{at:s.lastHit.at,point:[s.lastHit.x,s.lastHit.y,s.lastHit.z],follow:true}:null),neutral={...s,assistOffset:null},head=headPosition(neutral);
  let desired=[0,0,0];
  if(a) {
    const delta=a.point.map((v,i)=>v-[head.x,head.y,head.z][i]);
    const distance=Math.hypot(...delta)/SCENE_SCALE;
    const reach=clamp((ASSIST.reach+ASSIST.fade-distance)/ASSIST.fade,0,1);
    const closing=clamp((1.05-(a.at-s.time))/.55,0,1);
    // A real racket must be on the ball's side. Keys and touch keep the full help.
    const gap=sideGap(a.point,head),side=s.motion?.receiving?clamp((SIDE.miss-gap)/(SIDE.miss-SIDE.full),0,1):1;
    desired=delta.map(v=>v*reach*side*closing);
    s.arrival=a.follow?null:{...a,remaining:a.at-s.time,reach:reach*side,gap};
  } else s.arrival=null;
  const k=1-Math.exp(-dt/(a && a.at-s.time<.3?.008:.055)),old=s.assistOffset||[0,0,0];
  s.assistOffset=old.map((v,i)=>v+(desired[i]-v)*k);
}

/** Turn and rise of the side of the strings that faces the wall. Radians; 0,0 is square to the wall. */
export function faceAngles(normal) {
  const toward=normal[2]<0?normal:normal.map(v=>-v);          // the direction the ball leaves in
  return [Math.atan2(toward[0],-toward[2]),Math.asin(clamp(toward[1],-1,1))];
}
/**
 * The spot on the wall a face is aimed at. `rise` is measured from the player's own resting
 * lean (`base`), so nobody has to hold the phone exactly upright. A target pulls the aim
 * toward itself, the lit one from further away, and a well-timed swing is pulled harder.
 */
/** Rise above the player's resting lean, with ten degrees either way counting as level. */
export function lift(rise,base=0) {const up=rise-base;return Math.sign(up)*Math.max(0,Math.abs(up)-10*DEG);}
export function wallAim(turn,rise,{base=0,lit=-1,quality=.6,power=0,scatter=null}={}) {
  const up=lift(rise,base);
  if(Math.abs(turn)>AIM.wide)return {fault:'WIDE',point:[Math.sign(turn)*9.5,2.2],raw:[Math.sign(turn)*9.5,2.2],target:-1};
  if(up<AIM.net)return {fault:'NET',point:[clamp(turn/AIM.side*3.8,-4,4),.55],raw:[0,.55],target:-1};
  if(up>AIM.long)return {fault:'LONG',point:[clamp(turn/AIM.side*3.8,-6,6),6.2],raw:[0,6.2],target:-1};
  const raw=[clamp(turn/AIM.side*3.8,-6.8,6.8),clamp(2.1+up/AIM.rise*1.3,.45,3.7)];
  let best=-1,pull=0;
  COURT.targets.forEach(([x,y],i)=>{
    const reach=i===lit?3.4:2.3,distance=Math.hypot(raw[0]-x,(raw[1]-y)*1.25);
    const strength=Math.pow(clamp(1-distance/reach,0,1),.55)*(.62+.33*quality);
    if(strength>pull){pull=strength;best=i;}
  });
  const point=best<0?raw:[lerp(raw[0],COURT.targets[best][0],pull),lerp(raw[1],COURT.targets[best][1],pull)];
  // A real shot is never exact. Good timing tightens it and raw power loosens it, so a
  // bullseye is earned and a wild smash can miss the ring. `scatter` is [0..1, 0..1] from the game.
  if(scatter) {
    const radius=(.18+(1-quality)*.42+power*power*.3)*Math.sqrt(scatter[0]),angle=scatter[1]*Math.PI*2;
    point[0]=clamp(point[0]+Math.cos(angle)*radius,-7.1,7.1);point[1]=clamp(point[1]+Math.sin(angle)*radius*.8,.4,3.8);
  }
  return {fault:null,point,raw,target:best,pull};
}
/**
 * A shot from `point` to a spot on the wall. Power sets the pace and nothing else: a block
 * floats there, a hard swing drives there. Unless the face was a fault it always clears the net.
 */
export function wallShot(point,aim,power) {
  const [x,y,z]=point,[tx,ty]=aim.point,distance=z-COURT.wall;
  let flight=lerp(1.02,.44,clamp(power,0,1));
  const velocity=t=>[(tx-x)/t,(ty-y+GRAVITY/2*t*t)/t,-distance/t];
  if(aim.fault==='NET') {
    // Driven down into the tape: reaches the net below its top.
    const t=.42,f=(z-COURT.net);return {velocity:[(tx-x)/t*.6,(.5-y+GRAVITY/2*t*t)/t,-f/t],flight:t};
  }
  if(!aim.fault) {
    const f=(z-COURT.net)/distance;
    if(f>0 && f<1) {
      // Solve the required arc directly, including low contacts close to the net.
      const linear=y*(1-f)+ty*f;
      const minimum=Math.sqrt(Math.max(0,(COURT.netTop+.38-linear)/(GRAVITY/2*f*(1-f))));
      flight=Math.max(flight,minimum+1e-8);
    }
  }
  return {velocity:velocity(flight),flight};
}
/**
 * The wall sends the ball back in one arc to be met in the air at `to`, the way the ball
 * machine feeds it. (A bounce cannot lift the ball back to racket height in this court.)
 * `pace` 0..1 shortens the trip as the rally and the shots get faster.
 */
export function wallReturn(hit,to,pace=0) {
  const flight=lerp(1.6,1.08,clamp(pace,0,1));
  return [(to[0]-hit[0])/flight,(to[1]-hit[1]+GRAVITY/2*flight*flight)/flight,(to[2]-hit[2])/flight];
}
/** Points of a lit target, and the multiplier of the hit that makes a chain `streak` long: x1, x2, x3, then x4. */
export const LIT_POINTS=5;
export const chainMultiplier=streak=>Math.max(1,Math.min(4,streak));
/** Which target a wall hit landed on, and whether it was the middle of it. */
export function targetAt(x,y) {
  let found=-1,distance=Infinity;
  COURT.targets.forEach(([tx,ty],i)=>{const d=Math.hypot(x-tx,y-ty);if(d<distance){distance=d;found=i;}});
  return distance<=COURT.ring+.06?{target:found,bull:distance<=.24,distance}:{target:-1,bull:false,distance};
}
export function measuredHead(pose) {
  const omega=pose?.omega||[0,0,0],offset=rotateVector(pose?.q||[0,0,0,1],[0,HEAD_LEVER,0]);
  return [omega[1]*offset[2]-omega[2]*offset[1],omega[2]*offset[0]-omega[0]*offset[2],omega[0]*offset[1]-omega[1]*offset[0]].map((v,i)=>v+(pose?.velocity?.[i]||0));
}
