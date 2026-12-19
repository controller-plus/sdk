import { Session, type PlayerConnection, type Network, validateConnectionReport } from '@controller-plus/sdk';
import { ControllerHost } from '@controller-plus/sdk/node-host';
import { RelayRoom } from '@controller-plus/sdk/relay-host';
declare const host: ControllerHost;
declare const room: RelayRoom;
declare const phone: Session;
for (const api of [host, room]) {
  api.on('player-connection', ({ playerId, connection }) => {
    const id: string = playerId;
    const value: PlayerConnection = connection;
    const ping: number|null = connection.pingMs;
    const network: Network = connection.network;
    void [id, value, ping, network];
  });
  api.on('disconnect', ({ reservedUntil }) => { const deadline: number|null = reservedUntil; void deadline; });
  const connection: PlayerConnection|undefined = api.players.get('p1')?.connection;
  void connection;
}
const probing: boolean = phone.checkPath();
validateConnectionReport({ route: 'peer', network: 'wifi', pingMs: 12 });
void probing;
