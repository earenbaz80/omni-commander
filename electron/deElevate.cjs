const { spawn } = require('node:child_process');

/**
 * Starts `target` through Explorer, so the new process gets the shell's token.
 *
 * A process cannot drop its own elevation: the token it was started with stays
 * with it. Explorer runs unelevated, and when it is asked to start a file it
 * does so as the logged-in user, which is the documented way back to User Mode
 * without logging out. Explorer commonly exits with code 1 even when the file
 * was started, so its exit code is not the answer; the `spawn` event is, because
 * that is the point where Windows accepted the request.
 */
function launchAsUser({ explorerPath = 'explorer.exe', target, log = () => {}, spawnImpl = spawn }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child;
    try {
      child = spawnImpl(explorerPath, [target], { detached: true, stdio: 'ignore', windowsHide: true });
    } catch (error) {
      log(`explorer spawn error ${error.message}`);
      finish({ ok: false, reason: 'spawn-failed', detail: error.message });
      return;
    }

    child.once('error', (error) => {
      log(`explorer spawn error ${error.message}`);
      finish({ ok: false, reason: 'spawn-failed', detail: error.message });
    });

    child.once('spawn', () => {
      log(`explorer accepted ${target}`);
      // The new app must outlive this window: without both, it would be killed
      // with the process tree that asked for it.
      if (typeof child.unref === 'function') child.unref();
      finish({ ok: true });
    });
  });
}

module.exports = { launchAsUser };
