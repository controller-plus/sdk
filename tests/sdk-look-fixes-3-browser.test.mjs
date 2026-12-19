import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";
import * as vault from "../examples/games/heist.mjs";
import { privateFixture, privateSizes, privateRole, longPrivateName, settlePrivate, narrowPrivate, onlinePrivate, touchPrivate, canvasPixelPoint } from "./private-views-fixture.mjs";

const chrome = await findChrome(), browser = { skip: !chrome && "Chrome unavailable", timeout: 360000 };
const capture = process.env.CONTROLLER_PLUS_LOOK3_CAPTURE_DIR;
async function record(id, value) {
  if (!capture) return;
  await mkdir(capture, { recursive: true });
  await writeFile(path.join(capture, id + ".json"), JSON.stringify(value, null, 2));
}
async function shot(p, id) { await settlePrivate(p); if (capture) await p.screenshot(path.join(capture, id + ".png")); }
async function fixture(t, run) {
  const f = await privateFixture(); t.after(() => f.close());
  if (capture) await mkdir(capture, { recursive: true });
  await withControllerTest({ chromePath: chrome }, driver => run(f, driver));
}
const readout = p => p.evaluate("document.querySelector('#drawn .surface-access').textContent");
const events = (f, from = 0) => f.frames.slice(from).filter(x => x.type === "event" && x.event !== "view-result");
const bounded = (controls, w, h) => controls.every(({ rect: [x,y,cw,ch] }) => x >= -.01 && y >= -.01 && cw > 0 && ch > 0 && x + cw <= w + .01 && y + ch <= h + .01);
async function paintWatch(p) {
  await p.evaluate(`(()=>{window.privatePaint=[];const fill=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){if(this.canvas===document.querySelectorAll('#drawn canvas')[1]){
      const t=this.getTransform();privatePaint.push({text:String(text),font:this.font,ratio:Math.hypot(t.a,t.b)/Math.hypot(t.c,t.d)});
      if(privatePaint.length>4000)privatePaint.splice(0,2000);
    }return fill.call(this,text,...args)}})()`);
}

// The three regressions from review-controller-look-3-browser, using the shared renderer's
// controls/readouts in place of the removed DOM form selectors. F4's floor is raised to 60%.
test("F1: older private screens cover a held secret and reject offline actions until a fresh view", browser, async t => fixture(t, async (f, driver) => {
  f.view(privateRole);
  const p = await driver.openPhone(f.url, { width: 390, height: 844, name: "Ada" }); await p.ready(); await narrowPrivate(p);
  await p.press("private-role"); await settlePrivate(p); assert.match(await readout(p), /vampire/);
  await shot(p, "role-held-online"); const from = f.frames.length;
  await onlinePrivate(p, false); assert.equal((await p.snapshot()).status?.code, "N1");
  await shot(p, "role-offline-held");
  assert.doesNotMatch(await readout(p), /vampire|Ben is your next target/);
  await p.release(); await touchPrivate(p, "choice-1");
  assert.equal(events(f, from).length, 0, "the open socket cannot send a choice while the phone is offline");
  await onlinePrivate(p, true); f.state(); await settlePrivate(p);
  assert.ok((await p.controls()).filter(c => c.kind !== "menu").every(c => c.disabled), "online and public state alone cannot uncover a stale private view");
  await touchPrivate(p, "private-role"); assert.doesNotMatch(await readout(p), /vampire/);
  f.view(privateRole); await settlePrivate(p);
  await p.press("private-role"); await settlePrivate(p); assert.match(await readout(p), /vampire/);
  f.view(privateRole); await settlePrivate(p); assert.match(await readout(p), /vampire/, "an unchanged view preserves the held cover");
  await p.release(); await p.tap("choice-1");
  await waitFor(() => events(f, from).some(x => x.event === "choose"));
  assert.deepEqual(events(f, from).map(({ event, payload }) => ({ event, payload })), [{ event: "choose", payload: { target: "p3" } }]);

  // A socket reconnect with no view is also stale, even after a welcome and state.
  f.autoView(false); f.socket.terminate();
  await waitFor(async () => (await p.snapshot()).status?.code === "G1");
  assert.ok((await p.controls()).filter(c => c.kind !== "menu").every(c => c.disabled));
  f.view(privateRole); await settlePrivate(p);
  f.host(false); await settlePrivate(p); assert.doesNotMatch(await readout(p), /vampire/);
  assert.ok((await p.controls()).filter(c => c.kind !== "menu").every(c => c.disabled));
  f.host(true); await settlePrivate(p); assert.ok((await p.controls()).find(c => c.id === "choice-0").disabled === false);
  await shot(p, "role-recovered");
  await record("offline-result", { offlineChoices: 0, staleUntilFreshView: true, reconnectWaitsForView: true, recoveredEvents: events(f, from) });
  assert.deepEqual(p.errors(), []);
}));

