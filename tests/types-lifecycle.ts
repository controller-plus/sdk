// Player lifecycle, feedback results and the test driver, as a strict TypeScript game sees them.
import http from 'node:http';
import {ControllerHost} from '@controller-plus/sdk/node-host';
import {createRoom, trackPlayers, hasVolumeKeys} from '@controller-plus/sdk/relay-host';
import {withControllerTest,type ControllerTestDriver} from '@controller-plus/sdk/testing';

const host = new ControllerHost({server: http.createServer(), origin: 'http://127.0.0.1:47411'});
host.on('join', ({playerId, name, resumed, app}) => {
  const fresh: boolean = !resumed;
  const platform: string | undefined = app?.platform;
  const sent: boolean = host.rumble(playerId, {low: 0.4, high: 0.2, durationMs: 80, id: 'hello'});
  void [fresh, platform, sent, name];
});
host.on('join', (join) => { const both: boolean = hasVolumeKeys(join) && hasVolumeKeys(host.players.get(join.playerId)); void both; });
host.on('leave', ({playerId}) => void playerId);
host.on('removed', ({reason}) => { const r: 'removed' | 'expired' = reason; void r; });
host.on('invitation', ({joinURL}) => void joinURL.length);
host.on('feedback-result', ({status}) => { const s: 'played' | 'fallback' | 'unavailable' | 'rate_limited' = status; void s; });
const link: string = host.rotateInvitation();
const seats: number = host.state().room.players.filter((p) => p.connected).length;
const outputAccepted: boolean = host.output('p1', 'capability-request');
void [link, seats, outputAccepted, host.players.get('p1')?.socket];
// @ts-expect-error removed has no 'kicked' reason
host.on('removed', ({reason}) => reason === 'kicked');

async function relayGame() {
  const room = await createRoom({game: {id: 'g', name: 'G'}, peer: false, localControllers: false, requires: {controller: '1.4.0'}});
  trackPlayers(room, {
    create: () => ({score: 0}),
    joined(player) {
      const buttons: boolean = hasVolumeKeys(player);
      room.view(player.id, {kind: 'gamepad', volumeKeys: buttons ? {up: 'face.south', down: 'face.east'} : null});
    },
    changed(all) {
      const online: boolean = all.online;
      const score: number | undefined = all.get('p1')?.score;
      void [online, score];
      // @ts-expect-error Only the host updates the connection state.
      all.online = true;
    },
  });
  room.on('join', ({resumed, source}) => void [resumed, source]);
  room.on('removed', ({reason}) => void reason);
  room.on('route', ({route, roundTripMs}) => void [route, roundTripMs]);
  const sent: boolean = room.feedback('p1', 'game.win', {id: 'win-1'});
  const stateAccepted: boolean = room.state({score: 1});
  void [sent, stateAccepted];
}
void relayGame;

async function phoneTest(joinURL: string) {
  await withControllerTest({}, async (driver: ControllerTestDriver) => {
    const phone = await driver.openPhone(joinURL);
    const seat = await phone.ready();
    await phone.tap('face.south');
    void seat.playerId;
  });
}
void phoneTest;
