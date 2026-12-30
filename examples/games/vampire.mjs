import {surface,row,column,lcd,keys} from '../../src/surface.mjs';
import {base,end,shuffle,inputFor,movement,press,withGameFeedback} from './common.mjs';
import {NEUTRAL} from '../../src/controls.mjs';
import {renderGame} from './render.mjs';
export const definition={bots:true,id:'midnight-table',name:'Midnight Table',genre:'Find the vampire',description:'One of you is secretly the vampire. Read your role on your phone, question one guest a day, point at your suspect, and the most-pointed player is out. Computer guests fill empty seats.',players:'1–8',minPlayers:1,maxPlayers:8,controls:{choices:'By day, tap a name, then POINT, or ASK to question them (once a day). At night, tap a name, then CHOOSE.',gamepad:'D-pad selects a name. CONFIRM points by day and chooses at night. ASK questions the selected name, once a day. Hold ROLE to read your secret role and their answer.',keyboard:'Arrows select a name. Space confirms. X questions the selected name. Hold Shift to read your role.'},privateView:'secret-role',duration:180,modes:['surface','gamepad','keyboard'],features:['private screen','lcd','sound','haptics','rumble'],preferredController:'surface',help:{surface:[['Your screen','Hold it to read your role'],['By day','Tap a name, then POINT'],['ASK','Question one guest a day'],['At night','Tap a name, then CHOOSE']],gamepad:[['ROLE','Hold it to read your role'],['D-pad','Pick a name'],['CONFIRM','Point by day, choose at night'],['ASK','Question one guest a day']]},instructions:{surface:'Hold the covered screen to read your secret role. By day, tap a name, then POINT. Once a day you may tap a name, then ASK: the table hears that you questioned them, and your covered screen says whether they would meet your eyes. The vampire rarely can. At night, tap a name, then CHOOSE.',gamepad:'D-pad selects a name. CONFIRM points by day and chooses at night. Once a day, ASK questions the selected name: hold ROLE to read whether they met your eyes. Hold ROLE to read your secret role on your phone.',keyboard:'For a host with a separate screen for each player: arrows select a name. Space confirms. X questions the selected name, once a day. Hold Shift to read your role and the answer. On /play, each player uses a phone.'}};
const GUESTS=['Mara','Theo','Juniper','Silas','Rowan','Ivy','Felix'];
// QUESTION: once a day, each living player may question one other. The table hears who was
// questioned, never the answer. The asker's covered role screen says whether they would not
// meet your eyes: the vampire shows it most of the time (TELL.vampire), anyone else sometimes
// (TELL.other). Questioning someone makes the guests suspect them a little, and a vampire you
// question remembers you at night.
export const TELL={vampire:.8,other:.2};
const ANSWERS=['Me? I was asleep all night.','Ask the candles. I never left my chair.','I heard footsteps, but I stayed put.','Why are you asking me?','I was watching the door the whole time.'];
// A verdict or a dawn holds the table this long: the role card turns, everyone reacts.
const BEAT=4.6;
// Once every living person has pointed, this many seconds remain to change their mind.
const LAST_CALL=8;
const ROLE_NAME={vampire:'the vampire',seer:'the seer',villager:'a villager'};
export const lobbyView=(again=false,{mode='surface'}={})=>{
 const pad=mode==='gamepad'||mode==='keyboard';
 if(pad)return {kind:'gamepad',id:'midnight-lobby',title:definition.name,phase:'lobby',layout:'compact',move:'dpad',start:true,buttons:[{id:'face.south',label:'Confirm'},{id:'face.east',label:'Role'}],modes:['gamepad'],hint:'Press START to play. '+definition.instructions.gamepad,instruments:{lcd:['MIDNIGHT TABLE','FIND THE VAMPIRE','START: PLAY']}};
 return {...surface({id:'midnight-table/lobby',accent:'#d33a3a',root:row([
  lcd({secret:true,cover:'Your role appears here',title:'Your role',text:'Not dealt yet',sub:'Press START when everyone has joined.'}),
  column([lcd({size:118,title:definition.name,text:'Find the vampire',sub:'Hold the covered screen for your role. Point at your suspect. The most-pointed player is out.'}),
   keys([{id:'start-game',label:'START',event:'start-game',color:'#d33a3a'}],{size:84,shape:'tile'})])],{gap:16})}),title:definition.name,phase:'lobby',start:true};
};

