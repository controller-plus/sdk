// Kept as the existing command entry point; play now continues through the wall.
export {playSeason, SEASON_PLAYERS} from './racket-season.mjs';
import {playSeason, SEASON_PLAYERS} from './racket-season.mjs';
import {pathToFileURL} from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(SEASON_PLAYERS.map(player => playSeason(player)), null, 2));