test("F2: long-name private choice keys stay on screen and touchable at all eight shapes", browser, async t => fixture(t, async (f, driver) => {
  const view = { ...privateRole, choices: [{ id: "p2", label: longPrivateName, event: "choose" }, { id: "p3", label: "Ben", event: "choose" }, { id: "p4", label: "Cy", event: "choose" }] }, results = [];
  for (const [width,height] of privateSizes) for (const orientation of ["portrait", "landscape"]) {
    f.view(view); const p = await driver.openPhone(f.url, { width, height, orientation, name: "Ada" }); await p.ready(); await narrowPrivate(p);
    const [w,h] = await p.evaluate("[innerWidth,innerHeight]"), controls = await p.controls(), from = f.frames.length;
    assert.ok(bounded(controls,w,h), `${width}x${height} ${orientation}: every private key fits`);
    for (let i = 0; i < 3; i++) {
      const key = controls.find(c => c.id === "choice-" + i); assert.ok(key.rect[2] >= 44 && key.rect[3] >= 44, "choices retain finger-sized targets");
      await p.tap(key.id);
    }
    await waitFor(() => events(f,from).length === 3);
    assert.deepEqual(events(f,from).map(x => x.payload.target), ["p2","p3","p4"]);
    await shot(p, `${width}x${height}-${orientation}-long-choices`); results.push({ width: w, height: h, controls });
    f.view({kind:"choices",title:"Choose a player",text:"Choose a player.",choices:Array.from({length:12},(_,i)=>({id:"p"+i,label:i===0?longPrivateName:"Player "+(i+1)}))});
    await settlePrivate(p); const many=await p.controls(), manyFrom=f.frames.length;
    assert.ok(bounded(many,w,h));
    for(let i=0;i<12;i++)await p.tap("choice-"+i);
    await waitFor(()=>events(f,manyFrom).length===12);
    assert.deepEqual(events(f,manyFrom).map(x=>({event:x.event,target:x.payload.target})),Array.from({length:12},(_,i)=>({event:"choice",target:"p"+i})));
    await shot(p,`${width}x${height}-${orientation}-twelve-choices`); results.push({width:w,height:h,controls:many});
    f.view({...privateRole,id:"paged-targets",choices:Array.from({length:40},(_,i)=>({id:"target-"+i,label:i===0?longPrivateName:"Target "+(i+1),event:"choose"}))});
    await waitFor(async()=>(await p.snapshot()).view.id==="paged-targets"); await settlePrivate(p);
    const pagedFrom=f.frames.length, pages=[];
    for(let page=0;page<4;page++){
      const controls=await p.controls();assert.ok(bounded(controls,w,h),"every page remains inside the controller");pages.push(controls);
      for(let i=page*12;i<Math.min(40,(page+1)*12);i++)await p.tap("choice-"+i);
      if(page<3)await p.tap("choices-next");
    }
    await waitFor(()=>events(f,pagedFrom).length===40);
    assert.deepEqual(events(f,pagedFrom).map(x=>({event:x.event,target:x.payload.target})),Array.from({length:40},(_,i)=>({event:"choose",target:"target-"+i})));
    results.push({width:w,height:h,controls:pages.flat(),paged:true});
    if(width===320)await shot(p,`${width}x${height}-${orientation}-paged-role`);
    assert.deepEqual(p.errors(), []); await p.close();
  }
  await record("long-choice-bounds",results);
}));

