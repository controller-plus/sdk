// A real module Web Worker: the runtime side, with no window or document.
import { createRuntime } from "../harness/runtime-core.mjs";

let runtime;
self.onmessage = async ({ data }) => {
  if (data.init) {
    runtime = await createRuntime({ ...data.init, postToDOM: (id, name, d) => self.postMessage({ dom: { id, name, data: d } }) });
    self.postMessage({ ready: true });
    return;
  }
  const { id, op, args } = data;
  try {
    let value;
    if (op === "call") value = await runtime.call(...args);
    else if (op === "tick") runtime.tick(args[0]);
    else if (op === "domMessage") runtime.domMessage(...args);
    else if (op === "vars") value = runtime.vars();
    else if (op === "names") value = runtime.listNames();
    else if (op === "hasPageHide") value = runtime.hasPageHide();
    else if (op === "context") value = { hasWindow: typeof window !== "undefined", hasDocument: typeof document !== "undefined", isWorker: typeof WorkerGlobalScope !== "undefined" };
    self.postMessage({ id, value });
  } catch (error) { self.postMessage({ id, error: String(error?.message || error) }); }
};
