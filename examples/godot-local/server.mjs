import { cp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createLocal, scratch, isMain, run } from '../local-common/runtime.mjs';
import { childTask } from '../local-common/process.mjs';

export async function startGame({ headless = false, ...options } = {}) {
  const app = await createLocal({ id: 'godot-local', title: 'Godot local', port: 49704, folder: new URL('./', import.meta.url),
    hint: 'Move with the left stick, aim with the right, and press the bottom face button to score. The game runs in Godot.', ...options });
  try {
    const project = await scratch('godot');
    app.project = project;
    app.defer(() => rm(project, { recursive: true, force: true }));
    for (const file of ['project.godot', 'main.tscn', 'game.gd']) await cp(new URL(file, import.meta.url), path.join(project, file));
    await cp(new URL('../../integrations/godot/addons', import.meta.url), path.join(project, 'addons'), { recursive: true });
    const settings = await readFile(path.join(project, 'project.godot'), 'utf8');
    // macOS Godot hardcodes Application Support and sanitizes absolute/parent
    // paths. This memory-only game never uses user://: select its existing base
    // directory so startup creates nothing there, and deny all outside writes.
    // Linux honors XDG_DATA_HOME, which we set to the staged project below.
    const userDirectory = process.platform === 'darwin' ? '/' : 'userdata';
    await writeFile(path.join(project, 'project.godot'), settings.replace('[application]',
      '[application]\nconfig/use_custom_user_dir=true\nconfig/custom_user_dir_name=' + JSON.stringify(userDirectory)));
    const credentials = app.host.credentials();
    const binary = process.env.GODOT_BIN || 'godot';
    const args = [...(headless ? ['--headless', '--use-mock-keychain', '--password-store=basic'] : []), '--path', project, '--max-fps', '60', '--log-file', path.join(project, 'godot.log')];
    // Godot on macOS may otherwise write its user data outside the scratch folder.
    const profile = `(version 1)(allow default)(deny file-write* (require-not (subpath ${JSON.stringify(project)})))`;
    const task = childTask(process.platform === 'darwin' ? '/usr/bin/sandbox-exec' : binary,
      process.platform === 'darwin' ? ['-p', profile, binary, ...args] : args, {
        cwd: project, env: { ...process.env, XDG_DATA_HOME: project, XDG_CACHE_HOME: project,
          CONTROLLER_PLUS_ENDPOINT: credentials.endpoint, CONTROLLER_PLUS_ROOM: credentials.room,
          CONTROLLER_PLUS_HOST_TOKEN: credentials.hostToken, CONTROLLER_PLUS_ORIGIN: app.origin } });
    app.task = task; app.defer(() => task.stop());
    task.child.stdout.on('data', () => {});
    task.done.then(result => {
      if (!task.stopping) {
        if (result.error || result.code) console.error(task.errors || result.error?.message || 'Godot exited.');
        void app.close();
      }
    });
    return app;
  } catch (error) { await app.close(); throw error; }
}
if (isMain(import.meta.url)) await run(() => startGame({ headless: process.argv.includes('--headless', '--use-mock-keychain', '--password-store=basic') }));
