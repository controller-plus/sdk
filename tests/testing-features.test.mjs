import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { surface, column, lcd, keys } from "../src/surface.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("driver observes real Session reports and dispatches touches with known timestamps", { skip: !chrome && "Chrome is not installed", timeout: 30000 }, async t => {
  // A small custom phone uses the public Session API. The test does not depend on the stock
  // controller's renderer or test hooks to observe protocol receipts.
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><button id="hit" style="position:absolute;left:30px;top:30px;width:100px;height:80px">Hit</button><output id="score"></output>
  <script type="module">
  import { Session } from '/sdk/src/client.mjs';
  import { NEUTRAL } from '/sdk/src/controls.mjs';
  import { mergeSurfacePatch } from '/sdk/src/surface.mjs';
  const session=Session.fromQR(location.href,{peer:false,reconnect:false});
  let view=null,resolve;const seated=new Promise(r=>resolve=r),input=NEUTRAL();
  function draw(){document.querySelector('#score').textContent=view.surface.root.children[0].text;}
  session.on('view',f=>{view=f.view;draw();session.viewResult(view.id,'shown');resolve({playerId:session.playerId,room:session.room,viewKind:view.kind});});
  session.on('surface-patch',patch=>{view=mergeSurfacePatch(view,patch)||view;draw();});
  session.reportMotion({tilt:'off',receiving:false});
  const hit=document.querySelector('#hit');
  hit.addEventListener('touchstart',e=>{e.preventDefault();window.lastTouchAt=e.timeStamp;input.buttons[0]=1;session.input(input,true,{at:e.timeStamp});},{passive:false});
  hit.addEventListener('touchend',e=>{e.preventDefault();input.buttons[0]=0;session.input(input,true,{at:e.timeStamp});},{passive:false});
  addEventListener('deviceorientation',e=>{if(Number.isFinite(e.beta)&&Number.isFinite(e.gamma))session.reportMotion({tilt:'on',receiving:true});});
  window.controllerPlusTest=Object.freeze({version:1,ready:()=>seated,controls:()=>[{id:'hit',kind:'key',label:'Hit',rect:[30,30,100,80],center:[80,70]}],snapshot:()=>({connected:session.ready,view}),feedback:()=>[],orientation:sample=>dispatchEvent(new DeviceOrientationEvent('deviceorientation',sample))});
  await session.connect();
  </script>`;
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/timed")) return res.writeHead(200, { "Content-Type": "text/html" }).end(html);
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  host.setDefaultView({ ...surface({ id: "rhythm", root: column([lcd({ id: "score", text: "Ready" }), keys([{ id: "hit", label: "Hit", button: 0 }])]) }), id: "round-1" });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  const events = []; host.on("input", f => events.push(f));
  await withControllerTest({ chromePath: chrome }, async driver => {
    const join = new URL(host.credentials().joinURL); join.pathname = "/timed";
    const phone = await driver.openPhone(join.href); const seat = await phone.ready();
    await waitFor(async () => (await phone.viewResults()).some(f => f.id === "round-1"));
    assert.deepEqual((await phone.viewResults())[0], { id: "round-1", status: "shown" });
    assert.ok((await phone.features()).includes("input-time"));
    assert.deepEqual(await phone.motion(), { tilt: "off", receiving: false });
    await phone.orientation({ beta: 0, gamma: 10 });
    await waitFor(async () => (await phone.motion())?.receiving);
    await waitFor(() => host.players.get(seat.playerId).motion.tilt === "on");
    assert.equal(host.players.get(seat.playerId).motion.tilt, "on");
    // Warm the estimate with a fresh touch and release before stamping an older known touch.
    await phone.press("hit"); await phone.release();
    await waitFor(() => events.length >= 4 && events.at(-1).input.buttons[0] === 0);
    await new Promise(resolve => setTimeout(resolve, 120));
    const at = await phone.now() - 80;
    await phone.pressAt("hit", at);
    await waitFor(() => events.at(-1)?.input.buttons[0] === 1);
    const actual = await phone.evaluate("window.lastTouchAt");
    assert.ok(Math.abs(actual - at) < 2, `Chrome touch time ${actual} matches requested ${at}`);
    assert.ok(performance.now() - events.at(-1).time >= 50, "host time uses the touch stamp instead of its arrival");
    host.patchSurface(seat.playerId, { surface: "rhythm", parts: { score: { text: "Perfect" } }, keys: { hit: { badge: "10" } } });
    await waitFor(async () => (await phone.surfacePatches()).length === 1);
    await waitFor(async () => (await phone.evaluate("document.querySelector('#score').textContent")) === "Perfect");
    assert.equal(events.at(-1).input.buttons[0], 1, "patch does not release held input");
    const copy = await phone.surfacePatches(); copy[0].parts.score.text = "changed";
    assert.equal((await phone.surfacePatches())[0].parts.score.text, "Perfect");
    await phone.release(); await waitFor(() => events.at(-1).input.buttons[0] === 0);
    assert.deepEqual(phone.errors(), []);
    await assert.rejects(phone.pressAt("hit", -1), /time/);
  });
});
