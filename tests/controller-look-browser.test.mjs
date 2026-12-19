import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { STATUS_CODES } from '../web/status.mjs';

const chrome = await findChrome();
const captureDir = process.env.CONTROLLER_PLUS_LOOK_CAPTURE_DIR;
const settle = phone => phone.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const remote = id => ({ id, kind: 'remote', stick: false, buttons: [{ id: 'face.south', label: 'Swing' }, { id: 'face.east', label: 'Lob' }] });
async function fixture(t, run, supportEmail = 'help@example.test') {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/events') return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res, supportEmail ? { supportEmail } : {})) res.writeHead(404).end();
  });
  await new Promise(r => server.listen(49630, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: 'http://127.0.0.1:49630' });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  host.setDefaultView(remote('start'));
  if (captureDir) await mkdir(captureDir, { recursive: true });
  await withControllerTest({ chromePath: chrome }, driver => run(driver, host));
}
async function tap(phone, selector) {
  const p = await phone.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 991, x: p[0], y: p[1] }] });
  await phone.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(phone);
}
async function shot(phone, name) {
  if (captureDir) await phone.screenshot(path.join(captureDir, name + '.png'));
}
const panelGeometry = `(()=>{
  const panel=document.querySelector('.panel-shell'),r=panel.getBoundingClientRect();
  const nodes=[...document.querySelectorAll('.panel-display,.panel-scroll-keys button,.panel-actions>*')].filter(e=>e.getClientRects().length);
  return {viewport:[innerWidth,innerHeight],shell:r.toJSON(),scroll:[scrollX,scrollY],nodes:nodes.map(e=>({id:e.id||e.className,r:e.getBoundingClientRect().toJSON(),sw:e.scrollWidth,cw:e.clientWidth,sh:e.scrollHeight,ch:e.clientHeight,button:e.matches('button,a')}))};
})()`;
function panelFits(g, name) {
  assert.deepEqual(g.scroll, [0, 0], name + ': page stays still');
  assert.ok(g.shell.left >= 0 && g.shell.top >= 0 && g.shell.right <= g.viewport[0] + 1 && g.shell.bottom <= g.viewport[1] + 1, name + ': bounded shell fits');
  for (const { id, r, sw, cw, sh, ch, button } of g.nodes) {
    assert.ok(r.left >= g.shell.left + 6 && r.right <= g.shell.right - 6 && r.top >= g.shell.top + 6 && r.bottom <= g.shell.bottom - 6, name + ': ' + id + ' stays inside the shell');
    if (button) {
      assert.ok(r.width >= 44 && r.height >= 44, name + ': ' + id + ' is a 44px target');
      assert.ok(sw <= cw + 1 && sh <= ch + 1, name + ': ' + id + ' label fits');
    }
  }
  for (let i = 0; i < g.nodes.length; i++) for (const b of g.nodes.slice(i + 1)) {
    const a = g.nodes[i].r, r = b.r;
    assert.ok(!(a.left < r.right - 1 && a.right > r.left + 1 && a.top < r.bottom - 1 && a.bottom > r.top + 1), name + ': panel parts do not overlap');
  }
}