test("F4: long private LCD names wrap with at least 60% letter proportions in portrait and landscape", browser, async t => fixture(t, async (f, driver) => {
  const g = vault.create([{ id: "p1", name: "Ada" }, { id: "p2", name: longPrivateName }], 7);
  vault.connection(g,"p2",false); const view = vault.view(g,"p1"), results = [];
  for (const [width,height] of privateSizes) for (const orientation of ["portrait", "landscape"]) {
    f.view({ kind: "gamepad" }); const p = await driver.openPhone(f.url, { width, height, orientation, name: "Ada" }); await p.ready(); await narrowPrivate(p); await paintWatch(p);
    f.view(view); await settlePrivate(p); await shot(p, `${width}x${height}-${orientation}-paused-long-name`);
    const paint = await p.evaluate("privatePaint"), name = paint.filter(x => /M{2}|W{2}/.test(x.text));
    assert.ok(name.length > 0 && paint.every(x => x.ratio >= .6 - 1e-6), "LCD letters must retain at least 60% of their normal width");
    assert.ok(paint.some(x => x.text.includes("WAITING")), "the pause explanation remains on the LCD");
    results.push({width,height,orientation,paint}); assert.deepEqual(p.errors(), []); await p.close();
  }
  await record("paused-name-measurements",results);
}));

const views = [
  ["secret-role", privateRole, ["Choose a player."]],
  ["choices", { kind: "choices", title: "Choose a player", text: "Pick a player for the next round.", choices: privateRole.choices }, ["Choose a player", "Pick a player for the next round."]],
  ["drawing-artist", { kind: "drawing", title: "Ink Heist", phase: "play", artist: true, prompt: "rocket", colors: ["#292d37","#e7604e","#417ac5"], feedback: "Outline first." }, ["Ink Heist", "DRAW: rocket", "Outline first."]],
  ["drawing-guess", { kind: "drawing", title: "Ink Heist", phase: "play", text: "Watch the drawing. Type your guess.", feedback: "Try again." }, ["Ink Heist", "Try again."]],
  ["keypad", { kind: "keypad", title: "Signal Vault", phase: "play", text: "Read your codebook to the crew.", fragment: { pairs: [{ glyph: "Q", digit: 7 }, { glyph: "X", digit: 2 }] } }, ["Signal Vault", "Q = 7", "Read your codebook to the crew."]],
  ["keypad-sequence", { kind: "keypad", title: "Signal Vault", phase: "play", text: "Read the symbol order.", fragment: { type: "sequence", order: ["Q","X","O","T"] } }, ["Signal Vault", "1. Q", "Read the symbol order."]],
  ["keypad-pulse", { kind: "keypad", title: "Signal Vault", phase: "sync", text: "Hold the pulse together." }, ["Signal Vault", "Hold the pulse together."]],
];

