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

// A game's own wheel, its charge ring and its menu on the phone.
import type { Cockpit, CockpitButton, GamepadView, PhoneMenu } from '@controller-plus/sdk';
const boost: CockpitButton = { button: 'face.south', label: 'BOOST', look: 'boost', needs: 0.1 };
const cockpit: Cockpit = { left: { button: 'face.west', label: 'DRIFT', look: 'tire' }, right: [boost, { button: 'shoulder.right', label: 'HORN' }] };
const phoneMenu: PhoneMenu = { title: 'PAUSED', rows: ['RESUME', { label: 'RESET CAR', value: '+2 SEC', help: 'Back on the track.' }], at: 1 };
const racing: GamepadView = { kind: 'gamepad', modes: ['wheel', 'gamepad'], cockpit, instruments: { charge: { 'face.south': 0.65 } } };
const paused: GamepadView = { ...racing, menu: phoneMenu };
void paused;
// @ts-expect-error a pedal has its own place
const pedal: CockpitButton = { button: 'trigger.right', label: 'GAS' }; void pedal;
// @ts-expect-error unknown look
const gold: CockpitButton = { button: 'face.south', label: 'GOLD', look: 'gold' }; void gold;

// The same on the views both hosts take, not only on the types above.
const twoSides = { kind: 'gamepad' as const, cockpit, menu: phoneMenu, instruments: { charge: { 'face.south': 1 } } };
host.setView('p1', twoSides); host.setDefaultView(twoSides); room.view('p1', twoSides);
host.setView('p1', { kind: 'gamepad', cockpit: null, menu: null }); room.view('p1', { kind: 'gamepad', cockpit: null, menu: null });
room.instruments('p1', { charge: { 'menu.select': 0.4 } }); host.instruments('p1', { charge: null });
// @ts-expect-error a pedal has its own place
room.view('p1', { kind: 'gamepad', cockpit: { right: { button: 'trigger.right', label: 'GAS' } } });
// @ts-expect-error a stick click is no big button
host.setView('p1', { kind: 'gamepad', cockpit: { right: { button: 'stick.left.press', label: 'TURBO' } } });
// @ts-expect-error a row is a word or an object
room.view('p1', { kind: 'gamepad', menu: { rows: [1, 2] } });
// @ts-expect-error rows are a list
host.setView('p1', { kind: 'gamepad', menu: { rows: 'RESUME' } });
// @ts-expect-error rows are a list
host.setDefaultView({ kind: 'gamepad', menu: { rows: 'RESUME' } });
// @ts-expect-error a level is a number
const words: GamepadView = { kind: 'gamepad', instruments: { charge: { 'face.south': 'full' } } }; void words;
// @ts-expect-error a pedal has no ring
const pedalRing: GamepadView = { kind: 'gamepad', instruments: { charge: { 'trigger.left': 0.5 } } }; void pedalRing;
