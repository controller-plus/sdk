import test from 'node:test';
import { startGame } from './server.mjs';
import { engineGame } from '../local-common/session-test.mjs';

test('Native C: CMake, two Session phones, native decoding, both sticks, feedback, resume and shutdown', { timeout: 60000 }, async () => {
  await engineGame('native-c', startGame);
});
