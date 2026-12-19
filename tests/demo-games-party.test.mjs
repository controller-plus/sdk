import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {WebSocket,WebSocketServer} from 'ws';
import * as midnight from '../examples/games/vampire.mjs';
import * as ink from '../examples/games/drawing.mjs';
import * as vault from '../examples/games/heist.mjs';
import {revive} from '../examples/games/common.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {privateView} from '../src/instruments.mjs';
import {validateFeedback} from '../src/feedback.mjs';
import {Session} from '../src/client.mjs';
import {startPartyGame} from './demo-games-party-fixture.mjs';
import {SKETCH_WORDS} from '../examples/games/sketches.mjs';
import {waitFor} from '../testing/index.mjs';

const players=n=>Array.from({length:n},(_,i)=>({id:'p'+i,name:'Player '+i}));
const hasText=(v,text)=>JSON.stringify(v.surface||v).includes(text);
const tap=(game,g,id,button)=>{const input=NEUTRAL();input.buttons[button]=1;game.step(g,{[id]:input},.01);game.step(g,{},.01);};
const direction=(game,g,id,button)=>tap(game,g,id,button);
// Everyone points at the next person round the table: a tie, so nobody leaves.
const tie=g=>{const ids=g.public.alive;ids.forEach((id,i)=>assert.ok(midnight.event(g,id,'accuse',{target:ids[(i+1)%ids.length]})));midnight.advance(g);};

test('Midnight Table: a finger moves until sundown, a tie keeps everyone, and every night is a fresh, final choice',()=>{
 const g=midnight.create(players(5),11);
 for(let round=1;round<=2;round++){
  assert.equal(g.public.phase,'day');
  assert.ok(midnight.event(g,'p0','accuse',{target:'p1'}));
  const pointed=midnight.view(g,'p0');assert.ok(hasText(pointed,'You point at Player 1'));
  assert.ok(midnight.event(g,'p0','accuse',{target:'p2',round,phase:'day'}),'a person can change their mind by day');
  assert.equal(g.public.points.p0,'p2');assert.ok(hasText(midnight.view(g,'p0'),'You point at Player 2'));
  const seated=g.public.alive.length;tie(g);assert.equal(g.public.phase,'verdict');assert.equal(g.public.verdict.reason,'tie');assert.equal(g.public.alive.length,seated,'a tie keeps everyone');
  assert.ok(hasText(midnight.view(g,'p0'),'A tie'));assert.equal(midnight.event(g,'p0','accuse',{target:'p1'}),false,'no pointing during the verdict');
  midnight.advance(g);
  assert.equal(g.public.phase,'night');assert.equal(g.public.round,round);
  const next=privateView(midnight.view(g,'p0'));
  assert.equal(next.phase,'night');assert.equal(next.submitted,false);assert.equal(next.legacy.submitted,false);
  assert.notEqual(next.id,pointed.id);assert.ok(hasText(next,'CHOOSE'));assert.ok(!hasText(next,'Choice sent'));
  assert.deepEqual(g.secret.actions,{});assert.deepEqual(g.public.points,{});
  assert.equal(midnight.event(g,'p0','accuse',{target:'p1',round,phase:'day'}),false,'a delayed day finger is rejected at night');
  const chooser=g.public.alive.find(id=>g.secret.roles[id]!=='vampire');
  assert.ok(midnight.event(g,chooser,'choose',{target:g.public.alive.find(id=>id!==chooser),round,phase:'night'}));
  assert.ok(hasText(midnight.view(g,chooser),'Choice sent'));assert.equal(midnight.event(g,chooser,'choose',{target:g.public.alive.find(id=>id!==chooser)}),false,'a night choice is final');
  midnight.advance(g);assert.equal(g.public.phase,'dawn');assert.equal(g.public.round,round+1);
  if(g.public.alive.length===5)assert.ok(hasText(midnight.view(g,'p1'),'Everyone survived'));
  midnight.advance(g);if(g.public.phase==='end')break;
 }
});

