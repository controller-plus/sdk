import {base,countdown,end,inputFor,movement,press,clamp,distance,withGameFeedback,phonePhase} from './common.mjs';
import {renderGame} from './render.mjs';
import {bindConnections} from './connections.mjs';
// The seamless-network recipe: freeze only an away ship (see connections.mjs); connect() below pauses the crew instead.
export function connections(g,room,inputs){return bindConnections(g,room,inputs,'ships');}

export const definition={
 bots:true,id:'orbit-crew',name:'Orbit Crew',genre:'Team space battle',
 description:'Guard the reactor through three waves, then face the mothership. Your ship aims for you: hold FIRE to shoot, and SHIELD to knock shots back.',
 players:'1–6',minPlayers:1,maxPlayers:6,duration:150,privateView:'gamepad',
 modes:['gamepad'],features:['rumble','lcd','sound'],controller:{kind:'gamepad',layout:'compact',move:'stick'},
 controls:{move:['stick.left','dpad'],aim:'stick.right (optional)',primary:'fire',secondary:'shield',west:'dash',fire:['face.south','trigger.right'],shield:['face.east','trigger.left'],dash:['face.west','stick.left.press']},
 help:{gamepad:[['Left stick','Fly'],['FIRE','Hold to shoot'],['SHIELD','Knock shots back'],['DASH','Quick dodge'],['Two shields','Together they blast enemies'],['Green cross','Repairs the reactor']],keyboard:[['Arrow keys','Fly'],['Space','Hold to shoot'],['Shift','Knock shots back'],['X','Quick dodge'],['Green cross','Repairs the reactor']]},
 instructions:{
  gamepad:'Left stick flies. Hold FIRE to shoot: your ship aims at enemies in front of it. Hold SHIELD to knock enemy shots back; raise it just as a shot hits for a perfect parry, which sends back a gold shot for double damage. Hold SHIELD beside a crewmate who holds theirs and a link beam joins you; keep holding together and it blasts every small enemy around you. A CPU crewmate comes to link when you hold SHIELD. DASH is a quick dodge. Fly through a green cross to repair the reactor. With a right stick you can aim yourself.',
  keyboard:'Arrows or WASD fly. Hold Space or E to shoot: your ship aims at enemies in front of it. Hold Shift or Q to knock enemy shots back; press it just as a shot hits for a perfect parry. Hold it beside a crewmate who holds theirs: the link charges, then blasts the enemies around you. X dashes. Fly through a green cross to repair the reactor.',
 },
};

// The 960 x 640 battlefield. Numbers are pixels and seconds.
export const CORE={x:480,y:320,radius:34,max:20};
export const HULL=3;
export const SHIP={speed:245,shieldSpeed:175,radius:15,grip:14};
export const GUN={every:.13,speed:780,life:.5,range:340,turn:7,cone:1.15,stickCone:.22};
export const SHIELD={radius:42,drain:34,refill:28,raise:10};
export const DASH={time:.2,speed:650,cooldown:1};
export const BOLT={speed:165,reflect:440,radius:9,life:9,hurt:3};
export const RESPAWN=3,SAFE=1.6,WARN=1.7,BREAK=3;
// A perfect parry: a shield raised this soon before a shot reaches it sends back a gold shot.
// Near the reactor it is also a save.
export const PARRY={window:.35,hurt:6,speed:560,refund:15,save:150};
// Two raised shields this close link. Held together for `charge` seconds the link blasts
// everything small within `radius` of its middle; the pair then rests for `rest` seconds.
// Holding SHIELD for `call` seconds calls a CPU crewmate to link. Linked shields drain at `share`.
export const LINK={range:220,min:24,call:.4,charge:1.2,radius:210,rest:4,gunship:3,mother:5,share:.4};
export const KINDS={
 drone:{hp:1,speed:64,radius:15,damage:1,score:10,hunt:150},
 charger:{hp:2,speed:76,radius:17,damage:2,score:20,range:255,windup:.85,rush:400,kit:.15},
 gunship:{hp:5,speed:58,radius:22,damage:2,score:30,orbit:292,every:2.4,aim:.65,kit:.6},
 mother:{hp:50,speed:36,radius:54,damage:4,score:200,orbit:250,every:3.4,aim:.85,spawn:7},
};
// Each wave is a list of groups: [seconds after the wave starts, kind, count]. Every group is
// announced at the edge it comes from WARN seconds before it arrives.
export const WAVES=[
 {name:'Space bugs',groups:[[.8,'drone',6],[5,'drone',7],[9,'gunship',1],[12.5,'drone',8],[17,'drone',6],[19,'gunship',1],[23,'drone',8]]},
 {name:'Gunships',groups:[[.8,'drone',8],[4,'charger',3],[7,'gunship',2],[10.5,'drone',9],[13.5,'charger',3],[17,'gunship',3],[21,'drone',10],[24,'charger',4]]},
 {name:'The mothership',groups:[[.8,'drone',9],[3,'mother',1],[7,'charger',3],[11,'gunship',2],[15,'drone',10],[19,'charger',4],[24,'gunship',2],[29,'drone',10]]},
];
const buttons=[{id:'face.south',label:'FIRE'},{id:'face.east',label:'SHIELD'},{id:'face.west',label:'DASH'}];
const TAU=Math.PI*2;
const angleTo=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const turnToward=(from,to,max)=>{const d=Math.atan2(Math.sin(to-from),Math.cos(to-from));return from+clamp(d,-max,max);};