// CPU guests keep a private suspicion score for everyone. Claims, pointing and the night's watch
// move it; they point at whoever they suspect most, and the vampire steers suspicion away.
function mind(q,id){return (q.minds[id]||={suspicion:{}});}
function nudge(g,id,target,amount){const s=g.public,q=g.secret;for(const p of s.players)if(p.bot&&p.id!==target&&s.alive.includes(p.id)){if(q.roles[p.id]==='vampire'&&q.roles[target]==='vampire')continue;const m=mind(q,p.id);m.suspicion[target]=(m.suspicion[target]||0)+amount;}if(q.minds[id])q.minds[id].suspicion[target]=(q.minds[id].suspicion[target]||0)+amount*.5;}
const nameOf=(s,id)=>s.players.find((p)=>p.id===id)?.name||'Someone';
const isBot=(s,id)=>!!s.players.find(p=>p.id===id)?.bot;
const people=s=>s.players.filter(p=>!p.bot&&s.alive.includes(p.id));
// A guest's line: the table shows the newest one beside their seat for a few seconds.
function say(g,delay,by,text){g.secret.talk.push({at:g.public.time+delay,by,text});}
function mostSuspected(g,id,candidates){const m=mind(g.secret,id);let best=null,score=-Infinity;for(const c of candidates){const v=(m.suspicion[c]||0)+g.rng()*.9;if(v>score){score=v;best=c;}}return best;}
export function create(players,seed,options={}){
 // A table of five gives the village two days to find the vampire; guests fill the empty seats.
 const fill=Math.max(0,5-players.length);
 const roster=[...players,...Array.from({length:fill},(_,i)=>({id:'cpu-guest'+(i+1),name:GUESTS[i],bot:true}))];
 const g=base(definition.id,roster,seed),s=g.public,crowd=roster.filter(p=>!p.bot).length;
 Object.assign(s,{phase:'day',round:1,daySeconds:options.daySeconds||(crowd>=3?45:30),nightSeconds:options.nightSeconds||20,beatSeconds:options.beatSeconds||BEAT,alive:s.players.map(p=>p.id),
  points:{},lastCall:false,chosen:0,known:{},watched:{},verdict:null,dawn:null,revealed:null,said:null,questions:[],log:['Read your role. Question one guest a day, then point at your suspect.'],guests:fill});
 s.timer=s.daySeconds;
 // A small seed starts xorshift with tiny numbers; let it run before dealing so the vampire is not
 // always the last seat.
 for(let i=0;i<8;i++)g.rng();
 const roles=shuffle(s.players.map(p=>p.id),g.rng);
 g.secret={roles:Object.fromEntries(roles.map((id,i)=>[id,i===0?'vampire':i===1?'seer':'villager'])),actions:{},clues:{},minds:{},talk:[],claims:[],seen:{},think:{},inspected:{},pad:{},effects:[],effectId:0,asked:{},askedToday:{},hunted:{}};
 s.phaseId='1/day';openingTalk(g);effect(g,null,'game.ready',.25,110);return g;
}
function openingTalk(g){const s=g.public,bots=shuffle(s.players.filter((p)=>p.bot&&s.alive.includes(p.id)),g.rng).slice(0,2);
 bots.forEach((b,i)=>{const others=s.alive.filter((id)=>id!==b.id),t=others[Math.floor(g.rng()*others.length)];const who=nameOf(s,t),lines=[`${who} has been awfully quiet.`,`Did anyone else notice ${who} slipping out?`,`Keep an eye on ${who}.`,`${who} took a long time to read their role.`];say(g,2.5+i*6,b.id,lines[Math.floor(g.rng()*lines.length)]);nudge(g,b.id,t,1);});}
function dayTalk(g,victim){const s=g.public,q=g.secret;let delay=1.5;
 const seer=s.alive.find((id)=>q.roles[id]==='seer'),vamp=s.alive.find((id)=>q.roles[id]==='vampire');
 // A CPU seer shares what it saw. A CPU vampire answers a true claim with a counter-claim, or
 // sometimes invents one of its own.
 let accusedVampire=false;
 if(seer&&isBot(s,seer)){const seen=q.seen[seer];if(seen&&s.alive.includes(seen.target)){if(seen.vampire){say(g,delay,seer,`I'm the seer. I watched ${nameOf(s,seen.target)} last night. It's the vampire.`);q.claims.push({by:seer,target:seen.target});nudge(g,seer,seen.target,9);accusedVampire=seen.target===vamp;}else if(g.rng()<.6){say(g,delay,seer,`I'm the seer. ${nameOf(s,seen.target)} is clear.`);nudge(g,seer,seen.target,-4);}delay+=6;}}
 if(vamp&&isBot(s,vamp)){
  if(accusedVampire&&seer){say(g,delay,vamp,`That's a lie. I'm the real seer. ${nameOf(s,seer)} is the vampire!`);q.claims.push({by:vamp,target:seer});nudge(g,vamp,seer,8);delay+=6;}
  else if(!q.claims.length&&!Object.values(s.known).includes('seer')&&g.rng()<.35){const targets=s.alive.filter((id)=>id!==vamp),t=targets[Math.floor(g.rng()*targets.length)];say(g,delay,vamp,`I'm the seer, and I'm sure of it: ${nameOf(s,t)} is the vampire.`);q.claims.push({by:vamp,target:t});nudge(g,vamp,t,8);delay+=6;}}
 const talkers=shuffle(s.players.filter((p)=>p.bot&&s.alive.includes(p.id)&&q.roles[p.id]==='villager'),g.rng).slice(0,victim?2:1);
 for(const b of talkers){const t=mostSuspected(g,b.id,s.alive.filter((id)=>id!==b.id));if(!t)continue;say(g,delay,b.id,victim?`Poor ${nameOf(s,victim)}… and ${nameOf(s,t)} was out late.`:`My money is on ${nameOf(s,t)}.`);nudge(g,b.id,t,2);delay+=5;}}