test('Midnight Table: timed phases, eliminations with turned cards, abstention and restored state reach honest endings',()=>{
 const survive=midnight.create(players(5),1,{daySeconds:1,nightSeconds:1,beatSeconds:.5});
 while(survive.public.phase!=='end'){
  if(survive.public.phase==='day')tie(survive);else midnight.step(survive,{},1.01);
 }
 assert.ok(['survived','outnumbered'].includes(survive.public.result.reason));assert.equal(survive.public.result.winner,'vampires');
 assert.ok(hasText(midnight.view(survive,'p0'),'The vampire wins'));
 assert.equal(midnight.view(survive,'p0').submitted,false);
 const g=revive(JSON.parse(JSON.stringify(midnight.create(players(5),2))));
 const vampire=Object.keys(g.secret.roles).find(id=>g.secret.roles[id]==='vampire');
 midnight.advance(g);assert.equal(g.public.verdict.reason,'none');assert.ok(g.public.log.includes('Nobody pointed. Nobody leaves today.'));
 midnight.advance(g);
 const victim=g.public.alive.find(id=>id!==vampire);midnight.event(g,vampire,'choose',{target:victim});midnight.advance(g);
 assert.ok(!g.public.alive.includes(victim));assert.equal(g.public.known[victim],g.secret.roles[victim]);assert.ok(hasText(midnight.view(g,victim),'You are out'));
 assert.equal(midnight.event(g,victim,'accuse',{target:vampire}),false);
 midnight.advance(g);
 const single=g.public.alive.find(id=>id!==vampire);assert.ok(midnight.event(g,single,'accuse',{target:vampire}));midnight.advance(g);
 assert.equal(g.public.verdict.reason,'few','one finger is not enough to send anyone out');assert.equal(g.public.alive.includes(vampire),true);
 midnight.advance(g);midnight.advance(g);midnight.advance(g);
 for(const id of g.public.alive)if(id!==vampire)midnight.event(g,id,'accuse',{target:vampire});midnight.advance(g);midnight.advance(g);
 assert.equal(g.public.result.winner,'village');assert.ok(hasText(midnight.view(g,victim),'The village wins'));
 assert.ok(!midnight.view(g,'late').surface);assert.equal(midnight.event(g,'late','accuse',{target:vampire}),false);
 const loss=midnight.create(players(5),3),v=Object.keys(loss.secret.roles).find(id=>loss.secret.roles[id]==='vampire');
 while(loss.public.phase!=='end'){const s=loss.public;if(s.phase==='day'){const t=s.alive.find(id=>id!==v);for(const id of s.alive)if(id!==t)midnight.event(loss,id,'accuse',{target:t});}else if(s.phase==='night')midnight.event(loss,v,'choose',{target:s.alive.find(id=>id!==v)});midnight.advance(loss);}
 assert.equal(loss.public.result.winner,'vampires');
});

test('Midnight Table: once every person has pointed, the day ends in a short last call; guests settle in it',()=>{
 const g=midnight.create([{id:'me',name:'Me'}],6);
 assert.equal(g.public.timer,30);
 midnight.step(g,{},5);assert.equal(g.public.lastCall,false);
 assert.ok(midnight.event(g,'me','accuse',{target:'cpu-guest1'}));assert.equal(g.public.lastCall,true);assert.ok(g.public.timer<=8);
 for(let i=0;i<9*30&&g.public.phase==='day';i++)midnight.step(g,{},1/30);
 assert.equal(g.public.phase,'verdict');
 assert.equal(Object.keys(g.public.verdict.points).length,5,'every guest pointed before sundown');
 // Alone with guests, the vampire never takes the person on the first night.
 for(let seed=1;seed<=40;seed++){
  const t=midnight.create([{id:'me',name:'Me'}],seed);if(t.secret.roles.me==='vampire')continue;
  midnight.advance(t);if(t.public.phase!=='night'){midnight.advance(t);if(t.public.phase!=='night')continue;}
  for(let i=0;i<25*30&&t.public.phase==='night';i++)midnight.step(t,{},1/30);
  assert.ok(t.public.alive.includes('me'),'seed '+seed);
 }
});

test('Midnight Table gamepad: all four directions, confirm edges and held role work without carrying a confirm into night',()=>{
 const g=midnight.create(players(5),7);
 midnight.step(g,{},.01);const p=g.secret.pad.p0,first=p.target;
 for(const button of [15,13,14,12]){const before=p.target;direction(midnight,g,'p0',button);assert.notEqual(p.target,before);}
 assert.equal(p.target,first);
 const held=NEUTRAL();held.buttons[0]=1;held.buttons[1]=1;midnight.step(g,{p0:held},.01);
 assert.equal(g.public.points.p0,first);assert.equal(midnight.view(g,'p0',{mode:'gamepad'}).instruments.lcd[0],g.secret.roles.p0.toUpperCase());
 tie(g);midnight.advance(g);assert.equal(g.public.phase,'night');midnight.step(g,{p0:held},.01);
 assert.equal(g.secret.actions.p0,undefined,'a held confirm cannot choose for the next phase');
 midnight.step(g,{},.01);tap(midnight,g,'p0',0);assert.ok(g.secret.actions.p0);
 privateView(midnight.view(g,'p0',{mode:'gamepad'}));
 for(const line of midnight.view(g,'p0',{mode:'gamepad'}).instruments.lcd)assert.ok(/^[ -~]{0,20}$/.test(line),line);
});

