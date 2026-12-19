import {NEUTRAL} from '../src/controls.mjs';

// A decent one-stick phone pilot: fly at the enemy closest to the reactor while holding FIRE
// (the ship aims inside the cone it faces), and hold SHIELD when an enemy shot is about to hit.
// A browser driver can sample it ahead (in seconds) at a lower frequency while holding a real stick.
export function orbitPatrol(g,id,{ahead=0,gain=1,angle=0,shield=true}={}){
 const s=g.public||g,p=s.ships.find(p=>p.id===id),input=NEUTRAL();
 if(!p||!(p.hp>0)||p.respawn>0)return input;
 const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
 const threat=s.enemies.filter(e=>e.hp>0&&e.x>-20&&e.x<980&&e.y>-20&&e.y<660).reduce((a,e)=>!a||d(e,s.core)<d(a,s.core)?e:a,null);
 let tx,ty;
 if(threat){tx=threat.x+(threat.vx||0)*ahead;ty=threat.y+(threat.vy||0)*ahead;}
 else{const a=(s.time+ahead)*.6+angle;tx=s.core.x+Math.cos(a)*140;ty=s.core.y+Math.sin(a)*140;}
 const dx=tx-p.x,dy=ty-p.y,l=Math.hypot(dx,dy)||1,k=threat?(l>170?1:.3):Math.min(1,l/60);
 input.axes[0]=Math.max(-1,Math.min(1,dx/l*k*gain));input.axes[1]=Math.max(-1,Math.min(1,dy/l*k*gain));
 input.buttons[0]=threat?1:0;
 if(shield&&s.bolts?.some(b=>!b.reflected&&d(b,p)<75)){input.buttons[1]=1;input.buttons[0]=0;}
 return input;
}
