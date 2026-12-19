import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {PNG} from 'pngjs';import jsQR from 'jsqr';
import {ControllerHost} from '../adapters/node-host.mjs';import {parseJoinURL} from '../src/protocol.mjs';
test('the generated PNG QR decodes to the exact player invite, without host authority',async t=>{
 const server=http.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const host=new ControllerHost({server,origin:`http://127.0.0.1:${server.address().port}`});t.after(async()=>{await host.close();await new Promise(r=>server.close(r))});
 const png=PNG.sync.read(await host.qrPNG()),decoded=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);assert(decoded);assert.equal(decoded.data,host.credentials().joinURL);assert.equal(parseJoinURL(decoded.data).room,host.room);assert(!decoded.data.includes(host.credentials().hostToken));assert((await host.qrSVG()).startsWith('<svg'));
});
