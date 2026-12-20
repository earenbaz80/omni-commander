// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const script = path.join(process.cwd(), 'scripts', 'check-commit-messages.cjs');
const dirs: string[] = [];

function tempRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'omni-commit-check-'));
  dirs.push(dir);
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git(['init', '-q']);
  git(['config', 'user.email', 'edelarencibiabaez@gmail.com']);
  git(['config', 'user.name', 'earenbaz80']);
  const commit = (message: string, env: Record<string, string> = {}) => {
    execFileSync('git', ['commit', '--allow-empty', '-q', '-F', '-'], {
      cwd: dir,
      input: message,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    return git(['rev-parse', 'HEAD']);
  };
  return { dir, commit };
}

function run(dir: string, args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('CI commit message check', () => {
  it('accepts clean commits in the checked range', () => {
    const repo = tempRepo();
    const base = repo.commit('chore: initial\n');
    repo.commit('feat(panel): add the new column\n\nCo-Authored-By: earenbaz80 <edelarencibiabaez@gmail.com>\n');

    const result = run(repo.dir, ['--base', base, '--head', 'HEAD']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('checked 1 new commit(s)');
  });

  it('rejects a new commit with AI attribution and names it', () => {
    const repo = tempRepo();
    const base = repo.commit('chore: initial\n');
    const bad = repo.commit('feat(panel): add the new column\n\nCo-Authored-By: Codebuff <noreply@codebuff.com>\n');

    const result = run(repo.dir, ['--base', base, '--head', bad]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(bad.slice(0, 12));
    expect(result.stderr).toContain('Co-Authored-By: Codebuff <noreply@codebuff.com>');
  });

  it('rejects a new commit from an author outside the allowlist', () => {
    const repo = tempRepo();
    const base = repo.commit('chore: initial\n');
    const bad = repo.commit('feat(panel): add the new column\n', {
      GIT_AUTHOR_NAME: 'Jane Doe',
      GIT_AUTHOR_EMAIL: 'jane@example.com',
    });

    const result = run(repo.dir, ['--base', base, '--head', bad]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('jane@example.com');
    expect(result.stderr).toContain('allowed-contributors.json');
  });

  it('rejects a new commit with a co-author outside the allowlist', () => {
    const repo = tempRepo();
    const base = repo.commit('chore: initial\n');
    const bad = repo.commit('feat(panel): add the new column\n\nCo-Authored-By: Jane Doe <jane@example.com>\n');

    const result = run(repo.dir, ['--base', base, '--head', bad]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Co-Authored-By: Jane Doe <jane@example.com>');
    expect(result.stderr).toContain('allowed-contributors.json');
  });

  it('rejects an emoji Generated with footer in a new commit', () => {
    const repo = tempRepo();
    const base = repo.commit('chore: initial\n');
    repo.commit('fix(panel): keep the selection\n\n🤖 Generated with Codebuff\n');

    const result = run(repo.dir, ['--base', base, '--head', 'HEAD']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Generated with Codebuff');
  });

  it('ignores attribution in commits older than the checked range', () => {
    const repo = tempRepo();
    const old = repo.commit('chore: old\n\nGenerated with Codebuff 🤖\n');
    const head = repo.commit('feat: clean follow-up\n');

    const result = run(repo.dir, ['--base', old, '--head', head]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('checked 1 new commit(s)');
  });

  it('checks only the head commit when there is no base (new ref or tag)', () => {
    const repo = tempRepo();
    repo.commit('chore: old\n\nGenerated with Codebuff 🤖\n');
    repo.commit('feat: clean head\n');

    expect(run(repo.dir, ['--head', 'HEAD']).status).toBe(0);
    expect(run(repo.dir, ['--base', '0'.repeat(40), '--head', 'HEAD']).status).toBe(0);

    repo.commit('fix: bad head\n\nGenerated with Codebuff 🤖\n');
    expect(run(repo.dir, ['--head', 'HEAD']).status).toBe(1);
  });
});
