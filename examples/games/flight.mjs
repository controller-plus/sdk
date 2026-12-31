// SKY SLALOM: an air race through 24 rings down a red-rock canyon, for 1 to 4 pilots (CPU pilots fill
// the sky when you race alone). Made for the flight mode of the Controller+ apps (tilt to fly,
// lever for speed, FIRE) and fully playable on a gamepad or keyboard.
//
// Assisted, so a first race is a good one: a ring you are heading for draws your plane in, the
// plane pulls up over rooftops on its own, and whoever is behind flies a little faster. Missing
// a ring costs 3 seconds; popping a balloon gives one back. Each ring you thread slings you on a
// little faster, so a clean line flows from ring to ring.
//
// The fork: every fourth ring has a small red ring beside it. Threading the red one takes 2
// seconds off; it draws you in less, and flying between the two misses both (+3 s).
//
// World: x east, y altitude, z north. A pilot's yaw 0 faces +z; yaw grows toward +x. All state
// is plain JSON; the canyon is derived from the course (slalom-city.mjs), never stored. The state keeps the
// balloons under their old name, `drones`, so saved games and hosts keep working.
import {base,countdown,end,inputFor,movement,press,clamp,angleDiff,gamepadView,buttonEdges,phoneCue,connectGame} from './common.mjs';
import {courseOf,roofAt,block,BLOCK} from './slalom-city.mjs';
import {playerMenu,tapMenu,afterMenu,endMenus,menuFields,menuLines} from './pause-menu.mjs';
import {renderSlalom} from './slalom-scene.mjs';
export const definition={
 bots:true,id:'sky-slalom',name:'Sky Slalom',genre:'Flying race',
 description:'Race a plane through 24 striped rings down a red-rock canyon. Tilt to fly, slide the lever for speed, pop balloons to win back a second, and dare the small red rings for two more.',
 players:'1–4',minPlayers:1,maxPlayers:4,privateView:'gamepad',duration:150,renderer:'slalom-3d',
 modes:['flight','gamepad'],features:['tilt','rumble','lcd','sound','attitude'],
 controls:{roll:'stick.left.x',pitch:'stick.left.y',throttle:['stick.right.y','trigger.right'],fire:'face.south',brake:['face.east','trigger.left'],
  level:'face.west',boost:'face.north',recover:'menu.select',menu:'menu.start'},
 instructions:{
  flight:'Tilt to fly through the rings: pull the top of the phone toward you to climb, push it away to dive. The lever sets your speed. FIRE pops balloons, a second off for each. The small red rings take two seconds off, but miss both rings and it costs three. START opens the menu.',
  gamepad:'Left stick flies through the rings: up dives, down climbs. R2 sets your speed. FIRE pops balloons, a second off for each. The small red rings take two seconds off, but miss both rings and it costs three. START opens the menu.',
  keyboard:'Arrow keys fly through the rings: up dives, down climbs. E sets your speed. Space pops balloons, a second off for each. The small red rings take two seconds off, but miss both rings and it costs three. Enter opens the menu.'
 },
 // The same, one control to a line.
 help:{
  flight:[['Tilt','Turn, climb and dive'],['Lever','Speed'],['BOOST','Full speed'],['FIRE','Pop balloons: −1 second'],['STEADY','Level the wings'],['Red rings','Fly through: −2 seconds'],['START','Menu']],
  gamepad:[['Left stick','Turn, climb and dive'],['R2','Speed'],['L2 or BRAKE','Slow down'],['BOOST','Full speed'],['FIRE','Pop balloons: −1 second'],['STEADY','Level the wings'],['Red rings','Fly through: −2 seconds'],['START','Menu']],
  keyboard:[['Arrow keys','Turn, climb and dive'],['E','Speed'],['Y','Full speed'],['Shift','Slow down'],['Space','Pop balloons: −1 second'],['X','Level the wings'],['Red rings','Fly through: −2 seconds'],['Enter','Menu']]
 }
};
// The Flight controller this game asks for: BOOST by the throttle, FIRE and STEADY under the other thumb.
const COCKPIT=Object.freeze({left:{button:'face.north',label:'BOOST',look:'boost'},right:[{button:'face.south',label:'FIRE',look:'fire'},{button:'face.west',label:'STEADY'}]});
/** A pilot's START menu. The others race on while it is open. The next ring is there when it can do something. */
export const slalomMenu=(s,p)=>[{id:'resume',label:'RESUME',help:'Fly on.'},
 ...(s.phase==='play'&&!(p?.recovery>0)?[{id:'ring',label:'TO THE NEXT RING',value:'+3 SEC',help:'Puts you right in front of it.'}]:[])];

