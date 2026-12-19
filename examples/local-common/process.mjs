import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export function childTask(executable, args, options = {}) {
  const child = spawn(executable, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '', exited = false, stopping = false;
  const done = new Promise(resolve => {
    child.once('error', error => { exited = true; resolve({ error }); });
    child.once('close', (code, signal) => { exited = true; resolve({ code, signal }); });
  });
  child.stderr.on('data', chunk => { output = (output + chunk).slice(-16000); });
  return { child, done, get exited() { return exited; }, get stopping() { return stopping; }, get errors() { return output; },
    async stop() {
      stopping = true;
      if (exited) return;
      child.stdin.end();
      child.kill('SIGTERM');
      await Promise.race([done, delay(1500)]);
      if (!exited) { child.kill('SIGKILL'); await done; }
    },
  };
}
