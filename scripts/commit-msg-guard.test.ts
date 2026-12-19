// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = path.join(process.cwd(), 'scripts', 'commit-msg-guard.cjs');
const dirs: string[] = [];

function check(message: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'omni-commit-msg-'));
  dirs.push(dir);
  const file = path.join(dir, 'COMMIT_EDITMSG');
  writeFileSync(file, message, 'utf8');
  return spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('commit-msg guard', () => {
  it('accepts a conventional commit and a human co-author', () => {
    const result = check(
      'feat(zip): read large archives through the native bridge\n\n' +
        'The renderer no longer keeps the whole file in memory.\n\n' +
        'Co-Authored-By: Jane Doe <jane@example.com>\n',
    );
    expect(result.status).toBe(0);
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