// A bounded, JSON-safe outbox. connect() uses public SDK methods to deliver it; a host with
// its own loop can drain feedback() after step(), and send each cue and rumble itself.
function cue(g,id,name,low,high,durationMs,priority=1){
 const s=g.public,p=s.players.find(p=>p.id===id);if(!p||p.bot||p.connected===false)return;
 const previous=g.feedbackAt[id];if(previous&&s.time-previous.at<(priority===1?.24:.12)&&priority<=previous.priority)return;
 g.feedbackAt[id]={at:s.time,priority};
 const frame={playerId:id,cue:name,rumble:{low,high,durationMs},id:`orbit-${++g.feedbackId}`,at:s.time,priority};
 const pending=g.secret.feedback.findIndex(e=>e.playerId===id&&e.at===s.time);if(pending>=0)g.secret.feedback.splice(pending,1);
 g.secret.feedback.push(frame);if(g.secret.feedback.length>64)g.secret.feedback.shift();
}
function crewCue(g,...args){for(const p of g.public.players)cue(g,p.id,...args);}
function burst(s,x,y,color,kind='hit'){s.effects.push({x,y,color,kind,life:.35});if(s.effects.length>40)s.effects.shift();}
// Words on the TV for a moment: a perfect parry, a reactor save, a link kill.
function callout(s,kind,x,y,p,extra={}){s.calloutId=(s.calloutId||0)+1;(s.callouts||=[]).push({n:s.calloutId,kind,x:Math.round(x),y:Math.round(y),id:p?.id??null,color:p?.color||'#ffffff',life:1.1,...extra});if(s.callouts.length>12)s.callouts.shift();}
// Waves grow with the crew. A CPU crewmate counts for three quarters of a player.
const crewSize=s=>Math.max(1,s.ships.reduce((n,p)=>n+(p.bot?.75:1),0));
const away=p=>p.connection?.state==='reconnecting';
const flying=p=>p.hp>0&&!(p.respawn>0)&&!away(p);

function finish(g,won,reason){
 const s=g.public;
 s.bolts=[];s.warnings=[];
 end(g,{reason,won,wave:s.wave,parries:s.ships.reduce((n,p)=>n+(p.parries||0),0),linkKills:s.linkKills||0,blasts:s.blasts||0,scores:s.ships.map(p=>({id:p.id,name:p.name,score:p.score,kills:p.kills||0,blocks:p.blocks||0,parries:p.parries||0,linkKills:p.linkKills||0}))});
 crewCue(g,won?'game.win':'game.lose',won?.55:.85,won?.8:.25,won?420:500,5);
}

export function create(players,seed,options={}){
 const g=base(definition.id,players,seed),s=g.public,n=players.length;
 Object.assign(s,{width:960,height:640,core:{x:CORE.x,y:CORE.y,hp:CORE.max,max:CORE.max},wave:1,maxWaves:clamp(Math.round(options.waves||WAVES.length),1,WAVES.length),
  waveName:WAVES[0].name,waveAt:0,waveClock:0,between:0,limit:options.limit||null,enemies:[],bullets:[],bolts:[],kits:[],warnings:[],effects:[],seen:{},pausedFor:[],links:[],callouts:[],linkKills:0,blasts:0,linkCharge:{},
  support:{modes:definition.modes,features:definition.features,instructions:definition.instructions}});
 s.ships=s.players.map((p,i)=>{
  const a=-Math.PI/2+i*TAU/n;
  return {...p,x:CORE.x+Math.cos(a)*120,y:CORE.y+Math.sin(a)*120,vx:0,vy:0,aim:a,heading:a,target:null,hp:HULL,respawn:0,invulnerable:0,shield:false,charge:100,
   dash:0,dashCooldown:0,dashX:0,dashY:0,cooldown:0,kills:0,blocks:0,downs:0,shieldAt:null,parries:0,linkKills:0};
 });
 Object.assign(g,{nextId:1,feedbackId:0,feedbackAt:{},held:{},queue:[]});g.secret.feedback=[];
 startWave(g,1,false);
 return g;
}

function startWave(g,wave,announce=true){
 const s=g.public,n=crewSize(s),plan=WAVES[wave-1];
 Object.assign(s,{wave,waveName:plan.name,waveAt:s.time,waveClock:0,between:0});
 // Groups come from all sides in turn: each one about 130 degrees on from the last.
 const first=g.rng()*TAU;
 g.queue=plan.groups.map(([at,kind,count],i)=>({at,kind,count:scaled(kind,count,n),warned:false,spawned:false,angle:(first+i*2.3+(g.rng()-.5)*.5)%TAU}));
 s.waveTotal=g.queue.reduce((sum,group)=>sum+group.count,0);s.waveLeft=s.waveTotal;
 if(announce){crewCue(g,'game.ready',.5,.75,260,3);for(const p of s.ships)if(p.hp>0){p.charge=100;p.hp=HULL;}}
}
function scaled(kind,count,n){
 if(kind==='mother')return 1;
 if(kind==='gunship')return count+Math.floor((n-1)/2);
 return Math.round(count*(1+.55*(n-1)));
}
function edgePoint(angle,margin){
 const c=Math.cos(angle),s=Math.sin(angle),k=Math.min(c?(480-margin)/Math.abs(c):Infinity,s?(320-margin)/Math.abs(s):Infinity);
 return {x:CORE.x+c*k,y:CORE.y+s*k};
}
function spawnGroup(g,group){
 const s=g.public,n=crewSize(s),k=KINDS[group.kind],c=Math.cos(group.angle),sn=Math.sin(group.angle);
 for(let i=0;i<group.count;i++){
  const spread=(i-(group.count-1)/2)*34,back=Math.floor(i/5)*42;
  const x=CORE.x+c*(560+back)-sn*spread,y=CORE.y+sn*(390+back)+c*spread;
  const hp=group.kind==='mother'?Math.round(k.hp*(1+.55*(n-1))):group.kind==='gunship'&&n>3?k.hp+1:k.hp;
  s.enemies.push({id:g.nextId++,kind:group.kind,x,y,vx:0,vy:0,hp,max:hp,state:'approach',timer:group.kind==='gunship'||group.kind==='mother'?.9+g.rng()*.6:0,
   orbit:Math.atan2(y-CORE.y,x-CORE.x),dir:g.rng()<.5?-1:1,aim:Math.atan2(CORE.y-y,CORE.x-x),charging:0,target:null,spawnAt:0,seed:g.rng()*TAU});
  if(group.kind==='mother')s.seen.mother??=s.time;
 }
}

