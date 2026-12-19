import {base,countdown,end,inputFor,movement,clamp,angleDiff,gamepadView,buttonEdges,phoneCue,connectGame} from './common.mjs';
import {renderGame,racerTrack,racerApexes,APEX_INSIDE,RACER_CIRCUIT} from './render.mjs';
import {bindConnections} from './connections.mjs';
// The seamless-network recipe: an away car waits in place (see connections.mjs).
export function connections(g,room,inputs){return bindConnections(g,room,inputs,'cars');}
const away=c=>c.connected===false||c.connection?.state==='reconnecting';

export const definition={
 bots:true,id:'bumper-circuit',name:'Bumper Circuit',genre:'Arcade racing',
 description:'Three laps of a twisty kart track. Clip the yellow apex of each bend at speed to build a streak that fills your boost; drift and slipstream past the others.',
 players:'1–8',minPlayers:1,maxPlayers:8,privateView:'gamepad',duration:120,
 modes:['wheel','gamepad'],features:['tilt','rumble','lcd','sound','rpm','shift lights'],
 controls:{move:['stick.left','dpad'],gas:['trigger.right','dpad.up'],brake:['trigger.left','face.east','dpad.down'],primary:'boost',boost:'face.south',
  drift:'face.west',reset:['face.north','menu.select'],gearDown:'shoulder.left',gearUp:'shoulder.right',pause:'menu.start'},
 instructions:{
  wheel:'Tap “TAP FOR TILT”, then tilt the phone to steer, or drag the wheel. GAS drives; BRAKE slows down. Hold GAS as the lights turn green for a rocket start. Hold DRIFT through a bend, then let go for a boost. Cut across the yellow apex on the inside of each bend without slowing down: apexes in a row fill your boost, and three in a row fire it. BOOST fires your stored boost; slipstreaming behind a kart fills it. RESET puts you back on the track and adds 2 seconds. Gears change by themselves; − and + shift by hand. Tap CENTER to straighten the wheel. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).',
  gamepad:'Left stick steers. R2 drives; L2 or BRAKE slows down. Hold R2 as the lights turn green for a rocket start. Hold DRIFT through a bend, then let go for a boost. Cut across the yellow apex on the inside of each bend without slowing down: apexes in a row fill your boost, and three in a row fire it. BOOST fires your stored boost; slipstreaming behind a kart fills it. RESET or SELECT puts you back on the track and adds 2 seconds. L and R shift gears by hand; START pauses your car. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).',
  keyboard:'Arrow keys: left and right steer, up drives, down slows down. Hold up as the lights turn green for a rocket start. Hold X through a bend, then let go for a boost. Cut across the yellow apex on the inside of each bend without slowing down: apexes in a row fill your boost, and three in a row fire it. Space fires your stored boost; slipstreaming behind a kart fills it. Y or R puts you back on the track and adds 2 seconds. Enter pauses your car. The first finisher starts a 30-second countdown; anyone still racing is marked did not finish (DNF).'
 }
};
/** Key names as each player's own controller shows them. */
export const RACE_KEYS={
 wheel:{gas:'GAS',brake:'BRAKE',boost:'BOOST',drift:'DRIFT',reset:'RESET',pause:'START'},
 gamepad:{gas:'R2',brake:'L2',boost:'BOOST',drift:'DRIFT',reset:'RESET',pause:'START'},
 keyboard:{gas:'↑',brake:'↓',boost:'Space',drift:'X',reset:'Y',pause:'Enter'}
};

const TOP=300,BOOST_TOP=410,GRASS_TOP=150,GEARS=[0,120,220,330];
const round=value=>Math.round(value*1000)/1000;
const track=()=>racerTrack(RACER_CIRCUIT);

