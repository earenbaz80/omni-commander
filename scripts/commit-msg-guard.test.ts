// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = path.join(process.cwd(), 'scripts', 'commit-msg-guard.cjs');
const dirs: string[] = [];
const owner = { GIT_AUTHOR_NAME: 'earenbaz80', GIT_AUTHOR_EMAIL: 'edelarencibiabaez@gmail.com' };

function check(message: string, env: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'omni-commit-msg-'));
  dirs.push(dir);
  const file = path.join(dir, 'COMMIT_EDITMSG');
  writeFileSync(file, message, 'utf8');
  return spawnSync(process.execPath, [script, file], {
    encoding: 'utf8',
    env: { ...process.env, ...owner, ...env },
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('commit-msg guard', () => {
  it('accepts a conventional commit and an allowed co-author', () => {
    const result = check(
      'feat(zip): read large archives through the native bridge\n\n' +
        'The renderer no longer keeps the whole file in memory.\n\n' +
        'Co-Authored-By: earenbaz80 <edelarencibiabaez@gmail.com>\n',
    );
    expect(result.status).toBe(0);
  });

  it('rejects an author that is not in the contributor allowlist', () => {
    const result = check('fix(panel): keep the selection\n', {
      GIT_AUTHOR_NAME: 'Jane Doe',
      GIT_AUTHOR_EMAIL: 'jane@example.com',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('allowed-contributors.json');
    expect(result.stderr).toContain('jane@example.com');
  });

  it('rejects a co-author that is not in the contributor allowlist', () => {
    const result = check('fix(panel): keep the selection\n\nCo-Authored-By: Jane Doe <jane@example.com>\n');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('allowed-contributors.json');
    expect(result.stderr).toContain('Co-Authored-By: Jane Doe <jane@example.com>');
  });

  it.each([
    '🤖 Generated with Codebuff',
    'Generated with Codebuff 🤖',
    'Co-Authored-By: Codebuff <noreply@codebuff.com>',
    'Co-authored-by: Codebuff <noreply@codebuff.com>',
    'Generated with Freebuff',
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    'Co-Authored-By: ChatGPT <noreply@openai.com>',
  ])('rejects AI attribution: %s', (line) => {
    const result = check(`fix(panel): keep the selection\n\nBody.\n\n${line}\n`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('commit rejected');
    expect(result.stderr).toContain(line);
  });
});
