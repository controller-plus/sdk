import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { rmSync, constants } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

let activeDriver = null;
const killedChildren = new WeakSet();

export class ChromeNotFoundError extends Error {
  constructor() {
    super("Chrome was not found. Set CHROME_PATH or pass chromePath to an installed Chrome executable.");
    this.name = "ChromeNotFoundError";
    this.code = "CHROME_NOT_FOUND";
  }
}

/** Locate an installed Chrome. No downloads and no third-party modules. */
export async function findChrome(chromePath) {
  const explicit = chromePath || process.env.CHROME_PATH || process.env.CONTROLLER_PLUS_CHROME;
  const candidates = explicit ? [explicit] : [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    path.join(process.env.LOCALAPPDATA || "C:/", "Google/Chrome/Application/chrome.exe"),
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) {
    try { await access(candidate, constants.X_OK); return candidate; } catch { /* Try the next installed path. */ }
  }
  return null;
}

export async function waitFor(check, { timeoutMs = 10000, intervalMs = 25, message = "Condition was not met" } = {}) {
  const deadline = Date.now() + timeoutMs;
  do {
    const value = await check();
    if (value) return value;
    await delay(intervalMs);
  } while (Date.now() < deadline);
  throw new Error(message);
}

class DevTools extends EventEmitter {
  constructor(child, timeoutMs) {
    super();
    this.child = child;
    this.timeoutMs = timeoutMs;
    this.nextId = 0;
    this.pending = new Map();
    this.buffer = "";
    this.closed = false;
    child.stdio[4].setEncoding("utf8");
    child.stdio[4].on("data", chunk => {
      this.buffer += chunk;
      let end;
      while ((end = this.buffer.indexOf("\0")) !== -1) {
        const packet = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 1);
        if (!packet) continue;
        let frame;
        try { frame = JSON.parse(packet); } catch { this.fail(new Error("Chrome sent invalid DevTools JSON")); return; }
        if (frame.id) {
          const pending = this.pending.get(frame.id);
          if (!pending) continue;
          this.pending.delete(frame.id);
          clearTimeout(pending.timer);
          if (frame.error) pending.reject(new Error(`${pending.method}: ${frame.error.message}`));
          else pending.resolve(frame.result);
        } else this.emit("event", frame);
      }
    });
    child.stdio[3].on("error", error => this.fail(error));
    child.stdio[4].on("error", error => this.fail(error));
    child.stdio[4].on("end", () => this.fail(new Error("Chrome DevTools pipe closed")));
    child.on("error", error => this.fail(error));
    child.on("exit", () => this.fail(new Error("Chrome exited")));
  }
  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error("Chrome DevTools connection is closed"));
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome timed out: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0", error => {
        if (error) this.fail(error);
      });
    });
  }
  fail(error) {
    this.closed = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear();
  }
}

function killChrome(child) {
  if (!child?.pid || killedChildren.has(child)) return;
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // Already gone. macOS answers EPERM for a group whose last process just ended, for example a Chrome that
    // did not start: the reason for that is the error to report, not this one.
    if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
  }
  killedChildren.add(child);
}

