// Worker entry: the runtime side, with no window, document or localStorage.
import { parentPort, workerData } from "node:worker_threads";
import { createRuntime } from "./runtime-core.mjs";

for (const name of ["window", "document", "localStorage", "navigator", "HTMLElement"]) {
  if (name in globalThis && name !== "navigator") throw new Error(`worker leaks ${name}`);
}
const runtime = await createRuntime({ mainURL: workerData.mainURL, sheetURL: workerData.sheetURL, properties: workerData.properties, postToDOM: (id, name, data) => parentPort.postMessage({ dom: { id, name, data } }) });
parentPort.on("message", async ({ id, op, args }) => {
  try {
    let value;
    if (op === "call") value = await runtime.call(...args);
    else if (op === "tick") runtime.tick(args[0]);
    else if (op === "domMessage") runtime.domMessage(...args);
    else if (op === "vars") value = runtime.vars();
    else if (op === "names") value = runtime.listNames();
    else if (op === "hasPageHide") value = runtime.hasPageHide();
    parentPort.postMessage({ id, value });
  } catch (error) { parentPort.postMessage({ id, error: String(error?.message || error) }); }
});
parentPort.postMessage({ ready: true });