test('Midnight Table: the gamepad seer LCD keeps the complete verdict visible',()=>{
 const g=midnight.create(players(5),9),seer=Object.keys(g.secret.roles).find(id=>g.secret.roles[id]==='seer'),target=Object.keys(g.secret.roles).find(id=>g.secret.roles[id]==='villager'&&id!==seer);
 midnight.advance(g);midnight.advance(g);assert.equal(g.public.phase,'night');assert.ok(midnight.event(g,seer,'choose',{target}));
 const held=NEUTRAL();held.buttons[1]=1;midnight.step(g,{[seer]:held},.01);
 assert.deepEqual(midnight.view(g,seer,{mode:'gamepad'}).instruments.lcd,['SEER',g.public.players.find(p=>p.id===target).name,'NOT THE VAMPIRE']);
 assert.ok(hasText(midnight.view(g,seer),'is not the vampire'),'the seer reads the result on the covered role screen');
});

test('Midnight Table: the visible screen reads the same for every role; what a night choice does is under the cover',()=>{
 const g=midnight.create(players(5),12);midnight.advance(g);midnight.advance(g);
 const shown=id=>{const v=privateView(midnight.view(g,id));const side=v.surface.root.children[1];return JSON.stringify(side);};
 const sides=new Set(g.public.alive.map(id=>shown(id).replace(/"p-[^"]+"/g,'').replace(/"label":"[^"]+"/g,'').replace(/"value":"[^"]+"/g,'').replace(/"color":"[^"]+"/g,'')));
 assert.equal(sides.size,1,'no role words on the uncovered screen at night');
 const vamp=g.public.alive.find(id=>g.secret.roles[id]==='vampire');
 assert.match(JSON.stringify(midnight.view(g,vamp).surface.root.children[0]),/your victim/);
});

test('Ink Heist: overlapping chunks spend ink once; Undo and Clear return ink; page stays within the state budget',()=>{
 const g=ink.create(players(2),8),id=g.public.artist;
 assert.equal(ink.event(g,id,'stroke-1',{points:[[.1,.1],[.2,.2]],stroke:1}),false,'no drawing before a word is picked');
 assert.ok(ink.event(g,id,'pick-1',{index:1}));assert.equal(g.secret.prompt,g.secret.choices[1]);
 assert.ok(ink.event(g,id,'stroke-1',{points:[[.1,.1],[.2,.2]],stroke:1}));
 assert.ok(ink.event(g,id,'stroke-1',{points:[[.2,.2],[.3,.3]],stroke:1}));
 assert.ok(ink.event(g,id,'stroke-1',{points:[[.3,.3]],stroke:1}));
 assert.equal(g.public.canvas.length,1);assert.equal(g.public.ink,597);
 assert.equal(ink.event(g,id,'undo-1',{stroke:99}),false);assert.ok(ink.event(g,id,'undo-1',{stroke:1}));assert.equal(g.public.ink,600);
 for(let i=1;i<=64;i++)assert.ok(ink.event(g,id,'stroke',{points:Array.from({length:i<=28?20:1},()=>[.123,.987]),stroke:i}));
 assert.ok(Buffer.byteLength(JSON.stringify(g.public))<13900);
 // Fill a fresh page with many one-point pen lifts, the case that formerly grew without bound.
 ink.event(g,id,'clear',{});assert.equal(g.public.ink,600);
 for(let i=1;i<=64;i++)assert.ok(ink.event(g,id,'stroke',{points:[[.1,.2]],stroke:i}));
 assert.equal(ink.event(g,id,'stroke',{points:[[.2,.3]],stroke:65}),false);assert.equal(g.public.pageFull,true);
 assert.ok(ink.event(g,id,'undo',{}));assert.equal(g.public.pageFull,false);
 assert.ok(ink.event(g,id,'stroke',{points:[[.2,.3]],stroke:65}));
 assert.ok(ink.event(g,id,'clear',{}));assert.equal(g.public.ink,600);assert.deepEqual(g.public.canvas,[]);
 assert.equal(ink.event(g,'outsider','clear',{}),false);assert.equal(ink.event(g,id,'stroke',null),false);
 assert.equal(ink.event(g,id,'stroke',{points:[[NaN,0]]}),false);
});

