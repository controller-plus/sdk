// Test-owned host; credentials travel only over the parent process's anonymous pipe.
import http from 'node:http';
import { ControllerHost } from '../../../adapters/node-host.mjs';
const port = Number(process.env.CONTROLLER_PLUS_PYTHON_TEST_PORT || 49632);
if (!Number.isInteger(port) || port < 49600 || port > 49699) throw Error('Use a test port in 49600–49699.');
const server = http.createServer();
const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, maxPlayers: 4,
  ...(process.env.CONTROLLER_PLUS_TEST_FEATURES === 'none' ? { features: [] } : {}) });
let closing;
function close() { return closing ||= (async () => { await host.close(); server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); })(); }
process.once('SIGINT', close); process.once('SIGTERM', close);
process.stdin.resume(); process.stdin.once('end', close);
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
console.log(JSON.stringify(host.credentials()));