export function create(players,seed,options={}){
 const g=base(definition.id,players,seed),s=g.public,T=track();
 s.track={points:RACER_CIRCUIT.points,half:RACER_CIRCUIT.half,pads:RACER_CIRCUIT.pads,samples:T.n};
 s.laps=options.laps||3;s.limit=options.limit||120;s.bestLap=null;s.paused=false;s.effects=[];
 s.finishWindow=30;s.firstFinisher=null;s.finishDeadline=null;
 s.support={modes:definition.modes,features:definition.features,instructions:definition.instructions};
 s.cars=s.players.map((p,i)=>{
  // Two by two behind the line, the first row closest to it.
  const back=Math.round((34+Math.floor(i/2)*40)/T.step),k=T.n-back,side=i%2?-19:19;
  return {...p,x:round(T.x[k]+T.nx[k]*side),y:round(T.y[k]+T.ny[k]*side),angle:round(Math.atan2(T.ty[k],T.tx[k])),s:k,speed:0,lap:0,nextGate:1,
   boost:0,charge:.4,drift:false,driftTime:0,driftLevel:0,slip:0,steer:0,finished:null,offroad:false,pedals:true,gas:0,brake:0,lapStart:0,lastLap:null,bestLap:null,
   gear:1,rpm:0,manual:0,firing:false,connected:true,paused:false,retired:false,penalty:0,recovery:0,bumpCooldown:0,notice:null,draft:0,place:i+1,startGas:null,apex:0,apexBest:0,apexHits:0,apexMiss:null,
   mode:p.source==='keyboard'||p.id==='keyboard'?'keyboard':p.source==='gamepad'||p.controllerMode==='gamepad'?'gamepad':'wheel',motion:null,
   skill:p.bot?Math.round((.9+g.rng()*.08)*1000)/1000:1};
 });
 return g;
}

/** The nearest track sample, searched near the last one (anywhere after a jump). */
function locate(T,c){
 let best=c.s|0,bd=Infinity;
 const look=(from,to)=>{for(let i=from;i<=to;i++){const k=(i%T.n+T.n)%T.n,d=(T.x[k]-c.x)**2+(T.y[k]-c.y)**2;if(d<bd){bd=d;best=k;}}};
 look((c.s|0)-24,(c.s|0)+24);
 if(bd>70*70)look(0,T.n-1);
 return {k:best,distance:Math.sqrt(bd)};
}
function lateral(T,k,x,y){return (x-T.x[k])*T.nx[k]+(y-T.y[k])*T.ny[k];}
/** The line the CPU drivers take: toward the inside of each bend. */
function lineOffset(T,k){return clamp(-T.curve[(k+8)%T.n]*2600,-1,1)*T.half*.45;}