export const GATES=24;
const SPACING=176,FIRST=280,MIN_SPEED=80,MAX_SPEED=190,BOOST=1.12,MAX_ROLL=1.05,MAX_PITCH=.74,CEILING=240,MISS_PENALTY=3,SCRAPE_PENALTY=1.5,POP_BONUS=1;
// A ring you are heading for draws you in from this far, within this angle either side.
const RING_SLING=16,MAGNET=260,CONE=.62,FUNNEL=45,PASS_EXTRA=4;
// The red dare rings: which gates have one, how far beside the hoop, how small, the bonus.
export const DARE={every:4,first:2,offset:42,r:8,bonus:2,slack:1.5};
const r1=(v)=>Math.round(v*10)/10,r3=(v)=>Math.round(v*1000)/1000;

/** The course: a smooth, gently winding centre line with gates on it and drones beside it. */
function course(rng){
 const a=rng()*6.283,b=rng()*6.283,c=rng()*6.283;
 const heading=(u)=>.62*Math.sin(u/540+a)+.34*Math.sin(u/236+b);
 const gates=[],drones=[];let x=0,z=0,i=0;
 for(let u=0;i<GATES&&u<20000;u+=8){const h=heading(u);x+=Math.sin(h)*8;z+=Math.cos(h)*8;
  if(u>=FIRST+i*SPACING){const dip=i%6===5?-26:0,gate={i,x:r1(x),y:r1(clamp(60+30*Math.sin(i*.82+c)+dip,24,118)),z:r1(z),h:r3(h),r:i<6?27:i<12?24:21};
   // A dare ring beside it, on alternate sides, at the same height. Its side comes from the ring
   // number, not the random stream, so every seeded course keeps its rings and drones.
   if(i%DARE.every===DARE.first&&i<GATES-1){const side=((i-DARE.first)/DARE.every)%2?1:-1;gate.dare={x:r1(gate.x+Math.cos(h)*DARE.offset*side),y:gate.y,z:r1(gate.z-Math.sin(h)*DARE.offset*side),r:DARE.r,side};}
   gates.push(gate);i++;}}
 for(let k=1;k<gates.length-1;k++){if(k%2===0&&rng()<.25)continue;const g0=gates[k],g1=gates[k+1],side=rng()<.5?-1:1,off=18+rng()*22,lift=(rng()-.5)*30,mx=(g0.x+g1.x)/2,mz=(g0.z+g1.z)/2,h=(g0.h+g1.h)/2;
  drones.push({id:'d'+k,x:r1(mx+Math.cos(h)*off*side),y:r1(clamp((g0.y+g1.y)/2+lift,22,130)),z:r1(mz-Math.sin(h)*off*side),base:0,phase:r3(rng()*6.283),alive:true});}
 for(const d of drones)d.base=d.y;
 let length=FIRST;for(let k=1;k<gates.length;k++)length+=Math.hypot(gates[k].x-gates[k-1].x,gates[k].z-gates[k-1].z);
 return {gates,drones,length:Math.round(length)};
}

export function create(players,seed,options={}){
 const g=base(definition.id,players,seed),s=g.public,n=players.length;
 const {gates,drones,length}=course(g.rng);
 s.gates=gates;s.drones=drones;s.length=length;s.limit=options.limit||150;s.shots=[];s.effects=[];
 s.support={modes:definition.modes,features:definition.features,instructions:definition.instructions};s.paused=false;
 // Par is a clean run at about 85% of top speed; medals are a little slower than that.
 const par=Math.round(length/(MAX_SPEED*.85));s.medals={gold:par+4,silver:par+10,bronze:par+18};
 s.pilots=s.players.map((p,i)=>({...p,mode:p.source==='keyboard'||p.id==='keyboard'?'keyboard':p.source==='gamepad'||p.controllerMode==='gamepad'?'gamepad':'flight',x:r1((i-(n-1)/2)*26),y:48+(i%2)*10,z:-60-Math.floor(i/2)*34,yaw:0,pitch:0,roll:0,speed:110,throttle:0,touched:false,next:0,passed:0,missed:0,popped:0,dared:0,penalty:0,finished:null,total:null,cooldown:0,scrape:0,prevD:null,lastGate:null,connected:true,paused:false,retired:false,recovery:0,notice:null,assist:0,catchUp:0,input:{x:0,y:0,throttle:0,keys:[]},skill:p.bot?r3(.8+g.rng()*.1):1}));
 g.nextShot=1;return g;
}