test("F3: all older private views use LCD words and physical keys inside the shell at the eight review shapes", browser, async t => fixture(t, async (f, driver) => {
  const results = [];
  for (const [width,height] of privateSizes) for (const orientation of ["portrait","landscape"]) {
    f.view({ kind: "gamepad" }); const p = await driver.openPhone(f.url, { width, height, orientation, name: "Ada" }); await p.ready(); await narrowPrivate(p); await paintWatch(p);
    for (const [id,view,words] of views) {
      f.view(view); await settlePrivate(p);
      const actual = await p.evaluate(`(()=>{const drawn=document.getElementById('drawn'),c=drawn.querySelector('canvas'),ctx=c.getContext('2d'),
        controls=controllerPlusTest.controls(),r=c.getBoundingClientRect(),dpr=c.width/r.width;
        return {viewport:[innerWidth,innerHeight],body:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
          toolbar:getComputedStyle(document.querySelector('header.top')).display,drawn:!drawn.hidden,privateHidden:document.getElementById('private-view').hidden,
          form:!!drawn.querySelector('input,form,textarea'),words:[...drawn.querySelectorAll('.surface-readout')].map(e=>e.textContent).join(' '),controls,
          corners:[[0,0],[c.width-1,0],[0,c.height-1],[c.width-1,c.height-1]].map(([x,y])=>ctx.getImageData(x,y,1,1).data[3]),
          onShell:controls.every(k=>{const [x,y,w,h]=k.artwork||k.rect;return [[x,y],[x+w,y],[x,y+h],[x+w,y+h]].every(p=>ctx.getImageData(...(${canvasPixelPoint.toString()})(p,c),1,1).data[3]===255)})};})()`);
      const label = `${width}x${height}-${orientation}-${id}`;
      assert.ok(actual.drawn && actual.privateHidden && !actual.form && actual.toolbar === "none", label + ": controller hardware replaces the page/form/toolbar");
      assert.deepEqual(actual.body,actual.viewport,label + ": no page scrolling");
      assert.ok(bounded(actual.controls,...actual.viewport) && actual.onShell,label + ": controls remain inside the shell");
      assert.deepEqual(actual.corners,[0,0,0,0],label + ": black surrounds the bounded shell");
      for (const word of words) assert.ok(actual.words.includes(word),label + ": words belong to the LCD readout: " + word);
      const painted = await p.evaluate("privatePaint.map(x=>x.text).join('').replace(/\\s/g,'').toUpperCase()");
      for (const word of words) assert.ok(painted.includes(word.replace(/\s/g,"").toUpperCase()),label + ": words are also painted on glass");
      await shot(p,label); results.push({id:label,...actual}); await p.evaluate("privatePaint=[]");
    }
    // Touch phones also retain the shared surface's automatic landscape treatment.
    await p.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5}); await p.evaluate("dispatchEvent(new Event('resize'))");
    f.view(privateRole); await settlePrivate(p);
    assert.ok(bounded(await p.controls(),...(await p.evaluate("[innerWidth,innerHeight]"))),"automatic phone rotation stays bounded");
    await shot(p,`${width}x${height}-${orientation}-phone-role`);
    assert.deepEqual(p.errors(), []); await p.close();
  }
  await record("private-controller-matrix",results);
}));