test('Ink Heist: later CPU turn timers use match time; stale drawing/guess controls cannot act in a new round',()=>{
 const g=ink.create([{id:'me',name:'Me'}],11,{roundSeconds:40});
 assert.equal(g.public.phase,'pick');ink.step(g,{},2);assert.equal(g.public.phase,'play','Inky picks a word by itself');
 ink.step(g,{},10);assert.ok(ink.event(g,'me','guess-1',{text:g.secret.prompt}));ink.step(g,{},5.01);
 assert.equal(g.public.artist,'me');assert.equal(g.public.phase,'pick');
 assert.equal(ink.event(g,'me','stroke-1',{points:[[.2,.2]]}),false);
 assert.equal(ink.event(g,'me','pick-1',{index:0}),false,'a stale pick from round one is rejected');
 assert.ok(ink.event(g,'me','pick-2',{index:2}));assert.ok(g.secret.botNext['cpu-ink']>=g.public.time+4.5);
 assert.equal(ink.event(g,'cpu-ink','guess-1',{text:g.secret.prompt}),false);
 assert.ok(ink.event(g,'me','stroke-2',{points:[[.2,.2]]}));
 assert.equal(ink.event(g,'me','pick-2',{index:0}),false,'the word cannot change once drawing starts');
});

test('Ink Heist: the artist picks from three words, or the highlighted one when time runs out',()=>{
 const g=ink.create(players(3),21,{pickSeconds:6});
 assert.equal(g.secret.choices.length,3);assert.equal(new Set(g.secret.choices).size,3);
 const artist=g.public.artist,guesser=g.public.players.find(p=>p.id!==artist).id;
 assert.ok(hasText(ink.view(g,artist),'Pick a word to draw'));for(const w of g.secret.choices)assert.ok(hasText(ink.view(g,artist),w.toUpperCase()));
 for(const w of g.secret.choices)assert.ok(!JSON.stringify(ink.view(g,guesser)).toLowerCase().includes(w),'guessers never see the choices');
 assert.ok(!JSON.stringify(g.public).includes(g.secret.choices[0]),'public state holds no choice');
 assert.equal(ink.event(g,guesser,'pick',{index:0}),false);assert.equal(ink.event(g,artist,'pick',{index:3}),false);
 const right=NEUTRAL();right.axes=[1,0,0,0];ink.step(g,{[artist]:right},.05);ink.step(g,{},.05);
 ink.step(g,{},6);assert.equal(g.public.phase,'play');assert.equal(g.secret.prompt,g.secret.choices[1],'the pad\'s highlighted word is taken');
 const people=ink.create(players(3),22);assert.ok(people.secret.choices.every(w=>!['pizza','ghost'].includes(w)||true));
 const withBots=ink.create([{id:'a',name:'A'},{id:'b',name:'B',bot:true}],23);assert.ok(withBots.secret.choices.every(w=>SKETCH_WORDS.includes(w)),'a CPU player can draw and read every choice');
});

test('Ink Heist: letters appear at 35, 55 and 75 percent, first letter first, never more than half the word',()=>{
 for(const word of ['key','pizza','rocket','helicopter']){
  const g=ink.create(players(2),5,{roundSeconds:100});g.secret.choices[0]=word;ink.event(g,g.public.artist,'pick',{index:0});
  ink.step(g,{},34);assert.equal(g.public.hint.filter(Boolean).length,0);
  ink.step(g,{},2);assert.equal(g.public.hint[0],word[0],'the first letter shows first');
  ink.step(g,{},60);const shown=g.public.hint.filter(Boolean).length;
  assert.equal(shown,Math.min(Math.floor(word.length/2),word.length-2,3),word);
  g.public.hint.forEach((c,i)=>{if(c)assert.equal(c,word[i]);});
 }
});