// Actions belong to one phase. Pointing can change until the day ends; a night choice is final.
function phaseAction(g,id) {
 const {phase}=g.public,q=g.secret;
 return phase==='day'?{event:'accuse',done:null,current:g.public.points[id]||null}:phase==='night'?{event:'choose',done:q.actions[id]}:null;
}
function effect(g,id,cue,low=.2,durationMs=90) {
 const q=g.secret;(q.effects||=[]).push({seq:q.effectId=(q.effectId||0)+1,at:g.public.time,id,cue,low,durationMs});
 q.effects=q.effects.slice(-32);
}
function beginPhase(g,phase) {
 const s=g.public,q=g.secret;s.phase=phase;s.phaseId=`${s.round}/${phase}`;
 s.timer=phase==='night'?s.nightSeconds:phase==='day'?s.daySeconds:s.beatSeconds;
 q.actions={};q.talk=[];q.think={};q.pointed={};s.chosen=0;s.lastCall=false;
 if(phase==='day'){s.points={};s.verdict=null;q.askedToday={};s.questions=[];}
 if(phase==='night'){s.points={};s.watched={};}
 for(const p of Object.values(q.pad||{})){p.target=null;p.scope=s.phaseId;}
 if(phase==='day'||phase==='night')effect(g,null,phase==='night'?'game.heartbeat':'game.ready',phase==='night'?.35:.2,phase==='night'?180:100);
}
function winner(g){
 const s=g.public,roles=g.secret.roles,vamps=s.alive.filter(id=>roles[id]==='vampire');
 if(!vamps.length)return {winner:'village',reason:'found'};
 if(vamps.length>=s.alive.length-vamps.length)return {winner:'vampires',reason:'outnumbered'};
 // Nobody at the table is a person any more: the night belongs to the vampire.
 if(s.players.some(p=>!p.bot)&&!people(s).length)return {winner:'vampires',reason:'people-out'};
 return null;
}
function finish(g,winner,reason) {
 const s=g.public,q=g.secret;s.revealed={...q.roles};
 end(g,{winner,reason,roles:{...q.roles},vampire:Object.keys(q.roles).find(id=>q.roles[id]==='vampire')});s.phaseId=`${s.round}/end`;
 q.actions={};q.talk=[];s.points={};
 for(const p of s.players)if(!p.bot)effect(g,p.id,(q.roles[p.id]==='vampire')===(winner==='vampires')?'game.win':'game.lose',.5,240);
}
function remove(g,id,how){
 const s=g.public,q=g.secret;s.alive=s.alive.filter(x=>x!==id);s.known[id]=q.roles[id];
 s.log.push(`${nameOf(s,id)} ${how==='night'?'was taken in the night':'is out'}. ${nameOf(s,id)} was ${ROLE_NAME[q.roles[id]]}.`);
 effect(g,id,'game.hit',.65,260);
}
// Sundown: the most-pointed player leaves when at least two point at them and nobody ties.
function verdict(g){
 const s=g.public,tally={};
 for(const [who,target] of Object.entries(s.points))if(s.alive.includes(who)&&s.alive.includes(target)&&who!==target)tally[target]=(tally[target]||0)+1;
 const sorted=Object.entries(tally).sort((a,b)=>b[1]-a[1]);
 let out=null,reason='out';
 if(!sorted.length)reason='none';else if(sorted[1]&&sorted[0][1]===sorted[1][1])reason='tie';else if(sorted[0][1]<2)reason='few';else out=sorted[0][0];
 s.verdict={out,reason,tally,points:{...s.points}};
 if(out)remove(g,out,'day');
 else s.log.push(reason==='tie'?'A tie. Nobody leaves today.':reason==='few'?'Nobody got two fingers. Nobody leaves today.':'Nobody pointed. Nobody leaves today.');
 beginPhase(g,'verdict');effect(g,null,out?'game.warning':'ui.cancel',out?.3:.12,out?160:80);
}
function dawn(g){
 const s=g.public,q=g.secret,vamp=s.alive.find(id=>q.roles[id]==='vampire'),target=q.actions[vamp];
 // The table sees how many kept an eye on each player, never who did.
 const watched={};for(const [who,t] of Object.entries(q.actions))if(who!==vamp&&s.alive.includes(t))watched[t]=(watched[t]||0)+1;
 let victim=null;
 if(target&&s.alive.includes(target)&&target!==vamp){victim=target;remove(g,target,'night');}
 else s.log.push('Everyone survived the night.');
 delete watched[victim];s.dawn={victim};s.round++;beginPhase(g,'dawn');s.watched=watched;
 return victim;
}
function transition(g){
 const s=g.public;
 if(s.phase==='day')verdict(g);
 else if(s.phase==='verdict'){const w=winner(g);if(w)finish(g,w.winner,w.reason);else{beginPhase(g,'night');s.log.push('Night falls. Everyone chooses someone.');}}
 else if(s.phase==='night'){g.secret.victim=dawn(g);}
 else if(s.phase==='dawn'){
  const w=winner(g);if(w){finish(g,w.winner,w.reason);return;}
  if(s.round>5){finish(g,'vampires','survived');return;}
  beginPhase(g,'day');s.log.push('Point at your suspect.');dayTalk(g,g.secret.victim);
 }
 s.log=s.log.slice(-6);g.revision++;
}
function point(g,id,target){
 const s=g.public,q=g.secret;if(s.points[id]===target)return true;
 const first=!Object.values(s.points).length,key=id+'>'+target;
 s.points[id]=target;
 // Pointing back and forth at the same person counts once a day.
 if(!(q.pointed||={})[key]){q.pointed[key]=1;nudge(g,id,target,isBot(s,id)?1:2);}
 // Everyone with a phone has pointed: a short last call, while the guests settle.
 if(!s.lastCall&&people(s).length&&people(s).every(p=>s.points[p.id])){
  s.lastCall=true;s.timer=Math.min(s.timer,LAST_CALL);
  for(const p of s.players)if(p.bot&&s.alive.includes(p.id))q.think[p.id]=Math.min(q.think[p.id]??Infinity,s.time+.6+g.rng()*3);
 }
 if(first)effect(g,null,'ui.confirm',.12,60);
 return true;
}
/** Why a player cannot question `target` now, or null. */
export function askBlock(g,id,target){
 const s=g.public,q=g.secret;
 if(s.phase!=='day'||!s.alive.includes(id))return 'not now';
 if((q.askedToday||{})[id])return 'asked';
 if(target!==undefined&&(!s.alive.includes(target)||target===id))return 'target';
 return null;
}
function ask(g,id,target){
 const s=g.public,q=g.secret;
 if(askBlock(g,id,target))return false;
 const vampire=q.roles[target]==='vampire',tell=g.rng()<(vampire?TELL.vampire:TELL.other);
 (q.askedToday||={})[id]=target;((q.asked||={})[id]||=[]).push({round:s.round,target,tell});
 (s.questions||=[]).push({by:id,target,round:s.round,at:s.time});
 s.log=[...s.log,`${nameOf(s,id)} questioned ${nameOf(s,target)}.`].slice(-6);
 // A question casts a little suspicion; a vampire who is asked remembers who asked.
 nudge(g,id,target,isBot(s,id)?.8:1.5);
 if(vampire&&q.roles[id]!=='vampire'){const list=((q.hunted||={})[target]=[].concat(q.hunted[target]||[]));if(!list.includes(id))list.push(id);}
 if(isBot(s,target))say(g,.9,target,ANSWERS[Math.floor(g.rng()*ANSWERS.length)]);
 if(isBot(s,id))mind(q,id).suspicion[target]=(mind(q,id).suspicion[target]||0)+(tell?3:-1);
 else effect(g,id,'ui.confirm',.18,80);
 if(!isBot(s,target))effect(g,target,'game.warning',.2,90);
 g.revision++;return true;
}
// Guests point a few seconds into the day and look again as people point and claim.
function botDay(g){
 const s=g.public,q=g.secret;
 for(const p of s.players){
  if(!p.bot||!s.alive.includes(p.id))continue;
  const at=q.think[p.id]??=s.time+2+g.rng()*7;if(s.time<at)continue;
  q.think[p.id]=s.time+5+g.rng()*7;
  const role=q.roles[p.id],others=s.alive.filter(id=>id!==p.id);
  // Now and then a guest questions someone first: a villager its top suspect, the vampire a scapegoat.
  if(!(q.askedToday||{})[p.id]&&others.length&&g.rng()<.3){
   const pick=role==='vampire'?mostSuspected(g,p.id,others.filter(id=>q.roles[id]!=='vampire')):mostSuspected(g,p.id,others);
   if(pick){say(g,0,p.id,`A question for ${nameOf(s,pick)}: where were you last night?`);ask(g,p.id,pick);}
  }
  let target;
  if(role==='vampire'){
   // Join the loudest accusation that is not aimed at a vampire, or a claimer.
   const tally={};for(const t of Object.values(s.points))if(t!==p.id&&q.roles[t]!=='vampire')tally[t]=(tally[t]||0)+1;
   const crowd=Object.entries(tally).sort((a,b)=>b[1]-a[1])[0]?.[0],claimer=q.claims.find(c=>c.target===p.id&&s.alive.includes(c.by))?.by;
   target=claimer||crowd||mostSuspected(g,p.id,others.filter(id=>q.roles[id]!=='vampire'));
  }else{
   // A guest leans toward whoever the people point at: their choice matters at a table of guests.
   for(const [who,t] of Object.entries(s.points))if(!isBot(s,who)&&t!==p.id)mind(q,p.id).suspicion[t]=(mind(q,p.id).suspicion[t]||0)+.4;
   const seen=q.seen[p.id];target=seen?.vampire&&s.alive.includes(seen.target)?seen.target:mostSuspected(g,p.id,others);
   const now=s.points[p.id],sus=mind(q,p.id).suspicion;
   if(now&&s.alive.includes(now)&&target!==now&&(sus[target]||0)<(sus[now]||0)+1.5&&!(seen?.vampire&&seen.target===target))target=now;
  }
  if(target&&target!==s.points[p.id]){
   const before=s.points[p.id];point(g,p.id,target);
   if(before&&g.rng()<.5)say(g,0,p.id,`I've changed my mind. ${nameOf(s,target)}.`);
  }
 }
}
function botNight(g){
 const s=g.public,q=g.secret,solo=s.players.filter(p=>!p.bot).length===1;
 for(const p of s.players){
  if(!p.bot||!s.alive.includes(p.id)||q.actions[p.id])continue;
  const at=q.think[p.id]??=s.time+1.2+g.rng()*3;if(s.time<at)continue;
  const others=s.alive.filter((id)=>id!==p.id),role=q.roles[p.id];if(!others.length)continue;let target;
  if(role==='vampire'){
   const claimer=q.claims.find((c)=>c.target===p.id&&s.alive.includes(c.by))?.by,seerClaim=q.claims.find((c)=>c.by!==p.id&&s.alive.includes(c.by))?.by;
   let prey=others.filter(id=>q.roles[id]!=='vampire');
   // Alone with guests, a person is never taken on the first night: they came to play.
   const guests=prey.filter(id=>isBot(s,id));if(solo&&s.round===1&&guests.length)prey=guests;
   // The first who questioned it and is still here (an old save may hold a single id).
   const asker=[].concat((q.hunted||{})[p.id]||[]).find(id=>prey.includes(id));
   target=(prey.includes(claimer)&&claimer)||(prey.includes(seerClaim)&&seerClaim)||asker||mostSuspected(g,p.id,prey.length?prey:others);
  }
  else if(role==='seer'){const unseen=others.filter((id)=>!(q.inspected[p.id]||[]).includes(id));target=mostSuspected(g,p.id,unseen.length?unseen:others);(q.inspected[p.id]||=[]).push(target);}
  else target=mostSuspected(g,p.id,others);
  event(g,p.id,'choose',{target});
 }
}
// The compact gamepad offers only selection, confirm and a held role key. Keep its private
// selection and button edges across reconnects; never turn a held confirm into a new night's move.
function padInput(g,inputs) {
 const s=g.public,q=g.secret;q.pad||={};
 for(const player of s.players.filter(p=>!p.bot)){
  const input=inputFor(inputs,player.id),[x,y]=movement(input),dir=Math.abs(x)>.5?Math.sign(x):Math.abs(y)>.5?Math.sign(y):0;
  const p=q.pad[player.id]||={target:null,dir:0,next:0,confirm:false,role:false};
  const confirm=press(input,0),role=press(input,1),west=press(input,2),action=phaseAction(g,player.id),others=s.alive.filter(id=>id!==player.id);
  if(p.scope!==s.phaseId){p.scope=s.phaseId;p.target=null;}
  if(!others.includes(p.target))p.target=action?.current&&others.includes(action.current)?action.current:others[0]||null;
  if(dir&&(dir!==p.dir||s.time>=p.next)&&action&&!action.done&&s.alive.includes(player.id)){
   p.target=others[(others.indexOf(p.target)+dir+others.length)%others.length];p.next=s.time+.25;
  }
  if(confirm&&!p.confirm&&action&&!action.done)event(g,player.id,action.event,{target:p.target,round:s.round,phase:s.phase});
  if(west&&!p.west&&s.phase==='day')event(g,player.id,'ask',{target:p.target,round:s.round,phase:s.phase});
  p.confirm=confirm;p.dir=dir;p.role=role;p.west=west;
 }
}
export function step(g,inputs,dt){const s=g.public;if(s.phase==='end')return;s.time+=dt;s.timer-=dt;const q=g.secret;
 padInput(g,inputs);
 if(q.talk?.length){const due=q.talk.filter((x)=>x.at<=s.time&&s.alive.includes(x.by));q.talk=q.talk.filter((x)=>x.at>s.time);if(due.length){const last=due.at(-1);s.said={by:last.by,text:last.text,at:s.time};s.log=[...s.log,...due.map((x)=>`${nameOf(s,x.by)}: ${x.text}`)].slice(-6);}}
 if(s.phase==='day')botDay(g);
 else if(s.phase==='night'){botNight(g);if(s.alive.every(id=>q.actions[id])&&s.timer>1.2)s.timer=1.2;}
 if(s.timer<=0)transition(g);g.revision++;}