test("older private actions keep their payloads, selection, drawing, text and held input", browser, async t => fixture(t, async (f, driver) => {
  const p = await driver.openPhone(f.url,{name:"Ada",orientation:"landscape"}); await p.ready();
  const keypad = views.find(x=>x[0]==="keypad")[1]; f.game(null); await waitFor(async()=>(await p.snapshot()).state===null); f.view(keypad); await settlePrivate(p);
  assert.equal((await p.control("dial-0")).label,"1: 0","a keypad also works before public dial state is supplied");
  const from = f.frames.length;
  await p.tap("dial-2"); await p.tap("digit-7"); await p.tap("private-back"); await p.tap("digit-0"); await p.tap("private-open");
  await waitFor(()=>events(f,from).length===4);
  assert.deepEqual(events(f,from).map(({event,payload})=>({event,payload})),[
    {event:"select",payload:{index:2}},{event:"dial",payload:{index:2,value:7}},{event:"dial",payload:{index:1,value:0}},{event:"submit",payload:{}},
  ]);
  f.game({dials:[3,4,5,6],canvas:[]}); await settlePrivate(p);
  assert.equal((await p.control("dial-1")).label,"2: 4","authoritative dial values update without changing the local selection");
  await p.tap("digit-9"); await waitFor(()=>events(f).some(x=>x.event==="dial"&&x.payload.index===1&&x.payload.value===9));
  f.view(views.find(x=>x[0]==="keypad-pulse")[1]); await settlePrivate(p);
  await p.press("private-pulse"); await waitFor(()=>f.frames.some(x=>x.type==="input"&&x.buttons?.[0]===1));
  const pulse = f.frames.length; await onlinePrivate(p,false);
  await waitFor(()=>f.frames.slice(pulse).some(x=>x.type==="input"&&x.buttons.every(v=>v===0)));
  await p.release(); await touchPrivate(p,"private-pulse");
  assert.ok(!f.frames.slice(pulse).some(x=>x.type==="input"&&x.buttons?.[0]>0),"offline releases HOLD and prevents a new press");
  await onlinePrivate(p,true);

  const artist = views.find(x=>x[0]==="drawing-artist")[1]; f.view(artist); await settlePrivate(p); await p.tap("ink-1");
  const paper = await p.control("private-paper"), [x,y,w,h] = paper.rect, drawFrom = f.frames.length;
  await p.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{id:98,x:x+w*.2,y:y+h*.2}]});
  await p.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{id:98,x:x+w*.7,y:y+h*.7}]});
  await p.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await waitFor(()=>events(f,drawFrom).some(x=>x.event==="stroke"));
  const stroke=events(f,drawFrom).find(x=>x.event==="stroke");
  assert.deepEqual(Object.keys(stroke.payload).sort(),["color","points","width"]); assert.equal(stroke.payload.color,"#e7604e"); assert.equal(stroke.payload.width,4);
  assert.ok(stroke.payload.points.every(q=>q.every(v=>v>=0&&v<=1)));
  await p.tap("clear"); await waitFor(()=>events(f,drawFrom).some(x=>x.event==="clear"&&Object.keys(x.payload).length===0));
  await touchPrivate(p,paper,"hold"); const offlineFrom=f.frames.length; await onlinePrivate(p,false);
  await p.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]}); await touchPrivate(p,"clear");
  assert.equal(events(f,offlineFrom).length,0,"offline discards an unfinished drawing and blocks Clear");
  await shot(p,"drawing-offline"); await onlinePrivate(p,true);

  const guess=views.find(x=>x[0]==="drawing-guess")[1]; f.view(guess); await settlePrivate(p);
  const sample=async normY=>{
    const {center:[cx],rect:[,py,,ph]}=(await p.controls()).find(c=>c.id==="private-paper");
    // A small preview can put a thin line between bitmap pixel centres.
    return p.evaluate(`(()=>{const c=document.querySelectorAll('#drawn canvas')[1],point=(${canvasPixelPoint.toString()})([${cx},${py+ph*normY}],c),data=c.getContext('2d').getImageData(point[0]-1,point[1]-1,3,3).data;return Array.from({length:9},(_,i)=>[...data.slice(i*4,i*4+4)])})()`);
  };
  const blank=await sample(.5);
  f.game({canvas:[{points:[[.25,.5],[.75,.5]],color:"#e7604e",width:8}]}); await settlePrivate(p);
  const red=await sample(.5);assert.ok(red.some(p=>p[0]-p[1]>30),"spectators receive the shared drawing through the read-only paper tint");
  f.game({canvas:[{points:[[.25,.5],[.75,.5]],color:"#e7604e",width:8},{points:[[.25,.7],[.75,.7]],color:"#417ac5",width:8}]}); await settlePrivate(p);
  const blue=await sample(.7);await shot(p,"legacy-shared-preview");assert.ok(blue.some(p=>p[2]-p[0]>15),"later shared strokes appear too: "+JSON.stringify(blue));
  f.game({canvas:[]}); await settlePrivate(p); assert.deepEqual(await sample(.5),blank,"shared Clear erases the spectator page");
  await p.tap("space:"); await p.tap("char:a"); f.view({...guess,feedback:"Keep looking."}); await settlePrivate(p); await p.tap("space:"); await p.tap("enter:");
  await waitFor(()=>events(f).some(x=>x.event==="guess"&&x.payload.text===" a "));
  await p.tap("enter:"); await waitFor(()=>events(f).some(x=>x.event==="guess"&&x.payload.text===""));
  await p.evaluate("(()=>{const a=[...document.querySelectorAll('#drawn button')].find(e=>e.dataset.control.endsWith('/char:a'));for(let i=0;i<50;i++)a.click()})()");
  await p.tap("enter:"); await waitFor(()=>events(f).some(x=>x.event==="guess"&&x.payload.text==="a".repeat(48)));
  const offlineGuess=f.frames.length; await onlinePrivate(p,false); await touchPrivate(p,"char:a"); await touchPrivate(p,"enter:");
  assert.equal(events(f,offlineGuess).length,0); await onlinePrivate(p,true);
  f.view({...guess,submitted:true}); await settlePrivate(p); assert.ok(!(await p.controls()).some(c=>c.kind==="board"));
  f.view({kind:"choices",title:"Saved",choices:privateRole.choices,submitted:true,status:"Your choice is saved."}); await settlePrivate(p);
  assert.ok((await p.controls()).filter(c=>c.kind==="key").every(c=>c.disabled)); assert.match(await readout(p),/Your choice is saved/);
  f.view({...privateRole,id:"old-question"}); await settlePrivate(p); await p.press("choice-0");
  const changed=f.frames.length; f.view({...privateRole,id:"new-question"});
  await waitFor(async()=>(await p.snapshot()).view.id==="new-question"); await settlePrivate(p); await p.release();
  assert.deepEqual(events(f,changed),[],"releasing an old screen's key cannot answer a new question");
  const fallback=id=>({id,kind:"surface",surface:{v:99},legacy:{...privateRole,id:undefined,title:"Fallback role"}});
  f.view(fallback("fallback-old")); await waitFor(async()=>(await p.snapshot()).view.title==="Fallback role"); await settlePrivate(p); await p.press("choice-0");
  const scope=await p.evaluate("__drawnForTest.id"),fallbackFrom=f.frames.length;
  f.view(fallback("fallback-new")); await waitFor(async()=>await p.evaluate("__drawnForTest.id")!==scope); await p.release();
  assert.deepEqual(events(f,fallbackFrom),[],"the outer request ID also cancels contacts when its legacy fallback is selected");
  // Unlike generic choices, the older role contract never capped its target list.
  f.view({...privateRole,id:"many-targets",choices:Array.from({length:40},(_,i)=>({id:"target-"+i,label:"Target "+(i+1),event:i===0?"private-choice-page":"choose"}))});
  await waitFor(async()=>(await p.snapshot()).view.id==="many-targets"); await settlePrivate(p);
  const manyFrom=f.frames.length;
  for(let page=0;page<4;page++){
    assert.ok(bounded(await p.controls(),...(await p.evaluate("[innerWidth,innerHeight]"))));
    for(let i=page*12;i<Math.min(40,(page+1)*12);i++)await p.tap("choice-"+i);
    if(page<3)await p.tap("choices-next");
  }
  await waitFor(()=>events(f,manyFrom).length===40);
  assert.deepEqual(events(f,manyFrom).map(x=>({event:x.event,payload:x.payload})),Array.from({length:40},(_,i)=>({event:i===0?"private-choice-page":"choose",payload:{target:"target-"+i}})),"paging keeps every event and target; navigation itself sends nothing");
  await shot(p,"role-many-targets-last-page");
  await onlinePrivate(p,false); const lastPage=await readout(p); await touchPrivate(p,"choices-prev"); assert.equal(await readout(p),lastPage,"offline cannot navigate to other private choices");
  assert.ok((await p.controls()).some(c=>c.id==="choice-36"),"offline navigation cannot change the private page behind its cover");
  assert.deepEqual(p.errors(), []);
  await record("legacy-action-contracts",events(f,from));
}));
