// The DOM side: loads the built add-on's real c3runtime/domSide.js as a classic script against a recording
// fake document. It always runs on the main thread, in worker mode and in main-thread mode alike.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import path from "node:path";

class Node_ {
  constructor(tag) { this.tag = tag; this.children = []; this.style = {}; this.attrs = {}; this.removed = false; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...c) { this.children.push(...c); }
  appendChild(c) { this.children.push(c); return c; }
  remove() { this.removed = true; }
}

export function createDOMSide({ stage, toRuntime }) {
  const body = new Node_("body"), listeners = new Map();
  const g = globalThis;
  const saved = { document: g.document, DOMHandler: g.DOMHandler, RuntimeInterface: g.RuntimeInterface, addEventListener: g.addEventListener };
  let handler;
  g.document = { body, createElement: (tag) => new Node_(tag) };
  g.addEventListener = (type, fn) => listeners.set(type, fn);
  g.DOMHandler = class { constructor(iRuntime, id) { this.id = id; this.messages = new Map(); }
    AddRuntimeMessageHandlers(list) { for (const [n, f] of list) this.messages.set(n, f); }
    PostToRuntime(name, data) { toRuntime(name, data); } };
  g.RuntimeInterface = { AddDOMHandlerClass: (C) => { handler = new C({}); } };
  vm.runInThisContext(readFileSync(path.join(stage, "c3runtime/domSide.js"), "utf8"), { filename: "domSide.js" });
  Object.assign(g, { DOMHandler: saved.DOMHandler, RuntimeInterface: saved.RuntimeInterface });
  return {
    body, handler,
    message(name, data) { handler.messages.get(name)(data); },
    firePageHide() { listeners.get("pagehide")(); },
    overlays: () => body.children.filter((n) => n.attrs["data-controller-plus"] === "qr" && !n.removed),
  };
}