// CPU pilots aim a little past the next gate's centre so they fly through it, and fire at a
// drone that drifts into their sights.
function botInput(p,s){
 // Weaker pilots wander off the racing line now and then, so they can clip a gate.
 const gate=s.gates[Math.min(p.next,s.gates.length-1)],wob=Math.sin(s.time*.9+p.skill*40)*(1-p.skill)*170;
 const tx=gate.x+Math.sin(gate.h)*24+Math.cos(gate.h)*wob,tz=gate.z+Math.cos(gate.h)*24-Math.sin(gate.h)*wob;
 const err=angleDiff(Math.atan2(tx-p.x,tz-p.z),p.yaw),flat=Math.hypot(tx-p.x,tz-p.z),wantPitch=Math.atan2(gate.y-p.y,Math.max(30,flat));
 let fire=0;for(const d of s.drones){if(!d.alive)continue;const dx=d.x-p.x,dz=d.z-p.z,dist=Math.hypot(dx,dz);if(dist<240&&dist>20&&Math.abs(angleDiff(Math.atan2(dx,dz),p.yaw))<.1&&Math.abs(d.y-p.y)<18){fire=1;break;}}
 const buttons=Array(16).fill(0);buttons[0]=fire;buttons[7]=.8;
 return {axes:[clamp(err*2.6,-1,1),clamp(wantPitch/MAX_PITCH*1.4,-1,1),0,0],buttons};
}

function controls(p,input){
 const [mx,my]=movement(input),rightY=input.axes?.[3]||0,rt=clamp(input.buttons?.[7]||0,0,1);
 if(rightY!==0||rt!==0)p.touched=true;
 // Browser flight sends only -rightY; the apps send -rightY AND RT. Do not add them.
 // Zero really is idle, even before the first lever movement. There is no hidden cruise latch.
 // On a gamepad the shoulders reach the same: L slows, R boosts.
 const boost=press(input,3)||press(input,5);
 return {roll:mx,pitch:my,throttle:boost?1:clamp(Math.max(-rightY,rt),0,1),boost,fire:press(input,0),brake:press(input,1)||press(input,6)||press(input,4),level:press(input,2)};
}

/** The ring a pilot is steering for at a fork: the gold one, or its red dare ring when the
 *  pilot's path would cross the gate nearer to the red one. */
export function ringFor(p,gate){
 if(!gate?.dare)return gate;
 const lx=Math.cos(gate.h),lz=-Math.sin(gate.h),nx=Math.sin(gate.h),nz=Math.cos(gate.h);
 const along=(p.x-gate.x)*nx+(p.z-gate.z)*nz,forward=Math.sin(p.yaw)*nx+Math.cos(p.yaw)*nz;
 // Far from the gate the gold ring is the default; the choice is made over the last stretch.
 if(along<-180)return gate;
 let lateral=(p.x-gate.x)*lx+(p.z-gate.z)*lz;
 if(along<0&&forward>.2)lateral+=Math.min(200,-along/forward)*(Math.sin(p.yaw)*lx+Math.cos(p.yaw)*lz);
 const dare=(gate.dare.x-gate.x)*lx+(gate.dare.z-gate.z)*lz;
 return Math.abs(lateral-dare)<Math.abs(lateral)?{...gate.dare,i:gate.i,h:gate.h,dare:true}:gate;
}
// The ring assist and the rooftop pull-up. They only add to what the pilot does: a pilot who
// turns away from a ring is never pulled back to it.
function assists(p,c,s,course){
 const gate=ringFor(p,s.gates[p.next]);let turn=0,climb=null;
 if(gate&&!p.bot){
  const dx=gate.x-p.x,dz=gate.z-p.z,flat=Math.hypot(dx,dz),side=angleDiff(Math.atan2(dx,dz),p.yaw);
  const ahead=dx*Math.sin(gate.h)+dz*Math.cos(gate.h);
  if(ahead>0&&flat<MAGNET&&Math.abs(side)<CONE){
   // A dare ring draws you in less than half as much: threading it is the pilot's work.
   const w=clamp((MAGNET-flat)/(MAGNET-70),0,1)*Math.sqrt(1-Math.abs(side)/CONE)*(gate.dare?.45:1);
   turn=clamp(side*1.6,-.6,.6)*w;
   if(Math.abs(c.pitch)<.5)climb={angle:Math.atan2(gate.y-p.y,Math.max(25,flat)),weight:.8*w};
   p.assist=w;
  }else p.assist=0;
 }
 // Look ahead along the flight path, bent by the current turn, and climb before any roof that
 // would be in the way. Samples sit close together near the nose, so no building's footprint
 // can hide between two of them.
 let need=-1;
 const turning=Math.sin(p.roll)*1.3*(.55+.45*p.speed/MAX_SPEED)+turn;
 for(const t of [.08,.16,.25,.35,.46,.58,.72,.88,1.05,1.25,1.5,1.8]){
  // Nine units of air over every roof: enough to clear it, and the lowest rings (24 up, over
  // roofs of 12 at most near the course) stay within reach.
  const d=p.speed*t,h=p.yaw+turning*t*.5,x=p.x+Math.sin(h)*d,z=p.z+Math.cos(h)*d,top=roofAt(course,x,z)+9;
  need=Math.max(need,Math.atan2(top-p.y,d));
 }
 return {turn,climb,need};
}

