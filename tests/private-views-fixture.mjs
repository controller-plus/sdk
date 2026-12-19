import http from "node:http";
import { WebSocketServer } from "ws";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { joinURL } from "../src/protocol.mjs";

// Send the older packets directly: ControllerHost normally upgrades choices to a surface.
export async function privateFixture(port = 49643) {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  const wss = new WebSocketServer({ server, path: "/ws" }), frames = [];
  let socket, current = { id: "ready", kind: "gamepad" }, game = { dials: [0,0,0,0], canvas: [] }, host = true, autoView = true;
  const send = frame => socket?.readyState === 1 && socket.send(JSON.stringify({ v: 1, ...frame }));
  const state = () => send({ type: "state", room: { id: "PRIVATE", name: "Private controller test", host,
    players: [{ id: "p1", name: "Ada", connected: true }] }, game });
  wss.on("connection", s => { socket = s; s.on("message", (data, binary) => {
    if (binary) return;
    const frame = JSON.parse(data); frames.push(frame);
    if (frame.type === "hello") {
      send({ type: "welcome", room: "PRIVATE", playerId: "p1", resume: "local-private-seat" });
      state(); if (autoView) send({ type: "view", view: current });
    }
    if (frame.type === "ping") send({ type: "pong", at: frame.at });
  }); });
  return { frames, send, state, get socket() { return socket; },
    view(view) { current = view; send({ type: "view", view }); },
    game(value) { game = value; state(); }, host(value) { host = value; state(); },
    autoView(value) { autoView = value; },
    url: joinURL("http://127.0.0.1:" + port, "PRIVATE", "local-private-invitation"),
    async close() {
      for (const s of wss.clients) s.terminate();
      await new Promise(r => wss.close(r)); server.closeAllConnections(); await new Promise(r => server.close(r));
    },
  };
}
export const privateSizes = [[320,568], [390,844], [430,932], [768,1024]];
export const privateRole = { id: "older-role", kind: "secret-role", title: "Midnight Table", role: "vampire",
  clue: "Ben is your next target.", text: "Choose a player.",
  choices: [{ id: "p2", label: "Ben", event: "choose" }, { id: "p3", label: "Cy", event: "choose" }] };
export const longPrivateName = "MMMMWWWWMMMMWWWWMMMMWWWW";
export const settlePrivate = p => p.evaluate("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
// Viewport pixels must be unturned before sampling a canvas bitmap.
export function canvasPixelPoint([x,y],canvas) {
  const r=canvas.getBoundingClientRect(),turn=Number(document.documentElement.dataset.turn)||0;
  let u=(x-r.x)/r.width,v=(y-r.y)/r.height;
  if(turn===90)[u,v]=[v,1-u];else if(turn===-90)[u,v]=[1-v,u];
  return [Math.max(0,Math.min(canvas.width-1,Math.round(u*canvas.width))),Math.max(0,Math.min(canvas.height-1,Math.round(v*canvas.height)))];
}
export async function narrowPrivate(p) {
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await p.evaluate("dispatchEvent(new Event('resize'))"); await settlePrivate(p);
}
export async function onlinePrivate(p, value) {
  await p.evaluate(`(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:${value}});dispatchEvent(new Event('${value ? "online" : "offline"}'))})()`);
  await settlePrivate(p);
}
export async function touchPrivate(p, control, type = "tap") {
  // Intentionally touch disabled targets too: the renderer, rather than the test driver,
  // must reject these attempts while the socket is still open.
  const { center: [x,y] } = typeof control === "string" ? (await p.controls()).find(c => c.id === control) : control;
  await p.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 95, x, y }] });
  if (type !== "hold") await p.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await settlePrivate(p);
}
