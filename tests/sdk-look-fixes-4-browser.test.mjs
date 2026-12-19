import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import {validateEvent} from '../src/protocol.mjs';
import {privateView} from '../src/instruments.mjs';
import {privateFixture as fixture,settlePrivate as settle,narrowPrivate,onlinePrivate,touchPrivate,canvasPixelPoint} from './private-views-fixture.mjs';
const browser={skip:!await findChrome()&&'Chrome unavailable'};
const out=process.env.CONTROLLER_PLUS_LOOK4_CAPTURE_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
const shot=(p,name)=>out?p.screenshot(out+'/'+name+'.png'):undefined;
const record=(name,value)=>{if(out)fs.writeFileSync(out+'/'+name+'.json',JSON.stringify(value,null,2));};
const events=(f,start=0)=>f.frames.slice(start).filter(x=>x.type==='event');
async function run(body){const f=await fixture(49643);try{await withControllerTest({},async d=>{const p=await d.openPhone(f.url,{name:'Ada',width:390,height:844});await p.ready();await body(f,p);assert.deepEqual(p.errors(),[])});}finally{await f.close();}}

for(const kind of ['choices','secret-role'])test(`${kind}: preserve every valid 1–48 character event name`,{...browser,timeout:30000},()=>run(async(f,p)=>{
  const expected=Array.from({length:4},(_,i)=>'a'.repeat([1,32,33,48][i]));
  for(const event of expected)validateEvent({event,payload:{target:'p2'}});
  f.view({id:'long-event-'+kind,kind,title:'Choose a player',text:'Tap each key.',role:'vampire',clue:'Keep this private.',choices:expected.map((event,i)=>({id:'p'+i,label:'Player '+i,event}))});
  await settle(p);const from=f.frames.length;
  for(let i=0;i<4;i++)await p.tap('choice-'+i);
  await waitFor(()=>events(f,from).length===4);await shot(p,kind+'-long-event');
  const actual=events(f,from).map(({event,payload})=>({event,payload}));
  record(kind+'-long-event',{hello:f.frames.find(x=>x.type==='hello'),expected:expected.map((event,i)=>({event,payload:{target:'p'+i}})),actual});
  assert.deepEqual(actual,expected.map((event,i)=>({event,payload:{target:'p'+i}})),'an older view must send the exact event name, including characters 33–48');
}));

test('drawing: a valid 32-colour legacy palette retains its Clear action',{...browser,timeout:30000},()=>run(async(f,p)=>{
  const colors=Array.from({length:32},(_,i)=>'#'+(0x206080+i*9000).toString(16).padStart(6,'0'));
  f.view(privateView({id:'large-palette',kind:'drawing',title:'Drawing',phase:'play',artist:true,prompt:'rocket',colors}));
  await settle(p);const controls=await p.controls();await shot(p,'drawing-32-colours');
  record('drawing-32-colours',{colors,controls});
  assert.ok(controls.some(c=>c.id==='clear'),'the old renderer exposed every palette colour and Clear; the adapter must not drop Clear');
  const from=f.frames.length;await p.tap('clear');await waitFor(()=>events(f,from).length>0);
  assert.deepEqual(events(f,from).map(({event,payload})=>({event,payload})),[{event:'clear',payload:{}}]);
}));

test('drawing: legacy shorthand colours retain their exact stroke colour',{...browser,timeout:30000},()=>run(async(f,p)=>{
  assert.equal(await p.evaluate("CSS.supports('color','#f00')"),true);
  f.view(privateView({id:'short-hex',kind:'drawing',title:'Drawing',phase:'play',artist:true,prompt:'rocket',colors:['#f00','#00f']}));
  await settle(p);await p.tap('ink-0');const paper=await p.control('private-paper'),[x,y,w,h]=paper.rect,from=f.frames.length;
  await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:991,x:x+w*.2,y:y+h*.2}]});
  await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:991,x:x+w*.7,y:y+h*.7}]});
  await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await waitFor(()=>events(f,from).some(x=>x.event==='stroke'));await shot(p,'drawing-short-hex');
  const stroke=events(f,from).find(x=>x.event==='stroke');record('drawing-short-hex',{expected:'#f00',actual:stroke});
  assert.equal(stroke.payload.color,'#f00','a colour the older canvas accepted must not silently become the default ink');
}));