function fly(p,c,dt,s,course,catchUp=1){
 // Flight-stick Y is positive when pulled back in all three controller implementations.
 // A quick response matters when the next gate drops below the horizon.
 const a=s?assists(p,c,s,course):{turn:0,climb:null,need:-1};
 let pitchTarget=(c.level?0:c.pitch)*MAX_PITCH;
 if(a.climb)pitchTarget+=(clamp(a.climb.angle,-MAX_PITCH,MAX_PITCH)-pitchTarget)*a.climb.weight;
 // The rooftop pull-up climbs a little steeper and quicker than the stick can. p.lift keeps how
 // far it overrides the pilot (radians), so the HUD only mentions it when it is a real pull.
 if(a.need>pitchTarget){p.lift=r3(Math.min(.86,a.need+.08)-pitchTarget);pitchTarget=Math.min(.86,a.need+.08);}else p.lift=0;
 // A long, strong pull (over a tower, not a dip toward a low ring) is worth a word on screen.
 p.lifting=p.lift>.25?r3((p.lifting||0)+dt):0;
 p.roll+=((c.level?0:c.roll)*MAX_ROLL-p.roll)*(1-Math.exp(-dt*7));
 p.pitch+=(pitchTarget-p.pitch)*(1-Math.exp(-dt*(p.lift>.05?12:8)));
 p.throttle=c.throttle;
 const target=(MIN_SPEED+(MAX_SPEED-MIN_SPEED)*p.throttle)*(c.boost?BOOST:1)*(c.brake?.58:1)*p.skill*catchUp;
 p.speed+=(target-p.speed)*Math.min(1,dt*1.3)-Math.sin(p.pitch)*36*dt;p.speed=clamp(p.speed,50,240);
 p.yaw+=(Math.sin(p.roll)*1.3*(.55+.45*p.speed/MAX_SPEED)+a.turn)*dt;p.yaw=Math.atan2(Math.sin(p.yaw),Math.cos(p.yaw));
 const cp=Math.cos(p.pitch),from={x:p.x,y:p.y,z:p.z};p.x+=Math.sin(p.yaw)*cp*p.speed*dt;p.z+=Math.cos(p.yaw)*cp*p.speed*dt;p.y+=Math.sin(p.pitch)*p.speed*dt;
 // The last stretch before a ring funnels the plane onto it.
 const gate=s?ringFor(p,s.gates[p.next]):null;
 if(gate&&!p.bot){
  const nx=Math.sin(gate.h),nz=Math.cos(gate.h),ox=p.x-gate.x,oy=p.y-gate.y,oz=p.z-gate.z,along=ox*nx+oz*nz;
  if(along<0&&along>-FUNNEL){
   const sx=ox-nx*along,sz=oz-nz*along,off=Math.hypot(sx,oy,sz);
   if(off>.01&&off<gate.r+(gate.dare?4:PASS_EXTRA+14)){const pull=Math.min(off,(gate.dare?5:10)*dt)/off;p.x-=sx*pull;p.y-=oy*pull;p.z-=sz*pull;}
  }
 }
 p.scrape=Math.max(0,p.scrape-dt);
 if(p.y>CEILING){p.y=CEILING;p.pitch=Math.min(p.pitch,-.06);}
 let hit=null;
 const b=course?block(course,Math.floor(p.x/BLOCK),Math.floor(p.z/BLOCK)):null;
 if(b&&Math.abs(p.x-b.x)<=b.w/2&&Math.abs(p.z-b.z)<=b.d/2&&p.y<b.h+1){
  if(p.y>b.h-3){p.y=b.h+1;p.pitch=Math.max(p.pitch,.2);if(from.y>b.h+1.5)hit='roof';}
  else{
   // Out through the nearest wall. Grazing a wall slides along it at no cost; flying into it
   // is a bump: the plane turns along the wall and pulls up.
   const ox=b.w/2-Math.abs(p.x-b.x),oz=b.d/2-Math.abs(p.z-b.z),hx=Math.sin(p.yaw),hz=Math.cos(p.yaw);
   let into;
   if(ox<oz){const side=Math.sign(p.x-b.x)||1;p.x=b.x+side*(b.w/2+.6);into=-hx*side;if(into>.45)p.yaw=hz>=0?0:Math.PI;}
   else{const side=Math.sign(p.z-b.z)||1;p.z=b.z+side*(b.d/2+.6);into=-hz*side;if(into>.45)p.yaw=hx>=0?Math.PI/2:-Math.PI/2;}
   if(into>.45){p.speed*=.7;p.pitch=Math.max(p.pitch,.5);hit='roof';}else p.speed*=.995;
  }
 }else if(p.y<3){p.y=3;p.pitch=Math.max(p.pitch,.3);p.speed*=.85;hit='scrape';}
 if(hit&&!p.scrape){p.scrape=1;return hit;}
 return null;
}

