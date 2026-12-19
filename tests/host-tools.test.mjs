import test from 'node:test';
import assert from 'node:assert/strict';
import { validSignal, validateFeedback, KIND, decodeInput, encodeInput, decodePing, encodePong, frameKind, seqNewer } from '@controller-plus/sdk/host-tools';

test('native host helpers resolve through the public package export', () => {
  const input = { axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] };
  const bytes = encodeInput(input, 65535, { at: 123 });
  assert.equal(frameKind(bytes), KIND.INPUT);
  assert.deepEqual(decodeInput(bytes, { timing: true }), { seq: 65535, input, at: 123 });
  assert.throws(() => decodeInput(bytes));
  assert.deepEqual(decodePing(Uint8Array.of(KIND.PING, 7, 0, 255, 255)), { id: 7, roundTripMs: null });
  assert.deepEqual(encodePong(7), Uint8Array.of(KIND.PONG, 7, 0));
  assert.equal(seqNewer(0, 65535), true);
  assert.equal(validSignal({ description: { type: 'offer', sdp: 'fixture' } }), true);
  assert.equal(validSignal(null), false);
  assert.deepEqual(validateFeedback({ mode: 'stop', channel: 'vibration' }), { mode: 'stop', channel: 'vibration' });
});