async function draw(f,p) {
  const [x,y,w,h]=(await p.control('private-paper')).rect,from=f.frames.length;
  await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:991,x:x+w*.2,y:y+h*.5}]});
  await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:991,x:x+w*.8,y:y+h*.5}]});
  await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await waitFor(()=>events(f,from).some(x=>x.event==='stroke'));
  const strokes=events(f,from).filter(x=>x.event==='stroke');
  for(const stroke of strokes)assert.deepEqual(Object.keys(stroke.payload).sort(),['color','points','width']);
  return strokes.at(-1).payload;
}
const drawing=(id,colors)=>privateView({id,kind:'drawing',title:'Drawing',phase:'play',artist:true,prompt:'rocket',colors});
const inkIds=controls=>controls.filter(c=>/^ink-\d+$/.test(c.id)).map(c=>Number(c.id.slice(4)));

test('drawing: every ink stays reachable beyond both surface budgets, with local paging and Clear',{...browser,timeout:90000},()=>run(async(f,p)=>{
  await narrowPrivate(p);
  const colors=Array.from({length:161},(_,i)=>'#'+(0x206080+i*9000).toString(16).padStart(6,'0'));
  const view=drawing('all-inks',colors),seen=[],from=f.frames.length;
  f.view(view);await settle(p);
  assert.equal((await draw(f,p)).color,colors[0],'the first ink starts selected');
  for(let page=0;page<Math.ceil(colors.length/8);page++){
    const controls=await p.controls(),ids=inkIds(controls);
    assert.ok(controls.some(c=>c.id==='clear'));
    assert.ok(controls.filter(c=>c.kind==='key').length<=32);
    assert.equal(controls.find(c=>c.id==='inks-prev').disabled,page===0);
    assert.equal(controls.find(c=>c.id==='inks-next').disabled,page===Math.ceil(colors.length/8)-1);
    for(const id of ids){
      await p.tap('ink-'+id);assert.equal((await draw(f,p)).color,colors[id]);seen.push(id);
    }
    await p.tap('clear');
    if(page<Math.ceil(colors.length/8)-1){
      await p.tap('inks-next');await settle(p);
      assert.equal((await draw(f,p)).color,colors[ids.at(-1)],'off-page ink stays selected');
    }
  }
  assert.deepEqual(seen,colors.map((_,i)=>i));
  const wires=events(f,from);
  assert.ok(wires.every(x=>['stroke','clear'].includes(x.event)),'page keys send no game events');
  assert.equal(wires.filter(x=>x.event==='clear').length,Math.ceil(colors.length/8));
  for(const clear of wires.filter(x=>x.event==='clear'))assert.deepEqual(clear.payload,{});
  f.view({...view,feedback:'Keep drawing.'});await settle(p);
  assert.deepEqual(inkIds(await p.controls()),[160],'an unchanged drawing keeps its local page');
  const offline=f.frames.length;await onlinePrivate(p,false);await touchPrivate(p,'inks-prev');await touchPrivate(p,'clear');
  assert.deepEqual(inkIds(await p.controls()),[160]);assert.equal(events(f,offline).length,0);
  await onlinePrivate(p,true);f.view(drawing('new-drawing',[]));await settle(p);
  assert.deepEqual(inkIds(await p.controls()),[]);assert.equal((await draw(f,p)).color,'#292d37','an empty palette still draws with default ink');
  record('all-inks',{seen,events:wires.map(({event,payload})=>({event,payload}))});
}));