// CPU drivers follow the line in their own lane, pull out to pass a kart ahead, slow for bends
// they cannot take flat out and use their boost on straights.
function botInput(T,c,cars,index){
 const k=c.s|0,ahead=(k+16+Math.round(c.speed*.05))%T.n,mine=lateral(T,k,c.x,c.y);
 let off=lineOffset(T,ahead)+((index%3)-1)*11;
 for(const o of cars){
  if(o===c||o.finished!==null)continue;
  const dx=o.x-c.x,dy=o.y-c.y,along=dx*Math.cos(c.angle)+dy*Math.sin(c.angle),side=-dx*Math.sin(c.angle)+dy*Math.cos(c.angle);
  if(along>0&&along<90&&Math.abs(side)<30){off+=lateral(T,k,o.x,o.y)>mine?-30:30;break;}
 }
 off=clamp(off,-(T.half-12),T.half-12);
 const tx=T.x[ahead]+T.nx[ahead]*off,ty=T.y[ahead]+T.ny[ahead]*off;
 const err=angleDiff(Math.atan2(ty-c.y,tx-c.x),c.angle),buttons=Array(16).fill(0);
 let bend=0;for(let i=4;i<70;i+=3)bend=Math.max(bend,Math.abs(T.curve[(k+i)%T.n]));
 const safe=Math.sqrt(720/Math.max(bend,1e-4));
 buttons[7]=c.speed<safe?1:0;buttons[6]=c.speed>safe*1.18?.7:0;
 if(c.charge>.35&&bend<.0025&&Math.abs(err)<.12)buttons[0]=1;
 return {axes:[clamp(err*2.4,-1,1),0,0,0],buttons};
}
function notice(car,s,text,seconds=1.6){car.notice={text,until:s.time+seconds};}
// Apex streak: crossing a bend's apex on its inside, still carrying speed, adds to a streak. Each
// apex in a row stores more boost and the third fires it; running wide or lifting breaks the
// streak. The inside of each bend is also where the grass begins, so cutting it close is the risk.
function apexCheck(g,c,T,prev,k){
 const s=g.public,n=T.n,moved=((k-prev)%n+n)%n;
 if(!moved||moved>n/4)return;
 c.apex??=0;c.apexBest??=0;c.apexHits??=0;
 for(const [index,a] of racerApexes(T).entries()){
  const ahead=((a.k-prev)%n+n)%n;if(!ahead||ahead>moved)continue;
  const inside=lateral(T,a.k,c.x,c.y)*a.side,wide=inside<T.half*APEX_INSIDE||c.offroad,slow=c.speed<a.speed;
  const ax=round(T.x[a.k]+T.nx[a.k]*a.side*T.half*.72),ay=round(T.y[a.k]+T.ny[a.k]*a.side*T.half*.72);
  if(!wide&&!slow){
   c.apex++;c.apexHits++;c.apexBest=Math.max(c.apexBest,c.apex);c.apexMiss=null;
   c.charge=Math.min(1,c.charge+(c.apex>=3?.2:c.apex===2?.15:.1));
   if(c.apex>=3)c.boost=Math.max(c.boost,.55);
   notice(c,s,c.apex>=3?`APEX x${c.apex} BOOST!`:c.apex===2?'APEX x2 +BOOST':'APEX! +BOOST',1.3);
   feedback(g,c,c.apex>=3?'game.boost':'game.pickup',.22+Math.min(c.apex,5)*.05,.25,c.apex>=3?140:90);
   s.effects.push({kind:'apex',id:c.id,apex:index,x:ax,y:ay,streak:c.apex,color:c.color,life:.9});
  }else{
   const lost=c.apex;c.apex=0;c.apexMiss={apex:index,why:wide?'wide':'slow',at:round(s.time),lost};
   // Say why on the first lap, and whenever a streak breaks; later misses stay quiet.
   if(lost>=1||c.lap===0)notice(c,s,lost>=2?`STREAK x${lost} LOST`:wide?'APEX: CUT CLOSER':'APEX: KEEP SPEED',1.3);
   s.effects.push({kind:'apex-miss',id:c.id,apex:index,x:ax,y:ay,why:wide?'wide':'slow',life:.6});
  }
 }
}
function feedback(g,c,cue,low=.25,high=.15,durationMs=90){if(!c.bot)phoneCue(g,c.id,cue,{low,high,durationMs});}
/** Race order: laps, then how far round, then finish times. */
function progress(T,c){
 if(c.finished!==null)return 1e4-c.finished;
 const p=c.s/T.n,expected=(c.nextGate-.5)/4;
 return c.lap+p+Math.round(expected-p);
}

