import { createRoom } from '../src/relay-host.js';
// Per-platform minimum app versions, which the runtime accepts (the 0.2.1 types rejected them).
export const room = createRoom({
  game: { id: 'g', name: 'G', requires: { controller: { ios: '1.4.0', android: '1.5.0' } } },
  requires: { controller: { ios: '1.4.0', android: '1.5.0' } },
});
