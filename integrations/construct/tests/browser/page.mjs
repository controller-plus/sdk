// A real browser page standing in for Construct's page: the built add-on's runtime and DOM-side script load
// from the add-on folder, in the page (mode=main) or in a real Web Worker (mode=worker). It is not Construct.
import { createRuntime } from "../harness/runtime-core.mjs";

const query = new URLSearchParams(location.search);
const mode = query.get("mode");
const mainURL = new URL("/addon/c3runtime/main.js", location.href).href;
const sheetURL = new URL("/sheet/event-sheet.mjs", location.href).href;
const properties = ["construct-dots", "Construct dots", 4, ""];

let toRuntime = () => {};
// DOM side: the real domSide.js, with the real document.
globalThis.DOMHandler = class { constructor(iRuntime, id) { this.messages = new Map(); }
  AddRuntimeMessageHandlers(list) { for (const [n, f] of list) this.messages.set(n, f); }
  PostToRuntime(name, data) { toRuntime(name, data); } };
let handler;
globalThis.RuntimeInterface = { AddDOMHandlerClass: (C) => { handler = new C({}); } };
await new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = "/addon/c3runtime/domSide.js"; s.onload = resolve; s.onerror = reject; document.head.append(s); });
const domMessage = (name, data) => handler.messages.get(name)(data);

let api;
if (mode === "main") {
  const runtime = await createRuntime({ mainURL, sheetURL, properties, postToDOM: (id, name, data) => domMessage(name, data) });
  toRuntime = (name, data) => runtime.domMessage(name, data);
  api = { call: (kind, name, ...args) => runtime.call(kind, name, args), tick: async (dt) => runtime.tick(dt), vars: async () => runtime.vars(),
    names: async () => runtime.listNames(), hasPageHide: async () => runtime.hasPageHide(), context: async () => ({ hasWindow: typeof window !== "undefined", hasDocument: typeof document !== "undefined" }) };
} else {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
  const pending = new Map(); let n = 0;
  await new Promise((resolve, reject) => {
    worker.onerror = (e) => reject(new Error(e.message));
    worker.onmessage = ({ data }) => { if (data.ready) resolve(); else if (data.dom) domMessage(data.dom.name, data.dom.data); else pending.get(data.id)?.(data); };
    worker.postMessage({ init: { mainURL, sheetURL, properties } });
  });
  const rpc = (op, ...args) => new Promise((resolve, reject) => { const id = ++n; pending.set(id, (m) => { pending.delete(id); m.error ? reject(new Error(m.error)) : resolve(m.value); }); worker.postMessage({ id, op, args }); });
  toRuntime = (name, data) => worker.postMessage({ id: 0, op: "domMessage", args: [name, data] });
  api = { call: (kind, name, ...args) => rpc("call", kind, name, args), tick: (dt) => rpc("tick", dt), vars: () => rpc("vars"), names: () => rpc("names"),
    hasPageHide: () => rpc("hasPageHide"), context: () => rpc("context") };
}
globalThis.cp = { ...api,
  overlays: () => [...document.querySelectorAll('[data-controller-plus="qr"]')].map((e) => ({ img: e.querySelector("img")?.src.slice(0, 22), link: e.querySelector("a")?.href })),
  pagehide: () => globalThis.dispatchEvent(new Event("pagehide")) };
globalThis.cpReady = true;
