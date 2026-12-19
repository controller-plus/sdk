import { validateInstruments, type GamepadInstruments } from '@controller-plus/sdk';
import type { ControllerHost } from '@controller-plus/sdk/node-host';
import type { RelayRoom } from '@controller-plus/sdk/relay-host';
declare const host: ControllerHost;
declare const room: RelayRoom;
const readouts: GamepadInstruments = { lcd: ['LAP 2/3', 'POS 1/8', 'TIME 01:23.45'], rpm: .8, attitude: { roll: -25, pitch: 8 } };
validateInstruments(readouts);
host.setView('p1', {kind:'gamepad', instruments:readouts});
room.view('p1', {kind:'gamepad', instruments:readouts});
const direct: boolean = host.instruments('p1', { lcd: null, shift: true });
const relay: boolean = room.instruments('p1', { attitude: null });
// @ts-expect-error Attitude requires both angles.
room.instruments('p1', { attitude: {roll:0} });
// @ts-expect-error Readout lines are strings.
host.instruments('p1', { lcd: [123] });
// @ts-expect-error Flags are booleans.
host.instruments('p1', { shift: 1 });
void direct; void relay;
