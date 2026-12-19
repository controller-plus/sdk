import http from 'node:http';
import {EventEmitter} from 'node:events';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {GAMES} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';

const html = `<!doctype html><meta charset="utf-8"><title>Demo review checks</title>
<style>html,body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>
<script type="module">
import * as T from '/sdk/vendor/three/three.module.min.js';
T.Scene.prototype.onBeforeRender=function(renderer,scene,camera){window.world=this;window.camera=camera;window.gpu=renderer.info;};
const {GAMES}=await import('/sdk/examples/games/index.mjs');
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),fill=ctx.fillText.bind(ctx);
ctx.fillText=(value,x,y,...args)=>{demo.text.push(String(value));demo.labels.push({text:String(value),x,y,width:ctx.measureText(value).width,font:ctx.font});fill(value,x,y,...args)};
function resize(){canvas.width=innerWidth;canvas.height=innerHeight}addEventListener('resize',resize);resize();
window.demo={text:[],labels:[],state:null,async frame(options={}){this.state=await fetch('/frame').then(r=>r.json());this.text=[];this.labels=[];if(this.state)GAMES[this.state.id].render(ctx,this.state,{time:this.state.time,...options});return this.text;}};
await demo.frame();
</script>`;

export async function reviewFixture() {
  let game, mod, binding, roster = [];
  const events = new EventEmitter(), errors = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/tv') return res.writeHead(200, {'Content-Type': 'text/html'}).end(html);
    if (req.url === '/frame') return res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(game?.public ?? null));
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(49120, '127.0.0.1', resolve);});
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({server, origin, maxPlayers: 4});
  host.on('error', error => errors.push(error.message));
  for (const name of ['input', 'event', 'status', 'join', 'leave', 'removed']) host.on(name, value => events.emit(name, value));
  const adapter = {
    get players() {return new Map([...host.players, ...roster.filter(p => ['keyboard','gamepad'].includes(p.source)).map(p => [p.id, {...p, connected: true, input: NEUTRAL()}])]);},
    on(name, fn) {events.on(name, fn); return () => events.off(name, fn);},
    // Read as RelayRoom's state(): the room's seats. Called with a value, it publishes nothing.
    state(value) {if (value === undefined) return {room: {players: [...adapter.players.values()]}};},
    setView(id, view) {if (host.players.has(id)) host.setView(id, view);},
    instruments(id, patch) {if (host.players.has(id)) return host.instruments(id, patch);},
    playFeedback(id, cue, options) {if (host.players.has(id)) host.playFeedback(id, cue, options);},
    rumble(id, options) {if (host.players.has(id)) host.rumble(id, options);},
    stopFeedback(id) {if (host.players.has(id)) host.stopFeedback(id);},
  };
  return {host, origin, errors, get game() {return game;}, get binding() {return binding;},
    start(id, players, modes = {}, seed = 2474077749) {
      binding?.close(); roster = players; mod = GAMES[id]; game = mod.create(players, seed);
      binding = mod.connect(adapter, game, {autoStart: false, modes}); return game;
    },
    advance(seconds = 1 / 60) {for (let left = seconds; left > 1e-8; left -= 1 / 60) binding.tick(Math.min(left, 1 / 60)); binding.sync();},
    async close() {binding?.close(); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));},
  };
}
