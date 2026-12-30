import {base,end,clamp,inputFor,movement,press,withGameFeedback} from './common.mjs';
import {surface,row,column,lcd,keys,canvas,keyboard,drawingTools} from '../../src/surface.mjs';
import {SKETCHES,SKETCH_WORDS,recognise,toCanvas} from './sketches.mjs';
import {NEUTRAL} from '../../src/controls.mjs';
import {renderGame} from './render.mjs';
export const definition={bots:true,id:'ink-heist',name:'Ink Heist',genre:'Drawing and guessing',description:'Pick a word and draw it on your phone while everyone else guesses on theirs. Letters appear as the clock runs down. Alone? Inky draws for you, then guesses yours.',players:'1–8',minPlayers:1,maxPlayers:8,controls:{touch:'Pick a word, then draw it on your phone',text:'Type a guess',gamepad:'Picking: D-pad chooses a word, PICK takes it. Drawing: D-pad moves the pen, DRAW draws, UNDO removes the last stroke, CLEAR clears the page. Guessing: D-pad picks a letter, TYPE adds it, DELETE removes it, GUESS sends your guess.',keyboard:'Arrows choose a word, move the pen or pick a letter. Space picks, draws or types. Backspace undoes or deletes. Enter clears the page or sends your guess.'},privateView:'drawing',duration:180,modes:['surface','gamepad','keyboard'],features:['drawing','text entry','private screen','lcd','sound','haptics','rumble'],preferredController:'surface',help:{surface:[['Your turn','Pick a word and draw it'],['Others','Type a guess, then GUESS'],['LENS','One letter: −6 seconds']],gamepad:[['D-pad','Choose, move the pen'],['DRAW','Hold it to draw'],['UNDO','Take the last line away'],['TYPE','Add a letter'],['GUESS','Send your guess'],['LENS','One letter: −6 seconds']]},instructions:{surface:'When it is your turn, pick a word and draw it without letters or numbers. Everyone else types a guess, then taps GUESS. Letters appear as the clock runs down. Stuck? LENS shows you one more letter on your phone only, once a round: it takes 6 seconds off everyone’s clock and your guess then scores 60.',gamepad:'Picking: D-pad chooses a word, PICK takes it. Drawing: D-pad moves the pen. Hold DRAW to draw. UNDO removes your last stroke; CLEAR clears the page. Guessing: D-pad picks a letter. TYPE adds it; DELETE removes it. GUESS sends your guess. LENS shows you one more letter, once a round, for 6 seconds of everyone’s clock; your guess then scores 60.',keyboard:'For a host with a separate screen for each player: arrows choose a word, move the pen or pick a letter. Space picks, draws or types. Backspace undoes or deletes. Enter clears the page or sends your guess. X uses the lens while guessing. On /play, each player uses a phone.'}};
const WORDS=['rocket','cactus','umbrella','ghost','pizza','telescope','octopus','skateboard','crown','volcano','bicycle','castle','robot','butterfly','anchor','dragon','snowman','pirate','pyramid','jellyfish','guitar','lighthouse','helicopter','penguin','rainbow','campfire','key','watermelon','astronaut','turtle'];
export const COLORS=['#292d37','#e7604e','#eebc42','#4c9a75','#417ac5','#9867b5'];
const PAPER=1.5,INK=600,MAX_STROKES=64,LETTERS='abcdefghijklmnopqrstuvwxyz';
const PICK_COLORS=['#e7604e','#eebc42','#4c9a75'];
// The LENS: once a round, a guesser may look for one more letter. Only their own phone shows it;
// the table sees that they used it. It costs everyone SECONDS off the round, and a right guess
// after it is worth POINTS flat (no time bonus). Not when fewer than MIN_HIDDEN letters are hidden
// or under LATE seconds are left.
export const LENS={seconds:6,points:60,minHidden:2,late:8};
const r3=v=>Math.round(v*1000)/1000;
const TIPS=['Outline first, details after','Big shapes first','No letters or numbers','Show what it does','One detail that gives it away'];
export const lobbyView=(again=false,{mode='surface'}={})=>{
 if(mode==='gamepad'||mode==='keyboard')return {kind:'gamepad',id:'ink-lobby',title:definition.name,phase:'lobby',layout:'compact',move:'dpad',start:true,buttons:[{id:'face.south',label:'Draw'},{id:'face.east',label:'Undo'}],modes:['gamepad'],hint:'Press START to play. '+definition.instructions.gamepad,instruments:{lcd:['INK HEIST','DRAW AND GUESS','START: PLAY']}};
 return {...surface({id:'ink-heist/lobby',accent:'#2f9b55',root:column([
  lcd({size:150,title:definition.name,text:'Draw it. Guess it.',sub:'Take turns drawing a secret word on your phone. Everyone else guesses. Press START when everyone has joined.'}),
  keys([{id:'start-game',label:'START',event:'start-game',color:'#2f9b55'}],{size:84,shape:'tile'})])}),title:definition.name,phase:'lobby',start:true};
};