export function event(g,id,name,payload={}){
 const s=g.public,q=g.secret,action=phaseAction(g,id);
 if(name==='ask'){
  if(!payload||payload.round!==undefined&&payload.round!==s.round||payload.phase!==undefined&&payload.phase!==s.phase)return false;
  return ask(g,id,payload.target);
 }
 if(!payload||!s.alive.includes(id)||!action||action.event!==name||action.done)return false;
 if(payload.round!==undefined&&payload.round!==s.round||payload.phase!==undefined&&payload.phase!==s.phase)return false;
 if(!s.alive.includes(payload.target)||payload.target===id)return false;
 if(name==='choose'){
  q.actions[id]=payload.target;s.chosen=Object.keys(q.actions).filter(x=>s.alive.includes(x)).length;
  if(q.roles[id]==='seer'){q.clues[id]=nameOf(s,payload.target)+(q.roles[payload.target]==='vampire'?' is the vampire.':' is not the vampire.');q.seen[id]={target:payload.target,vampire:q.roles[payload.target]==='vampire'};}
  else if(q.roles[id]!=='vampire'&&!isBot(s,id))nudge(g,id,payload.target,1);
 }else if(name==='accuse')point(g,id,payload.target);
 else return false;
 if(!isBot(s,id))effect(g,id,'ui.confirm',.18,80);g.revision++;return true;
}
export function advance(g){if(g.public.phase!=='end')transition(g);}
const ROLE_GOAL={vampire:'Stay hidden. Point at someone else.',seer:'Each night, learn if someone is the vampire.',villager:'Find the vampire and point at them.'};
const NIGHT_DOES={vampire:'Tonight your choice is your victim.',seer:'Tonight you learn if your choice is the vampire.',villager:'Tonight you keep an eye on your choice.'};
/** What this player learned by questioning, newest first: for the covered screen only. */
function answers(g,id){const s=g.public;return ((g.secret.asked||{})[id]||[]).slice(-2).reverse().map(a=>`${nameOf(s,a.target)} ${a.tell?'would not meet your eyes':'answered calmly'} (day ${a.round}).`);}
function roleSub(g,id){const s=g.public,q=g.secret,role=q.roles[id],heard=answers(g,id).join(' ');if(s.phase==='night'&&s.alive.includes(id)&&!q.actions[id])return NIGHT_DOES[role]+(heard?' '+heard:'');return [q.clues[id]||ROLE_GOAL[role],heard].filter(Boolean).join(' ');}
function resultText(s){return s.result?.winner==='village'?'The village wins':'The vampire wins';}
function endLine(s){const v=s.result?.vampire;return s.result?.winner==='village'?`${nameOf(s,v)} was the vampire.`:s.result?.reason==='survived'?`${nameOf(s,v)} survived five nights.`:`${nameOf(s,v)} was the vampire.`;}
function beatText(s){
 if(s.phase==='verdict'){const out=s.verdict?.out;return out?{title:'The table has spoken',text:`${nameOf(s,out)} was ${ROLE_NAME[s.known[out]]}`,tone:s.known[out]==='vampire'?'good':'bad'}:{title:'The table has spoken',text:s.verdict?.reason==='tie'?'A tie. Nobody leaves':'Nobody leaves today',tone:'normal'};}
 const v=s.dawn?.victim;return v?{title:'Dawn',text:`${nameOf(s,v)} was taken`,sub:`${nameOf(s,v)} was ${ROLE_NAME[s.known[v]]}.`,tone:'bad'}:{title:'Dawn',text:'Everyone survived',tone:'good'};
}
const askFor=(phase)=>phase==='night'?'Choose someone':'Point at your suspect';
function legacy(g,id){
 const s=g.public,q=g.secret,role=q.roles[id];
 if(!role)return {kind:'waiting',title:definition.name,text:'You join the next game.'};
 const alive=s.alive.includes(id),action=phaseAction(g,id);
 const text=s.phase==='end'?resultText(s):!alive?'You are out. Keep watching the table.':action?.done?'Your choice is in. Listen to the table.':action?askFor(s.phase):beatText(s).text;
 return {kind:'secret-role',title:definition.name,role,alive,phase:s.phase,round:s.round,clue:q.clues[id]||'',text,choices:alive&&action&&!action.done?s.players.filter(p=>s.alive.includes(p.id)&&p.id!==id).map(p=>({id:p.id,label:p.name,event:action.event})):[],submitted:!!action?.done,result:s.result};
}
// Built-in LCDs accept printable ASCII, twenty characters per line.
const lcdLine=x=>String(x).normalize('NFKD').replace(/[^ -~]/g,'').slice(0,20);
function padView(g,id,old) {
 const s=g.public,p=g.secret.pad?.[id],action=phaseAction(g,id),role=g.secret.roles[id];
 const others=s.alive.filter(x=>x!==id),target=p?.target&&others.includes(p.target)?p.target:action?.current||others[0];
 const seen=g.secret.seen[id],count=Object.values(s.points).filter(t=>t===target).length;
 const lastAsk=((g.secret.asked||{})[id]||[]).at(-1);
 const roleLines=lastAsk&&lastAsk.round===s.round&&s.phase==='day'?[role.toUpperCase(),`ASKED ${nameOf(s,lastAsk.target).toUpperCase()}`,lastAsk.tell?'AVOIDED YOUR EYES':'ANSWERED CALMLY']:seen?[role.toUpperCase(),nameOf(s,seen.target),seen.vampire?'IS THE VAMPIRE':'NOT THE VAMPIRE']:[role.toUpperCase(),...(roleSub(g,id).match(/.{1,20}(?:\s|$)|.{1,20}/g)||[]).map(x=>x.trim()).slice(0,2)];
 const clock=`${Math.max(0,Math.ceil(s.timer))}s`,heading=`${s.phase==='night'?'NIGHT':'DAY'} ${s.round}`;
 let lines;
 if(s.phase==='end')lines=[resultText(s),endLine(s),'START: PLAY AGAIN'];
 else if(!s.alive.includes(id))lines=['YOU ARE OUT','WATCH THE TABLE'];
 else if(p?.role)lines=roleLines;
 else if(!action){
  // Three short lines: who, what happened, and the turned card.
  const who=s.phase==='verdict'?s.verdict?.out:s.dawn?.victim,name=who?nameOf(s,who).toUpperCase():'';
  lines=s.phase==='verdict'?(who?['SUNDOWN',`${name} IS OUT`,`WAS ${ROLE_NAME[s.known[who]].toUpperCase()}`]:['SUNDOWN',s.verdict?.reason==='tie'?'A TIE':s.verdict?.reason==='few'?'TOO FEW FINGERS':'NOBODY POINTED','NOBODY LEAVES']):(who?['DAWN',`${name} WAS TAKEN`,`WAS ${ROLE_NAME[s.known[who]].toUpperCase()}`]:['DAWN','EVERYONE','SURVIVED']);
 }
 else if(action.done)lines=[heading,'CHOICE SENT','WAIT FOR DAWN'];
 else lines=[`${heading}  ${clock}`,`> ${nameOf(s,target)}${s.phase==='day'&&count?` (${count})`:''}${action.current===target?' *':''}`,s.phase==='day'?(askBlock(g,id)?'CONFIRM: POINT':'CONFIRM POINT/ASK'):'CONFIRM: CHOOSE'];
 const canAsk=s.phase==='day'&&!askBlock(g,id);
 return {kind:'gamepad',id:`midnight-pad-${s.round}-${s.phase}${canAsk?'-ask':''}`,phase:s.phase,round:s.round,layout:'compact',move:'dpad',start:s.phase==='end',buttons:[{id:'face.south',label:'Confirm'},{id:'face.east',label:'Role'},...(canAsk?[{id:'face.west',label:'Ask'}]:[])],modes:['gamepad'],hint:s.phase==='end'?'Press START to play again.':definition.instructions.gamepad,instruments:{lcd:lines.map(lcdLine)},legacy:old};
}
// The phase, round and receipt are explicit on both the view and its surface ID. The visible LCD
// reads the same for every role, so a glance at a neighbour's phone gives nothing away; what a
// choice does is on the covered role screen.
export function view(g,id,{mode='surface'}={}){
 const s=g.public,q=g.secret,role=q.roles[id],old=legacy(g,id);if(!role)return old;
 if(mode==='gamepad'||mode==='keyboard')return padView(g,id,old);
 const alive=s.alive.includes(id),phase=s.phase,action=phaseAction(g,id),done=action?.done;
 const timer=action?{left:Math.max(0,s.timer),total:phase==='night'?s.nightSeconds:s.daySeconds}:undefined;
 const secret=lcd({secret:true,cover:'Hold to see your role',title:'Your role',text:role,tone:role==='vampire'?'bad':'normal',sub:roleSub(g,id)});
 const heading=`${phase==='night'?'Night':'Day'} ${s.round}`;
 let side,askKey=null,state=alive?(done?'done':'act'):'out';
 if(phase==='end')side=lcd({title:'The table knows',text:resultText(s),tone:(role==='vampire')===(s.result.winner==='vampires')?'good':'bad',sub:endLine(s)});
 else if(!alive)side=lcd({title:`Day ${s.round}`,text:'You are out',sub:`You were ${ROLE_NAME[role]}. Watch the table.`});
 else if(!action){const b=beatText(s);state='beat';side=lcd({title:b.title,text:b.text,sub:b.sub||'',tone:b.tone});}
 else if(done)side=lcd({title:heading,text:'Choice sent',sub:'The night ends when everyone has chosen.',timer});
 else{
  const others=s.players.filter(x=>s.alive.includes(x.id)&&x.id!==id),mine=action.current,counts={};
  if(phase==='day')for(const t of Object.values(s.points))counts[t]=(counts[t]||0)+1;
  const top=Math.max(0,...Object.values(counts)),lead=Object.entries(counts).filter(([,n])=>n===top).length===1&&top>=2;
  const asked=(q.askedToday||{})[id],canAsk=phase==='day'&&!askBlock(g,id);
  const sub=phase==='night'?'Tap a name, then CHOOSE. Hold your role screen to see what it does.':s.lastCall?'Everyone has pointed. Switch now or never.':asked&&s.time-(s.questions||[]).findLast(x=>x.by===id)?.at<6?`You questioned ${nameOf(s,asked)}. Hold your role screen for the answer.`:mine?'Tap another name, then POINT, to switch.':canAsk?'Tap a name, then POINT. Or ASK them first, once a day.':'Tap a name, then POINT. The most-pointed player is out.';
  if(phase==='day')state+=(mine?'-'+mine:'')+(asked?'-asked':'');
  side=column([lcd({size:94,title:heading,text:phase==='day'&&mine?`You point at ${nameOf(s,mine)}`:askFor(phase),sub,timer}),
   keys(others.map(x=>({id:'p-'+x.id,label:x.name,value:x.id,toggle:'target',color:x.color||'#c9b28a',...(x.id===mine?{selected:true}:{}),...(counts[x.id]?{badge:String(counts[x.id]),...(lead&&counts[x.id]===top?{badgeTone:'alert'}:{})}:{})})),{shape:'paddle',columns:others.length>6?4:others.length>4?3:2}),
   keys([{id:'commit',label:phase==='day'?'POINT':'CHOOSE',event:action.event,payload:{round:s.round,phase},send:'target',color:'#d33a3a'}],{size:62,shape:'tile'})]);
  // ASK sits under the covered role screen, where its answer appears.
  if(phase==='day')askKey=keys([{id:'ask',label:asked?'ASKED':'ASK',event:'ask',payload:{round:s.round,phase},send:'target',color:'#7c5cd6',...(canAsk?{}:{disabled:true})}],{size:56,shape:'tile'});
 }
 const screen=surface({id:`midnight-table/${s.round}/${phase}/${state}`,accent:'#d33a3a',root:row([askKey?column([secret,askKey]):secret,side],{gap:16})});
 return {...screen,id:screen.surface.id,phase,round:s.round,submitted:!!done,legacy:old};
}
// Call after step/event and on join/resume. Works with the two public SDK host APIs. Effects
// are consumed even for offline seats, so reconnect sends today's screen without old rumble.
const presentations=new WeakMap();
export function syncControllers(g,host,{modes={},force=false}={}) {
 let sent=presentations.get(host);if(!sent||sent.game!==g){sent={game:g,views:new Map()};presentations.set(host,sent);}
 const seats=new Map((host.setView?host.state().room.players:[...host.players.values()]).map(p=>[p.id,p])),connected=[];
 for(const player of g.public.players.filter(p=>!p.bot)){
  const seat=seats.get(player.id),link=host.players.get(player.id)?.socket||seat?.link,online=seat&&seat.source!=='gamepad'&&seat.connected!==false;
  if(!online){sent.views.delete(player.id);continue;}
  connected.push(player.id);
  const next=withGameFeedback(view(g,player.id,{mode:modes[player.id]||'surface'}),definition),key=JSON.stringify(next),previous=sent.views.get(player.id);
  if(force||previous?.key!==key||previous?.link!==link){
   if(host.setView)host.setView(player.id,next);else host.view(player.id,next);
   sent.views.set(player.id,{key,link});
  }
 }
 for(const e of (g.secret.effects||[]).splice(0)){
  if(g.public.time-e.at>.3)continue;
  for(const id of connected)if(e.id===null||e.id===id){
   const token=`midnight-${e.seq}`;
   if(host.playFeedback)host.playFeedback(id,e.cue,{id:token+'-cue'});else host.feedback(id,e.cue,{id:token+'-cue'});
   host.rumble(id,{id:token+'-rumble',low:e.low,high:e.low*.4,durationMs:e.durationMs});
  }
 }
 const shared=g.public,stateKey=JSON.stringify(shared);
 if(force||sent.stateKey!==stateKey){if(host.publish)host.publish(shared);else host.state(shared);sent.stateKey=stateKey;}
}