function hitShip(g,p,damage,from){
 const s=g.public;
 if(!flying(p)||p.invulnerable>0||p.dash>0)return false;
 if(p.shield){p.charge=Math.max(0,p.charge-12*damage);burst(s,p.x,p.y,'#9fe8ff','block');cue(g,p.id,'ui.confirm',.2,.65,70,2);return false;}
 p.hp=Math.max(0,p.hp-damage);p.invulnerable=.9;
 burst(s,p.x,p.y,p.color,'damage');cue(g,p.id,'game.hit',p.hp<=0?.95:.7,.4,p.hp<=0?360:180,4);
 if(p.hp<=0){p.shield=false;p.respawn=RESPAWN;p.downs++;p.vx=p.vy=0;}
 return true;
}
function damageEnemy(g,e,amount,ownerId){
 const s=g.public;
 if(e.hp<=0)return;
 e.hp-=amount;
 const owner=s.ships.find(p=>p.id===ownerId);
 if(e.hp>0){if(owner)cue(g,owner.id,'game.hit',.08,.3,40,1);return;}
 e.hp=0;burst(s,e.x,e.y,owner?.color||'#fff',e.kind==='mother'?'boom':'kill');s.waveLeft=Math.max(0,s.waveLeft-1);
 if(owner){owner.score+=KINDS[e.kind].score;owner.kills++;cue(g,owner.id,'game.hit',.14,e.kind==='mother'?.9:.55,e.kind==='mother'?400:80,e.kind==='mother'?4:1);}
 const kit=KINDS[e.kind].kit||0;
 if(kit&&s.core.hp<s.core.max&&s.kits.length<2&&g.rng()<kit){s.kits.push({id:g.nextId++,x:clamp(e.x,40,920),y:clamp(e.y,40,600),life:10});s.seen.kit??=s.time;}
 if(e.kind==='mother'){
  // The swarm falls with its mothership.
  for(const other of s.enemies)if(other.hp>0){other.hp=0;burst(s,other.x,other.y,'#ffd36b','kill');}
  s.bolts=[];s.waveLeft=0;crewCue(g,'game.explosion',.9,.6,450,4);
 }
}

// The gun locks onto the closest threat in range inside a cone around the way the ship points
// (or the right stick); an enemy near the reactor counts as closer.
function pickTarget(s,p,dir,cone){
 let best=null,score=Infinity;
 for(const e of s.enemies){
  if(e.hp<=0||e.x<-30||e.x>990||e.y<-30||e.y>670)continue;
  const d=distance(p,e);if(d>GUN.range+KINDS[e.kind].radius)continue;
  const off=Math.abs(Math.atan2(Math.sin(angleTo(p,e)-dir),Math.cos(angleTo(p,e)-dir)));if(off>cone+Math.atan2(KINDS[e.kind].radius,d))continue;
  const v=d+Math.max(0,distance(e,s.core)-150)*.4+(e.kind==='mother'?90:0)-(e.state==='rush'?140:0);
  if(v<score){score=v;best=e;}
 }
 return best;
}
function leadAngle(p,e){
 const t=distance(p,e)/GUN.speed;
 return Math.atan2(e.y+e.vy*t-p.y,e.x+e.vx*t-p.x);
}

// The CPU crewmate guards the side of the reactor away from the human players: it flies at the
// enemy closest to the reactor on that side, aims with its right stick, fires in bursts and
// blocks a shot only when it is close by. It rethinks a little under twice a second and takes
// a moment to find a new target after its last one is gone. It helps without carrying the crew.
export function botInput(g,p,index=0){
 const s=g.public,input={axes:[0,0,0,0],buttons:Array(16).fill(0)},mind=(g.minds||={})[p.id]||={until:0,threat:null};
 // A person holding SHIELD calls the CPU crewmate: it flies to their side and links shields.
 const caller=s.ships.filter(o=>!o.bot&&flying(o)&&o.shield&&o.shieldAt!=null&&s.time-o.shieldAt>=LINK.call&&distance(o,p)<420)
  .sort((a,b)=>distance(a,p)-distance(b,p))[0];
 if(caller&&p.charge>=20){
  const d=distance(caller,p)||1,want=LINK.range*.7,tx=caller.x+(p.x-caller.x)/d*want,ty=caller.y+(p.y-caller.y)/d*want,dx=tx-p.x,dy=ty-p.y,gap=Math.hypot(dx,dy);
  if(gap>6){input.axes[0]=dx/gap*Math.min(1,gap/50);input.axes[1]=dy/gap*Math.min(1,gap/50);}
  const resting=(s.links||[]).some(l=>(l.a===p.id||l.b===p.id)&&l.resting);
  if(d<LINK.range-10&&!resting)input.buttons[1]=1;
  mind.link=caller.id;return input;
 }
 mind.link=null;
 if(mind.threat!=null&&!s.enemies.some(e=>e.id===mind.threat&&e.hp>0)){mind.threat=null;mind.until=Math.min(mind.until,s.time+.35);}
 if(s.time>=mind.until){
  mind.until=s.time+.6;
  const people=s.ships.filter(o=>!o.bot&&flying(o)),bots=s.ships.filter(o=>o.bot),slot=bots.findIndex(o=>o.id===p.id);
  const across=people.length?Math.atan2(people.reduce((a,o)=>a+Math.sin(angleTo(s.core,o)),0),people.reduce((a,o)=>a+Math.cos(angleTo(s.core,o)),0))+Math.PI:index;
  const side=across+(slot-(bots.length-1)/2)*1.1;
  mind.threat=s.enemies.filter(e=>e.hp>0&&e.x>-20&&e.x<980&&e.y>-20&&e.y<660).reduce((a,e)=>{
   const off=Math.abs(Math.atan2(Math.sin(angleTo(s.core,e)-side),Math.cos(angleTo(s.core,e)-side)));
   const v=distance(e,s.core)+off/Math.PI*150+distance(e,p)*.3;return !a||v<a.v?{e,v}:a;
  },null)?.e.id??null;
 }
 const threat=s.enemies.find(e=>e.id===mind.threat&&e.hp>0),bolt=s.bolts.find(b=>!b.reflected&&distance(b,p)<70);
 let tx,ty;
 if(threat){tx=threat.x;ty=threat.y;}
 else{const a=s.time*.3+index*TAU/Math.max(1,s.ships.length);tx=s.core.x+Math.cos(a)*130;ty=s.core.y+Math.sin(a)*130;}
 const dx=tx-p.x,dy=ty-p.y,d=Math.hypot(dx,dy)||1,k=threat?(d>190?1:d>120?.25:-.35):Math.min(1,d/70);
 input.axes[0]=dx/d*k;input.axes[1]=dy/d*k;
 if(threat&&d<GUN.range){input.axes[2]=dx/d;input.axes[3]=dy/d;if((s.time+index*.7)%1.9<.85)input.buttons[0]=1;}
 if(bolt){input.buttons[1]=1;input.buttons[0]=0;}
 return input;
}