test('drawing: CSS inks render red while preserving each original wire value',{...browser,timeout:30000},()=>run(async(f,p)=>{
  await narrowPrivate(p);
  const colors=['#f00','#f008','red','rgb(255, 0, 0)','rgba(255, 0, 0, 0.5)','hsl(0 100% 50%)','color(display-p3 1 0 0)'];
  f.view(drawing('css-inks',colors));await settle(p);
  const results=[];
  for(let i=0;i<colors.length;i++){
    assert.equal(await p.evaluate('CSS.supports("color",'+JSON.stringify(colors[i])+')'),true);
    await p.tap('clear');await p.tap('ink-'+i);const stroke=await draw(f,p);await settle(p);
    assert.equal(stroke.color,colors[i]);
    const {center:[x,y]}=await p.control('private-paper');
    const pixel=await p.evaluate(`(()=>{const c=document.querySelectorAll('#drawn canvas')[1];return [...c.getContext('2d').getImageData(...(${canvasPixelPoint.toString()})([${x},${y}],c),1,1).data]})()`);
    assert.ok(pixel[0]-pixel[1]>50&&pixel[0]-pixel[2]>50,'selected CSS ink paints a red stroke: '+colors[i]);
    results.push({color:colors[i],stroke,pixel});await shot(p,'css-ink-'+i);
  }
  // Going to a different palette page alone must not erase optimistic local strokes.
  f.view(drawing('paged-css',Array.from({length:17},(_,i)=>i===0?'#f00':'#00f')));await settle(p);
  await draw(f,p);await settle(p);
  const {center:[cx,cy]}=await p.control('private-paper');
  const sample=`(()=>{const c=document.querySelectorAll('#drawn canvas')[1];return [...c.getContext('2d').getImageData(...(${canvasPixelPoint.toString()})([${cx},${cy}],c),1,1).data]})()`;
  const before=await p.evaluate(sample);assert.ok(before[0]-before[1]>50);
  await p.tap('inks-next');await settle(p);
  assert.deepEqual(await p.evaluate(sample),before,'paging keeps optimistic local strokes on the paper');
  assert.equal((await draw(f,p)).color,'#f00');
  record('css-inks',results);
}));


test('drawing: paged palettes fit the two review phones in both orientations',{...browser,timeout:90000},async()=>{
  const f=await fixture(49643),results=[];
  try{await withControllerTest({},async driver=>{
    for(const [width,height] of [[320,568],[390,844]])for(const orientation of ['portrait','landscape']){
      f.view({kind:'gamepad'});
      const p=await driver.openPhone(f.url,{width,height,orientation,name:'Ada'});await p.ready();await narrowPrivate(p);
      const colors=Array.from({length:32},(_,i)=>i===0?'#f00':'#'+(0x206080+i*9000).toString(16).padStart(6,'0'));
      f.view(drawing('matrix-'+width+'-'+orientation,colors));await settle(p);
      for(let page=0;page<4;page++){
        await waitFor(()=>p.evaluate(`document.querySelector("#drawn .surface-access").textContent.includes('Page ${page+1} / 4')`));
        const controls=await p.controls(),ids=inkIds(controls),[w,h]=await p.evaluate('[innerWidth,innerHeight]');
        assert.equal(ids.length,8);assert.ok(controls.some(c=>c.id==='clear'));
        assert.ok(controls.every(({rect:[x,y,cw,ch]})=>x>=-.01&&y>=-.01&&cw>0&&ch>0&&x+cw<=w+.01&&y+ch<=h+.01));
        const geometry=await p.evaluate('({viewport:[innerWidth,innerHeight],body:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],toolbar:getComputedStyle(document.querySelector("header.top")).display,privateHidden:document.getElementById("private-view").hidden,form:!!document.querySelector("#drawn input,#drawn textarea,#drawn form"),readout:document.querySelector("#drawn .surface-access").textContent})');
        assert.deepEqual(geometry.body,geometry.viewport);assert.equal(geometry.toolbar,'none');assert.equal(geometry.privateHidden,true);assert.equal(geometry.form,false);
        assert.ok(geometry.readout.includes('Page '+(page+1)+' / 4'));
        await p.tap('ink-'+ids.at(-1));assert.equal((await draw(f,p)).color,colors[ids.at(-1)]);
        const label=width+'x'+height+'-'+orientation+'-palette-'+page;
        await shot(p,label);results.push({label,controls,...geometry});
        await p.tap('clear');if(page<3){await p.tap('inks-next');await settle(p);}
      }
      assert.deepEqual(p.errors(),[]);await p.close();
    }
  });}finally{await f.close();}
  record('palette-matrix',results);
});
