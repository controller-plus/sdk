import {base,countdown,end,inputFor,movement,clamp,angleDiff,gamepadView,buttonEdges,phoneCue,ringLevel,connectGame} from './common.mjs';
import {renderGame,FONTS,racerTrack,racerApexes,APEX_INSIDE,racingLine,RACER_CIRCUIT} from './render.mjs';
import {playerMenu,tapMenu,afterMenu,endMenus,menuFields,menuLines,drawMenu,menuFoot,menuOnPhone} from './pause-menu.mjs';
import {bindConnections} from './connections.mjs';
// The seamless-network recipe: an away car waits in place (see connections.mjs).
export function connections(g,room,inputs){return bindConnections(g,room,inputs,'cars');}
const away=c=>c.connected===false||c.connection?.state==='reconnecting';

export const definition={
 bots:true,id:'bumper-circuit',name:'Bumper Circuit',genre:'Arcade racing',
 description:'Three laps of a funfair circuit at night in electric bumper cars. Tilt to steer, clip the yellow apex of each bend at speed or drift through it for a boost, and bump and slipstream your way past the others.',
 players:'1–8',minPlayers:1,maxPlayers:8,privateView:'gamepad',duration:120,
 modes:['wheel','gamepad'],features:['tilt','rumble','lcd','sound','rpm','shift lights'],
 controls:{move:['stick.left','dpad'],gas:['trigger.right','dpad.up'],brake:['trigger.left','face.east','dpad.down'],primary:'boost',boost:'face.south',
  drift:'face.west',reset:['face.north','menu.select'],gearDown:'shoulder.left',gearUp:'shoulder.right',menu:'menu.start'},
 instructions:{
  wheel:'Tilt to steer. GAS drives and stays where you leave it; BRAKE slows down. Hold DRIFT through a bend, then let go for a boost. Cut across the yellow apex of each bend at speed to fill your boost, and BOOST fires it. START opens the menu.',
  gamepad:'Left stick steers. R2 drives; L2 slows down. Hold DRIFT through a bend, then let go for a boost. Cut across the yellow apex of each bend at speed to fill your boost, and BOOST fires it. START opens the menu.',
  keyboard:'Arrow keys drive and steer. Hold X through a bend, then let go for a boost. Cut across the yellow apex of each bend at speed to fill your boost, and Space fires it. Enter opens the menu.'
 },
 // The same, one control to a line.
 help:{
  wheel:[['Tilt','Steer'],['GAS','Drive'],['BRAKE','Slow down'],['DRIFT','Slide for a boost'],['BOOST','Fire your stored boost'],['START','Menu']],
  gamepad:[['Left stick','Steer'],['R2','Drive'],['L2','Slow down'],['DRIFT','Slide for a boost'],['BOOST','Fire your stored boost'],['RESET','Back on track: +2 seconds'],['START','Menu']],
  keyboard:[['← →','Steer'],['↑','Drive'],['↓','Slow down'],['X','Slide for a boost'],['Space','Fire your stored boost'],['Y','Back on track: +2 seconds'],['Enter','Menu']]
 }
};
/** From this much stored boost on, BOOST fires; then it burns to the end. */
const BOOST_NEEDS=.05;
// The wheel this game asks for: DRIFT by the brake, BOOST by the gas, its ring the stored boost.
const COCKPIT=Object.freeze({left:{button:'face.west',label:'DRIFT',look:'tire'},right:{button:'face.south',label:'BOOST',look:'boost',needs:BOOST_NEEDS}});
/** A driver's START menu. The others race on while it is open. RESET CAR is there when it can do something. */
export const raceMenu=(s,c)=>[{id:'resume',label:'RESUME',help:'Drive on.'},
 ...(s.phase==='play'&&!(c?.recovery>0)?[{id:'reset',label:'RESET CAR',value:'+2 SEC',help:'Back on the track.'}]:[])];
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
 // CPUs line up in front and people behind them, so the race starts with cars to catch.
 const grid=[...s.players.filter(p=>p.bot),...s.players.filter(p=>!p.bot)];
 s.cars=s.players.map(p=>{
  // Two by two behind the line, the first row closest to it.
  const i=grid.indexOf(p),back=Math.round((34+Math.floor(i/2)*54)/T.step),k=T.n-back,side=i%2?-19:19;
  return {...p,x:round(T.x[k]+T.nx[k]*side),y:round(T.y[k]+T.ny[k]*side),angle:round(Math.atan2(T.ty[k],T.tx[k])),s:k,speed:0,lap:0,nextGate:1,
   boost:0,charge:.4,drift:false,driftTime:0,driftLevel:0,slip:0,steer:0,finished:null,offroad:false,pedals:true,gas:0,brake:0,lapStart:0,lastLap:null,bestLap:null,
   gear:1,rpm:0,manual:0,firing:false,connected:true,paused:false,retired:false,penalty:0,recovery:0,bumpCooldown:0,notice:null,draft:0,place:i+1,startGas:null,apex:0,apexBest:0,apexHits:0,apexMiss:null,
   mode:p.source==='keyboard'||p.id==='keyboard'?'keyboard':p.source==='gamepad'||p.controllerMode==='gamepad'?'gamepad':'wheel',motion:null,
   skill:p.bot?Math.round((.95+g.rng()*.07)*1000)/1000:1,
   // CPU temperament: how readily it leans on a rival alongside.
   ...(p.bot?{aggression:round(g.rng()),lane:0,passFor:0,stuck:0}:{})};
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
const STEER=2.75;
/** How fast a car can turn (rad/s) on full lock at speed v, as step() turns it. */
const yawLimit=v=>STEER*clamp(v/90,.25,1)/(1+v/700);
/** The fastest speed at which a car on 86% lock still follows a bend of this curvature. */
function cornerSpeed(kappa){const a=.86*STEER/Math.max(Math.abs(kappa),1e-5);return (-1+Math.sqrt(1+4*a/700))*350;}
let PLAN=null;
/** The racing line and, for each sample, the speed to carry there: each bend's own limit, and
 *  the braking before it worked backward from the next one. */
function plan(T){
 if(PLAN?.T===T)return PLAN;
 const L=racingLine(T),n=T.n,v=new Float64Array(n);
 for(let k=0;k<n;k++)v[k]=Math.min(BOOST_TOP,cornerSpeed(L.curve[k]));
 for(let r=0;r<2;r++)for(let k=n-1;k>=0;k--)v[k]=Math.min(v[k],Math.sqrt(v[(k+1)%n]**2+2*560*T.step));
 return PLAN={T,off:L.off,curve:L.curve,v};
}
/** Steering (a fraction of full lock) that carries the car through (tx,ty): pure pursuit. */
function pursue(c,tx,ty,drift){
 const dx=tx-c.x,dy=ty-c.y,d=Math.hypot(dx,dy)||1,alpha=angleDiff(Math.atan2(dy,dx),c.angle);
 return clamp(2*Math.sin(alpha)/d*Math.max(c.speed,30)/(yawLimit(c.speed)*(drift?1.45:1)),-1,1);
}

// CPU drivers: they follow the racing line at the speed each bend allows and brake in time for
// the next one. A car ahead in their path is passed on the side with more room, and the move is
// held long enough to see. Rough drivers lean on whoever is alongside. Hairpins are drifted for
// a boost, stored boost is fired on the straights, and a car stuck in the sawdust resets.
function botInput(g,T,c,index,dt,push=1){
 const s=g.public,P=plan(T),n=T.n,k=c.s|0,lim=T.half-14,mine=lateral(T,k,c.x,c.y),buttons=Array(16).fill(0);
 let lean=0,blocked=null,target=null;
 const near=[];
 c.passFor=round(Math.max(0,(c.passFor||0)-dt));
 for(const o of s.cars){
  if(o===c||o.finished!==null||o.retired||away(o))continue;
  let along=((o.s-k)%n+n)%n;if(along>n/2)along-=n;
  if(along<-10||along>30)continue;
  const theirs=lateral(T,o.s|0,o.x,o.y),side=theirs-mine;near.push({o,along,theirs});
  if(along>2&&along<16&&Math.abs(side)<32&&o.speed<c.speed+5&&(!blocked||o.speed<blocked.speed))blocked=o;
  if(along>2&&along<30&&Math.abs(side)<34&&c.speed>o.speed-25&&(!target||along<target.along))target={o,along,theirs};
  if(Math.abs(along)<=6&&Math.abs(side)>16&&Math.abs(side)<48&&c.aggression>.5&&s.time>4)lean=Math.sign(side)*.3*c.aggression;
 }
 // Pass on the side with more room, unless someone is already there; hold the move a moment.
 if(target&&!c.passFor){
  const room=dir=>{const lane=target.theirs+dir*36;return Math.abs(lane)<=lim+6&&!near.some(x=>x!==target&&x.o!==target.o&&x.along>-8&&x.along<20&&Math.abs(x.theirs-lane)<26);};
  const first=target.theirs>P.off[(k+20)%n]?-1:1;
  const dir=room(first)?first:room(-first)?-first:0;
  if(dir){c.lane=dir;c.passFor=1.2;}
 }
 if(!c.passFor)c.lane=0;
 const ahead=(k+Math.round(8+c.speed*.075))%n;
 const habit=Math.sin(s.time*.6+index*1.7)*60*(1-c.skill);
 const off=clamp(P.off[ahead]+c.lane*36+habit,-lim,lim);
 let steer=clamp(pursue(c,T.x[ahead]+T.nx[ahead]*off,T.y[ahead]+T.ny[ahead]*off,c.drift)+lean,-1,1);
 // Pace: the planned speed, a touch under it for the less skilled; a CPU trailing the people
 // carries more of it through the bends as well (the catch-up push).
 let vt=P.v[(k+4)%n]*(.96+(c.skill-.95)*.8)*Math.max(1,push);
 // Boxed in behind a slower car: ease off rather than run into its back.
 if(blocked&&!c.passFor)vt=Math.min(vt,blocked.speed*.97);
 if(c.speed<vt)buttons[7]=1;else if(c.speed<vt*1.05)buttons[7]=.35;
 if(c.speed>vt*1.08)buttons[6]=clamp((c.speed-vt)/80,.3,1);
 else if(blocked&&!c.passFor&&c.speed>blocked.speed+10)buttons[6]=.4;
 // Drift the tight bends; let go as the bend opens for the boost.
 let bend=0;for(let i=4;i<26;i+=2)bend=Math.max(bend,Math.abs(P.curve[(k+i)%n]));
 if(c.speed>110&&(c.drift?bend>1/150:bend>1/100&&Math.abs(steer)>.35))buttons[2]=1;
 // Boost on a clear straight: at once to attack a car ahead, otherwise when the meter is as full
 // as this driver likes it (calm drivers save up), and then the whole charge in one go.
 let open=true;for(let i=0;i<70&&open;i+=5)open=P.v[(k+i)%n]>=TOP*.98;
 if(open&&Math.abs(steer)<.3&&!buttons[6]&&(c.firing||c.charge>(target?.3:.45+.5*(1-c.aggression))))buttons[0]=1;
 // A car that cannot get going (wedged, or deep in the sawdust facing the wrong way) resets.
 c.stuck=round(s.time>2&&(c.speed<30||c.offroad&&c.speed<70)?(c.stuck||0)+dt:Math.max(0,(c.stuck||0)-dt));
 if(c.stuck>2){c.stuck=0;recover(g,c);}
 return {axes:[steer,0,0,0],buttons};
}
function notice(car,s,text,seconds=1.6){car.notice={text,until:s.time+seconds};}
// Apex streak: crossing a bend's apex on its inside, still carrying speed, adds to a streak. Each
// apex in a row stores more boost and the third fires it; running wide or lifting breaks the
// streak. The inside of each bend is also where the grass begins, so cutting it close is the risk.
// CPU drivers earn the same streak, charge and boost, silently: no words, buzz, bursts or tags, and
// nothing in the results, so the apexes never make the people faster than the field.
function apexCheck(g,c,T,prev,k){
 const s=g.public,n=T.n,moved=((k-prev)%n+n)%n,quiet=!!c.bot;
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
   if(quiet)continue;
   notice(c,s,c.apex>=3?`APEX x${c.apex} BOOST!`:c.apex===2?'APEX x2 +BOOST':'APEX! +BOOST',1.3);
   feedback(g,c,c.apex>=3?'game.boost':'game.pickup',.22+Math.min(c.apex,5)*.05,.25,c.apex>=3?140:90);
   s.effects.push({kind:'apex',id:c.id,apex:index,x:ax,y:ay,streak:c.apex,color:c.color,life:.9});
  }else{
   const lost=c.apex;c.apex=0;c.apexMiss={apex:index,why:wide?'wide':'slow',at:round(s.time),lost};
   if(quiet)continue;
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
 endMenus(s.cars);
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
  const raw=inputFor(inputs,c.id),edge=buttonEdges(g,c.id,raw);
  if(playerMenu(g,c,raw,edge,raceMenu(s,c),c.mode,row=>{if(row==='reset')recover(g,c);}))continue;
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
  for(const c of humans){
   // Whoever has the menu open, or is away, holds no gas: the arrow of a menu is not a pedal.
   const gas=c.paused||away(c)?0:pedalsOf(afterMenu(c,inputFor(inputs,c.id))).gas;
   c.gas=round(gas);if(gas<.3)c.startGas=null;else if(c.startGas===null)c.startGas=round(s.countdown);
  }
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
  // Catch-up: people behind the leading person get up to 10% more pace; CPUs ease off when they
  // pull away from the best person and push when they fall behind the last one, harder the
  // further back and through the bends too, since a person on an apex streak is quick.
  const behind=c.bot?0:Math.min(4,c.place-1),me=progress(T,c);
  let push=1;
  if(c.bot&&people.length){if(me-lead>.2)push=.86;else if(me-lead>.08)push=.93;else if(me<last-.15)push=1.16;else if(me<last-.05)push=1.10;}
  const input=c.bot?botInput(g,T,c,s.cars.indexOf(c),dt,push):afterMenu(c,inputFor(inputs,c.id)),steerIn=movement(input)[0],{gas:pedal,brake}=pedalsOf(input);
  c.gas=round(pedal);c.brake=round(brake);
  c.boost=Math.max(0,c.boost-dt);c.recovery=Math.max(0,c.recovery-dt);c.bumpCooldown=Math.max(0,c.bumpCooldown-dt);c.manual=Math.max(0,c.manual-dt);
  // BOOST spends the stored boost while held; pressing it kicks in at once.
  const firing=(input.buttons?.[0]||0)>.5&&(c.firing?c.charge>0:c.charge>=BOOST_NEEDS)&&!brake;
  if(firing){if(!c.firing){c.boost=Math.max(c.boost,.3);feedback(g,c,'game.boost',.35,.25,120);}c.charge=Math.max(0,c.charge-dt/1.6);c.boost=Math.max(c.boost,.12);}
  c.firing=firing;
  const here=locate(T,c),k=here.k,wasOff=c.offroad;
  c.offroad=here.distance>T.half+4;
  if(c.offroad&&!wasOff&&c.speed>80){notice(c,s,'OFF TRACK');feedback(g,c,'game.hit',.35,.2,110);}
  const pace=c.skill*(1+.025*behind)*push;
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
  // Hands near the centre: the car follows its lane round the bends and eases off before one it
  // would not make. A firm steer is never overruled.
  if(!c.bot&&c.speed>40){
   const hands=1-clamp(Math.abs(steerIn)/.45,0,1);
   if(hands>0){
    const P=plan(T),aimK=(k+10+Math.round(c.speed*.06))%T.n,side=lateral(T,k,c.x,c.y);
    const keep=clamp((side+P.off[aimK])/2,-(T.half-14),T.half-14),ax=T.x[aimK]+T.nx[aimK]*keep,ay=T.y[aimK]+T.ny[aimK]*keep;
    const assist=pursue(c,ax,ay,c.drift)*yawLimit(c.speed)*(c.drift?1.45:1);
    turn+=(assist-turn)*hands;
    const safe=P.v[(k+6)%T.n]*.94;
    if(c.speed>safe&&c.boost<=0)c.speed-=(c.speed-safe)*Math.min(1,dt*3)*hands;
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
  if(s.phase==='play')apexCheck(g,c,T,prev,k);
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
  if(d>=36)continue;
  // Two cars can occupy exactly the same point after a recovery. Give them a stable normal.
  if(d<1e-8){dx=1;dy=0;d=1;}
  const push=(36-d)/2,fresh=!a.bumpCooldown||!b.bumpCooldown;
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
 if(event==='menu')return tapMenu(c,payload);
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
 if(!message&&mode==='wheel'&&c?.motion){
  const {tilt,receiving}=c.motion;
  if(tilt==='needs-permission')message='TAP THE WHEEL';
  else if(tilt==='on'&&!receiving)message='MOVE YOUR PHONE';
  else if(tilt!=='on')message='DRAG THE WHEEL';
 }
 if(!message&&s.phase==='countdown')message=`HOLD ${keys.gas==='↑'?'UP':keys.gas} AT GREEN`;
 else if(!message&&c?.drift)message=c.driftLevel===2?'LET GO: BIG BOOST':c.driftLevel?'LET GO: BOOST':'DRIFTING';
 else if(!message&&c?.apex)message=`APEX STREAK x${c.apex}`;
 else if(!message)message=c?.charge>=.3?(mode==='keyboard'?'BOOST READY: SPACE':'BOOST READY'):(mode==='keyboard'?'DRIFT (X) FOR BOOST':'DRIFT FOR BOOST');
 if(c?.connected===false)message='RECONNECT TO RACE';
 else if(c?.finished!==null&&c?.finished!==undefined)message=`FINISH ${c.finished.toFixed(1)}S`;
 else if(s.phase==='end')message='DID NOT FINISH';
 else if(s.finishDeadline!==null)message=`FINISH IN ${Math.max(0,Math.ceil(s.finishDeadline-s.time))}S`;
 // A wheel's BOOST key has the stored boost as a ring. Phones that show the ring leave the display's meter out.
 const wheel=mode==='wheel',top=`LAP ${lap}/${s.laps}`.padEnd(10)+place.padStart(10);
 const lcd=c?.menu?menuLines(c,raceMenu(s,c)):[top,`BOOST [${bar(c?.charge||0,12)}]`,message].map(line=>line.slice(0,20));
 return {...gamepadView(g,id,definition.instructions[mode]||definition.instructions.wheel),title:definition.name,completeControls:true,motion:'steering',modes:definition.modes,
  faceLabels:{'face.south':'BOOST','face.east':'BRAKE','face.west':'DRIFT','face.north':'RESET'},
  captions:{'stick.left':'Steer','trigger.right':'Gas','trigger.left':'Brake','face.south':'Boost','face.east':'Brake','face.west':'Hold to drift','face.north':'Back on track +2s',
   'shoulder.left':'Gear down','shoulder.right':'Gear up','dpad.up':'Gas','dpad.down':'Brake','menu.select':'Back on track +2s','menu.start':'Menu'},
  ...(wheel?{cockpit:COCKPIT}:{}),...menuFields(c,raceMenu(s,c)),
  instruments:{lcd,rpm:c?.rpm||0,shift:!!c&&c.rpm>.9&&c.gear<3,...(wheel?{charge:{'face.south':ringLevel(c?.charge)}}:{})}};
}
export function connect(host,game,options){
 // A seat's current tilt state, before any status event arrives.
 for(const c of game.public.cars){const motion=!c.bot&&host.players?.get?.(c.id)?.motion;if(motion)c.motion={tilt:motion.tilt,receiving:!!motion.receiving};}
 const valid=mode=>['wheel','gamepad','keyboard'].includes(mode);
 for(const c of game.public.cars)if(!c.bot&&valid(options?.modes?.[c.id]))c.mode=options.modes[c.id];
 const binding=connectGame(host,game,{definition,step,event,view},options);
 // The phone reports a MENU mode change; key names on the TV and LCD follow it.
 binding.setMode=(id,mode)=>{const c=game.public.cars.find(c=>c.id===id);if(!c||c.bot||!valid(mode))return false;c.mode=mode;binding.sync(true);return true;};
 return binding;
}
/** The open START menus on the shared screen, over the infield board, where no car is hidden. One person's menu is
 *  large. In a race of several, whoever holds a phone reads the menu there; a gamepad's or keyboard's is here. */
export function drawRaceMenus(ctx,s){
 const people=s.cars.filter(c=>!c.bot&&!c.retired),solo=people.length===1,source=c=>s.players.find(p=>p.id===c.id)?.source;
 if(s.phase==='end')return;
 if(s.paused){ctx.fillStyle='rgba(18,6,10,0.5)';ctx.fillRect(-2000,-2000,5280,4720);}
 const open=people.filter(c=>c.menu&&c.connected!==false&&(solo||!menuOnPhone(c.mode,source(c)))),n=open.length;
 // Up to three stand side by side, more in two rows. Every one of them is there.
 const rows=n>3?2:1,columns=Math.ceil(n/rows),k=solo?1:[.86,.62,.5][n-1]||.42,wide=432*k+14,high=402*k+12;
 open.forEach((c,i)=>{
  const row=Math.floor(i/columns),inRow=Math.min(columns,n-row*columns);
  ctx.save();
  ctx.translate(640-(inRow*wide-14)/2+i%columns*wide,(solo?192:rows>1?196:210)+row*high);ctx.scale(k,k);
  drawMenu(ctx,c,raceMenu(s,c),{x:0,y:0,title:solo?'Paused':`${c.name} waits`,foot:menuFoot(c.mode,source(c)),accent:solo?'#f2c25a':c.color||'#f2c25a',ink:'#1a0d10',panel:'rgba(28,13,19,0.95)',text:'#fff4d6',soft:'#dcc9a8',font:FONTS.ui});
  ctx.restore();
 });
}
// Hosts that run createScene already have the complete frame, menus included, and pass it through the fx hook.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 renderGame(ctx,state,{...options,fx:{...options.fx,draw(layer,paper,s){if(layer==='hud')drawRaceMenus(paper,s);}}});
}
