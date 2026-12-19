// Runs in Node (worker_threads) and in a browser, so it imports nothing from either.
// A small stand-in for the part of Construct's runtime that this plugin uses, taken from the shapes in
// Scirra's SDK samples (single-global plugin and DOM messaging plugin). It is NOT Construct. It loads the
// built add-on's real c3runtime/main.js as an ES module, in a main thread or in a worker, and drives
// the plugin's actions, conditions and expressions the way an event sheet does.
export async function createRuntime({ mainURL, sheetURL, properties, postToDOM }) {
  const g = globalThis;
  const handlers = new Map(), blocks = [], loads = [], vars = { log: [] };
  const C3 = g.C3 = { Plugins: {} };
  g.ISDKPluginBase = class {};
  g.ISDKObjectTypeBase = class {};
  let instance;
  g.ISDKInstanceBase = class {
    constructor(options) { this._domId = options?.domComponentId; this.runtime = { sdk: { addLoadPromise: (p) => loads.push(p) } }; instance = this; }
    _getInitProperties() { return properties; }
    _postToDOM(name, data) { postToDOM(this._domId, name, structuredClone(data)); }
    _addDOMMessageHandler(name, fn) { handlers.set(name, fn); }
    _trigger(cnd) {
      for (const block of blocks) {
        if (C3.Plugins.ControllerPlus_Phones.Cnds[block.name] !== cnd) continue;
        if (cnd.apply(this, block.params)) block.run();
      }
    }
    _release() {}
  };
  await import(mainURL);
  const P = C3.Plugins.ControllerPlus_Phones;
  new P(); // the plugin object
  const inst = new P.Instance();
  await Promise.all(loads);
  const api = {
    vars,
    on(name, params, run) { if (!P.Cnds[name]) throw new Error("No condition " + name); blocks.push({ name, params, run }); },
    act: (name, ...args) => P.Acts[name].apply(inst, args),
    exp: (name, ...args) => P.Exps[name].apply(inst, args),
    cnd: (name, ...args) => P.Cnds[name].apply(inst, args),
    tickers: [],
    tick(fn) { api.tickers.push(fn); },
  };
  if (sheetURL) (await import(sheetURL)).default(api);
  return {
    api, P,
    // Only JSON crosses the worker boundary.
    async call(kind, name, args = []) { const r = api[kind](name, ...args); return await r; },
    tick(dt) { for (const f of api.tickers) f(dt); },
    domMessage(name, data) { handlers.get(name)?.(data); },
    vars: () => structuredClone(vars),
    listNames: () => ({ Cnds: Object.keys(P.Cnds), Acts: Object.keys(P.Acts), Exps: Object.keys(P.Exps) }),
    hasPageHide: () => handlers.has("page-hide"),
  };
}