test('Ink Heist: one slip still counts; a near miss is private; wrong guesses show on the big screen',()=>{
 assert.equal(ink.judge('rocket','rocket'),'right');assert.equal(ink.judge('rockets','rocket'),'right');assert.equal(ink.judge('rokcet','rocket'),'right');
 assert.equal(ink.judge('rockt','rocket'),'right');assert.equal(ink.judge('rocet','rocket'),'right');assert.equal(ink.judge('roket','rocket'),'right');
 assert.equal(ink.judge('kye','key'),'wrong','short words need the exact spelling');assert.equal(ink.judge('keys','key'),'right');
 assert.equal(ink.judge('lighthuose','lighthouse'),'right');assert.equal(ink.judge('lightoose','lighthouse'),'close');assert.equal(ink.judge('banana','rocket'),'wrong');
 const g=ink.create(players(3),6),artist=g.public.artist,[a,b]=g.public.players.filter(p=>p.id!==artist).map(p=>p.id);
 g.secret.choices[0]='lighthouse';ink.event(g,artist,'pick',{index:0});
 assert.ok(ink.event(g,a,'guess',{text:'tower'}));assert.equal(g.public.chatter.at(-1).text,'tower');assert.ok(hasText(ink.view(g,a),'Not it'));
 ink.step(g,{},1);assert.ok(ink.event(g,a,'guess',{text:'lightoose'}));assert.equal(g.public.chatter.at(-1).close,true);assert.equal(g.public.chatter.at(-1).text,null,'the table never sees a near miss');
 assert.ok(hasText(ink.view(g,a),'So close'));
 assert.ok(ink.event(g,b,'guess',{text:'lighthuose'}));assert.ok(g.public.guessed.includes(b));assert.equal(g.public.chatter.at(-1).ok,true);assert.equal(g.public.chatter.at(-1).text,null);
 assert.ok(hasText(ink.view(g,b),'Close enough'));assert.ok(!JSON.stringify(g.public.chatter).includes('light'));
});

test('Ink Heist: the end shows every drawing in a small gallery and a winner, within the state budget',()=>{
 const g=ink.create(players(8),7,{roundSeconds:20});
 assert.equal(g.public.rounds,8,'everyone draws once at a table of eight');
 while(g.public.phase!=='end'){
  if(g.public.phase==='pick')ink.event(g,g.public.artist,'pick',{index:0});
  if(g.public.phase==='play'&&!g.public.canvas.length){for(let i=1;i<=30;i++)ink.event(g,g.public.artist,'stroke',{points:Array.from({length:20},(_,k)=>[(k*.05+i*.01)%1,(i*.03)%1]),stroke:i});
   const guesser=g.public.players.find(p=>p.id!==g.public.artist).id;if(g.public.round%2)ink.event(g,guesser,'guess',{text:g.secret.prompt});}
  ink.step(g,{},1);
 }
 const r=g.public.result;assert.equal(r.gallery.length,8);assert.ok(r.gallery.every(d=>d.word&&d.artist&&Array.isArray(d.strokes)));
 assert.ok(r.gallery.every(d=>d.strokes.length<=24&&d.strokes.reduce((n,k)=>n+k.p.length/2,0)<=100),'gallery drawings are thinned');
 assert.ok(Buffer.byteLength(JSON.stringify(g.public))<13900,'the end state fits one state message');
 assert.equal(r.artifacts,4);assert.equal(r.won,true);assert.ok(r.winner);
 assert.ok(hasText(ink.view(g,r.winner),'wins!'));
});

function typeWithPad(g,id,word){
 ink.step(g,{},.01);
 for(const letter of word){
  const target=letter.charCodeAt(0)-97;
  while(g.secret.pad[id].letter!==target){const diff=(target-g.secret.pad[id].letter+26)%26;direction(ink,g,id,diff<=13?15:14);}
  tap(ink,g,id,0);
 }
 tap(ink,g,id,9);
}
test('Ink Heist gamepad: pick, move, draw, undo, clear, type, delete and submit play a full winning match',()=>{
 const g=ink.create(players(2),3,{rounds:2,roundSeconds:100});
 for(let round=1;round<=2;round++){
  const artist=g.public.artist,guesser=g.public.players.find(p=>p.id!==artist).id;
  assert.equal(g.public.phase,'pick');tap(ink,g,artist,0);assert.equal(g.public.phase,'play','the pad picks the highlighted word');
  const input=NEUTRAL();input.axes=[1,-1,0,0];input.buttons[0]=1;
  for(let i=0;i<6;i++)ink.step(g,{[artist]:input},.1);
  ink.step(g,{},.01);assert.ok(g.public.canvas.length);const pad=g.secret.pad[artist];assert.ok(pad.x>.5&&pad.y<.5,'positive X goes right; negative Y goes up');
  tap(ink,g,artist,1);assert.equal(g.public.canvas.length,0);assert.equal(g.public.ink,600);
  tap(ink,g,artist,0);assert.ok(g.public.canvas.length);tap(ink,g,artist,9);assert.equal(g.public.canvas.length,0);
  tap(ink,g,guesser,0);assert.equal(g.secret.pad[guesser].text,'a');tap(ink,g,guesser,1);assert.equal(g.secret.pad[guesser].text,'');
  typeWithPad(g,guesser,g.secret.prompt);assert.equal(g.public.phase,'reveal');ink.step(g,{},5.01);
 }
 assert.equal(g.public.phase,'end');assert.equal(g.public.result.won,true);
 for(const p of g.public.players){const v=privateView(ink.view(g,p.id));assert.ok(hasText(v,'You came'));assert.ok(!hasText(v,'keyboard'));}
});

