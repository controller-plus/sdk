import test from 'node:test';
import { startGame } from './server.mjs';
import { engineGame } from '../local-common/session-test.mjs';

test('Godot: real add-on, two Session phones, QR texture, both sticks, feedback, resume and shutdown', { timeout: 60000 }, async () => {
  await engineGame('godot-local', () => startGame({ headless: true }), { qr: true });
});
