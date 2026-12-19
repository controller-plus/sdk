import {GAMES, createGame, restoreGame, type GameID, type GameDefinition} from '../examples/games/index.js';
import type {ControllerHost} from '../adapters/node-host.js';

const id: GameID = 'gamepad-demo';
const game = GAMES[id];
const definition: GameDefinition = game.definition;
const hints: string | undefined = definition.instructions?.gamepad;
const features: string[] | undefined = definition.features;
declare const host: ControllerHost;
declare const context: CanvasRenderingContext2D;
const state = game.create([{id: 'one', name: 'Player'}], 42);
const binding = game.connect(host, state, {autoStart: false, modes: {one: 'keyboard'}});
const changed: boolean = binding.setMode('one', 'gamepad'); void changed;
binding.inputs.one = {axes: [0, 0, 0, 0], buttons: Array(16).fill(0)};
binding.tick(1 / 60); binding.sync(true); binding.close();
game.render(context, state.public, {width: 1280, height: 720, gameplayOnly: true});
createGame('gamepad-demo', [{id: 'one', name: 'Player'}], 42).module.connect(host, state).close();
restoreGame('gamepad-demo', state).module.render(context, state.public);
void [hints, features];
