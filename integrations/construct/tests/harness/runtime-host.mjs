// Starts the runtime in "main" (same thread as the DOM side) or "worker" (a Node worker) mode.
import { Worker } from "node:worker_threads";
import path from "node:path";
import { writeFileSync, existsSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRuntime } from "./runtime-core.mjs";
import { createDOMSide } from "./dom-side.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function startRuntime({ mode, stage, sheet, properties = ["construct-dots", "Construct dots", 4, ""] }) {
  // Test scaffolding only: marks the unpacked add-on as ES modules for Node. Construct loads it from the .c3addon.
  if (!existsSync(path.join(stage, "package.json"))) writeFileSync(path.join(stage, "package.json"), '{"type":"module"}\n');
  const mainURL = pathToFileURL(path.join(stage, "c3runtime/main.js")).href, sheetURL = sheet ? pathToFileURL(sheet).href : undefined;
  let runtime, dom, worker, toRuntime = () => {};
  dom = createDOMSide({ stage, toRuntime: (name, data) => toRuntime(name, data) });
  const domMessages = [];
  const onDOM = ({ name, data }) => { domMessages.push({ name, data }); dom.message(name, data); };
  if (mode === "main") {
    runtime = await createRuntime({ mainURL, sheetURL, properties, postToDOM: (id, name, data) => onDOM({ id, name, data }) });
    toRuntime = (name, data) => runtime.domMessage(name, data);
    return { mode, dom, domMessages,
      call: (kind, name, ...args) => runtime.call(kind, name, args), tick: (dt) => runtime.tick(dt),
      vars: async () => runtime.vars(), names: async () => runtime.listNames(), hasPageHide: async () => runtime.hasPageHide(),
      async stop() {} };
  }
  worker = new Worker(path.join(here, "runtime-worker.mjs"), { workerData: { mainURL, sheetURL, properties } });
  const pending = new Map(); let n = 0;
  const ready = new Promise((resolve, reject) => { worker.once("error", reject); worker.on("message", (m) => {
    if (m.ready) resolve();
    else if (m.dom) onDOM(m.dom);
    else pending.get(m.id)?.(m); }); });
  const rpc = (op, ...args) => new Promise((resolve, reject) => {
    const id = ++n; pending.set(id, (m) => { pending.delete(id); m.error ? reject(new Error(m.error)) : resolve(m.value); });
    worker.postMessage({ id, op, args });
  });
  toRuntime = (name, data) => worker.postMessage({ id: 0, op: "domMessage", args: [name, data] });
  await ready;
  return { mode, dom, domMessages,
    call: (kind, name, ...args) => rpc("call", kind, name, args), tick: (dt) => rpc("tick", dt),
    vars: () => rpc("vars"), names: () => rpc("names"), hasPageHide: () => rpc("hasPageHide"),
    async stop() { await worker.terminate(); } };
}