function recover(g,c){
 const s=g.public,T=track();if(c.recovery>0||c.finished!==null)return;
 const k=c.s|0;
 Object.assign(c,{x:round(T.x[k]),y:round(T.y[k]),angle:round(Math.atan2(T.ty[k],T.tx[k])),speed:0,boost:0,drift:false,driftTime:0,driftLevel:0,slip:0,offroad:false,recovery:3});
 c.penalty+=2;notice(c,s,'BACK ON TRACK +2S');feedback(g,c,'game.warning',.35,.15,140);
}
function finish(g,reason){
 const s=g.public,finished=s.cars.filter(c=>c.finished!==null).sort((a,b)=>a.finished-b.finished||a.id.localeCompare(b.id));
 const winners=finished.filter(c=>c.finished===finished[0]?.finished).map(c=>c.id);
 end(g,{reason:reason||(finished.length?'finish':'time'),winner:finished[0]?.id||null,winners,bestLap:s.bestLap,
  scores:s.cars.map(c=>({id:c.id,name:c.name,score:c.score,lap:c.lap,time:c.finished,bestLap:c.bestLap,penalty:c.penalty,retired:!!c.retired,dnf:c.finished===null,...(c.bot?{}:{apexHits:c.apexHits||0,apexBest:c.apexBest||0})}))
   .sort((a,b)=>b.lap-a.lap||(a.time??Infinity)-(b.time??Infinity)||a.id.localeCompare(b.id))});
 for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,winners.includes(c.id)?'game.win':'game.lose',.55,.25,240);
}
const pedalsOf=input=>({gas:clamp(Math.max(input.buttons?.[7]||0,input.buttons?.[12]||0),0,1),
 brake:clamp(Math.max(input.buttons?.[6]||0,(input.buttons?.[1]||0)>.5?1:0,input.buttons?.[13]||0),0,1)});
const ordinal=n=>n+(n%10===1&&n%100!==11?'ST':n%10===2&&n%100!==12?'ND':n%10===3&&n%100!==13?'RD':'TH');