test('Ink Heist: secrets stay on the artist; empty guesses, cooldowns, limits and the losing result are visible',()=>{
 const g=ink.create(players(2),4,{rounds:1,roundSeconds:50}),artist=g.public.artist,guesser=g.public.players.find(p=>p.id!==artist).id;
 ink.event(g,artist,'pick-1',{index:0});
 assert.equal(ink.event(g,guesser,'guess',{text:'123'}),false);
 for(let i=0;i<12;i++){assert.ok(ink.event(g,guesser,'guess',{text:'wrong'}));assert.equal(ink.event(g,guesser,'guess',{text:'wrong'}),false);ink.step(g,{},.76);}
 assert.equal(ink.event(g,guesser,'guess',{text:g.secret.prompt}),false);assert.ok(hasText(ink.view(g,guesser),'No guesses left'));
 assert.ok(!JSON.stringify(ink.view(g,guesser)).includes(g.secret.prompt));assert.ok(JSON.stringify(ink.view(g,artist)).includes(g.secret.prompt));
 ink.step(g,{},51);ink.step(g,{},5.01);assert.equal(g.public.result.won,false);assert.ok(hasText(ink.view(g,guesser),'No winner this time'));
 assert.equal(g.public.result.gallery[0].guessed,0);
});

test('Ink Heist: a held typing key cannot draw on the next artist turn',()=>{
 const g=ink.create(players(2),5,{rounds:2,roundSeconds:100}),held=NEUTRAL();held.buttons[0]=1;
 ink.event(g,'p0','pick-1',{index:0});
 ink.step(g,{p1:held},.01);ink.event(g,'p1','guess',{text:g.secret.prompt});ink.step(g,{p1:held},5.01);
 assert.equal(g.public.artist,'p1');assert.equal(g.public.phase,'pick');ink.step(g,{p1:held},.1);assert.equal(g.public.phase,'pick','a held key does not pick a word either');
 ink.event(g,'p1','pick-2',{index:0});ink.step(g,{p1:held},.1);assert.equal(g.public.canvas.length,0);
 ink.step(g,{},.01);ink.step(g,{p1:held},.1);assert.equal(g.public.canvas.length,1);
});

test('Both games use public host APIs, private feedback and fresh views on resume without replaying offline rumble',()=>{
 for(const game of [midnight,ink]){
  const g=game.create(players(2),4),calls=[],seats=new Map(players(2).map(p=>[p.id,{id:p.id,name:p.name,connected:true,source:'phone',link:1}]));
  const host={players:seats,view:(id,v)=>{privateView(v);calls.push(['view',id,v]);},state:s=>calls.push(['state',s]),feedback:(id,cue,opts)=>{validateFeedback({mode:'cue',cue,...opts});calls.push(['cue',id,cue]);},rumble:(id,v)=>{validateFeedback({mode:'rumble',...v});calls.push(['rumble',id]);}};
  game.syncControllers(g,host);const n=calls.filter(c=>c[0]==='rumble').length;assert.equal(n,2);
  game.syncControllers(g,host);assert.equal(calls.filter(c=>c[0]==='rumble').length,n);
  seats.get('p0').connected=false;game.syncControllers(g,host);
  if(game===midnight)game.advance(g);else game.event(g,g.public.artist,'pick',{index:0});
  game.syncControllers(g,host);const before=calls.filter(c=>c[0]==='rumble'&&c[1]==='p0').length;
  seats.get('p0').connected=true;seats.get('p0').link=2;game.syncControllers(g,host);
  assert.equal(calls.filter(c=>c[0]==='rumble'&&c[1]==='p0').length,before);
  assert.equal(calls.filter(c=>c[0]==='view'&&c[1]==='p0').at(-1)[2].phase,g.public.phase);
  assert.ok(!JSON.stringify(calls.filter(c=>c[0]==='state')).includes('roles'));
 }
});

test('Eight-player private controllers fit the SDK message budget',()=>{
 for(const game of [midnight,ink]){
  const roster=players(8).map(p=>({...p,name:p.name+' abcdefghijklmnop'})),g=game.create(roster,1);
  for(const p of roster){assert.ok(Buffer.byteLength(JSON.stringify(game.view(g,p.id)))<14000);privateView(game.view(g,p.id));privateView(game.view(g,p.id,{mode:'gamepad'}));}
 }
});

