import * as racer from './racer.mjs';
import * as arena from './arena.mjs';
import * as vampire from './vampire.mjs';
import * as drawing from './drawing.mjs';
import * as heist from './heist.mjs';
import * as flight from './flight.mjs';
import * as tennis from './tennis.mjs';
import * as racket from './racket.mjs';
import * as shooter from './shooter.mjs';
import * as runAndGun from './run-and-gun.mjs';
import * as planeDemo from './plane-demo.mjs';
import * as carDemo from './car-demo.mjs';
import * as gamepad from './gamepad-demo.mjs';
import {revive} from './common.mjs';
export const GAMES=Object.freeze(Object.fromEntries([racket,gamepad,shooter,planeDemo,carDemo,runAndGun,racer,flight,arena,vampire,drawing,heist,tennis].map(game=>[game.definition.id,game])));
export const GAME_LIST=Object.freeze(Object.values(GAMES).map(game=>game.definition));
export function createGame(id,players,seed,options={}){const game=GAMES[id];if(!game)throw new Error('Unknown game.');if(players.length<game.definition.minPlayers||players.length>game.definition.maxPlayers)throw new Error('Player count is outside this game’s limits.');return {module:game,state:game.create(players,seed,options)};}
// Restores a game from its JSON form (see revive in common.mjs).
export function restoreGame(id,state){const game=GAMES[id];if(!game)throw new Error('Unknown game.');return {module:game,state:revive(state)};}