function gateCheck(p,s,from){
 const gate=s.gates[p.next];if(!gate)return null;
 const nx=Math.sin(gate.h),nz=Math.cos(gate.h),dx=p.x-gate.x,dz=p.z-gate.z,d=dx*nx+dz*nz;
 let result=null;
 const before=(from.x-gate.x)*nx+(from.z-gate.z)*nz;
 // Test the crossing point, not the end of the frame (which can already be outside the ring).
 if(before<0&&d>=0){const t=before/(before-d),x=from.x+(p.x-from.x)*t-gate.x,y=from.y+(p.y-from.y)*t-gate.y,z=from.z+(p.z-from.z)*t-gate.z,dare=gate.dare;
  result=Math.hypot(x,y,z)<=gate.r+PASS_EXTRA?'pass':dare&&Math.hypot(x+gate.x-dare.x,y+gate.y-dare.y,z+gate.z-dare.z)<=dare.r+DARE.slack?'dare':'miss';}
 else if(d>150)result='miss';
 if(!result){p.prevD=d;return null;}
 p.prevD=null;p.lastGate={i:gate.i,result,t:s.time};
 if(result==='pass'){p.passed++;p.score+=40;}else if(result==='dare'){p.passed++;p.dared=(p.dared||0)+1;p.score+=90;}else{p.missed++;p.penalty+=MISS_PENALTY;}
 p.next++;
 if(p.next>=s.gates.length){p.finished=r3(s.time);p.total=r3(Math.max(0,s.time+p.penalty-p.popped*POP_BONUS-(p.dared||0)*DARE.bonus));p.score+=Math.max(100,Math.round(1500-p.total*9));}
 return result;
}

function notice(p,s,text){p.notice={text,until:s.time+1.6};}
function feedback(g,p,cue,low=.25,high=.15,durationMs=100){if(!p.bot)phoneCue(g,p.id,cue,{low,high,durationMs});}
function recover(g,p){
 const s=g.public,gate=s.gates[p.next];if(!gate||p.recovery>0||p.finished!==null)return;
 p.x=gate.x-Math.sin(gate.h)*100;p.z=gate.z-Math.cos(gate.h)*100;p.y=gate.y;
 p.yaw=gate.h;p.roll=p.pitch=0;p.speed=MIN_SPEED;p.prevD=null;p.penalty+=MISS_PENALTY;p.recovery=3;
 notice(p,s,'BACK ON COURSE +3S');feedback(g,p,'game.warning',.35,.15,140);
}
function finish(g,reason){
 const s=g.public,ranked=[...s.pilots].sort((a,b)=>(a.total??Infinity)-(b.total??Infinity)||b.passed-a.passed||b.popped-a.popped);
 endMenus(s.pilots);
 const winner=ranked[0]?.total!=null?ranked[0]:null;
 const winners=winner?ranked.filter(p=>p.total===winner.total&&p.passed===winner.passed&&p.popped===winner.popped).map(p=>p.id):[];
 end(g,{reason:reason|| (winner?'finish':'time'),winner:winner?.id||null,winners,medals:s.medals,scores:ranked.map((p)=>({id:p.id,name:p.name,score:p.score,time:p.total,passed:p.passed,missed:p.missed,popped:p.popped,dared:p.dared||0,medal:medalFor(s,p.total),retired:!!p.retired}))});
 for(const p of s.pilots)if(!p.bot&&p.connected!==false&&!p.retired)feedback(g,p,p.finished!==null?'game.win':'game.lose',.5,.25,240);
}

