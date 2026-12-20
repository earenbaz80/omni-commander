// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

interface Allowlist {
  file: string;
  config: unknown;
  emails: Set<string>;
  logins: Set<string>;
}

interface CoAuthorViolation {
  line: string;
  index: number;
  email: string;
  reason: string;
}

interface ContributorGuard {
  coAuthorViolations(message: string, allowed: Set<string>): CoAuthorViolation[];
  emailSet(config: unknown): Set<string>;
  extractEmail(identity: string): string;
  identityViolation(identity: string, allowed: Set<string>): string;
  loadAllowlist(file?: string): Allowlist;
  loginSet(config: unknown): Set<string>;
  normalizeLogin(login: string): string;
  normalizeEmail(email: string): string;
}

const require = createRequire(import.meta.url);
const guard = require('./contributor-guard.cjs') as ContributorGuard;
const dirs: string[] = [];

function tempAllowlist(contents: unknown) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'omni-contributors-'));
  dirs.push(dir);
  const file = path.join(dir, 'allowed-contributors.json');
  writeFileSync(file, JSON.stringify(contents), 'utf8');
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('contributor guard', () => {
  it('loads the repository allowlist with the owner and dependabot', () => {
    const allowlist = guard.loadAllowlist();
    expect(allowlist.emails.has('edelarencibiabaez@gmail.com')).toBe(true);
    expect(allowlist.emails.has('49699333+dependabot[bot]@users.noreply.github.com')).toBe(true);
    expect(allowlist.logins.has('earenbaz80')).toBe(true);
    expect(allowlist.logins.has('dependabot[bot]')).toBe(true);
  });

  it('normalizes emails and reads Git identities', () => {
    expect(guard.normalizeEmail('  Owner@Example.COM ')).toBe('owner@example.com');
    expect(guard.extractEmail('earenbaz80 <Owner@Example.com> 1700000000 +0100')).toBe('owner@example.com');
    expect(guard.extractEmail('owner@example.com')).toBe('owner@example.com');
    expect(guard.extractEmail('no email here')).toBe('');
  });

  it('accepts listed authors and rejects everyone else', () => {
    const { emails } = guard.loadAllowlist();
    expect(guard.identityViolation('earenbaz80 <edelarencibiabaez@gmail.com> 1700000000 +0100', emails)).toBe('');
    expect(guard.identityViolation('Jane Doe <jane@example.com>', emails)).toContain('jane@example.com');
    expect(guard.identityViolation('', emails)).toContain('could not read an email');
  });

  it('accepts listed co-authors, rejects unlisted ones and trailers without an email', () => {
    const { emails } = guard.loadAllowlist();
    expect(
      guard.coAuthorViolations('fix: keep it\n\nCo-Authored-By: earenbaz80 <edelarencibiabaez@gmail.com>\n', emails),
    ).toEqual([]);
    expect(
      guard.coAuthorViolations('fix: keep it\n\nCo-Authored-By: Jane Doe <jane@example.com>\n', emails),
    ).toMatchObject([{ index: 3, email: 'jane@example.com' }]);
    expect(guard.coAuthorViolations('fix: keep it\n\nCo-Authored-By: Someone\n', emails)).toMatchObject([
      { index: 3, email: '' },
    ]);
  });

  it('permits a new contributor once the owner adds them to the allowlist file', () => {
    const file = tempAllowlist({
      contributors: [{ name: 'new-person', emails: ['New.Person@example.com'] }],
    });
    const allowlist = guard.loadAllowlist(file);
    expect(guard.identityViolation('New Person <new.person@example.com>', allowlist.emails)).toBe('');
  });

  it('rejects an allowlist file with no contributor emails', () => {
    const file = tempAllowlist({ contributors: [{ name: 'nobody', emails: [] }] });
    expect(() => guard.loadAllowlist(file)).toThrow('no allowed contributor emails');
  });

  it('normalizes GitHub logins case-insensitively and falls back to the name', () => {
    expect(guard.normalizeLogin('  EarenBaz80 ')).toBe('earenbaz80');
    expect(guard.loginSet({ contributors: [{ name: 'Octo Cat' }, { logins: ['Bot'] }] })).toEqual(
      new Set(['octo cat', 'bot']),
    );
  });

  it('builds the email set from both array and single-email configs', () => {
    expect([
      ...guard.emailSet({ contributors: [{ email: 'a@example.com' }, null, { emails: ['B@example.com'] }] }),
    ]).toEqual(['a@example.com', 'b@example.com']);
    expect(guard.emailSet([{ emails: ['c@example.com'] }]).has('c@example.com')).toBe(true);
  });
});