export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end'||!(dt>0)||!Number.isFinite(dt)||s.pausedFor?.length)return;
 // Split long host frames so collisions, fire rate and revive timers stay consistent.
 if(dt>1/30+1e-9){for(let left=Math.min(dt,1);left>1e-9&&s.phase!=='end';left-=1/30)step(g,inputs,Math.min(1/30,left));return;}
 // Ships fly and fire during the 3-2-1 already, so the controller answers from the first second.
 const counting=countdown(g,dt);
 if(counting&&s.phase==='play')crewCue(g,'game.ready',.45,.65,220,3);
 if(!counting)s.time+=dt;
 s.effects=s.effects.filter(e=>(e.life-=dt)>0);
 s.callouts=(s.callouts||[]).filter(c=>(c.life-=dt)>0);
 const n=crewSize(s),calm=s.core.hp<=s.core.max*.3?.82:1;
 // Waves: a short break, then each group is announced at its edge before it arrives.
 if(!counting&&s.between>0){s.between=Math.max(0,s.between-dt);if(!s.between)startWave(g,s.wave+1);}
 else if(!counting){
  s.waveClock+=dt;
  for(const group of g.queue){
   if(!group.warned&&s.waveClock>=group.at-WARN){
    group.warned=true;const at=edgePoint(group.angle,26);s.warnings.push({id:g.nextId++,x:at.x,y:at.y,angle:group.angle,kind:group.kind,count:group.count,arrive:s.time+Math.max(0,group.at-s.waveClock)});
    // Big ships are announced on the phones too.
    if(group.kind==='gunship'||group.kind==='mother')crewCue(g,'game.warning',.15,group.kind==='mother'?.7:.35,group.kind==='mother'?320:120,2);
   }
   if(!group.spawned&&s.waveClock>=group.at){group.spawned=true;spawnGroup(g,group);}
  }
  g.queue=g.queue.filter(group=>!group.spawned);
 }
 s.warnings=s.warnings.filter(w=>s.time<w.arrive+.4);
 // Ships.
 for(const [index,p] of s.ships.entries()){
  if(away(p)){p.shield=false;p.vx=p.vy=0;continue;}
  p.cooldown=Math.max(0,p.cooldown-dt);p.dashCooldown=Math.max(0,p.dashCooldown-dt);p.invulnerable=Math.max(0,p.invulnerable-dt);
  if(p.respawn>0){
   p.respawn=Math.max(0,p.respawn-dt);
   if(!p.respawn){const a=-Math.PI/2+index*TAU/n;Object.assign(p,{hp:HULL,x:s.core.x+Math.cos(a)*70,y:s.core.y+Math.sin(a)*70,vx:0,vy:0,aim:a,heading:a,charge:100,invulnerable:SAFE});burst(s,p.x,p.y,p.color,'revive');cue(g,p.id,'game.ready',.4,.8,280,4);}
   continue;
  }
  const input=p.bot?botInput(g,p,index):inputFor(inputs,p.id);
  let [mx,my]=movement(input);const len=Math.hypot(mx,my);if(len>1){mx/=len;my/=len;}
  const held=g.held[p.id]||{},dashKey=press(input,2)||press(input,10),wantsShield=press(input,1)||press(input,6),wantsFire=press(input,0)||press(input,7);
  if(dashKey&&!held.dash&&!p.dashCooldown){
   const dl=Math.hypot(mx,my);p.dashX=dl>.2?mx/dl:Math.cos(p.aim);p.dashY=dl>.2?my/dl:Math.sin(p.aim);
   p.dash=DASH.time;p.dashCooldown=DASH.cooldown;p.shield=false;burst(s,p.x,p.y,p.color,'dash');cue(g,p.id,'game.boost',.25,.65,90,1);
  }
  const raised=p.shield;
  p.shield=wantsShield&&p.dash<=0&&(p.shield?p.charge>0:p.charge>=SHIELD.raise);
  if(p.shield&&!raised)p.shieldAt=s.time;else if(!p.shield)p.shieldAt=null;
  // Linked shields share their power: each drains at LINK.share of the usual rate.
  const linked=p.shield&&(s.links||[]).some(l=>l.a===p.id||l.b===p.id);
  p.charge=clamp(p.charge+(p.shield?-SHIELD.drain*(linked?LINK.share:1):SHIELD.refill)*dt,0,100);if(!p.charge)p.shield=false;
  const speed=p.shield?SHIP.shieldSpeed:SHIP.speed,grip=1-Math.exp(-dt*SHIP.grip);
  if(p.dash>0){p.vx=p.dashX*DASH.speed;p.vy=p.dashY*DASH.speed;p.dash=Math.max(0,p.dash-dt);}
  else{p.vx+=(mx*speed-p.vx)*grip;p.vy+=(my*speed-p.vy)*grip;}
  p.x=clamp(p.x+p.vx*dt,22,938);p.y=clamp(p.y+p.vy*dt,22,618);
  // Aim: the right stick, else the way the ship flies. The gun locks onto a target in front.
  const ax=input.axes?.[2]||0,ay=input.axes?.[3]||0,manual=Math.hypot(ax,ay)>.3;
  if(!manual&&Math.hypot(mx,my)>.25&&p.dash<=0)p.heading=Math.atan2(my,mx);
  const dir=manual?Math.atan2(ay,ax):p.heading,target=pickTarget(s,p,dir,manual?GUN.stickCone:GUN.cone);
  const wanted=target?leadAngle(p,target):dir;
  p.aim=manual?wanted:turnToward(p.aim,wanted,dt*(target?30:11));p.target=target?.id??null;
  if(wantsFire&&!p.shield&&!p.cooldown){
   p.cooldown=GUN.every;const a=target?wanted:p.aim;
   s.bullets.push({id:g.nextId++,x:p.x+Math.cos(a)*20,y:p.y+Math.sin(a)*20,vx:Math.cos(a)*GUN.speed,vy:Math.sin(a)*GUN.speed,life:GUN.life,owner:p.id,color:p.color,target:target?.id??null});
  }
  for(const kit of s.kits)if(kit.life>0&&distance(kit,p)<32){
   kit.life=0;s.core.hp=Math.min(s.core.max,s.core.hp+2);p.hp=HULL;p.score+=15;burst(s,s.core.x,s.core.y,'#7dffb0','repair');burst(s,kit.x,kit.y,'#7dffb0','repair');crewCue(g,'game.pickup',.2,.6,150,2);
  }
  g.held[p.id]={dash:dashKey};
 }
 // Crewmates nudge each other apart instead of stacking.
 for(let i=0;i<s.ships.length;i++)for(let j=i+1;j<s.ships.length;j++){
  const a=s.ships[i],b=s.ships[j];if(!flying(a)||!flying(b))continue;
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy),gap=SHIP.radius*2;if(d>=gap)continue;
  const nx=d>1e-6?dx/d:1,ny=d>1e-6?dy/d:0,push=(gap-d)/2;
  a.x=clamp(a.x-nx*push,22,938);a.y=clamp(a.y-ny*push,22,618);b.x=clamp(b.x+nx*push,22,938);b.y=clamp(b.y+ny*push,22,618);
 }
 links(g,dt);
 // Enemies.
 for(const e of s.enemies){
  if(e.hp<=0)continue;
  const k=KINDS[e.kind],toCore=angleTo(e,s.core),d=distance(e,s.core);let vx=0,vy=0;
  if(e.kind==='drone'){
   // A drone that passes close to a ship goes for the ship instead.
   const prey=s.ships.filter(flying).reduce((a,p)=>distance(p,e)<k.hunt&&(!a||distance(p,e)<distance(a,e))?p:a,null);
   const a=prey?angleTo(e,prey):toCore+Math.sin(s.time*2.6+(e.seed||0))*.42*clamp((d-70)/200,0,1),v=k.speed*calm*(prey?1.25:1);vx=Math.cos(a)*v;vy=Math.sin(a)*v;
  } else if(e.kind==='charger'){
   if(!e.state||e.state==='approach'){vx=Math.cos(toCore)*k.speed*calm;vy=Math.sin(toCore)*k.speed*calm;if(d<=k.range){e.state='windup';e.timer=k.windup;e.aim=toCore;}}
   else if(e.state==='windup'){e.timer-=dt;e.aim=toCore;if(e.timer<=0)e.state='rush';}
   else{vx=Math.cos(e.aim)*k.rush*calm;vy=Math.sin(e.aim)*k.rush*calm;}
  } else {
   // Gunships and the mothership circle the reactor and fire slow shots at it, or at a ship that comes close.
   if(e.state==='approach'){vx=Math.cos(toCore)*k.speed*1.6;vy=Math.sin(toCore)*k.speed*1.6;if(d<=k.orbit)e.state='orbit';e.orbit=Math.atan2(e.y-s.core.y,e.x-s.core.x);}
   else{
    e.orbit+=(e.dir||1)*k.speed/k.orbit*dt*.9;
    const tx=s.core.x+Math.cos(e.orbit)*k.orbit,ty=s.core.y+Math.sin(e.orbit)*k.orbit*.86;vx=(tx-e.x)*2;vy=(ty-e.y)*2;
   }
   e.aim=toCore;e.timer-=dt;
   if(e.timer<=k.aim&&!e.charging&&d<k.orbit+90){
    const near=s.ships.filter(flying).find(p=>distance(p,e)<230);e.target=near?near.id:'core';e.charging=1;
   }
   if(e.charging){
    const target=e.target==='core'?s.core:s.ships.find(p=>p.id===e.target&&flying(p))||s.core;e.aim=angleTo(e,target);
    if(e.timer<=0){
     const fan=e.kind==='mother'?[-.24,0,.24]:[0];
     for(const offset of fan){const a=e.aim+offset;s.bolts.push({id:g.nextId++,x:e.x+Math.cos(a)*(k.radius+6),y:e.y+Math.sin(a)*(k.radius+6),vx:Math.cos(a)*BOLT.speed*calm,vy:Math.sin(a)*BOLT.speed*calm,owner:e.id,reflected:false,by:null,life:BOLT.life});}
     s.seen.bolt??=s.time;e.charging=0;e.timer=k.every;
    }
   }
   if(e.kind==='mother'&&e.state==='orbit'){
    e.spawnAt+=dt;
    if(e.spawnAt>=k.spawn){e.spawnAt=0;for(let i=0;i<2+Math.min(2,Math.floor(n/2));i++){const a=e.orbit+Math.PI+(i-1)*.5;s.enemies.push({id:g.nextId++,kind:'drone',x:e.x+Math.cos(a)*60,y:e.y+Math.sin(a)*60,vx:0,vy:0,hp:1,max:1,state:'approach',timer:0,orbit:0,dir:1,aim:toCore,charging:0,target:null,spawnAt:0,seed:g.rng()*TAU});s.waveLeft++;s.waveTotal++;}}
   }
  }
  e.vx=vx;e.vy=vy;e.x+=vx*dt;e.y+=vy*dt;
 }
 // Player shots bend toward their target, so a shot that leaves the ship on target lands.
 for(const b of s.bullets){
  if(b.life<=0)continue;
  const target=b.target!=null&&s.enemies.find(e=>e.id===b.target&&e.hp>0);
  if(target){const a=turnToward(Math.atan2(b.vy,b.vx),angleTo(b,target),GUN.turn*dt);b.vx=Math.cos(a)*GUN.speed;b.vy=Math.sin(a)*GUN.speed;}
  const before={x:b.x,y:b.y},travel=Math.min(dt,b.life);b.life-=dt;b.x+=b.vx*travel;b.y+=b.vy*travel;
  for(const e of s.enemies){
   if(e.hp<=0||segmentDistance(e.x,e.y,before,b)>=KINDS[e.kind].radius+4)continue;
   b.life=0;burst(s,b.x,b.y,b.color,'spark');damageEnemy(g,e,1,b.owner);break;
  }
 }
 // Enemy shots: a raised shield knocks them back at whoever fired them.
 for(const b of s.bolts){
  if(b.life<=0)continue;
  b.life-=dt;
  if(b.reflected){
   const owner=s.enemies.find(e=>e.id===b.owner&&e.hp>0),speed=b.power?PARRY.speed:BOLT.reflect;
   if(owner){const a=turnToward(Math.atan2(b.vy,b.vx),angleTo(b,owner),5*dt);b.vx=Math.cos(a)*speed;b.vy=Math.sin(a)*speed;}
  }
  b.x+=b.vx*dt;b.y+=b.vy*dt;
  if(b.x<-60||b.x>1020||b.y<-60||b.y>700){b.life=0;continue;}
  if(b.reflected){
   for(const e of s.enemies)if(e.hp>0&&distance(e,b)<KINDS[e.kind].radius+BOLT.radius){const hurt=b.power?PARRY.hurt:BOLT.hurt;b.life=0;burst(s,b.x,b.y,b.power?'#ffd36b':'#9fe8ff','kill');const by=s.ships.find(p=>p.id===b.by);if(by&&e.hp<=hurt)by.score+=10;damageEnemy(g,e,hurt,b.by);break;}
   continue;
  }
  let stopped=false;
  for(const p of s.ships){
   if(!flying(p))continue;
   const d=distance(p,b);
   if(p.shield&&d<SHIELD.radius+BOLT.radius){
    const owner=s.enemies.find(e=>e.id===b.owner&&e.hp>0),a=owner?angleTo(b,owner):Math.atan2(-b.vy,-b.vx);
    // Raised just in time: a perfect parry. The shot goes back gold, faster and twice as hard,
    // and the shield gets charge back instead of losing it.
    const perfect=p.shieldAt!=null&&s.time-p.shieldAt<=PARRY.window+1e-9,save=perfect&&distance(b,s.core)<PARRY.save,speed=perfect?PARRY.speed:BOLT.reflect;
    Object.assign(b,{reflected:true,by:p.id,vx:Math.cos(a)*speed,vy:Math.sin(a)*speed,life:3,...(perfect?{power:true}:{})});
    p.blocks++;p.score+=5;s.seen.block??=s.time;
    if(perfect){p.parries=(p.parries||0)+1;p.score+=save?25:15;p.charge=Math.min(100,p.charge+PARRY.refund);s.seen.parry??=s.time;burst(s,b.x,b.y,'#ffd36b','parry');callout(s,save?'save':'parry',b.x,b.y,p);cue(g,p.id,'game.unlock',.35,.85,110,3);}
    else{p.charge=Math.max(0,p.charge-6);burst(s,b.x,b.y,'#bff4ff','block');cue(g,p.id,'ui.confirm',.25,.75,80,2);}
    stopped=true;break;
   }
   if(d<SHIP.radius+BOLT.radius){b.life=0;hitShip(g,p,1,'bolt');stopped=true;break;}
  }
  if(stopped)continue;
  if(distance(b,s.core)<CORE.radius+BOLT.radius){b.life=0;hurtCore(g,1,b.x,b.y);}
 }
 // Contact: rammed ships, shields and dashes break small enemies; anything reaching the reactor damages it.
 for(const e of s.enemies){
  if(e.hp<=0)continue;
  const k=KINDS[e.kind];
  if(e.kind!=='mother'&&distance(e,s.core)<CORE.radius+k.radius*.6){e.hp=0;s.waveLeft=Math.max(0,s.waveLeft-1);hurtCore(g,k.damage,e.x,e.y);continue;}
  for(const p of s.ships){
   if(!flying(p)||distance(e,p)>=k.radius+SHIP.radius-2)continue;
   if(e.kind==='mother'){hitShip(g,p,1,'ram');const a=angleTo(e,p);p.x=clamp(e.x+Math.cos(a)*(k.radius+SHIP.radius+2),22,938);p.y=clamp(e.y+Math.sin(a)*(k.radius+SHIP.radius+2),22,618);continue;}
   if(p.shield||p.dash>0||p.invulnerable>0){if(p.shield)p.charge=Math.max(0,p.charge-10);damageEnemy(g,e,e.hp,p.id);cue(g,p.id,'ui.confirm',.3,.6,70,2);}
   else{hitShip(g,p,k.damage,'ram');e.hp=0;s.waveLeft=Math.max(0,s.waveLeft-1);burst(s,e.x,e.y,'#ffb36b','kill');}
   break;
  }
 }
 for(const kit of s.kits)kit.life-=dt;
 s.kits=s.kits.filter(k=>k.life>0);s.bullets=s.bullets.filter(b=>b.life>0);s.bolts=s.bolts.filter(b=>b.life>0);s.enemies=s.enemies.filter(e=>e.hp>0);
 if(counting){g.revision++;return;}
 if(s.core.hp<=0){finish(g,false,'reactor');return;}
 if(s.limit&&s.time>=s.limit){finish(g,false,'time');return;}
 if(!s.between&&!g.queue.length&&!s.enemies.length){
  if(s.wave>=s.maxWaves){finish(g,true,'waves');return;}
  s.between=BREAK;s.bolts=[];s.waveCleared=s.time;crewCue(g,'game.unlock',.3,.6,200,3);
 }
 g.revision++;
}
// Shield link: two raised shields close together join in a beam that knocks back any enemy shot
// crossing it. Held together for LINK.charge seconds the link blasts: drones and chargers within
// LINK.radius of its middle break, gunships and the mothership take heavy damage, enemy shots in
// range turn back. Letting go early loses the charge. Each kill counts for both ships.
function links(g,dt){
 const s=g.public,up=s.ships.filter(p=>flying(p)&&p.shield),charge=s.linkCharge||={},now=new Set();
 s.links=[];s.linkKills??=0;
 for(let i=0;i<up.length;i++)for(let j=i+1;j<up.length;j++){
  const a=up[i],b=up[j],d=distance(a,b),key=[a.id,b.id].sort().join('+');
  if(d>LINK.range||d<LINK.min)continue;
  const c=charge[key]||={t:0,rest:0};
  now.add(key);s.seen.link??=s.time;
  if(c.rest<=0)c.t+=dt;
  s.links.push({a:a.id,b:b.id,charge:Math.round(Math.min(1,c.t/LINK.charge)*100)/100,resting:c.rest>0});
  for(const bolt of s.bolts){
   if(bolt.reflected||bolt.life<=0||segmentDistance(bolt.x,bolt.y,a,b)>=BOLT.radius+4)continue;
   const owner=s.enemies.find(e=>e.id===bolt.owner&&e.hp>0),angle=owner?angleTo(bolt,owner):Math.atan2(-bolt.vy,-bolt.vx);
   Object.assign(bolt,{reflected:true,by:a.id,vx:Math.cos(angle)*BOLT.reflect,vy:Math.sin(angle)*BOLT.reflect,life:3});
   a.blocks++;b.blocks++;burst(s,bolt.x,bolt.y,'#bff4ff','block');
  }
  if(c.t>=LINK.charge)blast(g,a,b,c);
 }
 for(const [key,c] of Object.entries(charge)){
  c.rest=Math.max(0,c.rest-dt);
  if(!now.has(key))c.t=Math.max(0,c.t-dt*3);
  if(!c.t&&!c.rest)delete charge[key];
 }
}
function blast(g,a,b,c){
 const s=g.public,x=(a.x+b.x)/2,y=(a.y+b.y)/2;let kills=0;
 c.t=0;c.rest=LINK.rest;
 for(const e of s.enemies){
  if(e.hp<=0||Math.hypot(e.x-x,e.y-y)>LINK.radius+KINDS[e.kind].radius)continue;
  damageEnemy(g,e,e.kind==='mother'?LINK.mother:e.kind==='gunship'?LINK.gunship:e.hp,a.id);
  if(e.hp<=0)kills++;
 }
 for(const bolt of s.bolts)if(!bolt.reflected&&Math.hypot(bolt.x-x,bolt.y-y)<LINK.radius){
  const owner=s.enemies.find(e=>e.id===bolt.owner&&e.hp>0),angle=owner?angleTo(bolt,owner):Math.atan2(bolt.y-y,bolt.x-x);
  Object.assign(bolt,{reflected:true,by:a.id,vx:Math.cos(angle)*BOLT.reflect,vy:Math.sin(angle)*BOLT.reflect,life:3});
 }
 for(const p of [a,b]){p.linkKills=(p.linkKills||0)+kills;p.score+=10+kills*5;p.blasts=(p.blasts||0)+1;}
 s.linkKills=(s.linkKills||0)+kills;s.blasts=(s.blasts||0)+1;
 burst(s,x,y,'#9fe8ff','blast');callout(s,'blast',x,y,a,{count:kills,partner:b.id,radius:LINK.radius});
 for(const p of [a,b])cue(g,p.id,'game.explosion',.6,.8,260,4);
}
function hurtCore(g,damage,x,y){
 const s=g.public;s.core.hp=Math.max(0,s.core.hp-damage);burst(s,x,y,'#f18c5f','core');crewCue(g,'game.warning',.7,.25,200,3);
}
function segmentDistance(x,y,a,b){
 const dx=b.x-a.x,dy=b.y-a.y,t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
 return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
}