test('LCD panels adapt, scroll with real keys, preserve reports and save only the controller', { skip: !chrome && 'Chrome unavailable', timeout: 90000 }, async t => {
  await fixture(t, async (driver, host) => {
    const measurements = [];
    for (const [width, height] of [[320,568], [375,667], [390,844], [430,932], [768,1024]]) for (const orientation of ['portrait', 'landscape']) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation, name: 'Ada' });
      const seat = await phone.ready(), prefix = `${width}x${height}-${orientation}`;
      await phone.press('face.south');
      await phone.evaluate("document.getElementById('open-details').click()");
      await waitFor(() => host.players.get(seat.playerId).input.buttons.every(v => v === 0));
      await phone.release(); await settle(phone);
      assert.match(await phone.evaluate("document.getElementById('connection-details').textContent"), /Join link.*Ping/, 'pairing method, transport and measured ping remain on the details LCD');
      for (const [mode, button] of [['details', null], ['help', '#panel-help'], ['settings', null], ['report', '#report-problem']]) {
        if (mode === 'settings') await phone.evaluate("document.getElementById('settings-guide').click()");
        else if (button) await tap(phone, button);
        const g = await phone.evaluate(panelGeometry); panelFits(g, prefix + '/' + mode); measurements.push({ prefix, mode, ...g });
        await shot(phone, prefix + '-' + mode);
        const scrolls = await phone.evaluate("(()=>{const e=document.getElementById('panel-viewport');return e.scrollHeight>e.clientHeight+2})()");
        if (scrolls) {
          await tap(phone, '#details-down');
          assert.ok(await phone.evaluate("document.getElementById('panel-viewport').scrollTop>0"), mode + ': physical down scrolls the glass');
          await tap(phone, '#details-up');
          assert.equal(await phone.evaluate("document.getElementById('panel-viewport').scrollTop"), 0, mode + ': physical up returns to the first line');
        }
      }
      assert.equal(await phone.evaluate("document.getElementById('desktop-downloads').getAttribute('href')"), 'https://controller.plus/downloads');
      await phone.evaluate(`(()=>{const e=document.getElementById('report-preview');e.value='My edited report.\\nKeep this line.';e.dispatchEvent(new Event('input'));Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedReport=text}}});return true;})()`);
      await tap(phone, '#copy-report');
      assert.equal(await phone.evaluate('window.copiedReport'), 'My edited report.\nKeep this line.');
      const mail = await phone.evaluate("(()=>{const e=document.getElementById('send-report');let prevented=false;e.onclick({preventDefault:()=>prevented=true});return {prevented,href:e.getAttribute('href')};})()");
      assert.deepEqual(mail, { prevented: true, href: '#' }, 'headless tests never open a mail app');
      await phone.evaluate("(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied')}}});document.getElementById('copy-report').click();return true;})()");
      await waitFor(() => phone.evaluate("document.getElementById('copy-note').textContent.startsWith('Select and copy')"));
      assert.equal(await phone.evaluate("document.getElementById('report-preview').selectionEnd"), 'My edited report.\nKeep this line.'.length);
      if ([390, 768].includes(width) && orientation === 'portrait') {
        const picture = await phone.evaluate(`(async()=>{const {controllerPicture}=await import('/sdk/web/controller-picture.mjs');const blob=await controllerPicture();const image=await createImageBitmap(blob),c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const shell=[...ctx.getImageData(30,200,1,1).data],r=document.querySelector('.remote-lcd').getBoundingClientRect(),body=document.getElementById('remote').getBoundingClientRect(),bezel=[...ctx.getImageData(Math.floor((r.x-body.x+r.width/2)*2),Math.floor((r.y-body.y+3)*2),1,1).data];return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve({data:r.result,shell,bezel});r.onerror=reject;r.readAsDataURL(blob)});})()`);
        assert.ok(picture.data.startsWith('data:image/png;base64,'));
        assert.ok(picture.shell[0]>140 && picture.shell[1]>140 && picture.shell[2]>130, 'the actual gray SVG shell is included in the picture');
        assert.ok(picture.bezel.slice(0,3).every(v=>v>=55&&v<=95), 'the main LCD bezel stays at its actual position in the exported picture');
        const png = Buffer.from(picture.data.split(',')[1], 'base64');
        const pictureWidth = Math.min(520, width - 40) * 2, pictureHeight = (height - 24) * 2;
        assert.equal(png.readUInt32BE(16), pictureWidth, 'picture is cropped to the controller, at 2x');
        assert.equal(png.readUInt32BE(20), pictureHeight, 'picture excludes the report and page chrome');
        const downloads = await mkdtemp(path.join(process.env.CONTROLLER_PLUS_TEST_TMP || driver.profilePath, 'pictures-'));
        await driver.cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId: phone.contextId, downloadPath: downloads });
        await tap(phone, '#save-picture');
        // Chrome can create the final filename before it finishes writing the download.
        // Wait for the PNG's IEND chunk, rather than treating an empty file as complete.
        const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
        const saved = await waitFor(async () => { try {
          const data = await readFile(path.join(downloads, 'controller-picture.png'));
          return data.length >= 24 && data.subarray(-12).equals(pngEnd) ? data : false;
        } catch { return false; } });
        assert.equal(saved.readUInt32BE(16), pictureWidth, 'the real Save picture key downloads the PNG');
        if (captureDir) await writeFile(path.join(captureDir, width === 390 ? 'controller-only-picture.png' : 'controller-only-picture-tablet.png'), saved);
        await phone.evaluate("(()=>{window.originalImageDecode=Image.prototype.decode;Image.prototype.decode=()=>Promise.reject(new Error('unsupported'));return true;})()");
        await tap(phone, '#save-picture');
        await waitFor(() => phone.evaluate("document.getElementById('copy-note').textContent.includes('Take a screenshot')"));
        await phone.evaluate('Image.prototype.decode=window.originalImageDecode');
      }
      await phone.evaluate("document.getElementById('close-details').click()"); await settle(phone);
      await phone.tap('face.south');
      assert.deepEqual(phone.errors(), []); await phone.close(); host.remove(seat.playerId);
    }
    if (captureDir) await writeFile(path.join(captureDir, 'panels-geometry.json'), JSON.stringify(measurements, null, 2));
  });
});

