import http from 'node:http';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import * as demo from '../examples/games/gamepad-demo.mjs';

const html = `<!doctype html><meta charset="utf-8"><title>Gamepad Demo</title>
<style>html,body{margin:0;background:#f3f3e7;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>
<script type="module">
import {createScene} from '/sdk/examples/games/scene.mjs';
const canvas=document.querySelector('canvas'),scene=createScene(canvas,{audio:false,maxDpr:1,maxPixels:1920*1080});
scene.start();window.demo={scene,canvas};let revision=-1;
async function refresh(){const frame=await fetch('/frame').then(r=>r.json());if(frame.state&&frame.revision!==revision){revision=frame.revision;scene.push(frame.state);window.demo.state=frame.state;}setTimeout(refresh,50)}refresh();
</script>`;

export async function startGamepadDemo({port = 49122} = {}) {
  let state = null, binding = null;
  const inputs = new Map(), errors = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') {res.writeHead(200, {'Content-Type': 'text/html'}).end(html); return;}
    if (req.url === '/frame') {res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify({state: state?.public, revision: state?.revision})); return;}
    if (req.url === '/favicon.ico') {res.writeHead(204).end(); return;}
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', resolve);});
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({server, origin, game: demo.definition, maxPlayers: 4});
  host.on('error', e => errors.push(e.message)); host.on('input', e => inputs.set(e.playerId, e.input));
  return {origin, host, inputs, errors, get state() {return state;}, get binding() {return binding;},
    start(roster) {binding?.close(); state = demo.create(roster, 31); binding = demo.connect(host, state, {autoStart: false}); return state;},
    advance(seconds) {for (let t = 0; t < seconds - 1e-9; t += 1 / 60) binding.tick(Math.min(1 / 60, seconds - t)); binding.sync();},
    async close() {binding?.close(); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));},
  };
}