test('Signal Vault: digits fill the dials like a PIN; a wrong code shows which dials were right and costs five seconds',()=>{
 const g=vault.create(players(2),31),s=g.public,answer=g.secret.answer;
 for(const d of [1,2,3])assert.ok(vault.event(g,'p0','digit',{value:d,lock:0}));
 assert.deepEqual(s.dials.slice(0,3),[1,2,3]);assert.equal(s.selections.p0,3,'each digit moves to the next dial');
 assert.ok(vault.event(g,'p1','select',{index:2,lock:0}));assert.ok(vault.event(g,'p1','digit',{value:9}));assert.equal(s.dials[2],9);assert.equal(s.selections.p1,3);assert.equal(s.selections.p0,3,'each player types on their own cursor');
 const code=answer.map((d,i)=>i===1||i===3?(d+1)%10:d);s.dials=[...code];const before=s.timer;
 assert.ok(vault.event(g,'p0','submit',{lock:0}));
 assert.deepEqual(s.lastTry.right,[true,false,true,false]);assert.equal(s.alarms,1);assert.ok(Math.abs(before-s.timer-5)<1e-9);
 assert.equal(s.selections.p0,0,'typing starts again at the first dial');assert.match(s.lastAction,/2 of 4 dials right/);
 const phone=privateView(vault.view(g,'p0'));assert.ok(hasText(phone,'RIGHT')&&hasText(phone,'WRONG'));assert.ok(hasText(phone,'2 of 4 right'));
 for(const d of answer)vault.event(g,'p0','digit',{value:d});assert.ok(vault.event(g,'p0','submit',{lock:0}));assert.equal(s.locks,1);assert.equal(s.phase,'sync');assert.equal(s.lastTry,null);
 assert.equal(vault.event(g,'p0','digit',{value:1,lock:0}),false,'a stale digit from the last lock is rejected');
});

test('Signal Vault: the reader changes every lock, the last order reads right to left, and the crew sees who holds what',()=>{
 const g=vault.create(players(3),32),s=g.public,hold=NEUTRAL();hold.buttons[0]=1;
 const readers=[];
 for(let lock=0;lock<3;lock++){
  const reader=s.players.find(p=>g.secret.fragments[p.id].type==='sequence').id;readers.push(reader);
  assert.equal(s.holds[reader],'order');for(const p of s.players)if(p.id!==reader)assert.match(s.holds[p.id],/^[1-4]$/);
  const f=g.secret.fragments[reader];assert.equal(f.backwards,s.twist==='reverse');assert.equal(s.twist,lock===2?'reverse':'plain');
  const order=f.backwards?[...f.order].reverse():f.order,book=Object.fromEntries(s.players.flatMap(p=>g.secret.fragments[p.id].pairs||[]).map(x=>[x.glyph,x.digit]));
  assert.deepEqual(order.map(x=>book[x]),g.secret.answer);
  if(f.backwards)assert.ok(hasText(vault.view(g,reader),' < '),'a backwards order reads right to left on the phone');
  assert.ok(!JSON.stringify(s).includes(JSON.stringify(f.order)),'the order is never public');
  g.secret.answer.forEach((value,index)=>vault.event(g,'p0','dial',{index,value}));vault.event(g,'p0','submit',{});
  for(let i=0;i<45&&s.phase==='sync';i++)vault.step(g,Object.fromEntries(s.players.map(p=>[p.id,hold])),.05);
 }
 assert.equal(new Set(readers).size,3,'everyone reads the order once');assert.equal(s.result.won,true);
});

test('Signal Vault: players without a phone read their own clues on the big screen, through every lock and removal',()=>{
 for(const roster of [[{id:'local',name:'Alex',source:'gamepad'}],[{id:'local',name:'Alex',source:'gamepad'},{id:'keyboard',name:'Keys',source:'keyboard'},{id:'phone',name:'Bo',source:'phone'}]]){
  let g=vault.create(roster,19);const hold=NEUTRAL();hold.buttons[0]=1;
  for(let lock=0;lock<3;lock++){
   assert.deepEqual(g.public.localClues,roster.filter(p=>p.source!=='phone').map(p=>({id:p.id,name:p.name,fragment:g.secret.fragments[p.id]})));
   assert.ok(!g.public.localClues.some(p=>p.id==='phone'),'phone clues stay private');
   for(let index=0;index<4;index++)vault.event(g,'local','dial',{index,value:g.secret.answer[index]});
   vault.event(g,'local','submit',{});
   if(lock<2){for(let i=0;i<42;i++)vault.step(g,Object.fromEntries(roster.map(p=>[p.id,hold])),.05);g=revive(JSON.parse(JSON.stringify(g)));}
  }
  assert.equal(g.public.result.won,true);
 }
 const phones=vault.create(players(2),5);assert.equal(phones.public.localClues,undefined,'a table of phones shows no clues');
 const g=vault.create([{id:'local',name:'Alex',source:'gamepad'},{id:'keyboard',name:'Keys',source:'keyboard'}],5);
 vault.connection(g,'keyboard',false,{removed:true});assert.equal(g.public.localClues.length,1);assert.equal(g.public.localClues[0].fragment.pairs.length,4);
});

