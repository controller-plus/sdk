// Optional real-browser integration/visual check. No Puppeteer or external services.
// node tests/webpad-browser.mjs --before --shots /absolute/path/to/screenshots
import assert from "node:assert/strict";
import http from "node:http";
import { readFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocket } from "ws";
import { ControllerHost } from "../adapters/node-host.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const before = process.argv.includes("--before");
const shotArg = process.argv.indexOf("--shots");
const shots = shotArg < 0 ? null : resolve(process.argv[shotArg + 1]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const profile = await mkdtemp(join(tmpdir(), "controller-webpad-"));
let chrome, socket, host, server;
try {
  if (shots) await mkdir(shots, { recursive: true });
  server = http.createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path === "/api/events") { res.writeHead(204).end(); return; }
    const rel = path === "/join" ? "web/controller.html" : path.startsWith("/sdk/") ? decodeURIComponent(path.slice(5)) : "";
    const file = resolve(root, rel);
    if (!rel || !file.startsWith(root + "/")) { res.writeHead(404).end(); return; }
    try {
      const data = await readFile(file);
      const type = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ttf": "font/ttf", ".wav": "audio/wav" }[extname(file)];
      res.writeHead(200, { "Content-Type": type || "application/octet-stream", "Cache-Control": "no-store" }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  host = new ControllerHost({ server, origin, game: { id: "webpad-check", name: "Canvas check", controls: {} } });
  host.defaultView = { kind: "gamepad", labels: "classic", completeControls: false, hint: "Ready" };
  const frames = [], feedbackResults = [];
  host.on("input", f => frames.push(f.input));
  host.on("event", f => { if (f.event === "feedback-result") feedbackResults.push(f); });
  chrome = spawn(process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new", "--use-mock-keychain", "--password-store=basic", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((r, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not expose CDP")), 15000);
    chrome.once("error", reject);
    chrome.stderr.on("data", data => { output += data; const m = output.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(timer); r(m[1]); } });
  });
  socket = new WebSocket(endpoint);
  await once(socket, "open");
  let serial = 0, sessionId;
  const pending = new Map(), errors = [];
  socket.on("message", raw => {
    const m = JSON.parse(raw);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text + ": " + m.params.exceptionDetails.exception?.description);
  });
  const cdp = (method, params = {}, browser = false) => new Promise((resolve, reject) => {
    const id = ++serial; pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(!browser && sessionId ? { sessionId } : {}) }));
  });
  const target = await cdp("Target.createTarget", { url: "about:blank" }, true);
  ({ sessionId } = await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true }, true));
  await cdp("Page.enable"); await cdp("Runtime.enable");
  const evaluate = async expression => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (fn, label) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await sleep(50); } throw new Error("Timed out: " + label); };
  const viewport = async (width, height) => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 3, mobile: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 10 });
    await sleep(120);
  };
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__vibrations = []; navigator.vibrate = v => { __vibrations.push(v); return true; };
    window.__network = new EventTarget(); __network.type = 'wifi'; Object.defineProperty(navigator, 'connection', {value: __network});
    window.__gamepads = []; navigator.getGamepads = () => __gamepads;
    window.__frames = []; window.__shellDraws = 0; window.__audioStarts = 0;
    const raf = window.requestAnimationFrame; window.requestAnimationFrame = fn => raf.call(window, t => { const start = performance.now(); fn(t); __frames.push(performance.now() - start); });
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function(...args) { if(this.canvas.classList.contains('pad-shell')) __shellDraws++; return clear.apply(this,args); };
    window.__sends = []; const wsSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      // Input frames as the game receives them: binary (wire format 1) or JSON for older games.
      if (typeof data !== 'string') { const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength); if (b.length >= 6) __sends.push([performance.now(), b[1] + 256 * b[2], b.length === 6 && b[4] === 0 && b[5] === 0]); }
      else { try { const f = JSON.parse(data); if (f.type === 'input') __sends.push([performance.now(), 'json', f.axes.every(v => v === 0) && f.buttons.every(v => v === 0)]); } catch {} }
      return wsSend.call(this, data);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) { __audioStarts++; return start.apply(this,args); };
    window.__fullscreenCalls = 0; window.__landscapeLock = null;
    Object.defineProperty(navigator, 'userAgent', {value:'Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile'});
    Element.prototype.requestFullscreen = async () => { __fullscreenCalls++; };
    screen.orientation.lock = async mode => { __landscapeLock = mode; };
  ` });
  await viewport(844, 390);
  await cdp("Page.navigate", { url: host.credentials().joinURL });
  await until(() => evaluate(`!document.getElementById('entry')?.hidden ? false : !!document.querySelector('#pad:not([hidden])')`), "controller paired");
  assert.equal(await evaluate("document.getElementById('animation-toggle').checked"), !before, "Pro finishes animate by default (no saved choice, no reduced motion)");
  await evaluate("document.fonts.ready");
  const shot = async name => {
    await sleep(140);
    if (shots) { const r = await cdp("Page.captureScreenshot", { format: "png" }); await writeFile(join(shots, name + ".png"), Buffer.from(r.data, "base64")); }
  };
  const select = (id, value) => evaluate(`document.getElementById(${JSON.stringify(id)}).value = ${JSON.stringify(value)}; document.getElementById(${JSON.stringify(id)}).dispatchEvent(new Event('change', {bubbles:true}));`);
  const check = (id, checked) => evaluate(`document.getElementById(${JSON.stringify(id)}).checked = ${checked}; document.getElementById(${JSON.stringify(id)}).dispatchEvent(new Event('change', {bubbles:true}));`);
  const center = id => evaluate(`(() => { const r=document.querySelector('[data-control="${id}"]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const touch = (type, points) => cdp("Input.dispatchTouchEvent", { type, touchPoints: points.map((p,i) => ({ id:i+1, radiusX:2, radiusY:2, force:1, ...p })) });
  const pressed = (indexes, label) => until(() => {
    const f=frames.at(-1); return f && indexes.every(i=>f.buttons[i]>.5) && f.buttons.every((v,i)=>indexes.includes(i)||v===0);
  }, label);
  const neutral = async () => { await touch("touchEnd", []); await pressed([], "all controls release"); await until(()=>frames.at(-1)?.axes.every(v=>v===0),"sticks release"); };
  const press = async (id, index) => {
    if (index===10 || index===11) { await touch("touchStart",[await center(id)]); await touch("touchEnd",[]); }
    await touch("touchStart", [await center(id)]);await pressed([index],id);
  };
  const gameView = (complete=false,labels="classic",hint="Ready") => host.setDefaultView({kind:"gamepad",completeControls:complete,labels,hint});
  for (const [w, h, orientation] of [[844, 390, "landscape"], [390, 844, "portrait"]]) {
    await viewport(w, h);
    for (const skin of before ? ["classic", "classic_dual"] : ["classic", "classic_dual", "indigo", "crystal", "afterglow"]) {
      await select("skin-select", skin);
      await shot(`${before ? "before" : "after"}-${skin}-${orientation}`);
    }
    if (!before) {
      // Required complete controls stay available in every finish, including Afterglow.
      gameView(true); await sleep(100);
      for (const skin of ["classic", "indigo", "crystal", "afterglow"]) {
        await select("skin-select", skin);
        await touch("touchStart", [await center("face.south"),await center("trigger.left"),await center("dpad.right")]);
        await pressed([0,6,15], skin+" complete multitouch");
        await shot(`after-${skin}-complete-pressed-${orientation}`); await neutral();
      }
      gameView(false); await sleep(100); await select("skin-select","classic");
      const up=await center("dpad.up"),right=await center("dpad.right"),diagonal={x:(up.x+right.x)/2,y:(up.y+right.y)/2};
      await touch("touchStart",[diagonal,await center("face.east")]);await pressed([1,12,15],"eight-way dpad with face button");
      await shot(`after-classic-pressed-${orientation}`);await neutral();
      await evaluate(`__network.type='cellular';__network.dispatchEvent(new Event('change'));`);
      await shot(`after-classic-mobile-data-${orientation}`);
      assert.match(await evaluate("document.getElementById('pad-status').textContent"), /Mobile data/);
      await evaluate(`__network.type='wifi';__network.dispatchEvent(new Event('change'));`);
    }
  }
  const checks=[];
  if(!before) {
    await viewport(844,390);gameView(true);await sleep(100);await select("skin-select","classic");
    assert.equal(await evaluate("document.querySelectorAll('#pad img').length"),0,"no bitmap skin");
    assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"),"rgb(0, 0, 0)");
    for(const [id,i] of [["face.south",0],["face.east",1],["face.west",2],["face.north",3],["shoulder.left",4],["shoulder.right",5],["trigger.left",6],["trigger.right",7],["menu.select",8],["menu.start",9],["stick.left.press",10],["stick.right.press",11],["dpad.up",12],["dpad.down",13],["dpad.left",14],["dpad.right",15]]) {await press(id,i);await neutral();}
    checks.push("all 16 positional buttons, 8-way D-pad and multi-touch reach the real SDK host");
    const shellDraws=await evaluate("__shellDraws");
    for(const [w,h,rotation] of [[844,390,0],[390,844,90],[390,844,-90]]) {
      await viewport(w,h);
      if(rotation===-90){await evaluate("document.getElementById('flip-button').click()");await sleep(150);}
      assert.equal(Number(await evaluate("document.documentElement.dataset.turn||0")),rotation);
      const left=await center("stick.left"),right=await center("stick.right");
      const move=(c,dx,dy)=>rotation===90?{x:c.x-dy,y:c.y+dx}:rotation===-90?{x:c.x+dy,y:c.y-dx}:{x:c.x+dx,y:c.y+dy};
      await touch("touchStart",[left,right]);
      await touch("touchMove",[move(left,50,0),move(right,0,-50)]);
      try { await until(()=>frames.at(-1)?.axes[0]>.95&&frames.at(-1)?.axes[3]<-.95,"both sticks in orientation "+rotation); }
      catch(error) { console.log(JSON.stringify({rotation,left,right,last:frames.slice(-4),geometry:await evaluate(`({turn:document.documentElement.dataset.turn,width:innerWidth,height:innerHeight,bounds:document.getElementById('pad').getBoundingClientRect().toJSON(),size:[document.getElementById('pad').clientWidth,document.getElementById('pad').clientHeight]})`)}));await shot('stick-failure');throw error; }
      await shot(`after-dual-sticks-${rotation === 0 ? "landscape" : rotation === 90 ? "clockwise" : "counterclockwise"}`);await neutral();
      assert.deepEqual(frames.at(-1).axes,[0,0,0,0]);
    }
    checks.push("simultaneous sticks and centering at 0, 90 and -90 degrees");
    await viewport(844,390); await press("face.south",0);
    await touch("touchCancel",[]);await pressed([],"pointer cancellation releases");
    await press("face.east",1);await evaluate("window.dispatchEvent(new Event('blur'))");await pressed([],"blur releases");await neutral();
    await evaluate("window.dispatchEvent(new Event('focus'))");
    checks.push("pointer cancellation and blur neutralize input");
    await press("face.south",0);await touch("touchStart",[await center("face.south"),await center("options")]);
    await neutral();await until(()=>evaluate("document.getElementById('options').open"),"MENU opens options");
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await sleep(80);assert.equal(frames.at(-1).buttons[0],0,"dialog keyboard is isolated");
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await evaluate("document.getElementById('options').close()");
    await evaluate(`document.querySelector('[data-control="face.north"]').focus()`);
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});await pressed([3],"focused button Enter");
    await shot("after-keyboard-focus");
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});await pressed([],"focused button release");
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"x",code:"KeyX",windowsVirtualKeyCode:88});await pressed([2],"other keys still play while a pad control has focus");
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"x",code:"KeyX",windowsVirtualKeyCode:88});await pressed([],"that key releases");
    await evaluate("document.getElementById('settings-button').focus()");
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});await pressed([14],"arrows play while another button has focus");
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});await pressed([],"arrow releases");
    await evaluate("document.activeElement.blur()");
    await cdp("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowUp",code:"ArrowUp",windowsVirtualKeyCode:38});await pressed([12],"keyboard arrows");
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowUp",code:"ArrowUp",windowsVirtualKeyCode:38});await pressed([],"keyboard release");
    checks.push("MENU, modal isolation, keyboard focus and held key release");
    await select("label-select","standard");assert.equal(await evaluate(`document.querySelector('[data-control="face.south"]').getAttribute('aria-label')`),"A");
    await select("label-select","classic");assert.equal(await evaluate(`document.querySelector('[data-control="face.south"]').getAttribute('aria-label')`),"B");
    await select("label-select","auto");gameView(true,"standard");await sleep(120);
    assert.equal(await evaluate(`document.querySelector('[data-control="face.south"]').getAttribute('aria-label')`),"A");
    // Layout: Auto follows the game; any other choice is the player's, even when the game asks for the full pad.
    assert.equal(await evaluate("!!document.querySelector('[data-control=\"stick.right\"]')"),true,"Auto follows a game that asks for the full pad");
    await select("layout-style","two");assert.equal(await evaluate("document.querySelectorAll('[data-control^=\"face.\"]').length"),2,"the player's 2-button choice wins");
    await select("layout-style","auto");gameView(false);await sleep(100);
    assert.equal(await evaluate("document.querySelectorAll('[data-control^=\"face.\"]').length"),4);
    await select("layout-style","two");
    assert.equal(await evaluate("document.querySelectorAll('[data-control^=\"face.\"]').length"),2);
    await shot("after-two-buttons");await select("layout-style","stick");
    assert.equal(await evaluate("!!document.querySelector('[data-control=\"stick.left\"]')"),true);
    await shot("after-classic-analog");await select("layout-style","full");
    assert.equal(await evaluate("!!document.querySelector('[data-control=\"stick.right\"]')"),true,"Full gives two sticks without the game asking");
    await select("layout-style","auto");
    checks.push("game/A-bottom/B-bottom labels; Layout Auto, Full, Stick and 2 buttons, the player's choice winning");
    // Button haptics: a short pulse on every press, off when the player turns it off.
    const vibrationCount=await evaluate("__vibrations.length");await press("face.south",0);await neutral();assert((await evaluate("__vibrations.length"))>vibrationCount);
    await select("press-haptics","0");const mutedCount=await evaluate("__vibrations.length");await press("face.south",0);await neutral();assert.equal(await evaluate("__vibrations.length"),mutedCount);
    await select("press-haptics","2");
    // Button sound: a click buffer starts on every press, none when it is off.
    await select("press-sound","click");let clicks=await evaluate("__audioStarts");await press("face.east",1);await neutral();
    assert((await evaluate("__audioStarts"))>clicks,"a press clicks");
    await select("press-sound","off");clicks=await evaluate("__audioStarts");await press("face.east",1);await neutral();
    assert.equal(await evaluate("__audioStarts"),clicks,"no click when Button sound is off");
    await select("press-sound","click");
    checks.push("button haptics and button sound on every press, each with its own switch");
    const playerId=[...host.players.keys()][0];
    host.playFeedback(playerId,"game.hit",{id:"audio-check"});
    await until(()=>evaluate("__audioStarts>0"),"real Web Audio sound cue starts");
    await check("sound-toggle",false);const soundCount=await evaluate("__audioStarts");host.playFeedback(playerId,"game.hit",{id:"muted-check"});await sleep(200);assert.equal(await evaluate("__audioStarts"),soundCount);
    await check("sound-toggle",true);checks.push("press/release haptics and real sound cue playback honor their switches");
    await evaluate(`__gamepads=[{id:'CDP gamepad',mapping:'standard',connected:true,axes:[.8,-.7,0,.5],buttons:Array.from({length:16},(_,i)=>({value:i===2?1:0,pressed:i===2}))}]`);
    await pressed([2],"physical gamepad buttons");await until(()=>evaluate(`document.querySelector('[data-control="face.west"]').getAttribute('aria-pressed')==='true'`),"physical visual mirror");
    assert(frames.at(-1).axes[0]>.7);await shot("after-physical-gamepad");
    await evaluate("__gamepads=[]");await pressed([],"physical disconnect releases");assert.deepEqual(frames.at(-1).axes,[0,0,0,0]);
    checks.push("injected standard Gamepad API mirrors buttons/axes and clears on disconnect");
    await select("skin-select","afterglow");await check("animation-toggle",true);
    const activeFrames=await evaluate("__frames.length");await sleep(200);assert((await evaluate("__frames.length"))>activeFrames+2);
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});await sleep(100);
    const still=await evaluate("document.querySelector('.pad-effects').toDataURL()");await sleep(200);assert.equal(await evaluate("document.querySelector('.pad-effects').toDataURL()"),still);
    await shot("after-reduced-motion");await cdp("Emulation.setEmulatedMedia",{features:[]});await check("animation-toggle",false);
    const off=await evaluate("document.querySelector('.pad-effects').toDataURL()");await sleep(200);assert.equal(await evaluate("document.querySelector('.pad-effects').toDataURL()"),off);
    checks.push("finish animation opt-out and live reduced-motion changes");
    for(const [w,h,orientation] of [[844,390,"landscape"],[390,844,"portrait"]]) {
      await viewport(w,h);host.setDefaultView({kind:"secret-role",title:"Your role",role:"Navigator",clue:"Keep your heading secret."});await sleep(120);
      assert.equal(Number(await evaluate("document.documentElement.dataset.turn||0")),orientation==="portrait"?90:0,"private hardware follows the surface orientation");
      const hold=await evaluate(`(()=>{const r=document.querySelector('.surface-control[data-control$="/reveal"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
      await touch("touchStart",[hold]);await until(()=>evaluate("document.querySelector('.surface-access').textContent.includes('Navigator')"),"held role is revealed");
      await shot(`after-private-view-${orientation}`);await touch("touchEnd",[]);
      await until(()=>evaluate("!document.querySelector('.surface-access').textContent.includes('Navigator')"),"released role is covered");
      gameView(false);await sleep(120);
    }
    checks.push("private role reveal/re-hide and surface rotation");
    await viewport(844,390);await select("mode-select","wheel");
    assert.equal(await evaluate("document.getElementById('surface').hidden"),false);
    await select("mode-select","flight");assert.equal(await evaluate("document.getElementById('surface').hidden"),false);
    await select("mode-select","gamepad");assert.equal(await evaluate("document.getElementById('pad').hidden"),false);
    assert.deepEqual(await evaluate("[__fullscreenCalls,__landscapeLock]"),[1,"landscape"],"Android fullscreen/lock API path");
    checks.push("wheel/flight switching and simulated Android fullscreen/landscape-lock API path");
    // Full screen: the shell covers the whole viewport, no black gaps, controls inside and apart.
    await select("skin-select","classic");
    for (const [w,h] of [[844,390],[932,430],[667,375]]) {
      await viewport(w,h);gameView(false);await sleep(150);
      for (const complete of [false,true]) {
        gameView(complete);await sleep(150);
        const geometry=await evaluate(`(()=>{const c=document.querySelector('.pad-shell'),r=c.getBoundingClientRect(),x=c.getContext('2d');
          const px=(u,v)=>Array.from(x.getImageData(Math.round(u*c.width),Math.round(v*c.height),1,1).data);
          const boxes={};for(const n of document.querySelectorAll('.pad-control'))boxes[n.dataset.control]=n.getBoundingClientRect().toJSON();
          return {r:r.toJSON(),w:innerWidth,h:innerHeight,samples:[px(.01,.02),px(.99,.5),px(.5,.98),px(.02,.97),px(.5,.02),px(.005,.5)],boxes};})()`);
        assert.ok(Math.abs(geometry.r.width-w)<1&&Math.abs(geometry.r.height-h)<1,`${w}x${h} the shell spans the viewport`);
        for(const [r,g,b,a] of geometry.samples) assert.ok(a===255&&r+g+b>150,`${w}x${h} no black gap (${[r,g,b,a]})`);
        const main=Object.entries(geometry.boxes).filter(([id])=>/^(face\.|dpad\.|shoulder\.|menu\.|stick\.(left|right)$|trigger\.)/.test(id));
        for(const [id,b] of main) assert.ok(b.x>=-1&&b.y>=-1&&b.x+b.width<=w+1&&b.y+b.height<=h+1,`${w}x${h} ${id} on screen`);
        // Round controls (face buttons, sticks) are circles in their boxes; the rest are rectangles.
        const round=id=>/^(face\.|stick\.(left|right)$)/.test(id);
        const apart=(ia,a,ib,b)=>{
          if(round(ia)&&round(ib))return Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2)>=(a.width+b.width)/2-.5;
          if(round(ia)||round(ib)){const [c,r]=round(ia)?[a,b]:[b,a],cx=c.x+c.width/2,cy=c.y+c.height/2;
            const nx=Math.max(r.x,Math.min(cx,r.x+r.width)),ny=Math.max(r.y,Math.min(cy,r.y+r.height));return Math.hypot(cx-nx,cy-ny)>=c.width/2-.5;}
          return a.x+a.width<=b.x+.5||b.x+b.width<=a.x+.5||a.y+a.height<=b.y+.5||b.y+b.height<=a.y+.5;
        };
        for(let i=0;i<main.length;i++)for(let j=i+1;j<main.length;j++){
          const [ia,a]=main[i],[ib,b]=main[j];
          if(ia.startsWith("dpad.")&&ib.startsWith("dpad."))continue;
          assert.ok(apart(ia,a,ib,b),`${w}x${h} ${complete?"full":"classic"}: ${ia} and ${ib} do not overlap`);
        }
        if(w===844)await shot(`full-${w}x${h}-${complete?"dual-stick":"classic"}`);
      }
    }
    // The four ways to play at an iPhone 17 Pro's size, for the record.
    await viewport(874,402);gameView(false);await sleep(200);await shot("pad-874x402-gamepad");
    gameView(true);await sleep(200);await shot("pad-874x402-dual-stick");gameView(false);await sleep(150);
    for(const mode of ["wheel","flight"]){await select("mode-select",mode);await sleep(300);await shot(`pad-874x402-${mode}`);}
    await select("mode-select","gamepad");
    gameView(false);await viewport(844,390);await sleep(150);
    checks.push("full-bleed shell at 844x390, 932x430 and 667x375, controls on screen and apart");
    // Letting go goes out with extra copies (30, 100, 250 ms) so a lost packet never sticks.
    await evaluate("__sends.length=0");
    await touch("touchStart",[await center("dpad.up")]);await pressed([12],"hold up");await sleep(80);
    const releaseAt=await evaluate("performance.now()");await touch("touchEnd",[]);await pressed([],"let go");await sleep(450);
    const sends=await evaluate(`__sends.filter(([t])=>t>=${releaseAt}-5)`);
    const releases=sends.filter(([,,neutral])=>neutral);
    assert.ok(releases.length>=4,`the release and three copies went out (${JSON.stringify(sends)}; last at the game ${JSON.stringify(frames.at(-1))})`);
    if(releases[0][1]!=="json")assert.equal(new Set(releases.map(([,seq])=>seq)).size,1,"the copies repeat the release's own sequence number");
    const gaps=releases.slice(1).map(([t])=>Math.round(t-releases[0][0]));
    assert.ok(gaps[0]>=20&&gaps[0]<=60&&gaps.at(-1)>=220&&gaps.at(-1)<=320,`copies at about 30, 100 and 250 ms (${gaps})`);
    checks.push(`release copies at ${gaps.join(", ")} ms after letting go`);
    await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const startShell=await evaluate("__shellDraws");await press("face.south",0);await neutral();assert.equal(await evaluate("__shellDraws"),startShell,"touch never repaints shell");
    const timing=await evaluate("__frames.slice(-100).sort((a,b)=>a-b)");
    console.log(JSON.stringify({checks,frameTimeMs:{median:timing[Math.floor(timing.length*.5)],p95:timing[Math.floor(timing.length*.95)],max:timing.at(-1)},shellDraws,feedbackResults:feedbackResults.length}));
  }
  assert.deepEqual(errors, [], "no runtime exceptions");
  console.log(JSON.stringify({ before, screenshots: shots, runtimeErrors: errors, receivedFrames: frames.length }));
  await cdp("Browser.close", {}, true).catch(() => {});
} finally {
  socket?.close();
  if (chrome && chrome.exitCode === null) { chrome.kill("SIGTERM"); await Promise.race([once(chrome, "exit"), sleep(3000)]); if (chrome.exitCode === null) { chrome.kill("SIGKILL"); await once(chrome, "exit"); } }
  await host?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise(r => server.close(r));
  await rm(profile, { recursive: true, force: true });
}
