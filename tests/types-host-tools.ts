import { validSignal, validateFeedback, KIND, decodeInput, encodeInput, decodePing, encodePong, frameKind, seqNewer, type WireBytes } from '@controller-plus/sdk/host-tools';
import type { ControlState, ValidatedFeedback } from '@controller-plus/sdk';

const input: ControlState = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
const bytes: WireBytes = encodeInput(input, 1, { at: 25 });
const decoded: { seq: number; input: ControlState; at?: number } = decodeInput(bytes, { timing: true });
const stop: ValidatedFeedback = validateFeedback({ mode: 'stop', channel: 'vibration' });
const ping: { id: number; roundTripMs: number | null } = decodePing(bytes);
const pong: Uint8Array = encodePong(1);
const valid: boolean = validSignal({ bye: true });
const newer: boolean = seqNewer(0, 65535);
const kind: number = frameKind(bytes);
const inputKind: 1 = KIND.INPUT;
void [decoded, stop, ping, pong, valid, newer, kind, inputKind];
// @ts-expect-error unknown timing option
decodeInput(bytes, { timed: true });
// @ts-expect-error strings are not wire bytes
decodeInput('input');
