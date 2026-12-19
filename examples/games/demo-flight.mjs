// Serializable quaternion math. Local +Z is the nose, +Y the canopy, +X the wing.
export const unit = q => {const n = Math.hypot(...q) || 1; return q.map(v => v / n);};
export function multiply([x,y,z,w], [a,b,c,d]) {
  return [w*a+x*d+y*c-z*b, w*b-x*c+y*d+z*a, w*c+x*b-y*a+z*d, w*d-x*a-y*b-z*c];
}
export function rotate(q, [x,y,z]) {
  const [a,b,c,d] = q, tx=2*(b*z-c*y), ty=2*(c*x-a*z), tz=2*(a*y-b*x);
  return [x+d*tx+b*tz-c*ty, y+d*ty+c*tx-a*tz, z+d*tz+a*ty-b*tx];
}
export const yawAttitude = yaw => [0,Math.sin(yaw/2),0,Math.cos(yaw/2)];
// Old saved trips contain these Euler fields; convert once when resuming them.
export function eulerAttitude(yaw = 0, pitch = 0, roll = 0) {
  return multiply(yawAttitude(yaw),multiply([-Math.sin(pitch/2),0,0,Math.cos(pitch/2)],
    [0,0,Math.sin(roll/2),Math.cos(roll/2)]));
}
export function turn(q, rates, dt, yawRate = 0) {
  const speed = Math.hypot(...rates), a = speed * dt / 2;
  const delta = speed > 1e-10 ? [...rates.map(v => v / speed * Math.sin(a)),Math.cos(a)] : [0,0,0,1];
  return unit(multiply(yawAttitude(yawRate*dt),multiply(q,delta)));
}
export function slerp(a,b,t) {
  let dot=a.reduce((sum,v,i)=>sum+v*b[i],0);
  if(dot<0){b=b.map(v=>-v);dot=-dot;}
  if(dot>.9995)return unit(a.map((v,i)=>v+(b[i]-v)*t));
  const theta=Math.acos(Math.min(1,dot)),den=Math.sin(theta);
  return a.map((v,i)=>(v*Math.sin((1-t)*theta)+b[i]*Math.sin(t*theta))/den);
}
export function attitudeAngles(q, lastYaw = 0) {
  const forward=rotate(q,[0,0,1]),right=rotate(q,[1,0,0]),up=rotate(q,[0,1,0]);
  return {pitch:Math.asin(Math.max(-1,Math.min(1,forward[1]))),
    roll:Math.atan2(right[1],up[1]),yaw:Math.hypot(forward[0],forward[2])>1e-6?Math.atan2(forward[0],forward[2]):lastYaw};
}
// The shared scene interpolates position/time. Advance the snapshot's body rates to
// that time too, so a quaternion stays smooth through an inverted roll or a loop.
export function flightAttitude(p, time) {
  return turn(p.attitude||eulerAttitude(p.yaw,p.pitch,p.roll),p.angularVelocity||[0,0,0],Math.max(0,Math.min(.12,time-(p.attitudeAt??time))),p.turnRate||0);
}