export class ControllerTestDriver {
  constructor(options) {
    this.options = options;
    this.phones = [];
    this.profilePath = null;
    this.child = null;
    this.cdp = null;
    this.closing = null;
    this.closed = false;
    this.onExit = () => this.cleanupSync();
    this.onException = () => this.cleanupSync();
    this.onInterrupt = () => { this.cleanupSync(); process.exit(130); };
    this.onTerminate = () => { this.cleanupSync(); process.exit(143); };
  }
  get processId() { return this.child?.pid ?? null; }
  cleanupSync() {
    killChrome(this.child);
    if (this.profilePath) rmSync(this.profilePath, { recursive: true, force: true, maxRetries: 3 });
  }
  async start() {
    const executable = await findChrome(this.options.chromePath);
    if (!executable) throw new ChromeNotFoundError();
    const root = this.options.tmpRoot || process.env.CONTROLLER_PLUS_TEST_TMP || path.join(tmpdir(), "controller-plus-testing");
    await mkdir(root, { recursive: true });
    this.profilePath = await mkdtemp(path.join(root, "chrome-"));
    process.on("exit", this.onExit);
    process.on("uncaughtExceptionMonitor", this.onException);
    process.on("SIGINT", this.onInterrupt);
    process.on("SIGTERM", this.onTerminate);
    const args = ["--headless=new", "--use-mock-keychain", "--password-store=basic", "--remote-debugging-pipe", `--user-data-dir=${this.profilePath}`,
      "--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio", "--disable-background-networking", "--disable-component-update", "--no-pings",
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
      ...(this.options.noSandbox ? ["--no-sandbox"] : []), "about:blank"];
    this.child = spawn(executable, args, { detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
    this.stderr = "";
    this.child.stderr.on("data", chunk => { this.stderr = (this.stderr + chunk).slice(-4000); });
    this.cdp = new DevTools(this.child, this.options.timeoutMs ?? 10000);
    await this.cdp.send("Browser.getVersion");
    return this;
  }
  async openPhone(joinURL, options = {}) {
    if (this.closed || this.closing) throw new Error("Controller test driver is closed");
    const url = new URL(joinURL);
    if (!["http:", "https:"].includes(url.protocol)) throw new TypeError("Use an HTTP(S) browser join URL");
    url.searchParams.set("test", "");
    const { browserContextId } = await this.cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    let phone;
    try {
      const { targetId } = await this.cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await this.cdp.send("Target.attachToTarget", { targetId, flatten: true });
      phone = new TestPhone(this, { ...options, browserContextId, targetId, sessionId, joinURL: url.href });
      this.phones.push(phone);
      await phone.initialize();
      return phone;
    } catch (error) {
      if (phone) await phone.close().catch(() => {});
      else await this.cdp.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      throw error;
    }
  }
  /** The game's own page (a browser game, a lobby or a host screen) in the same Chrome, at a
   * desktop size. It is not a phone: no touch emulation and no ?test. */
  async openPage(pageURL, { width = 1280, height = 720 } = {}) {
    if (this.closed || this.closing) throw new Error("Controller test driver is closed");
    const url = new URL(pageURL);
    // A browser game can also be opened straight from disk (file:), as the web-game guide starts.
    if (!["http:", "https:", "file:"].includes(url.protocol)) throw new TypeError("Use an HTTP(S) or file: page URL");
    const { browserContextId } = await this.cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    let page;
    try {
      const { targetId } = await this.cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await this.cdp.send("Target.attachToTarget", { targetId, flatten: true });
      page = new TestPage(this, { browserContextId, targetId, sessionId, joinURL: url.href });
      this.phones.push(page);
      await page.send("Page.enable");
      await page.send("Runtime.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await page.navigate();
      return page;
    } catch (error) {
      if (page) await page.close().catch(() => {});
      else await this.cdp.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      throw error;
    }
  }
  async openPhones(joinURL, count, options = {}) {
    if (!Number.isInteger(count) || count < 1 || count > 16) throw new RangeError("Phone count must be between 1 and 16");
    const phones = [];
    try {
      for (let i = 0; i < count; i++) phones.push(await this.openPhone(joinURL, options));
      return phones;
    } catch (error) { await Promise.allSettled(phones.map(phone => phone.close())); throw error; }
  }
  close() {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = (async () => {
      try {
        // Kill the process group before deleting the profile; Chrome must not recreate files.
        if (this.child?.pid && this.child.exitCode === null && this.child.signalCode === null) {
          const exited = new Promise(resolve => this.child.once("exit", resolve));
          killChrome(this.child);
          await exited;
        } else killChrome(this.child);
        this.cdp?.fail(new Error("Controller test driver closed"));
        // Detached Chrome helpers can inherit stderr after the browser exits.
        // Close our pipes explicitly so they cannot keep the test runner alive.
        for (const stream of this.child?.stdio || []) stream?.destroy?.();
        for (const phone of this.phones) phone.detach();
        if (this.profilePath) await rm(this.profilePath, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } finally {
        process.off("exit", this.onExit);
        process.off("uncaughtExceptionMonitor", this.onException);
        process.off("SIGINT", this.onInterrupt);
        process.off("SIGTERM", this.onTerminate);
        if (activeDriver === this) activeDriver = null;
      }
    })();
    return this.closing;
  }
  async [Symbol.asyncDispose]() { await this.close(); }
}

export async function launchControllerTest(options = {}) {
  if (process.platform === "win32") throw new Error("The test driver currently supports macOS and Linux (POSIX process cleanup)");
  if (activeDriver) throw new Error("Close the existing controller test driver before launching another Chrome");
  const driver = new ControllerTestDriver(options);
  activeDriver = driver;
  try { return await driver.start(); }
  catch (error) { await driver.close(); throw error; }
}

/** Always closes Chrome, including when an assertion or a phone operation throws. */
export async function withControllerTest(options, run) {
  const driver = await launchControllerTest(options);
  try { return await run(driver); } finally { await driver.close(); }
}

export class TestPhone {
  constructor(driver, options) {
    this.driver = driver;
    this.options = options;
    this.contextId = options.browserContextId;
    this.sessionId = options.sessionId;
    this.joinURL = options.joinURL;
    this.closed = false;
    this.touches = new Map();
    this.nextTouchId = 0;
    this.runtimeErrors = [];
    this.acceptedFeatures = [];
    this.motionState = null;
    this.viewReceipts = [];
    this.patchReceipts = [];
    this.onEvent = frame => {
      if (frame.sessionId === this.sessionId && frame.method === "Runtime.exceptionThrown") this.runtimeErrors.push(frame.params.exceptionDetails.text + ": " + (frame.params.exceptionDetails.exception?.description || ""));
      if (frame.sessionId !== this.sessionId || !["Network.webSocketFrameSent", "Network.webSocketFrameReceived"].includes(frame.method)) return;
      const packet = frame.params.response;
      if (packet?.opcode !== 1) return;
      try {
        const f = JSON.parse(packet.payloadData), sent = frame.method === "Network.webSocketFrameSent";
        if (!sent && f.type === "welcome") { this.acceptedFeatures = f.features || []; this.motionState = null; }
        if (sent && f.type === "status" && f.motion) this.motionState = structuredClone(f.motion);
        if (sent && f.type === "view-result") {
          this.viewReceipts.push({ id: f.id, status: f.status });
          if (this.viewReceipts.length > 256) this.viewReceipts.shift();
        }
        if (!sent && f.type === "surface-patch") {
          this.patchReceipts.push(f.patch);
          if (this.patchReceipts.length > 256) this.patchReceipts.shift();
        }
      } catch { /* Observe only JSON protocol messages. */ }
    };
    driver.cdp.on("event", this.onEvent);
  }
  send(method, params) {
    if (this.closed) throw new Error("Test phone is closed");
    return this.driver.cdp.send(method, params, this.sessionId);
  }
  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression: `(async () => { try { return { ok: true, value: await (${expression}) }; } catch (error) { return { ok: false, message: error.message || String(error) }; } })()`,
      awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    const envelope = result.result.value;
    if (!envelope.ok) throw new Error(envelope.message);
    return envelope.value;
  }
  async initialize() {
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 10 });
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (this.options.name !== undefined && typeof this.options.name !== "string") throw new TypeError("Phone name must be a string");
    {
      const prefs = { ...(this.options.mode ? { "controller-mode": this.options.mode } : {}), ...(this.options.turn === -90 ? { "controller-plus-turn": "-90" } : {}),
        ...(!this.options.askName ? { "tap-player-name": this.options.name ?? "Player" } : {}) };
      await this.send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [key, value] of Object.entries(${JSON.stringify(prefs)})) if (localStorage.getItem(key) === null) localStorage.setItem(key, value);` });
    }
    await this.rotate(this.options.orientation || "portrait");
    await this.navigate();
  }
  async navigate() {
    await this.send("Page.setLifecycleEventsEnabled", { enabled: true });
    const loads = [];
    // A page can send itself on with a script before it finishes loading (controller.plus/ forwards
    // a room's join link to /join): the tab then ends on a new document, whose load is the one to wait for.
    let landed = null;
    const onEvent = frame => {
      if (frame.sessionId !== this.sessionId) return;
      if (frame.method === "Page.lifecycleEvent" && frame.params.name === "load") loads.push(frame.params);
      if (frame.method === "Page.frameNavigated" && !frame.params.frame.parentId) landed = frame.params.frame.loaderId;
    };
    // Subscribe before navigating: even a cached page can finish before navigate replies.
    this.driver.cdp.on("event", onEvent);
    try {
      const result = await this.send("Page.navigate", { url: this.joinURL });
      if (result.errorText) throw new Error(result.errorText);
      if (result.isDownload) throw new Error("Navigation downloaded a file instead of opening a page");
      if (result.loaderId) await waitFor(() => loads.some(load => load.frameId === result.frameId && load.loaderId === (landed ?? result.loaderId)),
        { timeoutMs: this.driver.options.timeoutMs, message: "The page did not load" });
    } finally { this.driver.cdp.off("event", onEvent); }
  }
  async ready() {
    await waitFor(async () => {
      try { return await this.evaluate("typeof window.controllerPlusTest === 'object'"); }
      catch (error) { if (/context.*destroyed|Cannot find context/i.test(error.message)) return false; throw error; }
    }, { timeoutMs: this.driver.options.timeoutMs, message: "Controller test API did not load" });
    const version = await this.evaluate("window.controllerPlusTest.version");
    if (version !== 1) throw new Error(`Unsupported controller page test API version: ${version}`);
    const result = await this.evaluate(`window.controllerPlusTest.ready({timeoutMs:${this.driver.options.timeoutMs ?? 10000}})`);
    // Let layout and ResizeObserver finish before the first real touch.
    await this.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    return result;
  }
  async controls() { return this.evaluate("window.controllerPlusTest.controls()"); }
  async snapshot() { return this.evaluate("window.controllerPlusTest.snapshot()"); }
  async feedback() { return this.evaluate("window.controllerPlusTest.feedback()"); }
  /** Actual WebSocket observations, including reports sent by the page's Session. */
  async features() { return [...this.acceptedFeatures]; }
  async motion() { return this.motionState ? { ...this.motionState } : null; }
  async viewResults() { return structuredClone(this.viewReceipts); }
  async surfacePatches() { return structuredClone(this.patchReceipts); }
  async now() { return this.evaluate("performance.now()"); }
  async disconnect() { await this.evaluate("window.controllerPlusTest.disconnect()"); }
  async reconnect() {
    await this.evaluate("window.controllerPlusTest.reconnect()");
    return this.ready();
  }
  async setSetting(id, value) {
    await this.evaluate(`window.controllerPlusTest.setSetting(${JSON.stringify(id)}, ${JSON.stringify(value)})`);
    // A setting change is reported to the game, which may answer with a new view; a layout
    // refresh cancels touches already in progress, as on a real phone. Let it land first.
    await this.viewsSettled();
  }
  /** Resolve once the phone's current view has not changed for quietMs, whatever the transport
   * (or after timeoutMs, for games whose views keep changing). */
  async viewsSettled({ quietMs = 250, timeoutMs = 2000 } = {}) {
    const deadline = Date.now() + timeoutMs, read = async () => JSON.stringify((await this.snapshot()).view ?? null);
    let last = await read(), since = Date.now();
    while (Date.now() < deadline) {
      await delay(25);
      const next = await read();
      if (next !== last) { last = next; since = Date.now(); }
      else if (Date.now() - since >= quietMs) return;
    }
  }
  async orientation(sample) {
    await this.evaluate(`window.controllerPlusTest.orientation(${JSON.stringify(sample)})`);
  }
  async deviceMotion(sample) { await this.evaluate(`window.controllerPlusTest.motion(${JSON.stringify(sample)})`); }
  async diagnostics() { return this.evaluate("window.controllerPlusTest.diagnostics()"); }
  errors() { return [...this.runtimeErrors]; }
  async control(id) {
    const controls = await this.controls();
    const found = controls.filter(c => c.id === id);
    if (found.length !== 1) throw new Error(`Expected one touch control '${id}', found ${found.length}`);
    if (found[0].disabled) throw new Error(`Touch control '${id}' is disabled`);
    return found[0];
  }
  /** The control once its geometry holds still for two frames (a turn, rotation or mode change has
   * finished animating), so a touch lands where the control is, not where it was. */
  async settledControl(id, { timeoutMs = 2000 } = {}) {
    const deadline = Date.now() + timeoutMs, shape = c => JSON.stringify([c.rect, c.center, c.arc, c.drag, c.track]);
    let last = await this.control(id);
    for (;;) {
      await this.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
      const next = await this.control(id);
      if (shape(next) === shape(last) || Date.now() > deadline) return next;
      last = next;
    }
  }
  async touch(type, touches = [...this.touches.values()], { at } = {}) {
    if (at !== undefined && (!Number.isFinite(at) || at < 0)) throw new RangeError("Touch time must be nonnegative milliseconds");
    const timestamp = at === undefined ? undefined : ((await this.evaluate("performance.timeOrigin")) + at) / 1000;
    await this.send("Input.dispatchTouchEvent", { type, ...(timestamp === undefined ? {} : { timestamp }), touchPoints: touches.map(t => ({ x: t.point[0], y: t.point[1], id: t.id, radiusX: 1, radiusY: 1, force: 1 })) });
    // Complete the pointer boundary in the renderer before moving a new drag
    // or reading geometry after release. The protocol reply can precede that frame.
    if (type === "touchStart" || type === "touchEnd")
      await this.evaluate("new Promise(resolve => requestAnimationFrame(() => resolve(true)))");
  }
  async press(id, { at } = {}) {
    if (this.touches.has(id)) throw new Error(`Touch control '${id}' is already pressed`);
    const control = await this.settledControl(id);
    const point = control.arc ? control.arc.center.map((v, i) => v + control.arc.start[i]) : control.center;
    if (control.gesture === "hold" && control.target) {
      // Tap then hold is the physical gesture for L3 and R3.
      const tap = {id: ++this.nextTouchId, point};
      await this.touch("touchStart", [...this.touches.values(),tap]);
      await this.touch("touchEnd", [tap]);
    }
    this.touches.set(id, { id: ++this.nextTouchId, point, control });
    try { await this.touch("touchStart", [...this.touches.values()], { at }); }
    catch (error) { this.touches.delete(id); throw error; }
  }
  /** Dispatch a real touch whose event.timeStamp is in this phone's performance.now() clock. */
  async pressAt(id, at) { await this.press(id, { at }); }
  async release(id) {
    if (!this.touches.size) return;
    if (id === undefined) {
      await this.touch("touchEnd", []);
      this.touches.clear();
    } else {
      const held = this.touches.get(id);
      if (!held) return;
      // Chrome ends the listed contacts, not their complement. An empty list ends all.
      await this.touch("touchEnd", [held]);
      this.touches.delete(id);
    }
  }
  async hold(id, ms) {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("Hold duration must be a nonnegative number");
    await this.press(id);
    try { await delay(ms); } finally { await this.release(id); }
  }
  async tap(id) { await this.hold(id, 50); }
  async slide(id, value) {
    if (!Number.isFinite(value)) throw new RangeError("Slide value must be finite");
    const { track } = await this.settledControl(id);
    if (!track) throw new Error(`Touch control '${id}' has no value track`);
    // Older clients have a nonzero minimum until the pedal is released.
    if (value === 0 && track.min > 0) return this.release(id);
    if (value < track.min || value > track.max) throw new RangeError(`Slide value must be between ${track.min} and ${track.max}${track.min > 0 ? ", or zero to release" : ""}`);
    if (!this.touches.has(id)) await this.press(id);
    const held = this.touches.get(id), previous = held.point;
    const fraction = (value - track.min) / (track.max - track.min);
    held.point = track.start.map((v, i) => v + (track.end[i] - v) * fraction);
    try { await this.touch("touchMove"); }
    catch (error) { held.point = previous; throw error; }
  }
  async stick(x, y, id) {
    if (![x, y].every(v => Number.isFinite(v) && Math.abs(v) <= 1)) throw new RangeError("Stick coordinates must be between -1 and 1");
    if (!id) id = (await this.controls()).find(c => c.id === "stick.left")?.id || "wheel";
    const control = await this.settledControl(id);
    if (!control.drag && !control.arc) throw new Error(`Touch control '${id}' is not a stick or wheel`);
    if (control.arc && y !== 0) throw new RangeError("Wheel steering uses x; y must be zero");
    if (!this.touches.has(id)) await this.press(id);
    const held = this.touches.get(id), from = [...held.point];
    const target = control.drag
      ? control.center.map((v, i) => v + x * control.drag.x[i] + y * control.drag.y[i])
      : control.arc.center.map((v, i) => v + Math.cos(x * Math.PI / 4) * control.arc.start[i] + Math.sin(x * Math.PI / 4) * control.arc.right[i]);
    for (let step = 1; step <= 4; step++) {
      held.point = from.map((v, i) => v + (target[i] - v) * step / 4);
      await this.touch("touchMove");
      await delay(16);
    }
  }
  async rotate(orientation) {
    if (!["portrait", "landscape"].includes(orientation)) throw new TypeError("Orientation must be portrait or landscape");
    if (this.touches.size) await this.release();
    const width = this.options.width ?? 390, height = this.options.height ?? 844;
    const short = Math.min(width, height), long = Math.max(width, height);
    if (!(short > 0 && Number.isFinite(short) && Number.isFinite(long))) throw new RangeError("Phone size must be positive");
    await this.send("Emulation.setDeviceMetricsOverride", { width: orientation === "portrait" ? short : long, height: orientation === "portrait" ? long : short,
      deviceScaleFactor: this.options.deviceScaleFactor ?? 1, mobile: true,
      screenOrientation: { type: orientation === "portrait" ? "portraitPrimary" : "landscapePrimary", angle: orientation === "portrait" ? 0 : 90 } });
    // A navigation has no controller yet; after load, wait for its rotation/resize handlers.
    await this.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  }
  async reload() {
    if (this.touches.size) await this.release();
    // A real reload, as a phone's browser does to a background tab: the page keeps its
    // invitation and resume ticket in this tab's sessionStorage and takes the same seat again.
    const before = await this.evaluate("performance.timeOrigin");
    await this.send("Page.reload", { ignoreCache: false });
    await waitFor(async () => {
      try { return (await this.evaluate("performance.timeOrigin")) !== before; }
      catch (error) { if (/context.*destroyed|Cannot find context/i.test(error.message)) return false; throw error; }
    }, { timeoutMs: this.driver.options.timeoutMs, message: "The page did not reload" });
    return this.ready();
  }
  async screenshot(filename) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    await writeFile(filename, Buffer.from(data, "base64"));
  }
  detach() {
    this.closed = true;
    this.driver.cdp.off("event", this.onEvent);
    this.touches.clear();
  }
  async close() {
    if (this.closed) return;
    try { await this.driver.cdp.send("Target.disposeBrowserContext", { browserContextId: this.contextId }); }
    finally { this.detach(); }
  }
  async [Symbol.asyncDispose]() { await this.close(); }
}

/** A game page in the driver's Chrome: evaluate, wait for a condition, screenshot, close. */
class TestPage extends TestPhone {
  /** Waits until the expression (evaluated in the page) is truthy, and returns its value. */
  async waitFor(expression, { timeoutMs = this.driver.options.timeoutMs ?? 10000, message = "The page condition was not met" } = {}) {
    let value;
    await waitFor(async () => (value = await this.evaluate(expression)), { timeoutMs, message });
    return value;
  }
}
