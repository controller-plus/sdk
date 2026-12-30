import {surface,row,column,lcd,keys} from '../../src/surface.mjs';
import {base,end,shuffle,inputFor,press,movement,clamp,withGameFeedback} from './common.mjs';
import {renderGame} from './render.mjs';
export const definition={
 id:'signal-vault',name:'Signal Vault',genre:'Team code puzzle',
 description:'Open the vault together: each phone holds part of the code, so read yours aloud and type the digits. Alone, the big screen shows the order and your phone the numbers.',
 players:'1–6',minPlayers:1,maxPlayers:6,controls:{keypad:'dials',move:'left/right changes a digit; up/down selects a dial',primary:'open / hold pulse',secondary:'next dial',west:'digit down',north:'digit up'},
 privateView:'keypad',duration:120,modes:['surface','gamepad'],features:['rumble','lcd','sound','private screen'],controller:{kind:'surface',fallback:'gamepad'},
 help:{surface:[['Clues','Read yours aloud'],['Digits','Type all four, then OPEN'],['SCAN','One digit: −10 seconds'],['HOLD','All together, 2 seconds']],gamepad:[['↑ ↓','Pick a dial'],['← →','Change its number'],['OPEN','Try the code'],['NEXT','Next dial. Hold to scan'],['HOLD','All together, 2 seconds']],keyboard:[['↑ ↓','Pick a dial'],['← →','Change its number'],['Space','Try the code'],['Shift','Hold it to scan a dial']]},
 instructions:{surface:'Read your phone’s clues aloud. Type the four digits like a PIN, then OPEN. A wrong code shows which dials are right. Stuck? Tap a dial, then SCAN: the big screen shows its digit, once per lock, for an alarm light and ten seconds. Between locks, everyone presses HOLD for two seconds. Alone, match the symbols on the big screen to your phone’s numbers.',gamepad:'D-pad up/down selects a dial; left/right changes its number. NEXT selects the next dial; hold NEXT for a second to SCAN the dial you were on (once per lock, costs an alarm light and ten seconds). +1 adds one; -1 subtracts one. OPEN tries your code. Between locks, everyone presses HOLD for two seconds.',keyboard:'Read the clues below the game. Up/down or W/S selects a dial; left/right or A/D changes its number. Space tries your code. Hold Shift for a second to SCAN the selected dial (once per lock, an alarm light and ten seconds). Between locks, everyone holds Space or HOLD for two seconds.'},
};
const GLYPHS=['MOON','STAR','BOLT','WAVE'],FLASH_EVERY=6,FLASH_FOR=2.6,WRONG_COST=5;
// SCAN: once per lock, anyone can make the vault read one dial for the crew. It shows that dial's
// digit on the big screen and sets it, and it costs one alarm light and ten seconds. It is never
// allowed to be the alarm that seals the vault. On a gamepad, holding NEXT for HOLD seconds scans.
export const SCAN={seconds:10,alarms:1,hold:1};
// Alone: the order stays up, then it reads backwards, then it only flashes. Together: the reader
// changes every lock, and on the last one the vault reads the order backwards.
const SOLO_TWISTS=['plain','reverse','memory'],CREW_TWISTS=['plain','plain','reverse'];
const SOLO_HINT={plain:'Find each symbol on the big screen. Type its number, then OPEN.',reverse:'The big screen reads right to left this time.',memory:'The symbols only flash on the big screen. Remember them.'};
export const lobbyView=(again=false,{mode='surface'}={})=>{
 if(mode==='gamepad'||mode==='keyboard')return {kind:'gamepad',id:'vault-lobby',title:definition.name,phase:'lobby',layout:'compact',move:'dpad',start:true,buttons:[{id:'face.south',label:'OPEN'},{id:'face.east',label:'NEXT'},{id:'face.west',label:'-1'},{id:'face.north',label:'+1'}],modes:['gamepad'],hint:'Press START to play. '+definition.instructions.gamepad,instruments:{lcd:['SIGNAL VAULT','CRACK THE CODE','START: PLAY']}};
 return {...surface({id:'signal-vault/lobby',accent:'#2f9b55',root:column([
  lcd({size:150,title:definition.name,text:'Crack the code together',sub:'Your clues appear here when the game starts. Press START when everyone has joined.'}),
  keys([{id:'start-game',label:'START',event:'start-game',color:'#2f9b55'}],{size:84,shape:'tile'})])}),title:definition.name,phase:'lobby',start:true};
};
function cue(g,id,name,low=.2,high=.5,durationMs=100,priority=1){
 const s=g.public,p=s.players.find(p=>p.id===id);if(!p||p.connected===false)return;
 const old=g.feedbackAt[id];if(old&&s.time-old.at<.09&&priority<=old.priority)return;
 g.feedbackAt[id]={at:s.time,priority};const pending=g.secret.feedback.findIndex(f=>f.playerId===id&&f.at===s.time);if(pending>=0)g.secret.feedback.splice(pending,1);
 g.secret.feedback.push({playerId:id,cue:name,rumble:{low,high,durationMs},id:`vault-${++g.feedbackId}`,at:s.time,priority});if(g.secret.feedback.length>64)g.secret.feedback.shift();
}
function crewCue(g,...args){for(const p of g.public.players)cue(g,p.id,...args);}
function finish(g,won,reason){end(g,{won,reason,locks:g.public.locks,goal:g.public.goal,remaining:Math.max(0,Math.round(g.public.timer))});crewCue(g,won?'game.win':'game.lose',won?.5:.8,won?.8:.2,won?450:500,5);}
function signalGlyphs(g){const s=g.public,order=g.secret.order;return s.twist==='reverse'?[...order].reverse():[...order];}
// Players without a phone of their own (a keyboard or a gamepad at the computer) read their
// clues on the big screen; phone clues stay private.
const localSeat=p=>p.source==='keyboard'||p.source==='gamepad'||p.id==='keyboard';
function sharedClues(g){
 const s=g.public,local=s.players.filter(localSeat);
 s.localClues=local.length?local.map(p=>({id:p.id,name:p.name,fragment:g.secret.fragments[p.id]})):undefined;
 // Everyone can see who to ask: the kind of clue each player holds, never its contents.
 s.holds=Object.fromEntries(s.players.map(p=>{const f=g.secret.fragments[p.id];return [p.id,f?.type==='sequence'?'order':`${f?.pairs.length||0}`];}));
}
function fragments(g){
 const s=g.public,q=g.secret;q.fragments={};s.solo=s.players.length===1;
 if(s.solo){q.fragments[s.players[0].id]={type:'codebook',pairs:GLYPHS.map(glyph=>({glyph,digit:q.pairs[glyph]}))};sharedClues(g);return;}
 // The reader changes every lock, so everyone gets a turn at each kind of clue.
 const reader=(1+s.locks)%s.players.length,book=s.players.filter((p,i)=>i!==reader);
 for(const [i,p] of book.entries()){
  // With six players there are five codebook readers but only four glyphs. Give the fifth
  // a second copy of one clue, so every phone contributes and every glyph remains covered.
  const glyphs=GLYPHS.filter((x,j)=>j%book.length===i);
  q.fragments[p.id]={type:'codebook',pairs:(glyphs.length?glyphs:[GLYPHS[i%4]]).map(glyph=>({glyph,digit:q.pairs[glyph]}))};
 }
 // On a backwards lock the reader's phone shows the order reversed: read right to left, it is the code.
 q.fragments[s.players[reader].id]={type:'sequence',order:s.twist==='reverse'?[...q.order].reverse():[...q.order],backwards:s.twist==='reverse'};
 sharedClues(g);
}
function makeLock(g){
 const s=g.public,q=g.secret,order=shuffle(GLYPHS,g.rng),digits=shuffle([0,1,2,3,4,5,6,7,8,9],g.rng).slice(0,4);
 s.solo=s.players.length===1;s.twist=(s.solo?SOLO_TWISTS:CREW_TWISTS)[s.locks%3];
 q.pairs=Object.fromEntries(GLYPHS.map((x,i)=>[x,digits[i]]));q.order=order;q.answer=order.map(x=>q.pairs[x]);fragments(g);
 s.signal=null;g.pulseAt=s.time+.6;s.nextPulse=g.pulseAt;s.lastTry=null;
 s.dials=[0,0,0,0];s.selected=0;s.selections=Object.fromEntries(s.players.map(p=>[p.id,0]));s.sync=0;s.ready=[];s.phase='play';s.scan=null;
 s.lastAction=s.solo?(s.twist==='plain'?'Match each symbol to its number on your phone.':s.twist==='reverse'?'This lock reads the symbols right to left.':'Now the symbols only flash. Remember them.'):s.twist==='reverse'?'This order reads right to left. Talk it through.':'Read your clues aloud, then type the code.';g.revision++;
}
export function create(players,seed,options={}){
 const g=base(definition.id,players,seed),s=g.public;
 Object.assign(s,{solo:players.length===1,timer:options.limit||(players.length===1?150:120),locks:0,goal:options.locks||3,alarms:0,maxAlarms:5,selected:0,sync:0,pausedFor:[],support:{modes:definition.modes,features:definition.features,instructions:definition.instructions}});
 s.timerTotal=s.timer;
 Object.assign(g,{secret:{answer:[],fragments:{},feedback:[]},adjustAt:{},directions:{},held:{},feedbackAt:{},feedbackId:0,viewModes:Object.fromEntries(players.map(p=>[p.id,options.controller==='gamepad'?'gamepad':'surface']))});
 for(let i=0;i<8;i++)g.rng();
 makeLock(g);return g;
}
function select(g,id,index){g.public.selected=index;g.public.selections[id]=index;cue(g,id,'game.dial',.08,.25,35);g.revision++;}
function digit(g,id,index,value,advance=false){
 const s=g.public;s.dials[index]=value;s.selections[id]=advance?(index+1)%4:index;s.selected=index;
 s.lastAction=s.players.find(p=>p.id===id).name+' set dial '+(index+1)+' to '+value+'.';cue(g,id,'game.dial',.1,.3,45);g.revision++;
}
// The order on the big screen when playing alone: steady for the first two locks, then flashing.
function signal(g){
 const s=g.public;if(!s.solo||s.phase!=='play')return;
 if(s.twist!=='memory'){if(!s.signal&&s.time>=g.pulseAt){s.signal={glyphs:signalGlyphs(g),twist:s.twist,until:null};crewCue(g,'game.pickup',.1,.35,70);}return;}
 if(s.signal&&s.time>=s.signal.until)s.signal=null;
 if(!s.signal&&s.time>=g.pulseAt){s.signal={glyphs:signalGlyphs(g),twist:s.twist,until:s.time+FLASH_FOR};g.pulseAt=s.time+FLASH_EVERY;s.nextPulse=g.pulseAt;s.pulses=(s.pulses||0)+1;crewCue(g,'game.pickup',.1,.35,70);}
}
export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end'||!(dt>0)||!Number.isFinite(dt)||s.pausedFor?.length)return;
 if(dt>.05){for(let left=Math.min(dt,1);left>1e-9&&s.phase!=='end';left-=.05)step(g,inputs,Math.min(.05,left));return;}
 s.time+=dt;s.timer=Math.max(0,s.timer-dt);if(s.timer<=0||s.alarms>=s.maxAlarms){finish(g,false,s.timer<=0?'time':'alarm');return;}
 signal(g);
 const wasSync=s.phase==='sync';
 if(wasSync){
  s.ready=s.players.filter(p=>press(inputFor(inputs,p.id))).map(p=>p.id);
  const all=s.ready.length===s.players.length,before=Math.floor(s.sync*2);s.sync=clamp(s.sync+(all?dt:-dt*1.5),0,2);
  if(Math.floor(s.sync*2)>before)crewCue(g,'game.charge',.15+s.sync*.12,.35,65,2);
  if(s.sync>=2){s.timer=Math.min(s.timerTotal,s.timer+10);makeLock(g);crewCue(g,'game.ready',.35,.65,200,3);}
 }
 for(const p of s.players){
  const input=inputFor(inputs,p.id),before=g.held[p.id]||[],down=Array.from({length:4},(_,i)=>press(input,i));
  const [x,y]=movement(input),direction=Math.abs(x)>.6?(x>0?'right':'left'):Math.abs(y)>.6?(y>0?'down':'up'):null;
  const directions=g.directions||={},previousDirection=directions[p.id];directions[p.id]=direction;
  // Record edges even during synchronization. Holding the pulse into the next lock must not
  // submit four zeroes and charge an alarm before the player has released the button.
  g.held[p.id]=down;if(wasSync||s.phase!=='play')continue;
  const selected=s.selections[p.id]??0;
  if(down[0]&&!before[0]){event(g,p.id,'submit',{lock:s.locks});continue;}
  // NEXT moves on at once; held for a second it scans the dial it was pressed on.
  const hold=(g.scanHold||={})[p.id];
  if(down[1]&&!before[1]){g.scanHold[p.id]={from:selected,at:s.time,done:false};select(g,p.id,(selected+1)%4);continue;}
  if(down[1]&&hold&&!hold.done&&s.time-hold.at>=SCAN.hold){hold.done=true;scan(g,p.id,hold.from);continue;}
  if(!down[1]&&hold)delete g.scanHold[p.id];
  if(down[2]&&!before[2]){digit(g,p.id,selected,(s.dials[selected]+9)%10);continue;}
  if(down[3]&&!before[3]){digit(g,p.id,selected,(s.dials[selected]+1)%10);continue;}
  // A release or a direction change starts a new press. Only a continuously held
  // direction waits for repeat; quick D-pad, stick and keyboard taps all count.
  if(!direction){delete g.adjustAt[p.id];continue;}
  if(direction===previousDirection&&s.time<(g.adjustAt[p.id]||0))continue;
  if(Math.abs(x)>.6)digit(g,p.id,selected,(s.dials[selected]+(x>0?1:9))%10);
  else if(Math.abs(y)>.6)select(g,p.id,(selected+(y>0?1:3))%4);
  else continue;
  g.adjustAt[p.id]=s.time+.25;
 }
 g.revision++;
}
/** SCAN: the vault reads one dial for the whole crew, at the cost of an alarm light and time. */
export function scan(g,id,index){
 const s=g.public,player=s.players.find(p=>p.id===id);
 if(!player||s.phase!=='play'||!Number.isInteger(index)||index<0||index>3)return false;
 if(s.scan?.lock===s.locks){s.lastAction='This lock has been scanned already.';cue(g,id,'ui.cancel',.1,.2,60);g.revision++;return false;}
 if(s.alarms+SCAN.alarms>=s.maxAlarms){s.lastAction='No scan: one more alarm would seal the vault.';cue(g,id,'ui.cancel',.1,.2,60);g.revision++;return false;}
 const digit=g.secret.answer[index];
 s.alarms+=SCAN.alarms;s.timer=Math.max(0,s.timer-SCAN.seconds);s.dials[index]=digit;
 s.scan={lock:s.locks,index,digit,by:id,name:player.name,at:s.time,n:s.alarms};
 s.lastAction=`${player.name} scanned dial ${index+1}: it is ${digit}. Alarm +1, −${SCAN.seconds} s.`;
 crewCue(g,'game.warning',.35,.25,140,3);g.revision++;
 if(s.timer<=0)finish(g,false,'time');
 return true;
}
export function event(g,id,name,p={}){
 const s=g.public;if(!s.players.some(p=>p.id===id)||s.phase!=='play'||s.pausedFor?.length||!p||typeof p!=='object'||(p.lock!==undefined&&p.lock!==s.locks))return false;
 if(name==='dial'&&Number.isInteger(p.index)&&p.index>=0&&p.index<4&&Number.isInteger(p.value)&&p.value>=0&&p.value<=9){digit(g,id,p.index,p.value);return true;}
 // A keypad digit fills the selected dial and moves on to the next, like typing a PIN.
 if(name==='digit'&&Number.isInteger(p.value)&&p.value>=0&&p.value<=9){digit(g,id,s.selections[id]??0,p.value,true);return true;}
 if(name==='select'&&Number.isInteger(p.index)&&p.index>=0&&p.index<4){select(g,id,p.index);return true;}
 if(name==='scan')return scan(g,id,Number.isInteger(p.index)?p.index:s.selections[id]??0);
 if(name!=='submit')return false;
 const answer=g.secret.answer,right=s.dials.map((v,i)=>v===answer[i]);
 if(right.every(Boolean)){
  s.locks++;s.signal=null;s.lastTry=null;s.lastAction=s.solo?'Lock open. Press HOLD for two seconds.':'Lock open. Everyone presses HOLD for two seconds.';
  if(s.locks>=s.goal)finish(g,true,'opened');else{s.phase='sync';s.sync=0;s.ready=[];crewCue(g,'game.unlock',.4,.7,240,4);}
 }else{
  // A wrong code shows which dials were right, so the next try fixes only the red ones.
  const count=right.filter(Boolean).length;
  s.alarms++;s.timer=Math.max(0,s.timer-WRONG_COST);s.lastTry={code:[...s.dials],right,at:s.time,n:s.alarms};
  s.lastAction=count?`${count} of 4 dials right. Fix the red ones.`:'No dial was right. Check the symbol order.';
  // Typing starts again at the first dial, so the whole code can simply be typed again.
  s.selections[id]=0;s.selected=0;
  crewCue(g,'game.warning',.65,.2,200,4);if(s.alarms>=s.maxAlarms||s.timer<=0)finish(g,false,s.alarms>=s.maxAlarms?'alarm':'time');
 }
 g.revision++;return true;
}
export function connection(g,id,connected,{removed=false}={}){
 const s=g.public,p=s.players.find(p=>p.id===id);if(!p)return false;
 if(removed){
  s.players=s.players.filter(p=>p.id!==id);delete g.held[id];delete g.directions?.[id];delete g.adjustAt[id];delete s.selections[id];delete g.viewModes[id];
  if(!s.players.length){if(s.phase!=='end')finish(g,false,'crew');return true;}
  fragments(g);if(s.solo){s.twist='plain';s.signal=null;g.pulseAt=s.time+.5;s.nextPulse=g.pulseAt;}
  s.sync=0;s.ready=[];s.lastAction='Your clues have changed. Read them before continuing.';
 }else p.connected=connected;
 s.pausedFor=s.players.filter(p=>p.connected===false).map(p=>p.name);g.revision++;return true;
}
function legacy(g,id){
 const s=g.public,fragment=g.secret.fragments[id]||null;
 return {kind:'keypad',title:definition.name,phase:s.phase,fragment,solo:!!s.solo,text:s.phase==='end'?(s.result?.won?'Vault open. You opened every lock.':'The vault stayed shut. Play again to try a new code.'):s.phase==='sync'?(s.solo?'Press HOLD for two seconds.':'Everyone presses HOLD for two seconds.'):s.solo?'Match the symbols on the big screen to the numbers in your clues.':fragment?.type==='sequence'?(fragment.backwards?'Read these symbols aloud from right to left.':'Read these symbols aloud in order.'):'Tell the others which number goes with each symbol.',result:s.result};
}
const clueText=f=>!f?'Watch the big screen':f.type==='sequence'?f.order.join(f.backwards?' < ':' > '):f.pairs.map(x=>`${x.glyph} ${x.digit}`).join('  ');
export function padView(g,id){
 const s=g.public,f=g.secret.fragments[id],selected=s.selections[id]??0;
 const lines=f?.type==='sequence'?(f.backwards?['READ RIGHT TO LEFT',f.order.join('<')]:[f.order.slice(0,2).join(' > '),f.order.slice(2).join(' > ')]):[f?.pairs.slice(0,2).map(x=>x.glyph+' '+x.digit).join(' ')||'READ THE VAULT',f?.pairs.slice(2).map(x=>x.glyph+' '+x.digit).join(' ')||'SHARE YOUR CLUES'];
 if(s.pausedFor?.length)lines.splice(0,2,'CREW RECONNECTING','CLOCK PAUSED');
 else if(s.phase==='end')lines.splice(0,2,s.result?.won?'VAULT OPEN':'VAULT SEALED',`LOCKS ${s.locks}/${s.goal}`);
 else if(s.phase==='sync')lines.splice(0,2,'PRESS HOLD FOR 2 SEC',`READY ${s.ready.length}/${s.players.length}`);
 const holding=g.scanHold?.[id],scanned=s.scan?.lock===s.locks&&s.phase==='play';
 if(s.phase==='play'&&!s.pausedFor?.length&&holding&&!holding.done)lines.splice(0,2,`HOLD: SCAN DIAL ${holding.from+1}`,`ALARM +1, -${SCAN.seconds}S`);
 else if(scanned&&s.time-s.scan.at<4)lines.splice(0,2,`SCAN: DIAL ${s.scan.index+1} IS ${s.scan.digit}`,`ALARMS ${s.alarms}/${s.maxAlarms}`);
 return {kind:'gamepad',title:definition.name,phase:s.phase,result:s.result,modes:['gamepad'],layout:'compact',move:'dpad',start:s.phase==='end',buttons:[{id:'face.south',label:s.phase==='sync'?'HOLD':'OPEN'},{id:'face.east',label:'NEXT'},{id:'face.west',label:'-1'},{id:'face.north',label:'+1'}],captions:{dpad:'Number / dial'},hint:s.phase==='end'?'Press START to play again.':'D-pad up/down picks a dial. Left/right changes its number. OPEN tries your code. Hold NEXT for a second to SCAN the dial you were on: once per lock, an alarm light and ten seconds. Between locks, everyone presses HOLD for two seconds.',instruments:{lcd:[...lines,s.phase==='end'?'START: PLAY AGAIN':`DIAL ${selected+1}: ${s.dials.join('')} ${Math.ceil(s.timer)}s`]}};
}
export function view(g,id,options={}){
 if((options.mode||g.viewModes[id])==='gamepad')return padView(g,id);
 // The examples' local keyboard seat renders the documented legacy keypad beside the TV.
 // It cannot paint a phone surface, so keep its codebook and numeric fields available.
 if(id==='keyboard'||options.mode==='keyboard')return legacy(g,id);
 const s=g.public,fragment=g.secret.fragments[id],old=legacy(g,id),selected=s.selections[id]??0;
 const timer={left:s.timer,total:s.timerTotal},token={lock:s.locks};
 const wrap=v=>({...v,phase:s.phase,legacy:old});
 if(s.pausedFor?.length)return wrap(surface({id:'signal-vault/paused',root:lcd({title:'Clock paused',text:'Waiting for '+s.pausedFor.join(', '),sub:'Reconnect to continue, or remove that player.'})}));
 if(s.phase==='sync')return wrap(surface({id:`signal-vault/sync/${s.locks}`,accent:'#d93a3a',turn:{you:!s.ready.includes(id)},root:column([
  lcd({size:125,title:`Lock ${s.locks}/${s.goal} open`,text:'Press HOLD for 2 seconds',sub:s.ready.length===s.players.length?'Keep holding…':s.solo?'Hold it down: the door turns while you hold.':`Ready ${s.ready.length}/${s.players.length} · everyone presses HOLD together`,timer,meter:{label:'Hold',value:s.sync,max:2}}),
  keys([{id:'hold',label:'HOLD',button:0,color:'#d93a3f'}],{shape:'round'})])}));
 if(s.phase!=='play')return wrap(surface({id:'signal-vault/'+s.phase,root:lcd({title:definition.name,text:s.result?.won?'Vault open':'Vault sealed',sub:`${s.locks}/${s.goal} locks · ${Math.ceil(s.timer)} seconds left`,tone:s.result?.won?'good':'bad'})}));
 const fresh=s.lastTry&&s.time-s.lastTry.at<6,count=fresh?s.lastTry.right.filter(Boolean).length:0;
 const scanned=s.scan?.lock===s.locks,canScan=s.alarms+SCAN.alarms<s.maxAlarms,scannedNow=scanned&&s.time-s.scan.at<6;
 const kind=fragment?.type==='sequence'?(fragment.backwards?'Symbol order · read it right to left':'Symbol order · read it aloud'):s.solo?'Your numbers · the order is on the big screen':'Your symbols · read them aloud';
 return wrap(surface({id:`signal-vault/play/${s.locks}`,accent:'#2f9b55',root:row([
  column([
   lcd({size:150,title:`Lock ${s.locks+1}/${s.goal} · ${kind}`,text:clueText(fragment),sub:fresh||scannedNow?s.lastAction:s.solo?SOLO_HINT[s.twist]:fragment?.type==='sequence'?'Read the order aloud. Type the digits, then OPEN.':'Say each symbol and its number. Type the digits, then OPEN.',timer,meter:{label:'Alarms',value:s.alarms,max:s.maxAlarms},...(scannedNow&&!(fresh&&s.lastTry.at>s.scan.at)?{flash:{text:`Dial ${s.scan.index+1} is ${s.scan.digit}`,tone:'alert',id:`scan-${s.locks}`}}:fresh?{flash:{text:count?`${count} of 4 right`:'Wrong code',tone:'bad',id:`try-${s.lastTry.n}`}}:{})}),
   keys(s.dials.map((d,k)=>({id:'dial-'+k,label:String(d),color:'#ffd166',selected:k===selected,event:'select',payload:{...token,index:k},...(scanned&&s.scan.index===k?{badge:'SCANNED',badgeTone:'good'}:fresh?{badge:s.lastTry.right[k]?'RIGHT':'WRONG',badgeTone:s.lastTry.right[k]?'good':'alert'}:{})})),{shape:'screen',columns:4})],{weight:1.5}),
  keys([1,2,3,4,5,6,7,8,9,0].map(n=>({id:'d'+n,label:String(n),event:'digit',payload:{...token,value:n}})),{shape:'square',columns:3,weight:1}),
  column([
   keys([{id:'open',label:'OPEN',event:'submit',payload:token,color:'#2f9b55'}],{shape:'paddle',weight:2.2}),
   keys([{id:'scan',label:scanned?'SCANNED':`SCAN ${selected+1}`,event:'scan',payload:{...token,index:selected},color:'#e0a526',...(scanned||!canScan?{disabled:true}:{})}],{shape:'tile',weight:1})],{weight:.6})])}));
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
 return {inputs,tick,sync,setMode(id,mode){if(!g.public.players.some(p=>p.id===id)||!['surface','gamepad'].includes(mode))return false;g.viewModes[id]=mode;sent.delete(id);sync();return true;},close(){if(closed)return;closed=true;if(timer)clearInterval(timer);for(const remove of listeners)remove();for(const id of connected)stop(id);feedback(g);}};
}

// The vault teaches itself on the big screen; hosts without the scene draw it as it is.
// Hosts that run createScene already have the complete frame and pass it through the fx hook,
// so the vault is drawn once per frame, not a second time under the scene's copy.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 const s=state.public||state;renderGame(ctx,s,options);
}