// Bind the game to either public host. Pass autoStart:false when an existing loop owns time.
// Reserved seats keep their role/turn; new seats wait until the next match.
export function connect(host,g,{autoStart=true,intervalMs=1000/30,modes={}}={}){
 const inputs={},connected=new Set(),listeners=[];
 let closed=false,timer=null,last=performance.now(),elapsed=0,phase=g.public.phase;
 const stop=id=>{if(host.stopFeedback)host.stopFeedback(id);else host.session?.stopFeedback(id);};
 const sync=(force=false)=>{if(!closed)syncControllers(g,host,{modes,force});};
 const on=(name,fn)=>{const off=host.on(name,fn);listeners.push(typeof off==='function'?off:()=>host.off(name,fn));};
 on('input',({playerId,input})=>{if(connected.has(playerId))inputs[playerId]=input;});
 on('event',({playerId,event:name,payload})=>{if(connected.has(playerId)&&event(g,playerId,name,payload))sync();});
 on('join',({playerId})=>{
  if(!g.public.players.some(p=>p.id===playerId)){
   const send=host.setView||host.view;send.call(host,playerId,{kind:'waiting',title:definition.name,text:'You join the next game.'});return;
  }
  connected.add(playerId);delete inputs[playerId];sync(true);
 });
 const leave=({playerId})=>{connected.delete(playerId);delete inputs[playerId];stop(playerId);if(g.public.phase!=='end')step(g,inputs,0);sync();};
 on('leave',leave);on('removed',leave);
 const seats=host.setView?host.state().room.players:[...host.players.values()];
 for(const p of g.public.players)if(!p.bot&&seats.some(s=>s.id===p.id&&s.connected!==false)){
  connected.add(p.id);inputs[p.id]=host.players.get(p.id)?.input||NEUTRAL();
 }
 // Attaching a saved match does not replay its old sound and rumble queue.
 if(g.secret.effects)g.secret.effects.length=0;
 effect(g,null,'game.ready',.25,110);sync(true);
 function tick(dt){
  if(closed||!Number.isFinite(dt)||dt<=0)return;
  let remaining=Math.min(dt,.25);
  while(remaining>1e-8&&g.public.phase!=='end'){const slice=Math.min(remaining,1/30);step(g,inputs,slice);remaining-=slice;}
  elapsed+=dt;
  if(elapsed>=.1||phase!==g.public.phase||g.secret.effects?.length){elapsed=0;phase=g.public.phase;sync();}
  if(g.public.phase==='end'&&timer){clearInterval(timer);timer=null;}
 }
 if(autoStart&&g.public.phase!=='end')timer=setInterval(()=>{const now=performance.now();tick((now-last)/1000);last=now;},intervalMs);
 return {inputs,tick,sync,close(){
  if(closed)return;closed=true;if(timer)clearInterval(timer);
  for(const off of listeners)off();for(const id of connected)stop(id);if(g.secret.effects)g.secret.effects.length=0;
 }};
}

// Hosts without the scene (videos, checks, simple pages) draw the table as it is: the table
// itself teaches the round, so no extra overlay is added here. Hosts that run createScene
// already have the complete frame and pass it through the fx hook: the table is drawn once.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 const s=state?.public||state;renderGame(ctx,s,options);
}