test('all notice codes stay on scrollable LCD glass in both orientations', { skip: !chrome && 'Chrome unavailable', timeout: 120000 }, async t => {
  await fixture(t, async (driver, host) => {
    const manifest = [];
    for (const [width, height] of [[375,667], [390,844], [430,932], [768,1024]]) for (const orientation of ['portrait', 'landscape']) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation, name: 'Ada' }), seat = await phone.ready();
      for (const [code, [what, action]] of Object.entries(STATUS_CODES)) {
        const full = what + ' ' + action, text = full.length <= 160 ? full : what;
        const id = `${width}x${height}-${orientation}-notice-${code}`;
        host.setView(seat.playerId, { ...remote(id), notice: { code, text, level: 'warning' } });
        await waitFor(async () => (await phone.snapshot()).view?.id === id); await settle(phone);
        assert.equal(await phone.evaluate("document.getElementById('status-code').textContent"), code);
        assert.equal(await phone.evaluate("document.getElementById('status-text').textContent"), text);
        assert.ok(await phone.evaluate("(()=>{const e=document.getElementById('status-viewport');return e.scrollWidth<=e.clientWidth+1})()"));
        if (await phone.evaluate("!document.getElementById('status-down').disabled")) {
          await tap(phone, '#status-down');
          assert.ok(await phone.evaluate("document.getElementById('status-viewport').scrollTop>0"));
          await tap(phone, '#status-up');
        }
        await shot(phone, id); manifest.push({ id, code, text, width, height, orientation, source: 'Host-supplied notice through ControllerHost' });
      }
      assert.deepEqual(phone.errors(), []); await phone.close(); host.remove(seat.playerId);
    }
    if (captureDir) await writeFile(path.join(captureDir, 'notice-manifest.json'), JSON.stringify(manifest, null, 2));
  });
});

test('help and details remain available without a support address', { skip: !chrome && 'Chrome unavailable' }, async t => {
  await fixture(t, async (driver, host) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: 'Ada' }); await phone.ready();
    await phone.evaluate("document.getElementById('contact-help').click()"); await settle(phone);
    assert.ok(await phone.evaluate("document.getElementById('help-screen').textContent.includes('has not supplied a support address')"));
    for (const id of ['report-problem', 'send-report', 'copy-report']) assert.ok(await phone.evaluate(`document.getElementById('${id}').hidden`));
    assert.equal(await phone.evaluate("document.getElementById('desktop-downloads').hidden"), false);
    await tap(phone, '#panel-details');
    assert.equal(await phone.evaluate("document.getElementById('details-log').hidden"), false);
    assert.deepEqual(phone.errors(), []);
  }, null);
});

test('Remote and LCD panels clear asymmetric safe areas', { skip: !chrome && 'Chrome unavailable' }, async t => {
  await fixture(t, async (driver, host) => {
    for (const [orientation, insets] of [['portrait', { top: 47, bottom: 34, left: 0, right: 0 }], ['landscape', { top: 0, bottom: 21, left: 47, right: 0 }]]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width: 375, height: 667, orientation, name: 'Ada' }); await phone.ready();
      await phone.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await phone.setSetting('stick', 'on'); await phone.setSetting('hand', 'left'); await settle(phone);
      const fits = await phone.evaluate(`(()=>{const r=document.getElementById('remote').getBoundingClientRect();return {r:r.toJSON(),width:innerWidth,height:innerHeight,controls:[...document.querySelectorAll('#remote [data-remote-control],#status-card button')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().toJSON())}})()`);
      assert.ok(fits.r.left >= insets.left && fits.r.right <= fits.width - insets.right && fits.r.top >= insets.top && fits.r.bottom <= fits.height - insets.bottom, orientation + ': the shell clears every inset');
      for (const r of fits.controls) assert.ok(r.left >= insets.left && r.right <= fits.width - insets.right && r.top >= insets.top && r.bottom <= fits.height - insets.bottom, orientation + ': keys clear every inset');
      await shot(phone, 'safe-area-' + orientation);
      await phone.evaluate("document.getElementById('contact-help').click()"); await settle(phone);
      const g = await phone.evaluate(panelGeometry); panelFits(g, 'safe-area-' + orientation);
      assert.ok(g.shell.left >= insets.left && g.shell.right <= g.viewport[0] - insets.right && g.shell.top >= insets.top && g.shell.bottom <= g.viewport[1] - insets.bottom);
      await shot(phone, 'safe-area-' + orientation + '-help');
      assert.deepEqual(phone.errors(), []); await phone.close();
    }
  });
});