export function event(){return false;}
export function connection(g,id,connected,{removed=false}={}){
 const s=g.public,p=s.players.find(p=>p.id===id);if(!p||p.bot)return false;
 if(removed){s.players=s.players.filter(p=>p.id!==id);s.ships=s.ships.filter(p=>p.id!==id);delete g.held[id];if(!s.ships.length&&s.phase!=='end')finish(g,false,'crew');}else p.connected=connected;
 s.pausedFor=s.players.filter(p=>p.connected===false&&!p.bot).map(p=>p.name);g.revision++;return true;
}
// Short LCD lines: at most 20 printable ASCII characters each.
function tip(s,p){
 if(!p||s.phase!=='play')return s.phase==='countdown'?'HOLD FIRE TO SHOOT':'';
 if(p.respawn>0)return `BACK IN ${Math.ceil(p.respawn)}`;
 const said=(s.callouts||[]).filter(c=>(c.id===p.id||c.partner===p.id)&&c.life>.5).at(-1);
 if(said)return said.kind==='save'?'REACTOR SAVE!':said.kind==='parry'?'PERFECT PARRY!':`LINK BLAST x${said.count}`;
 const link=p.shield&&(s.links||[]).find(l=>l.a===p.id||l.b===p.id);
 if(link)return link.resting?'LINK RECHARGING':`LINK ${Math.round(link.charge*100)}% HOLD ON`;
 if(p.shield&&p.shieldAt!=null&&s.time-p.shieldAt>=LINK.call&&s.ships.some(o=>o!==p&&o.bot&&flying(o)))return 'WINGMAN COMING';
 if(s.bolts.some(b=>!b.reflected&&distance(b,p)<200))return 'SHIELD AS IT HITS';
 if(s.kits.length)return 'GRAB THE GREEN CROSS';
 if(p.shield)return `SHIELD ${Math.round(p.charge)}%`;
 return s.between?'NEXT WAVE SOON':`SHIELD ${Math.round(p.charge)}%`;
}
export function view(g,id){
 const s=g.public,p=s.ships.find(p=>p.id===id),waiting=s.pausedFor?.length,reactor=Math.round(s.core.hp/s.core.max*100);
 const status=s.phase==='end'?(s.result.won?'REACTOR SAVED':'REACTOR LOST'):waiting?'CREW RECONNECTING':!p?'WATCH THE CREW':p.respawn>0?'YOUR SHIP IS DOWN':`HULL ${'#'.repeat(p.hp)}${'-'.repeat(HULL-p.hp)}  KILLS ${p.kills}`;
 return {kind:'gamepad',title:definition.name,phase:phonePhase(s.phase),result:s.result,labels:'classic',modes:definition.modes,layout:'compact',move:'stick',start:s.phase==='end',buttons,
  captions:{'stick.left':'Fly','stick.right':'Aim','trigger.right':'Fire','trigger.left':'Shield','face.south':'Fire','face.east':'Shield','face.west':'Dash'},
  hint:s.phase==='end'?'Press START to play again.':definition.instructions.gamepad,
  instruments:{lcd:[status,`REACTOR ${reactor}% WAVE ${s.wave}`,s.phase==='end'?'START: PLAY AGAIN':tip(s,p)].map(line=>line.slice(0,20))}};
}
export function feedback(g){return g.secret.feedback.splice(0);}

