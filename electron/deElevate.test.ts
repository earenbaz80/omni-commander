import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/**
 * A user-mode restart depends on Explorer, not on this process: only the shell
 * holds the logged-in user's token. These tests pin the two things the helper
 * owns -- what it asks Explorer to start, and that a missing Explorer is
 * reported instead of looking like a successful restart.
 */
const require = createRequire(import.meta.url);
const { launchAsUser } = require('./deElevate.cjs') as {
  launchAsUser: (options: {
    target: string;
    explorerPath?: string;
    log?: (message: string) => void;
    spawnImpl?: (file?: string, args?: string[]) => EventEmitter;
  }) => Promise<{ ok: boolean; reason?: string; detail?: string }>;
};

describe('launchAsUser', () => {
  it('asks Explorer to start the app as the logged-in user', async () => {
    const child = new EventEmitter();
    let seen: { file?: string; args?: string[] } = {};
    const answer = launchAsUser({
      target: 'C:\\Apps\\OmniCommander.exe',
      spawnImpl: (file, args) => {
        seen = { file, args };
        return child;
      },
    });

    child.emit('spawn');
    await expect(answer).resolves.toEqual({ ok: true });
    expect(seen).toEqual({ file: 'explorer.exe', args: ['C:\\Apps\\OmniCommander.exe'] });
  });

  it('reports a missing Explorer instead of claiming a restart', async () => {
    const child = new EventEmitter();
    const answer = launchAsUser({ target: 'C:\\Apps\\OmniCommander.exe', spawnImpl: () => child });

    child.emit('error', new Error('spawn ENOENT'));

    await expect(answer).resolves.toEqual({
      ok: false,
      reason: 'spawn-failed',
      detail: 'spawn ENOENT',
    });
  });

  it('reports a synchronous spawn failure', async () => {
    const answer = await launchAsUser({
      target: 'C:\\Apps\\OmniCommander.exe',
      spawnImpl: () => {
        throw new Error('EACCES');
      },
    });

    expect(answer).toEqual({ ok: false, reason: 'spawn-failed', detail: 'EACCES' });
  });
});
