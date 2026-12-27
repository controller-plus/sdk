// Local, self-contained showcase. No relay, production endpoints, bundler or account.
import http from 'node:http';
import {pathToFileURL, fileURLToPath} from 'node:url';
import path from 'node:path';
import * as localSDK from '../../adapters/node-host.mjs';
import * as tennis from './tennis.mjs';
import {withGameFeedback} from './common.mjs';
import {NEUTRAL} from '../../src/controls.mjs';

export const lobbyView = (...args) => withGameFeedback(tennis.lobbyView(...args), tennis.definition);

export async function startTennisHost({firstPort = 49100, lastPort = 49199, manual = false, controllerRoot = null} = {}) {
  if (firstPort < 49100 || lastPort > 49199 || lastPort < firstPort) throw new RangeError('Use ports 49100–49199.');
  const sdk = controllerRoot ? await import(pathToFileURL(path.join(controllerRoot, 'adapters/node-host.mjs'))) : localSDK;
  const inputs = new Map(), events = [], rumble = [], views = new Map();
  let current = null, host, origin, interval, closing;
  let settings = {mode: 'singles', difficulty: 'normal', keyboard: false};
  const body = async req => {
    let value = '';
    for await (const chunk of req) {value += chunk; if (value.length > 8192) throw new Error('Request too large.');}
    return value ? JSON.parse(value) : {};
  };
  const json = (res, value, status = 200) => {res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(value));};
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin || 'http://localhost');
      if (req.headers.origin && req.headers.origin !== origin) return json(res, {error: 'Use this local host.'}, 403);
      if (url.pathname === '/') {res.writeHead(302, {Location: '/sdk/examples/games/tennis.html'}).end(); return;}
      if (url.pathname === '/api/events') {res.writeHead(204).end(); return;}
      if (url.pathname === '/favicon.ico') {res.writeHead(204).end(); return;}
      if (req.method === 'GET' && url.pathname === '/tennis/frame') {
        return json(res, {game: current?.public || null, players: roster(), joinURL: host.credentials().joinURL, settings});
      }
      if (req.method === 'POST' && url.pathname === '/tennis/start') {start(await body(req)); return json(res, {ok: true});}
      if (req.method === 'POST' && url.pathname === '/tennis/keyboard') {
        const input = await body(req);
        if (!Array.isArray(input.axes) || input.axes.length !== 4 || !Array.isArray(input.buttons) || input.buttons.length !== 16 || [...input.axes, ...input.buttons].some(n => !Number.isFinite(n) || n < -1 || n > 1)) return json(res, {error: 'Invalid input.'}, 400);
        inputs.set('keyboard', input); return json(res, {ok: true});
      }
      // The optional Remote SDK checkout is read-only. Always serve this game's own files.
      if (url.pathname.startsWith('/sdk/examples/games/') || url.pathname.startsWith('/sdk/vendor/three/') ||
          url.pathname === '/sdk/src/browser-gamepads.mjs') {
        if (await localSDK.serveControllerAssets(req, res)) return;
      } else if (await sdk.serveControllerAssets(req, res)) return;
      res.writeHead(404).end('Not found.');
    } catch (error) {json(res, {error: error.message}, 400);}
  });
  function roster() {return [...(host?.players.values() || [])].filter(p => p.socket).map(p => ({id: p.id, name: p.name || 'Player', color: p.color, ...tennis.inputPreview(inputs.get(p.id)), motionStatus: p.motion?.tilt || 'off'}));}
  function start(options = {}) {
    settings = {mode: options.mode === 'doubles' ? 'doubles' : 'singles', difficulty: ['easy', 'normal', 'hard'].includes(options.difficulty) ? options.difficulty : 'normal', keyboard: !!options.keyboard};
    const players = roster().slice(0, settings.mode === 'doubles' ? 4 : 2);
    if (settings.keyboard && players.length < (settings.mode === 'doubles' ? 4 : 2)) players.unshift({id: 'keyboard', name: 'You', color: '#ec7656', source: 'keyboard'});
    if (!players.length) throw new Error('Choose keyboard play or connect a phone.');
    current = tennis.create(players, 168507, settings); views.clear(); inputs.delete('keyboard'); sendViews(); return current;
  }
  function sendViews() {
    for (const p of roster()) {
      const motion = host.players.get(p.id)?.motion;
      const player = current?.public.players.find(player => player.id === p.id);
      if (player && motion) player.motionStatus = motion.tilt;
      const view = withGameFeedback(current ? tennis.view(current, p.id, {motion}) : lobbyView(false, {motion}), tennis.definition), key = JSON.stringify(view);
      if (views.get(p.id) === key) continue;
      views.set(p.id, key); host.setView(p.id, view);
    }
  }
  function advance(ticks = 1) {
    for (let n = 0; n < ticks; n++) {
      if (!current) continue;
      tennis.step(current, Object.fromEntries(inputs), 1 / 60);
      // The phone's own sound and rumble for a hit or a point won, as the standard binding sends them.
      for (const effect of current.secret.feedback?.splice(0) || []) {
        if (!host.players.has(effect.playerId)) continue;
        if (effect.cue) host.playFeedback(effect.playerId, effect.cue, {id: `${effect.id}-cue`, volume: .65});
        if (effect.rumble) {const cue = {...effect.rumble, playerId: effect.playerId, id: `${effect.id}-rumble`}; host.rumble(effect.playerId, cue); rumble.push(cue);}
      }
    }
    sendViews();
  }
  try {
    for (let port = firstPort; port <= lastPort; port++) {
      try {
        await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', () => {server.off('error', reject); resolve();});});
        origin = `http://127.0.0.1:${server.address().port}`; break;
      } catch (error) {if (error.code !== 'EADDRINUSE') throw error;}
    }
    if (!server.listening) throw new Error('No free tennis test port.');
    host = new sdk.ControllerHost({server, origin, game: {id: 'rally-court', name: 'Rally Court', controls: tennis.definition.controls}, maxPlayers: 4});
    host.setDefaultView(lobbyView());
    host.on('join', ({playerId}) => {if (current) tennis.resetInput(current, playerId); views.delete(playerId); sendViews();});
    host.on('leave', ({playerId}) => {if (current) tennis.resetInput(current, playerId); inputs.delete(playerId); views.delete(playerId);});
    host.on('status', () => sendViews());
    host.on('input', ({playerId, input}) => {
      const before = inputs.get(playerId); inputs.set(playerId, input);
      const rising = i => input.buttons[i] > .5 && !(before?.buttons[i] > .5);
      if ((!current || current.public.phase === 'end') && (rising(9) || rising(0))) start({...settings, keyboard: false, mode: roster().length > 2 ? 'doubles' : settings.mode});
    });
    host.on('event', ({playerId, event, payload}) => {
      if (event === 'feedback-result') return;
      // In the lobby a swing of the phone starts the match, as the TV and the phone say.
      if (!current && event === 'swing' && host.players.get(playerId)?.motion?.tilt === 'on') {start({...settings, keyboard: false, mode: roster().length > 2 ? 'doubles' : settings.mode}); return;}
      const accepted = !!current && tennis.event(current, playerId, event, payload);
      events.push({playerId, event, payload, accepted}); if (events.length > 4096) events.shift();
    });
    if (!manual) interval = setInterval(() => advance(), 1000 / 60);
    return {
      host, server, origin, inputs, events, rumble, start, advance, get game() {return current;},
      get joinURL() {return host.credentials().joinURL;},
      close() {return closing ||= (async () => {clearInterval(interval); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));})();},
    };
  } catch (error) {clearInterval(interval); await host?.close(); server.closeAllConnections(); server.close(); throw error;}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startTennisHost({controllerRoot: process.env.CONTROLLER_PLUS_REMOTE_SDK || null});
  console.log(`Rally Court: ${app.origin}/`);
  const close = async () => {await app.close(); process.exit(0);};
  process.on('SIGINT', close); process.on('SIGTERM', close);
}
