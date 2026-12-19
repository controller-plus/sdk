// Builds the add-on once per test process into the scratch folder (CONSTRUCT_TEST_OUT, else the OS temp folder).
import os from "node:os";
import path from "node:path";
import { build } from "../../scripts/build.mjs";

let result;
export function builtAddon() {
  return result ??= build({ out: process.env.CONSTRUCT_TEST_OUT || path.join(os.tmpdir(), "controller-plus-construct-test") });
}
