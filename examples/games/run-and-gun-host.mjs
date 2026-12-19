// Loopback preview and integration-test host of Run and Gun Demo: Shooter Demo's host and page
// with the second game. Uses only the public SDK and game contract.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {startShooterHost} from './shooter-host.mjs';
import * as runAndGun from './run-and-gun.mjs';

export const startRunAndGunHost = ({port = 49231, manual = false} = {}) => startShooterHost({port, manual, game: runAndGun});
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startRunAndGunHost({port: Number(process.env.PORT || 49231)});
  console.log(`Run and Gun Demo: ${app.origin}/`);
  console.log(`Browser phone: ${app.host.credentials().joinURL}`);
  const close = async () => {await app.close(); process.exit(0);};
  process.on('SIGINT', close); process.on('SIGTERM', close);
}