export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end')return;
 const T=track();
 // Pause, gears and recovery are presses, not actions repeated at frame rate.
 for(const c of s.cars){
  if(c.bot||away(c)||c.retired||c.finished!==null)continue;
  const edge=buttonEdges(g,c.id,inputFor(inputs,c.id));
  if(edge(9)){c.paused=!c.paused;g.revision++;notice(c,s,c.paused?'CAR PAUSED':'CAR RESUMED');feedback(g,c,'ui.confirm',.15,.1,60);}
  if(c.paused)continue;
  const gear=c.gear;
  if(edge(4)&&c.gear>1&&c.speed<GEARS[c.gear-1]*1.04){c.gear--;c.manual=2.5;}
  if(edge(5)&&c.gear<3){c.gear++;c.manual=2.5;}
  if(c.gear!==gear){notice(c,s,`GEAR ${c.gear}`,1);feedback(g,c,'game.dial',.18,.12,65);}
  if((edge(3)||edge(8))&&s.phase==='play')recover(g,c);
 }
 const humans=s.cars.filter(c=>!c.bot),active=humans.filter(c=>!c.retired);
 if(humans.length&&!active.length){finish(g,'left');return;}
 const driving=active.filter(c=>c.finished===null);
 s.paused=!!driving.length&&driving.every(c=>c.connected===false||c.paused);
 if(s.paused)return;
 if(s.phase==='countdown'){
  // Rocket start: GAS held through the last moment of the countdown. Earlier is never punished.
  for(const c of humans){const {gas}=pedalsOf(inputFor(inputs,c.id));c.gas=round(gas);if(gas<.3)c.startGas=null;else if(c.startGas===null)c.startGas=round(s.countdown);}
  const before=Math.ceil(s.countdown);countdown(g,dt);
  if(Math.ceil(s.countdown)!==before)for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,s.phase==='play'?'game.ready':'game.countdown',.15,.1,65);
  if(s.phase==='play')for(const c of s.cars){
   const rocket=c.bot?g.rng()<.4:c.startGas!==null&&c.gas>.3;
   if(rocket){c.boost=.9;notice(c,s,'ROCKET START!');feedback(g,c,'game.boost',.45,.3,160);}
   c.startGas=null;
  }
  return;
 }
 s.time+=dt;s.effects=s.effects.filter(effect=>(effect.life-=dt)>0);
 // Places, for catch-up: whoever is behind gets a little more pace and boost.
 const order=[...s.cars].sort((a,b)=>progress(T,b)-progress(T,a));
 order.forEach((c,i)=>{c.place=i+1;});
 const people=order.filter(c=>!c.bot&&!c.retired),lead=people.length?progress(T,people[0]):0,last=people.length?progress(T,people.at(-1)):0;
 for(const c of s.cars){
  if(c.finished!==null||away(c)||c.paused||c.retired)continue;
  const input=c.bot?botInput(T,c,s.cars,s.cars.indexOf(c)):inputFor(inputs,c.id),steerIn=movement(input)[0],{gas:pedal,brake}=pedalsOf(input);
  c.gas=round(pedal);c.brake=round(brake);
  c.boost=Math.max(0,c.boost-dt);c.recovery=Math.max(0,c.recovery-dt);c.bumpCooldown=Math.max(0,c.bumpCooldown-dt);c.manual=Math.max(0,c.manual-dt);
  // BOOST spends the stored boost while held; pressing it kicks in at once.
  const firing=(input.buttons?.[0]||0)>.5&&c.charge>0&&!brake;
  if(firing){if(!c.firing){c.boost=Math.max(c.boost,.3);feedback(g,c,'game.boost',.35,.25,120);}c.charge=Math.max(0,c.charge-dt/1.6);c.boost=Math.max(c.boost,.12);}
  c.firing=firing;
  const here=locate(T,c),k=here.k,wasOff=c.offroad;
  c.offroad=here.distance>T.half+4;
  if(c.offroad&&!wasOff&&c.speed>80){notice(c,s,'OFF TRACK');feedback(g,c,'game.hit',.35,.2,110);}
  // Catch-up: people behind the leading person get up to 10% more pace; CPUs ease off when they
  // pull away from the best person and push when they fall behind the last one.
  const behind=c.bot?0:Math.min(4,c.place-1),me=progress(T,c);
  let pace=c.skill*(1+.025*behind);
  if(c.bot&&people.length){if(me-lead>.2)pace*=.86;else if(me-lead>.08)pace*=.93;else if(me<last-.05)pace*=1.06;}
  if(!c.bot)c.charge=Math.min(1,c.charge+dt*.012*behind);
  const top=(c.boost>0?BOOST_TOP:c.offroad?GRASS_TOP:TOP)*pace;
  const gas=c.boost>0?1:pedal;
  if(!brake)c.speed+=(340+(c.boost>0?520:0))*gas*Math.max(0,1-(c.speed/top)**2)*dt;
  // Rolling drag, air drag, grass, and engine braking when you lift off the gas.
  c.speed-=(60+.0012*c.speed*c.speed+(c.offroad?160:0)+110*(1-gas)*Math.min(1,c.speed/60))*dt;
  if(c.speed>top&&c.boost<=0)c.speed+=(top-c.speed)*Math.min(1,dt*2.5);
  if(brake)c.speed-=700*brake*dt;
  c.speed=Math.max(0,c.speed);
  // Drift: hold DRIFT and steer; the longer the slide, the bigger the boost when you let go.
  const drifting=(input.buttons?.[2]||0)>.5&&(c.drift?c.speed>70&&Math.abs(steerIn)>.12:c.speed>120&&Math.abs(steerIn)>.3);
  if(drifting){
   if(!c.drift){c.drift=true;c.driftTime=0;c.driftDir=Math.sign(steerIn);}
   c.driftTime+=dt;const level=c.driftTime>1.5?2:c.driftTime>.7?1:0;
   if(level>c.driftLevel){c.driftLevel=level;feedback(g,c,null,.12+level*.08,.2,60);}
   c.speed*=1-.22*dt;
  } else if(c.drift){
   if(c.driftLevel){c.boost=Math.max(c.boost,c.driftLevel===2?.95:.5);notice(c,s,c.driftLevel===2?'BIG DRIFT BOOST!':'DRIFT BOOST!');feedback(g,c,'game.boost',.3+c.driftLevel*.12,.25,130);}
   c.drift=false;c.driftTime=0;c.driftLevel=0;
  }
  c.steer=round(steerIn);
  let turn=steerIn*2.75*clamp(c.speed/90,.25,1)/(1+c.speed/700)*(c.drift?1.45:1);
  // Hands near the centre: the kart keeps to the track. A firm steer is never overruled.
  if(!c.bot&&c.speed>40){
   const hands=1-clamp(Math.abs(steerIn)/.45,0,1);
   if(hands>0){
    const side=lateral(T,k,c.x,c.y),aimK=(k+14+Math.round(c.speed*.04))%T.n,keep=clamp(side,-(T.half-14),T.half-14);
    const ax=T.x[aimK]+T.nx[aimK]*keep,ay=T.y[aimK]+T.ny[aimK]*keep;
    turn+=clamp(angleDiff(Math.atan2(ay-c.y,ax-c.x),c.angle)*2.2,-1.1,1.1)*hands;
   }
  }
  c.slip=round(c.drift?clamp(c.slip+(c.driftDir*.42-c.slip)*Math.min(1,dt*6),-.5,.5):c.slip*Math.max(0,1-dt*8));
  c.angle+=turn*dt;c.angle=Math.atan2(Math.sin(c.angle),Math.cos(c.angle));
  const heading=c.angle-c.slip*.6;
  c.x=round(clamp(c.x+Math.cos(heading)*c.speed*dt,20,1260));c.y=round(clamp(c.y+Math.sin(heading)*c.speed*dt,20,700));
  // Gears change by themselves; − and + take over for a moment.
  if(c.manual<=0||c.speed>GEARS[c.gear]*1.02){if(c.gear<3&&c.speed>GEARS[c.gear]*.96)c.gear++;else if(c.gear>1&&c.speed<GEARS[c.gear-1]*.7)c.gear--;}
  c.rpm=round(clamp(c.speed/GEARS[c.gear],0,1));
  // Arrows on the track: an instant boost.
  for(const pad of s.track.pads){
   const pk=Math.round(pad.s*T.n)%T.n,along=((k-pk)%T.n+T.n)%T.n,off=lateral(T,pk,c.x,c.y)-pad.offset;
   if(along<12&&Math.abs(off)<22&&c.boost<.5){c.boost=.8;notice(c,s,'BOOST ARROWS!',1.2);feedback(g,c,'game.boost',.4,.3,140);s.effects.push({kind:'pad',x:c.x,y:c.y,life:.4});}
  }
  // Slipstream: close behind another kart fills the boost meter.
  let tucked=false;
  for(const o of s.cars){
   if(o===c||o.finished!==null)continue;
   const dx=o.x-c.x,dy=o.y-c.y,d=Math.hypot(dx,dy);
   if(d<120&&d>28&&Math.abs(angleDiff(Math.atan2(dy,dx),c.angle))<.55&&c.speed>150){tucked=true;break;}
  }
  c.draft=tucked?c.draft+dt:Math.max(0,c.draft-dt);
  if(c.draft>.8){c.draft=0;c.charge=Math.min(1,c.charge+.35);notice(c,s,'SLIPSTREAM +BOOST',1.3);feedback(g,c,'game.pickup',.2,.25,90);}
  // Gates at each quarter; the last one is the finish line.
  const prev=c.s;c.s=k;
  if(!c.bot&&s.phase==='play')apexCheck(g,c,T,prev,k);
  const crossed=(gate,a,b)=>gate===4?a>T.n*.75&&b<T.n*.25:a<gate*T.n/4&&b>=gate*T.n/4&&b-a<T.n/4;
  if(crossed(c.nextGate,prev,k)){
   c.nextGate++;
   if(c.nextGate===5){
    c.nextGate=1;c.lap++;c.charge=Math.min(1,c.charge+.25);
    const lapTime=Math.round((s.time-c.lapStart)*100)/100;c.lastLap=lapTime;c.lapStart=s.time;
    if(c.bestLap===null||lapTime<c.bestLap)c.bestLap=lapTime;
    if(s.bestLap===null||lapTime<s.bestLap.time)s.bestLap={id:c.id,name:c.name,time:lapTime};
    if(c.lap>=s.laps){c.finished=round(s.time+c.penalty);c.score=Math.max(100,Math.round(1000-c.finished*3));notice(c,s,`FINISH ${c.finished.toFixed(1)}S`,4);feedback(g,c,'game.unlock',.4,.2,180);}
    else{notice(c,s,c.lap===s.laps-1?'FINAL LAP!':`LAP ${c.lap+1}/${s.laps}`);feedback(g,c,'game.pickup',.3,.15,120);}
   }
  }
 }
 for(let i=0;i<s.cars.length;i++)for(let j=i+1;j<s.cars.length;j++){
  const a=s.cars[i],b=s.cars[j];
  if([a,b].some(c=>c.finished!==null||away(c)||c.paused||c.retired))continue;
  let dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy);
  if(d>=32)continue;
  // Two cars can occupy exactly the same point after a recovery. Give them a stable normal.
  if(d<1e-8){dx=1;dy=0;d=1;}
  const push=(32-d)/2,fresh=!a.bumpCooldown||!b.bumpCooldown;
  a.x+=dx/d*push;a.y+=dy/d*push;b.x-=dx/d*push;b.y-=dy/d*push;
  // A knock costs speed once; staying side by side only rubs.
  a.speed*=fresh?.93:.997;b.speed*=fresh?.93:.997;
  if(fresh){
   s.effects.push({kind:'bump',x:(a.x+b.x)/2,y:(a.y+b.y)/2,life:.35});
   for(const car of [a,b])if(!car.bumpCooldown){car.bumpCooldown=.55;notice(car,s,'BUMPER HIT',1);feedback(g,car,'game.hit',.5,.3,120);}
  }
 }
 const finished=s.cars.filter(c=>c.finished!==null).sort((a,b)=>(a.finished-a.penalty)-(b.finished-b.penalty));
 if(finished.length&&s.finishDeadline===null){
  const first=finished[0];s.firstFinisher={id:first.id,name:first.name,time:first.finished-first.penalty};
  s.finishDeadline=Math.min(s.limit,s.firstFinisher.time+s.finishWindow);
  for(const c of s.cars)if(c.connected!==false&&!c.retired)feedback(g,c,'game.warning',.45,.2,180);
 }
 const racing=s.cars.filter(c=>!c.retired),inRace=racing.filter(c=>!c.bot);
 // A solo racer never waits for the slowest CPU. A reserved seat can still resume mid-race.
 const peopleDone=inRace.length&&inRace.every(c=>c.finished!==null);
 if(racing.every(c=>c.finished!==null)||(peopleDone&&s.time-Math.max(...inRace.map(c=>c.finished-c.penalty))>3))finish(g,'finish');
 else if(s.time>=s.limit)finish(g,'time');
 else if(s.finishDeadline!==null&&s.time>=s.finishDeadline)finish(g,'finish-window');
 g.revision++;
}