/** Bind to ControllerHost or RelayRoom through public APIs. The default starts a host
 * clock; pass autoStart:false and call tick(dt) to use an existing loop. close() removes
 * only this game's listeners. Kept seats pause play until they resume or are removed. */
export function connect(host,g,{autoStart=true,intervalMs=1000/60}={}){
 const inputs={},connected=new Set(),sent=new Map(),listeners=[];
 const sendView=host.setView||host.view,publish=host.publish||host.state;
 let closed=false,timer=null,last=performance.now(),elapsed=0,lastPhase=g.public.phase;
 const stop=id=>{if(host.stopFeedback)host.stopFeedback(id);else host.session?.stopFeedback(id);};
 function sync(){
  if(closed)return;
  for(const p of g.public.players){
   if(p.bot||!connected.has(p.id))continue;
   const next=withGameFeedback(view(g,p.id),definition),{instruments,...settings}=next,key=JSON.stringify(settings);
   if(sent.get(p.id)!==key||!host.instruments){sendView.call(host,p.id,next);sent.set(p.id,key);}else if(instruments)host.instruments(p.id,instruments);
  }
  publish?.call(host,g.public);
 }
 function deliver(){
  for(const f of feedback(g))if(connected.has(f.playerId)){
   const sound=host.playFeedback||host.feedback;
   sound?.call(host,f.playerId,f.cue,{id:f.id+'s',volume:.65});host.rumble?.(f.playerId,{...f.rumble,id:f.id+'r'});
  }
 }
 const on=(name,fn)=>{const result=host.on(name,fn);listeners.push(typeof result==='function'?result:()=>host.off(name,fn));};
 on('input',({playerId,input})=>{if(connected.has(playerId))inputs[playerId]=input;});
 on('event',({playerId,event:name,payload})=>{if(connected.has(playerId)&&event(g,playerId,name,payload)){deliver();sync();}});
 on('join',({playerId})=>{
  if(!g.public.players.some(p=>p.id===playerId))return;
  connected.add(playerId);delete inputs[playerId];connection(g,playerId,true);sent.delete(playerId);sync();
 });
 on('leave',({playerId})=>{connected.delete(playerId);delete inputs[playerId];connection(g,playerId,false);stop(playerId);sync();});
 on('removed',({playerId})=>{connected.delete(playerId);delete inputs[playerId];sent.delete(playerId);connection(g,playerId,false,{removed:true});sync();});
 const seats=host.setView?host.state().room.players:[...host.players.values()];
 for(const p of g.public.players){
  if(p.bot)continue;const seat=seats.find(seat=>seat.id===p.id);
  if(seat&&seat.connected!==false)connected.add(p.id);connection(g,p.id,connected.has(p.id));
 }
 // Historical effects are discarded when a saved match is attached or restored.
 feedback(g);sync();
 function tick(dt){
  if(closed||!Number.isFinite(dt)||dt<=0)return;
  step(g,inputs,dt);deliver();elapsed+=dt;
  if(elapsed>=.1||lastPhase!==g.public.phase){elapsed=0;lastPhase=g.public.phase;sync();}
 }
 if(autoStart)timer=setInterval(()=>{const now=performance.now();tick((now-last)/1000);last=now;},intervalMs);
 return {inputs,tick,sync,close(){if(closed)return;closed=true;if(timer)clearInterval(timer);for(const remove of listeners)remove();for(const id of connected)stop(id);feedback(g);}};
}

/** Draws one frame. A host that composes the shared scene passes an fx whose draw('top')
 * paints that scene; the game is already in it, so only that layer is drawn. */
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 renderGame(ctx,state.public||state,options);
}