function effect(g,id,cue,low=.2,durationMs=100){
 const q=g.secret;(q.effects||=[]).push({seq:q.effectId=(q.effectId||0)+1,at:g.public.time,id,cue,low,durationMs});q.effects=q.effects.slice(-32);
}
// Typo-tolerant matching: phones autocorrect and thumbs slip. One slip in a word of five or more
// letters still counts; two slips in a long word earns a "so close".
function slips(a,b){
 const d=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)]);for(let j=1;j<=b.length;j++)d[0][j]=j;
 for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
  d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);
 }
 return d[a.length][b.length];
}
export function judge(guess,word){
 if(guess===word||guess===word+'s'||guess===word+'es')return 'right';
 const n=slips(guess,word);
 if(n<=1&&word.length>=5)return 'right';
 return n<=2&&word.length>=6?'close':'wrong';
}
// A CPU artist draws a sketchbook page, placed and wobbled like a hand would.
function plan(g,word){
 const rng=g.rng,strokes=SKETCHES[word].map(stroke=>{const ox=(rng()-.5)*.014,oy=(rng()-.5)*.014;return stroke.map(p=>{const [x,y]=toCanvas(p);return [r3(clamp(x+ox+(rng()-.5)*.007,0,1)),r3(clamp(y+oy+(rng()-.5)*.007,0,1))];});});
 const total=strokes.reduce((a,s)=>a+s.length,0);
 return {strokes,si:0,pi:0,acc:0,wait:.8,rate:Math.max(5,total/(g.public.roundSeconds*.45)),color:COLORS[(g.public.round*2+1)%COLORS.length]};
}
function freshWords(g,count){
 const q=g.secret,pool=q.pool,fresh=pool.filter(w=>!q.used.includes(w)),from=[...(fresh.length>=count?fresh:pool)],out=[];
 while(out.length<count&&from.length)out.push(from.splice(Math.floor(g.rng()*from.length),1)[0]);
 return out;
}
function newRound(g){
 const s=g.public,q=g.secret;s.phase='pick';s.artist=s.players[(s.round-1)%s.players.length].id;s.canvas=[];s.ink=INK;s.pageFull=false;s.guessed=[];s.answer=null;s.chatter=[];s.earned={};s.hint=[];s.letters=0;s.lensUsed=[];
 const artist=s.players.find(p=>p.id===s.artist);
 q.choices=freshWords(g,3);q.prompt='';q.feedback={};q.guessAt={};q.guessCount={};q.tried={};q.plan=null;q.botNext={};q.lens={};
 // A CPU artist takes a moment over the choice, so the table sees whose turn it is.
 s.timer=artist?.bot?1.6:s.pickSeconds;
 for(const p of Object.values(q.pad||{})){p.choice=0;p.waitRelease=p.south;}
 effect(g,null,'game.ready',.25,120);g.revision++;
}
function startDrawing(g,index){
 const s=g.public,q=g.secret,word=q.choices[index]??q.choices[0];
 s.phase='play';s.timer=s.roundSeconds;q.prompt=word;q.used.push(word);s.letters=word.length;s.hint=Array(word.length).fill('');
 const artist=s.players.find(p=>p.id===s.artist);q.plan=artist?.bot&&SKETCHES[word]?plan(g,word):null;
 // Deadlines use the match clock, including on the second and subsequent turns.
 q.botNext=Object.fromEntries(s.players.filter(p=>p.bot&&p.id!==s.artist).map(p=>[p.id,s.time+(artist?.bot?s.roundSeconds*.4:4.5)+g.rng()*2]));
 for(const p of Object.values(q.pad||{})){p.x=.5;p.y=.5;p.letter=0;p.text='';p.stroke=null;p.drawAt=s.time;p.waitRelease=p.south;}
 effect(g,null,'game.ready',.25,120);g.revision++;
}
export function create(players,seed,options={}){
 const solo=players.length===1,roster=solo?[{id:'cpu-ink',name:'Inky',bot:true},...players]:players;
 const g=base(definition.id,roster,seed),s=g.public,n=roster.length;
 s.solo=solo;s.round=1;s.rounds=options.rounds||(solo?4:Math.min(8,n<=3?n*2:n));s.goal=Math.ceil(s.rounds/2);s.artifacts=0;s.roundSeconds=options.roundSeconds||60;s.pickSeconds=options.pickSeconds||10;
 for(let i=0;i<8;i++)g.rng();
 // Words a CPU player can draw and read come from the sketchbook; a table of people gets them all.
 g.secret={prompt:'',choices:[],feedback:{},used:[],pool:s.players.some(p=>p.bot)?SKETCH_WORDS:WORDS,pad:{},effects:[],effectId:0,padStroke:500000,gallery:[]};
 newRound(g);return g;
}
// The pen's lines, thinned for the end-of-game gallery: every drawing stays small in public state.
function thumbnail(canvas){
 const kept=[...canvas].sort((a,b)=>b.points.length-a.points.length).slice(0,24),keep=new Set(kept);
 const strokes=canvas.filter(k=>keep.has(k)),total=strokes.reduce((a,k)=>a+k.points.length,0),step=Math.max(1,Math.ceil(total/70));
 return strokes.map(k=>({c:Math.max(0,COLORS.indexOf(k.color)),w:k.width||4,p:k.points.filter((p,i)=>i%step===0||i===k.points.length-1).flatMap(([x,y])=>[Math.round(x*100),Math.round(y*100)])}));
}
function reveal(g){
 const s=g.public,q=g.secret;s.phase='reveal';s.timer=5;s.answer=q.prompt;if(s.guessed.length)s.artifacts++;q.plan=null;
 q.gallery.push({word:q.prompt,artist:s.artist,guessed:s.guessed.length,strokes:thumbnail(s.canvas)});
 effect(g,null,s.guessed.length?'game.unlock':'game.warning',s.guessed.length?.45:.2,180);g.revision++;
}
function finish(g){
 const s=g.public,scores=s.players.map(p=>({id:p.id,name:p.name,score:p.score})).sort((a,b)=>b.score-a.score);
 const winner=scores[0]&&scores[0].score>0&&(!scores[1]||scores[1].score<scores[0].score)?scores[0].id:null;
 s.canvas=[];s.hint=[];
 end(g,{won:s.artifacts>=s.goal,reason:'rounds',artifacts:s.artifacts,goal:s.goal,rounds:s.rounds,winner,scores,gallery:g.secret.gallery});
 for(const p of s.players)if(!p.bot)effect(g,p.id,winner===p.id||!winner&&s.result.won?'game.win':'game.lose',.5,240);
}
// One more letter shows on every screen at 35, 55 and 75 percent of the round, never more than
// half the word, and never the whole word.
function hints(g){
 const s=g.public,word=g.secret.prompt;if(!word||s.phase!=='play')return;
 const left=1-s.timer/s.roundSeconds,cap=Math.min(Math.floor(word.length/2),word.length-2,3),want=Math.min(cap,left>=.75?3:left>=.55?2:left>=.35?1:0);
 let shown=s.hint.filter(Boolean).length;
 while(shown<want){
  const open=[...word].map((c,i)=>i).filter(i=>!s.hint[i]);
  const i=shown===0&&!s.hint[0]?0:open[Math.floor(g.rng()*open.length)];
  s.hint[i]=word[i];shown++;effect(g,null,'ui.confirm',.1,50);
 }
}
function botDraw(g,dt){
 const s=g.public,p=g.secret.plan;if(!p||p.si>=p.strokes.length)return;if((p.wait-=dt)>0)return;p.acc+=dt*p.rate;
 while(p.acc>=4||(p.acc>=1&&p.pi+Math.floor(p.acc)>=p.strokes[p.si].length)){
  const stroke=p.strokes[p.si],take=Math.min(Math.floor(p.acc),6,stroke.length-p.pi,s.ink);if(take<=0)break;
  const points=stroke.slice(Math.max(0,p.pi-1),p.pi+take);
  // CPU segments remain separate so the shared screen can animate the pen's progress.
  if(!addStroke(g,{points,color:p.color,width:4,stroke:p.si+1},false))break;
  p.pi+=take;p.acc-=take;
  if(p.pi>=stroke.length){p.si++;p.pi=0;p.wait=.35;p.acc=0;break;}
 }
}
// CPU detectives read the drawing against the sketchbook and the letters on show, so a person's
// drawing gets read sooner as hints appear.
function botGuess(g){
 const s=g.public,q=g.secret;
 for(const bot of s.players.filter(p=>p.bot&&p.id!==s.artist&&!s.guessed.includes(p.id))){
  if((q.botNext[bot.id]??Infinity)>s.time)continue;
  if(s.canvas.reduce((a,st)=>a+st.points.length,0)<24){q.botNext[bot.id]=s.time+1.5;continue;}
  const fits=q.pool.filter(w=>w.length===q.prompt.length&&s.hint.every((c,i)=>!c||w[i]===c));
  const ranked=recognise(s.canvas.map(st=>st.points),{words:fits.length?fits:q.pool}),rank=ranked.findIndex(r=>r.word===q.prompt),elapsed=1-s.timer/s.roundSeconds,tried=(q.tried[bot.id]||=[]);
  let text;
  if(rank===0||(rank===1&&elapsed>.45)||(rank===2&&elapsed>.7)||fits.length===1)text=q.prompt;
  else text=(ranked.find(r=>r.word!==q.prompt&&!tried.includes(r.word))||ranked[0]||{word:'pizza'}).word;
  tried.push(text);q.botNext[bot.id]=s.time+3+g.rng()*2;
  event(g,bot.id,'guess',{text});if(s.phase!=='play')return;
 }
}
// Keep the authoritative page small enough to send through state() on every public SDK host.
// Clients split a stroke into overlapping chunks. Join those chunks and charge shared points once.
function addStroke(g,p,merge=true){
 const s=g.public;
 if(!Array.isArray(p.points)||p.points.length<1||p.points.length>20||p.points.some(x=>!Array.isArray(x)||x.length!==2||x.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)))return false;
 const color=COLORS.includes(p.color)?p.color:COLORS[0],width=[2,4,8].includes(p.width)?p.width:4,stroke=Number.isInteger(p.stroke)&&p.stroke>0&&p.stroke<1e6?p.stroke:null,last=s.canvas.at(-1);
 const joins=merge&&stroke!==null&&last?.stroke===stroke&&last.color===color&&last.width===width;
 let points=p.points.map(a=>a.map(r3));
 if(joins&&last.points.at(-1).every((v,i)=>v===points[0][i]))points=points.slice(1);
 if(!points.length)return true;
 if(!joins&&s.canvas.length>=MAX_STROKES){s.pageFull=true;g.revision++;return false;}
 points=points.slice(0,s.ink);if(!points.length)return false;
 if(joins)last.points.push(...points);else s.canvas.push({points,color,width,...(stroke?{stroke}:{})});
 s.ink-=points.length;
 if(merge)for(const id of Object.keys(g.secret.botNext||{}))g.secret.botNext[id]=Math.min(g.secret.botNext[id],s.time+2.5);
 if(!s.ink)effect(g,s.artist,'game.warning',.18,100);
 g.revision++;return true;
}
function say(s,entry){s.said=(s.said||0)+1;s.chatter=[...s.chatter,{...entry,n:s.said}].slice(-6);}
export function event(g,id,name,p={}){
 const s=g.public,q=g.secret;
 if(!p||!s.players.some(player=>player.id===id)||p.round!==undefined&&p.round!==s.round)return false;
 // New surface controls encode the turn in their event name; old clients may use plain names.
 const scoped=/^(stroke|undo|clear|guess|pick|lens)-(\d+)$/.exec(name);
 if(scoped){if(Number(scoped[2])!==s.round)return false;name=scoped[1];}
 if(name==='pick'){
  if(s.phase!=='pick'||id!==s.artist||!Number.isInteger(p.index)||p.index<0||p.index>=q.choices.length)return false;
  startDrawing(g,p.index);return true;
 }
 if(s.phase!=='play')return false;
 if(name==='stroke'&&id===s.artist)return addStroke(g,p);
 if(name==='clear'&&id===s.artist){s.canvas=[];s.ink=INK;s.pageFull=false;effect(g,id,'ui.cancel',.15,80);g.revision++;return true;}
 if(name==='undo'&&id===s.artist){
  const last=s.canvas.at(-1);if(!last)return false;
  // Only the most recent pen stroke can be undone. A stale undo cannot erase a new stroke.
  if(Number.isInteger(p.stroke)&&p.stroke!==last.stroke)return false;
  let removed;
  if(last.stroke==null)removed=[s.canvas.pop()];else{removed=s.canvas.filter(c=>c.stroke===last.stroke);s.canvas=s.canvas.filter(c=>c.stroke!==last.stroke);}
  s.ink=Math.min(INK,s.ink+removed.reduce((n,c)=>n+c.points.length,0));s.pageFull=false;effect(g,id,'ui.cancel',.12,60);g.revision++;return true;
 }
 if(name==='lens')return lens(g,id);
 if(name==='guess'&&id!==s.artist&&!s.guessed.includes(id)){
  if(typeof p.text!=='string'||p.text.length>48||(q.guessAt[id]??-1)>s.time||(q.guessCount[id]||0)>=12)return false;
  const guess=p.text.toLowerCase().replace(/[^a-z]/g,'');if(!guess)return false;
  q.guessAt[id]=s.time+.75;q.guessCount[id]=(q.guessCount[id]||0)+1;
  const player=s.players.find(p=>p.id===id),verdict=judge(guess,q.prompt);
  if(verdict==='right'){
   s.guessed.push(id);const artist=s.players.find(p=>p.id===s.artist),won=q.lens?.[id]?LENS.points:100+Math.round(Math.max(0,s.timer));
   player.score+=won;artist.score+=35;s.earned[id]=(s.earned[id]||0)+won;s.earned[s.artist]=(s.earned[s.artist]||0)+35;
   q.feedback[id]=guess===q.prompt?'Cracked it!':`Close enough! It's ${q.prompt}.`;say(s,{id,name:player.name,text:null,ok:true});
   effect(g,id,'game.pickup',.4,160);effect(g,s.artist,'game.pickup',.3,120);
   if(s.guessed.length===s.players.length-1)reveal(g);
  }else{
   // A near miss is private: the table hears that you are close, never what you typed.
   q.feedback[id]=q.guessCount[id]>=12?'No guesses left this round.':verdict==='close'?'So close! Check the spelling.':'Not it. Keep looking.';
   say(s,verdict==='close'?{id,name:player.name,text:null,ok:false,close:true}:{id,name:player.name,text:guess,ok:false});
   effect(g,id,'ui.cancel',.12,60);
  }
  g.revision++;return true;
 }
 return false;
}
/** Why a player cannot use the LENS now, or null when they can. */
export function lensBlock(g,id){
 const s=g.public,q=g.secret;
 if(s.phase!=='play'||id===s.artist||s.guessed.includes(id)||!s.players.some(p=>p.id===id))return 'not now';
 if(q.lens?.[id])return 'used';
 if(s.timer<LENS.late)return 'late';
 if(s.hint.filter(c=>!c).length<LENS.minHidden)return 'few';
 return null;
}
function lens(g,id){
 const s=g.public,q=g.secret,why=lensBlock(g,id);
 if(why){if(why!=='not now')q.feedback[id]=why==='used'?'One lens a round.':why==='late'?'Too late for the lens.':'Too few letters left to look for.';g.revision++;return false;}
 // A hidden letter, never the first one the board is about to show, chosen by the game's seed.
 const open=[...q.prompt].map((c,i)=>i).filter(i=>!s.hint[i]&&i!==0),pool=open.length?open:[...q.prompt].map((c,i)=>i).filter(i=>!s.hint[i]);
 const index=pool[Math.floor(g.rng()*pool.length)];
 (q.lens||={})[id]={index,letter:q.prompt[index]};
 s.timer=Math.max(1,s.timer-LENS.seconds);(s.lensUsed||=[]).push(id);
 const player=s.players.find(p=>p.id===id);say(s,{id,name:player.name,text:null,ok:false,lens:true});
 q.feedback[id]=`Your lens: letter ${index+1} is ${q.prompt[index].toUpperCase()}. A right guess now scores ${LENS.points}.`;
 effect(g,id,'game.pickup',.2,90);effect(g,null,'ui.cancel',.12,60);g.revision++;return true;
}
/** The hint pattern as one player sees it: the board's letters plus their own lens letter. */
function patternFor(g,id){
 const s=g.public,mine=g.secret.lens?.[id];
 return (s.hint||[]).map((c,i)=>c?c.toUpperCase():mine?.index===i?mine.letter.toUpperCase():'_').join(' ');
}
function padInput(g,inputs,dt){
 const s=g.public,q=g.secret;q.pad||={};
 for(const player of s.players.filter(p=>!p.bot)){
  const p=q.pad[player.id]||={x:.5,y:.5,letter:0,choice:0,text:'',south:false,east:false,start:false,dir:0,next:0,drawAt:0,stroke:null};
  const input=inputFor(inputs,player.id),[x,y]=movement(input),south=press(input,0),east=press(input,1),start=press(input,9),west=press(input,2);
  const dir=Math.abs(x)>.5?Math.sign(x):Math.abs(y)>.5?Math.sign(y)*6:0;
  if(s.phase==='pick'&&player.id===s.artist){
   if(dir&&(dir!==p.dir||s.time>=p.next)){p.choice=(p.choice+Math.sign(dir)+q.choices.length)%q.choices.length;p.next=s.time+.25;}
   if(south&&!p.south&&!p.waitRelease){event(g,player.id,'pick',{index:p.choice});p.waitRelease=true;}
   else if(!south)p.waitRelease=false;
   p.dir=dir;
  }else if(s.phase==='play'&&player.id===s.artist){
   p.x=clamp(p.x+x*dt*.45/PAPER,0,1);p.y=clamp(p.y+y*dt*.45,0,1);
   if(south&&!p.waitRelease){
    if(!p.south){p.stroke=q.padStroke=(q.padStroke||500000)+1;p.drawAt=s.time;}
    if(s.time>=p.drawAt){event(g,player.id,'stroke',{points:[[p.x,p.y]],stroke:p.stroke,color:COLORS[0],width:4});p.drawAt=s.time+.05;}
   }else if(!south){p.stroke=null;p.waitRelease=false;}
   if(east&&!p.east)event(g,player.id,'undo',{});
   if(start&&!p.start)event(g,player.id,'clear',{});
  }else if(s.phase==='play'&&!s.guessed.includes(player.id)){
   if(dir&&(dir!==p.dir||s.time>=p.next)){p.letter=(p.letter+dir+26)%26;p.next=s.time+.2;}
   if(south&&!p.south&&p.text.length<s.letters)p.text+=LETTERS[p.letter];
   if(east&&!p.east)p.text=p.text.slice(0,-1);
   if(start&&!p.start&&event(g,player.id,'guess',{text:p.text}))p.text='';
   if(west&&!p.west)lens(g,player.id);
   p.dir=dir;
  }
  p.south=south;p.east=east;p.start=start;p.west=west;
 }
}
export function step(g,inputs,dt){
 const s=g.public;if(s.phase==='end')return;s.time+=dt;s.timer-=dt;padInput(g,inputs,dt);
 if(s.phase==='play'){hints(g);botDraw(g,dt);botGuess(g);}
 if(s.timer<=0){
  if(s.phase==='pick')startDrawing(g,g.secret.pad?.[s.artist]?.choice??0);
  else if(s.phase==='play')reveal(g);
  else if(s.round>=s.rounds){finish(g);return;}
  else{s.round++;newRound(g);}
 }
 g.revision++;
}
const pattern=s=>(s.hint||[]).map(c=>c?c.toUpperCase():'_').join(' ');
function legacy(g,id){
 const s=g.public,artist=id===s.artist;
 const text=s.phase==='end'?endLine(s,id):s.phase==='reveal'?`The word was ${s.answer}.`:s.phase==='pick'?(artist?'Pick a word to draw.':'The artist is picking a word.'):artist?'Draw this word without letters or numbers.':'Watch the big screen. Guess the word in English on your phone.';
 return {kind:'drawing',title:definition.name,artist,phase:s.phase,prompt:artist&&s.phase==='play'?g.secret.prompt:null,letters:s.letters,feedback:g.secret.feedback[id]||'',submitted:s.guessed.includes(id),colors:COLORS,ink:s.ink,text,result:s.result};
}
function standing(s,id){const sorted=[...s.players].sort((a,b)=>b.score-a.score);return sorted.findIndex(p=>p.id===id)+1;}
const ORD=['','1st','2nd','3rd'];
function endTitle(s){if(s.solo)return s.result?.artifacts>=s.result?.rounds?'Perfect heist!':s.result?.won?'Heist complete!':'The guards woke up!';const w=s.players.find(p=>p.id===s.result?.winner);return w?`${w.name} wins!`:s.players.some(p=>p.score>0)?'A tie!':'No winner this time';}
function endLine(s,id){const me=s.players.find(p=>p.id===id);return s.solo?`${endTitle(s)} You and Inky guessed ${s.result.artifacts} of ${s.result.rounds} drawings. You scored ${me?.score||0}.`:`${endTitle(s)} You came ${ORD[standing(s,id)]||standing(s,id)+'th'} with ${me?.score||0} points. ${s.result.artifacts} of ${s.result.rounds} drawings guessed.`;}
// Built-in LCDs accept printable ASCII, twenty characters per line.
const lcdLine=x=>String(x).normalize('NFKD').replace(/[^ -~]/g,'').slice(0,20);
// An LCD tip holds at most 256 characters: whole sentences, as many as fit, per tip.
function tipParts(text){const out=[];for(const sentence of text.match(/[^.]+\.\s*/g)||[text]){const t=sentence.trim();if(out.length&&(out.at(-1)+' '+t).length<=256)out[out.length-1]+=' '+t;else out.push(t.slice(0,256));}return out;}
// The gamepad fallback: a big LCD between drawn D-pad keys and the action keys, every key a real
// gamepad button, so phone buttons, keyboards and pads share one set of rules.
function padView(g,id,old){
 const s=g.public,q=g.secret,p=q.pad?.[id],artist=id===s.artist,me=s.players.find(x=>x.id===id);
 let title,text,sub,keysFor=artist?['DRAW','UNDO','CLEAR']:['TYPE','DELETE','GUESS'],lensKey=false;
 if(s.phase==='end'){title='Ink Heist';text=endTitle(s);sub=`${me?.score||0} points`;keysFor=null;}
 else if(s.phase==='reveal'){title='The word was';text=s.answer;sub=s.guessed.includes(id)?`+${s.earned[id]||0} points`:'';}
 else if(s.phase==='pick'){
  if(artist){title='Pick a word';text=(q.choices[p?.choice||0]||'').toUpperCase();sub=q.choices.map((w,i)=>i===(p?.choice||0)?`[${w}]`:w).join(' ');keysFor=['PICK','',''];}
  else{title=`${s.players.find(x=>x.id===s.artist)?.name||'The artist'} is picking`;text='Get ready';sub='TYPE adds a letter, GUESS sends it';}
 }else if(artist){title='Draw this word';text=q.prompt.toUpperCase();sub=s.pageFull?'Page full: undo':`Ink ${s.ink}/${INK}${p?.south?' · pen down':''}`;}
 else if(s.guessed.includes(id)){title='You got it!';text=`+${s.earned[id]||0}`;sub=`${me?.score||0} points so far`;}
 else{title=`Letter ${LETTERS[p?.letter||0].toUpperCase()}`;text=p?.text?p.text.toUpperCase():patternFor(g,id);const mine=q.lens?.[id];sub=mine&&/^Your lens/.test(q.feedback[id]||'')?`LENS: ${mine.letter.toUpperCase()} IS LETTER ${mine.index+1}`:q.feedback[id]||`${s.letters} letters · GUESS sends it`;lensKey=s.phase==='play'&&!lensBlock(g,id);}
 const readout=[title,text,sub].map(lcdLine);
 const dpad=keys([{id:'dpad.up',label:'UP',icon:'up',button:12},{id:'dpad.down',label:'DOWN',icon:'down',button:13},{id:'dpad.left',label:'LEFT',icon:'left',button:14},{id:'dpad.right',label:'RIGHT',icon:'right',button:15}],{shape:'square',columns:2,weight:1});
 const actions=keysFor?keys([{id:'face.south',label:keysFor[0],button:0,color:'#2f9b55'},...(keysFor[1]?[{id:'face.east',label:keysFor[1],button:1}]:[]),...(keysFor[2]?[{id:'menu.start',label:keysFor[2],button:9}]:[]),...(lensKey?[{id:'face.west',label:'LENS',button:2,color:'#417ac5'}]:[])],{shape:'tile',weight:1}):keys([{id:'menu.start',label:'START',button:9}],{shape:'tile',weight:1});
 const screen=surface({id:`ink-pad-${s.round}-${s.phase}${keysFor?'-'+keysFor[0].toLowerCase():''}${lensKey?'-lens':''}`,accent:'#2f9b55',root:row([dpad,lcd({weight:1.8,title,text,sub,tips:tipParts(definition.instructions.gamepad)}),actions])});
 return {...screen,id:screen.surface.id,phase:s.phase,round:s.round,modes:['gamepad'],hint:definition.instructions.gamepad,instruments:{lcd:readout},legacy:old};
}
export function view(g,id,{mode='surface'}={}){
 const s=g.public,q=g.secret,me=s.players.find(p=>p.id===id),artist=s.players.find(p=>p.id===s.artist),old=legacy(g,id);
 if(!me)return {kind:'waiting',title:definition.name,text:'You’ll play in the next game.'};
 if(mode==='gamepad'||mode==='keyboard')return padView(g,id,old);
 const turn={you:id===s.artist,name:artist?.name||'',color:artist?.color||COLORS[1]},timer={left:Math.max(0,s.timer),total:s.phase==='play'?s.roundSeconds:s.phase==='pick'?s.pickSeconds:5},round=`${s.round}/${s.rounds}`,base={turn,accent:'#2f9b55'};let screen;
 if(s.phase==='end'){
  const mine=s.solo?s.result.won:s.result.winner===id;
  screen=surface({...base,id:`ink-heist/end/${s.round}`,root:lcd({title:'Ink Heist',text:endTitle(s),tone:mine?'good':s.solo||s.result.winner?'bad':'normal',sub:endLine(s,id).slice(endTitle(s).length+1)})});
 }else if(s.phase==='reveal'){
  const cracked=s.players.filter(p=>s.guessed.includes(p.id)).map(p=>p.name);
  screen=surface({...base,id:`ink-heist/reveal/${s.round}`,root:lcd({title:`Round ${round} · the word was`,text:s.answer||'',sub:(s.earned[id]?`+${s.earned[id]} points for you. `:'')+(cracked.length?`Guessed by ${cracked.join(', ')}`:'Nobody guessed it'),tone:s.earned[id]?'good':'normal',timer})});
 }else if(s.phase==='pick'){
  if(id===s.artist)screen=surface({...base,id:`ink-heist/pick/${s.round}`,root:column([
   lcd({size:108,title:`Your turn · round ${round}`,text:'Pick a word to draw',sub:'Draw it on the paper. No letters or numbers.',timer}),
   keys(q.choices.map((w,i)=>({id:'word-'+i,label:w.toUpperCase(),event:`pick-${s.round}`,payload:{index:i},color:PICK_COLORS[i]})),{shape:'tile',columns:3})])});
  else screen=surface({...base,id:`ink-heist/wait/${s.round}`,root:lcd({title:`Round ${round}`,text:`${artist?.name||'The artist'} is picking a word`,sub:'Get ready to guess. Letters appear on the big screen as the clock runs down.',timer})});
 }else if(id===s.artist){
  const said=s.chatter?.at(-1),heard=said?(said.lens?`${said.name} used the lens (−${LENS.seconds} s)`:said.ok?`${said.name} got it!`:said.close?`${said.name} is close!`:`${said.name}: ${said.text}?`):'';
  screen=surface({...base,id:`ink-heist/draw/${s.round}`,root:column([
   lcd({size:92,title:`Your turn · draw · round ${round}`,text:q.prompt,sub:s.pageFull?'Page full. Undo a stroke or clear the page.':!s.ink?'Out of ink. Undo or clear to draw again.':heard||'Draw without letters or numbers',tips:TIPS,timer,meter:{label:'Ink',value:s.ink,max:INK}}),
   row([keys(drawingTools({colors:COLORS,widths:[],undo:false,clear:false}),{size:118,shape:'round',columns:2}),
    canvas({id:'paper',aspect:PAPER,event:`stroke-${s.round}`,undoEvent:`undo-${s.round}`,clearEvent:`clear-${s.round}`,enabled:!s.pageFull,ink:{value:s.ink,max:INK}}),
    keys(drawingTools({colors:[],widths:[2,4,8]}),{size:84,shape:'round',columns:1})])])});
 }else if(s.guessed.includes(id)){
  const close=/^Close enough/.test(q.feedback[id]||'');
  screen=surface({...base,id:`ink-heist/cracked/${s.round}`,root:lcd({title:`${artist?.name||'The artist'} is drawing`,text:'You got it!',tone:'good',sub:`${close?q.feedback[id]+' ':''}+${s.earned[id]||0} points · ${me.score} so far · wait for the others`,timer})});
 }else{
  const said=q.feedback[id],count=q.guessCount[id]||0,enabled=count<12,close=/So close/.test(said||''),mine=q.lens?.[id],shown=s.hint.some(Boolean)||!!mine,block=lensBlock(g,id);
  const lensKey={id:'lens',label:mine?'LENS USED':`LENS −${LENS.seconds}s`,event:`lens-${s.round}`,payload:{round:s.round},color:'#417ac5',...(block?{disabled:true}:{})};
  screen=surface({...base,id:`ink-heist/guess/${s.round}`,root:column([
   row([lcd({weight:5,title:`${artist?.name||'Someone'} is drawing · ${s.letters} letters`,entry:true,sub:shown?`${mine?'Your lens':'Hint'}: ${patternFor(g,id)}${said&&!enabled?' · no guesses left':''}`:said||'Guess the English word. Letters appear as the clock runs down.',timer,...(said&&count?{flash:{text:!enabled?'No guesses left':close?'So close!':'Not it',tone:close?'alert':'bad',id:`${s.round}-${count}`}}:mine&&!count?{flash:{text:`Letter ${mine.index+1}: ${mine.letter.toUpperCase()}`,tone:'good',id:`lens-${s.round}`}}:{})}),keys([lensKey],{shape:'tile',size:64,weight:1})],{size:116}),
   keyboard({language:'en',charset:'letters',slots:s.letters,enabled,submit:{event:`guess-${s.round}`,label:'GUESS'}})])});
 }
 return {...screen,id:screen.surface.id,phase:s.phase,round:s.round,legacy:old};
}
// Call after step/event and on join/resume. Only public ControllerHost/RelayRoom methods are used.
const presentations=new WeakMap();
export function syncControllers(g,host,{modes={},force=false}={}){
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
   const token=`ink-${e.seq}`;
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

// Hosts without the scene draw the desk as it is: the round teaches itself on the big screen.
// Hosts that run createScene already have the complete frame and pass it through the fx hook.
export function render(ctx,state,options={}){
 if(options.fx?.draw){options.fx.draw('top',ctx);return;}
 const s=state?.public||state;renderGame(ctx,s,options);
}