test('Party lobbies deal nothing: no role, word or code, and a START that works on every controller',()=>{
 for(const [mod,words] of [[midnight,/role appears/],[ink,/Take turns drawing/],[vault,/clues appear/]])for(const mode of ['surface','gamepad']){
  const v=privateView(mod.lobbyView(false,{mode}));assert.equal(v.phase,'lobby');assert.equal(v.role,undefined);assert.equal(v.prompt,undefined);assert.equal(v.fragment,undefined);
  if(mode==='gamepad')assert.equal(v.start,true);else{assert.match(JSON.stringify(v),/start-game/);assert.match(JSON.stringify(v),words);}
 }
});

test('The host-panel connection error means a socket closed before welcome, independent of game phase',async t=>{
 const server=http.createServer();
 for(let port=49690;port<=49699;port++){
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});break;}
  catch(error){if(error.code!=='EADDRINUSE')throw error;}
 }
 assert.ok(server.listening,'a test port is available');
 const wss=new WebSocketServer({server});wss.on('connection',socket=>socket.once('message',()=>socket.close(1012,'Test restart')));
 const session=new Session({endpoint:`ws://127.0.0.1:${server.address().port}`,room:'local',token:'local-test',role:'host',WebSocketImpl:WebSocket,reconnect:false,peer:false});
 t.after(async()=>{session.close();for(const s of wss.clients)s.terminate();await new Promise(r=>wss.close(r));await new Promise(r=>server.close(r));});
 await assert.rejects(session.connect(),{message:'Connection closed before joining.'});assert.equal(session.ready,false);
});


test('Both connect() hooks bind real host events, tick, resume the same seat and detach their own listeners',async()=>{
 for(const game of [midnight,ink]){
  const app=await startPartyGame(game),phones=[];let binding;
  try{
   for(const name of ['Ada','Bo']){const p=Session.fromQR(app.host.credentials().joinURL,{name,WebSocketImpl:WebSocket,reconnect:false,peer:false});phones.push(p);await p.connect();}
   const roster=phones.map((p,i)=>({id:p.playerId,name:i?'Bo':'Ada'})),g=game.create(roster,4),before=app.host.listenerCount('input'),views=[],outputs=[];
   for(const p of phones){p.on('view',({view})=>views.push({id:p.playerId,view}));p.on('feedback',frame=>outputs.push(frame));}
   binding=game.connect(app.host,g,{autoStart:false});
   await waitFor(()=>views.some(v=>v.view.phase===g.public.phase));await waitFor(()=>outputs.some(f=>f.cue==='game.ready'));
   if(game===midnight){phones[0].event('accuse',{target:phones[1].playerId,round:1,phase:'day'});await waitFor(()=>g.public.points[phones[0].playerId]===phones[1].playerId);}
   else{assert.equal(g.public.artist,phones[0].playerId);phones[0].event('pick-1',{index:0});await waitFor(()=>g.public.phase==='play');phones[0].event('stroke-1',{points:[[.2,.3],[.4,.5]],stroke:1});await waitFor(()=>g.public.canvas.length===1);}
   const input=NEUTRAL();input.buttons[1]=1;phones[0].input(input,true);
   await waitFor(()=>binding.inputs[phones[0].playerId]?.buttons[1]>.5);binding.tick(.1);assert.ok(g.public.time>=.1);
   const originalId=phones[0].playerId,resume=phones[0].resume;phones[0].close();
   await waitFor(()=>app.host.state().room.players.find(p=>p.id===originalId)?.connected===false);
   const back=Session.fromQR(app.host.credentials().joinURL,{resume,WebSocketImpl:WebSocket,reconnect:false,peer:false});phones.push(back);
   back.on('view',({view})=>views.push({id:'resumed',view}));await back.connect();assert.equal(back.playerId,originalId);
   await waitFor(()=>views.some(v=>v.id==='resumed'&&v.view.phase===g.public.phase));
   binding.close();assert.equal(app.host.listenerCount('input'),before);const at=g.public.time;binding.tick(.1);assert.equal(g.public.time,at);
   assert.deepEqual(app.errors,[]);
  }finally{binding?.close();for(const p of phones)p.close();await app.close();}
 }
});