// How far along the course a pilot is, in rings (fractions count the way to the next one).
function progress(p,s){
 const gate=s.gates[Math.min(p.next,s.gates.length-1)],prev=p.next>0?s.gates[p.next-1]:{x:0,z:0};
 const span=Math.hypot(gate.x-prev.x,gate.z-prev.z)||1,left=Math.hypot(gate.x-p.x,gate.z-p.z);
 return p.next+clamp(1-left/span,0,1);
}

export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end')return;
 const course=courseOf(s);
 for(const p of s.pilots){
  if(p.bot||p.connected===false||p.retired||p.finished!==null)continue;
  const input=inputFor(inputs,p.id),edge=buttonEdges(g,p.id,input),[x,y]=movement(input);
  p.input={x:r3(x),y:r3(y),throttle:r3(clamp(Math.max(-(input.axes?.[3]||0),input.buttons?.[7]||0),0,1)),keys:(input.buttons||[]).map((v,i)=>v>.5?i:-1).filter(i=>i>=0&&i<4)};
  if(playerMenu(g,p,input,edge,slalomMenu(s,p),p.mode,row=>{if(row==='ring')recover(g,p);}))continue;
  if(edge(8)&&s.phase==='play')recover(g,p);
 }
 const humans=s.pilots.filter(p=>!p.bot),active=humans.filter(p=>!p.retired);
 if(humans.length&&!active.length){finish(g,'left');return;}
 const flying=active.filter(p=>p.finished===null);
 s.paused=!!flying.length&&flying.every(p=>p.connected===false||p.paused);
 if(s.paused)return;
 if(s.phase==='countdown'){
  const before=Math.ceil(s.countdown);countdown(g,dt);
  if(Math.ceil(s.countdown)!==before)for(const p of s.pilots)if(p.connected!==false&&!p.retired)feedback(g,p,s.phase==='play'?'game.ready':'game.countdown',.15,.1,65);
  return;
 }
 s.time+=dt;
 s.effects=s.effects.filter((e)=>(e.life-=dt)>0);
 for(const d of s.drones)if(d.alive)d.y=r1(d.base+Math.sin(s.time*1.4+d.phase)*5);
 // Catch-up: whoever is behind the leader flies a little faster (up to 15%); a CPU far ahead of
 // every person eases off. Races stay close without anyone being held back.
 const racing=s.pilots.filter(p=>!p.retired&&p.finished===null),lead=Math.max(0,...racing.map(p=>progress(p,s)));
 const leadPerson=Math.max(-1,...racing.filter(p=>!p.bot).map(p=>progress(p,s)));
 for(const p of s.pilots){
  if(p.connected===false||p.paused||p.retired)continue;
  if(p.finished!==null){fly(p,{roll:0,pitch:.22,throttle:.35,fire:false,brake:false},dt,s,course);continue;}
  p.recovery=Math.max(0,(p.recovery||0)-dt);
  const ahead=progress(p,s),catchUp=p.bot?(leadPerson>=0&&ahead-leadPerson>.6?.88:1):1+clamp((lead-ahead)*.07,0,.15);
  p.catchUp=r3(catchUp-1);
  const c=controls(p,p.bot?botInput(p,s):afterMenu(p,inputFor(inputs,p.id)));
  const from={x:p.x,y:p.y,z:p.z},hit=fly(p,c,dt,s,course,catchUp);
  if(hit){p.penalty+=SCRAPE_PENALTY;s.effects.push({kind:'scrape',id:p.id,x:r1(p.x),y:r1(p.y),z:r1(p.z),life:.6});notice(p,s,hit==='roof'?'HIT A ROCK +1.5S':'GROUND HIT +1.5S');feedback(g,p,'game.hit',.7,.4,180);}
  const r=gateCheck(p,s,from);if(r==='pass'||r==='dare')p.speed=Math.min(240,p.speed+RING_SLING);if(r){const gate=s.gates[p.lastGate.i],at=r==='dare'?gate.dare:gate;s.effects.push({kind:r,id:p.id,gate:gate.i,x:at.x,y:at.y,z:at.z,life:.8});notice(p,s,r==='pass'?'THROUGH!':r==='dare'?'RED RING -2S!':'MISSED +3S');feedback(g,p,r==='pass'?'game.pickup':r==='dare'?'game.unlock':'game.warning',r==='pass'?.24:r==='dare'?.4:.45,.16,r==='pass'?85:r==='dare'?160:150);}
  p.cooldown=Math.max(0,p.cooldown-dt);
  if(c.fire&&!p.cooldown&&s.shots.length<64){p.cooldown=.2;const cp=Math.cos(p.pitch),v=p.speed+430;s.shots.push({id:g.nextShot++,owner:p.id,color:p.color,x:r1(p.x),y:r1(p.y-1.5),z:r1(p.z),vx:r1(Math.sin(p.yaw)*cp*v),vy:r1(Math.sin(p.pitch)*v),vz:r1(Math.cos(p.yaw)*cp*v),life:1.1});if((p.fireCue??-1)<=s.time){feedback(g,p,'game.charge',.08,.15,35);p.fireCue=s.time+.45;}}
  // Flying straight through a drone pops it too.
  for(const d of s.drones)if(d.alive&&Math.hypot(d.x-p.x,d.y-p.y,d.z-p.z)<8){d.alive=false;p.popped++;p.score+=25;s.effects.push({kind:'pop',id:p.id,x:d.x,y:d.y,z:d.z,life:.7});notice(p,s,'BALLOON POPPED -1S');feedback(g,p,'game.explosion',.4,.25,120);}
 }
 for(const b of s.shots){const from={x:b.x,y:b.y,z:b.z};b.life-=dt;b.x=r1(b.x+b.vx*dt);b.y=r1(b.y+b.vy*dt);b.z=r1(b.z+b.vz*dt);
  for(const d of s.drones)if(d.alive&&segmentDistance(from,b,d)<9){d.alive=false;b.life=0;const owner=s.pilots.find((p)=>p.id===b.owner);if(owner){owner.popped++;owner.score+=25;notice(owner,s,'BALLOON POPPED -1S');feedback(g,owner,'game.explosion',.4,.25,120);}s.effects.push({kind:'pop',id:b.owner,x:d.x,y:d.y,z:d.z,life:.7});break;}}
 s.shots=s.shots.filter((b)=>b.life>0);
 // The race ends when everyone has landed. CPU pilots still on the course get up to 8 seconds
 // after the last person lands; any still flying then are ranked after the finishers.
 const people=s.pilots.filter((p)=>!p.bot&&!p.retired),still=people.length?people:s.pilots.filter(p=>!p.retired);
 const landed=still.every((p)=>p.finished!==null),last=landed?Math.max(...still.map(p=>p.finished)):null;
 if(landed&&(s.pilots.every(p=>p.retired||p.finished!==null)||s.time-last>=8)||s.time>=s.limit){
  finish(g);return;
 }
 g.revision++;
}
export function medalFor(s,total){if(total==null)return null;return total<=s.medals.gold?'gold':total<=s.medals.silver?'silver':total<=s.medals.bronze?'bronze':null;}
function segmentDistance(a,b,p){const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,length=dx*dx+dy*dy+dz*dz,t=length?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy+(p.z-a.z)*dz)/length,0,1):0;return Math.hypot(p.x-a.x-dx*t,p.y-a.y-dy*t,p.z-a.z-dz*t);}
export function event(g,id,event,payload={}){
 const p=g.public.pilots.find(p=>p.id===id);if(!p||p.bot)return false;
 if(event==='connection'&&typeof payload.connected==='boolean'&&!p.retired){p.connected=payload.connected;g.revision++;return true;}
 if(event==='retire'&&!p.retired){p.retired=true;p.connected=false;g.revision++;return true;}
 if(event==='menu')return tapMenu(p,payload);
 if(event==='motion-state'&&payload&&typeof payload.tilt==='string'){p.motion={tilt:payload.tilt,receiving:!!payload.receiving};return true;}
 return false;
}
const clock=(t)=>{const m=Math.floor(t/60),s=t-m*60;return `${m}:${s<10?'0':''}${s.toFixed(1)}`;};
export function view(g,id,options={}){
 const s=g.public,p=s.pilots.find(p=>p.id===id),alt=Math.round(p?.y||0),speed=Math.round((p?.speed||0)*1.8);
 const mode=p?.mode||options.mode||'flight';
 const motion=mode==='flight' && p?.motion;
 const tilt=motion && ({'needs-permission':'TAP THE DIAL',off:'DRAG THE DIAL',denied:'ALLOW MOTION',
  unavailable:'DRAG TO FLY',on:motion.receiving?null:'MOVE YOUR PHONE'})[motion.tilt];
 const fork=s.gates[p?.next??0]?.dare&&Math.hypot(s.gates[p.next].x-p.x,s.gates[p.next].z-p.z)<500;
 // A coming fork outranks the routine THROUGH! of the ring before it (at speed it would last the
 // whole approach); misses, drones and bumps still show first.
 const notice=p?.notice?.until>s.time&&!(fork&&p.notice.text==='THROUGH!')?p.notice.text:null;
 let message=notice||tilt||(p?.lifting>.6?'PULLING UP':fork?'RED RING = -2S':'FLY THROUGH THE RING');
 if(p?.connected===false)message='RECONNECT TO FLY';
 else if(p?.finished!==null&&p?.finished!==undefined)message=`FINISH ${p.total.toFixed(1)}S`;
 else if(s.phase==='countdown')message=`READY ${Math.max(1,Math.ceil(s.countdown))}`;
 else if(s.phase==='end')message='OUT OF TIME';
 const time=p?Math.max(0,(s.time||0)+(p.penalty||0)-(p.popped||0)-(p.dared||0)*DARE.bonus):0;
 const lcd=p?.menu?menuLines(p,slalomMenu(s,p)):[`RING ${Math.min((p?.next||0)+1,s.gates.length)}/${s.gates.length}  ${clock(p?.total??time)}`,`${speed} KM/H  ${alt} M`,message].map(line=>line.slice(0,20));
 return {...gamepadView(g,id,definition.instructions[mode]||definition.instructions.flight),title:definition.name,completeControls:true,motion:'flight',modes:definition.modes,
  faceLabels:{'face.south':'FIRE','face.east':'BRAKE','face.west':'STEADY','face.north':'BOOST'},
  captions:{'stick.left':'Fly','stick.right':'Speed','trigger.right':'Speed','trigger.left':'Brake','shoulder.left':'Brake','shoulder.right':'Boost','face.south':'Fire','face.east':'Brake','face.west':'Steady','face.north':'Boost','menu.select':'Next ring +3s','menu.start':'Menu'},
  ...(mode==='flight'?{cockpit:COCKPIT}:{}),...menuFields(p,slalomMenu(s,p)),
  instruments:{lcd,attitude:{roll:r1((p?.roll||0)*180/Math.PI),pitch:r1((p?.pitch||0)*180/Math.PI)},stall:false}};
}
// Hosts report a phone's tilt as a status event or on the seat itself; read both, as the
// vehicle demos do, so the TV knows when tilt is off even if it was reported before the race.
export function connect(host,game,options){
 const refresh=()=>{for(const p of game.public.pilots){if(p.bot)continue;const seat=host.players?.get?.(p.id);if(seat?.motion)p.motion={tilt:seat.motion.tilt,receiving:!!seat.motion.receiving};}};
 refresh();
 const valid=mode=>['flight','gamepad','keyboard'].includes(mode);
 for(const p of game.public.pilots)if(!p.bot&&valid(options?.modes?.[p.id]))p.mode=options.modes[p.id];
 const binding=connectGame(host,game,{definition,step(g,inputs,dt){refresh();step(g,inputs,dt);},event,view},options);
 // The phone reports a MENU mode change; the display and the menu follow it.
 binding.setMode=(id,mode)=>{const p=game.public.pilots.find(p=>p.id===id);if(!p||p.bot||!valid(mode))return false;p.mode=mode;binding.sync(true);return true;};
 return binding;
}
// A host that composes the scene's own frame (it passes fx.draw, as controller.plus/play does)
// gets that frame drawn, not a second WebGL render of the same moment, as in Rally Court.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 renderSlalom(ctx,state,options);
}