export function event(g,id,event,payload={}){
 const c=g.public.cars.find(c=>c.id===id);if(!c||c.bot)return false;
 if(event==='connection'&&typeof payload.connected==='boolean'&&!c.retired){c.connected=payload.connected;g.revision++;return true;}
 if(event==='retire'&&!c.retired){c.retired=true;c.connected=false;g.revision++;return true;}
 if(event==='motion-state'&&payload&&typeof payload.tilt==='string'){c.motion={tilt:payload.tilt,receiving:!!payload.receiving};return true;}
 return false;
}
const bar=(value,width)=>'#'.repeat(Math.round(clamp(value,0,1)*width)).padEnd(width,'-');
/** What one player's phone LCD says: place and lap, the boost meter, then one message. */
export function view(g,id,options={}){
 // The car's own mode follows the phone (setMode); the binding's mode is only a first guess.
 const s=g.public,c=s.cars.find(c=>c.id===id),mode=c?.mode||options.mode||'wheel',keys=RACE_KEYS[mode]||RACE_KEYS.wheel;
 const lap=Math.min((c?.lap||0)+1,s.laps),place=`${ordinal(c?.place||1)} OF ${s.cars.length}`;
 let message=c?.notice?.until>s.time?c.notice.text:'';
 const tiltOff=mode==='wheel'&&c?.motion&&!(c.motion.tilt==='on'&&c.motion.receiving);
 if(!message&&s.phase==='countdown')message=tiltOff?'TAP FOR TILT':`HOLD ${keys.gas==='↑'?'UP':keys.gas} AT GREEN`;
 else if(!message&&tiltOff)message='TAP FOR TILT';
 else if(!message&&c?.drift)message=c.driftLevel===2?'LET GO: BIG BOOST':c.driftLevel?'LET GO: BOOST':'DRIFTING';
 else if(!message&&c?.apex)message=`APEX STREAK x${c.apex}`;
 else if(!message)message=c?.charge>=.3?(mode==='keyboard'?'BOOST READY: SPACE':'BOOST READY'):(mode==='keyboard'?'DRIFT (X) FOR BOOST':'DRIFT FOR BOOST');
 if(c?.connected===false)message='RECONNECT TO RACE';
 else if(c?.paused)message=`${keys.pause.toUpperCase()} TO RESUME`;
 else if(c?.finished!==null&&c?.finished!==undefined)message=`FINISH ${c.finished.toFixed(1)}S`;
 else if(s.phase==='end')message='DID NOT FINISH';
 else if(s.finishDeadline!==null)message=`FINISH IN ${Math.max(0,Math.ceil(s.finishDeadline-s.time))}S`;
 const lcd=[`LAP ${lap}/${s.laps}`.padEnd(10)+place.padStart(10),`BOOST [${bar(c?.charge||0,12)}]`,message].map(line=>line.slice(0,20));
 return {...gamepadView(g,id,definition.instructions[mode]||definition.instructions.wheel),title:definition.name,completeControls:true,motion:'steering',modes:definition.modes,
  faceLabels:{'face.south':'BOOST','face.east':'BRAKE','face.west':'DRIFT','face.north':'RESET'},
  captions:{'stick.left':'Steer','trigger.right':'Gas','trigger.left':'Brake','face.south':'Boost','face.east':'Brake','face.west':'Hold to drift','face.north':'Back on track +2s',
   'shoulder.left':'Gear down','shoulder.right':'Gear up','dpad.up':'Gas','dpad.down':'Brake','menu.select':'Back on track +2s','menu.start':'Pause'},
  instruments:{lcd,rpm:c?.rpm||0,shift:!!c&&c.rpm>.9&&c.gear<3}};
}
export function connect(host,game,options){
 // A seat's current tilt state, before any status event arrives.
 for(const c of game.public.cars){const motion=!c.bot&&host.players?.get?.(c.id)?.motion;if(motion)c.motion={tilt:motion.tilt,receiving:!!motion.receiving};}
 const binding=connectGame(host,game,{definition,step,event,view},options);
 // The phone reports a MENU mode change; key names on the TV and LCD follow it.
 return {...binding,setMode(id,mode){const c=game.public.cars.find(c=>c.id===id);if(!c||c.bot||!['wheel','gamepad','keyboard'].includes(mode))return false;c.mode=mode;binding.sync(true);return true;}};
}
// Hosts that run createScene already have the complete frame and pass it through the fx hook.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 renderGame(ctx,state,options);
}
