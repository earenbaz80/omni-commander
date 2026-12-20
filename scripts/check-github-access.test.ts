// @vitest-environment node
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface AccessInput {
  contributors?: Record<string, unknown>[];
  collaborators?: Record<string, unknown>[];
  invitations?: Record<string, unknown>[];
}

interface AccessGuard {
  accessViolations(input: AccessInput, allowlist: { emails: Set<string>; logins: Set<string> }): string[];
}

interface Route {
  status?: number;
  body: unknown;
  requiresBearer?: string;
}

const require = createRequire(import.meta.url);
const guard = require('./check-github-access.cjs') as AccessGuard;
const script = path.join(process.cwd(), 'scripts', 'check-github-access.cjs');
const allowlist = {
  emails: new Set(['owner@example.com']),
  logins: new Set(['earenbaz80', 'dependabot[bot]']),
};

function runCli(apiUrl: string, env: Record<string, string> = {}) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        GITHUB_API_URL: apiUrl,
        GITHUB_REPOSITORY: 'owner/repo',
        GITHUB_TOKEN: 'test-token',
        ACCESS_AUDIT_TOKEN: 'admin-token',
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

async function withServer<T>(routes: Record<string, Route>, fn: (apiUrl: string) => Promise<T>) {
  const server = createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    const key = url.pathname.replace('/repos/owner/repo/', '');
    const route = routes[key];
    if (!route) {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Not Found' }));
      return;
    }
    if (route.requiresBearer && request.headers.authorization !== `Bearer ${route.requiresBearer}`) {
      response.writeHead(403, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Resource not accessible by integration' }));
      return;
    }
    response.writeHead(route.status ?? 200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(route.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('GitHub access guard', () => {
  it('accepts allowlisted contributors, collaborators and invitations', () => {
    expect(
      guard.accessViolations(
        {
          contributors: [{ login: 'earenbaz80' }, { login: 'dependabot[bot]' }],
          collaborators: [{ login: 'EarenBaz80' }],
          invitations: [{ invitee: { login: 'earenbaz80' } }],
        },
        allowlist,
      ),
    ).toEqual([]);
  });

  it('flags contributors, collaborators and invitations that are not allowed', () => {
    const problems = guard.accessViolations(
      {
        contributors: [{ login: 'earenbaz80' }, { login: 'intruder' }],
        collaborators: [{ login: 'intruder' }, { login: 'helper' }],
        invitations: [{ invitee: { login: 'pending-person' } }],
      },
      allowlist,
    );
    expect(problems.join('\n')).toContain('contributor "intruder"');
    expect(problems.join('\n')).toContain('collaborator "intruder"');
    expect(problems.join('\n')).toContain('collaborator "helper"');
    expect(problems.join('\n')).toContain('pending invitation for "pending-person"');
  });

  it('matches anonymous contributors by email', () => {
    expect(
      guard.accessViolations({ contributors: [{ name: 'Owner', email: 'Owner@Example.com' }] }, allowlist),
    ).toEqual([]);
    expect(
      guard.accessViolations({ contributors: [{ name: 'Someone', email: 'someone@example.com' }] }, allowlist),
    ).toEqual(['anonymous contributor Someone <someone@example.com> is not on the allowlist']);
  });

  it('passes the CLI when GitHub only lists allowed accounts and reads invitations with the audit token', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { body: [{ login: 'earenbaz80' }] },
        invitations: { body: [], requiresBearer: 'admin-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('checked 1 contributor(s), 1 collaborator(s), 0 invitation(s)');
    expect(result.stdout).toContain('only allowlisted accounts found (earenbaz80)');
  });

  it('fails the CLI when the audit token is missing', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { body: [{ login: 'earenbaz80' }] },
        invitations: { body: [] },
      },
      (apiUrl) => runCli(apiUrl, { ACCESS_AUDIT_TOKEN: '' }),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('ACCESS_AUDIT_TOKEN is not set');
  });

  it('fails the CLI when the audit token cannot read invitations', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { body: [{ login: 'earenbaz80' }] },
        invitations: { body: [], requiresBearer: 'another-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('invitations?');
    expect(result.stderr).toContain('returned HTTP 403');
  });

  it('fails the CLI when GitHub lists a collaborator outside the allowlist', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { body: [{ login: 'earenbaz80' }, { login: 'later-intruder' }] },
        invitations: { body: [], requiresBearer: 'admin-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('collaborator "later-intruder"');
    expect(result.stderr).toContain('.github/allowed-contributors.json');
  });

  it('fails the CLI when GitHub lists a contributor outside the allowlist', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }, { login: 'extra-contributor' }] },
        collaborators: { body: [{ login: 'earenbaz80' }] },
        invitations: { body: [], requiresBearer: 'admin-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('contributor "extra-contributor"');
  });

  it('fails the CLI when GitHub lists a pending invitation outside the allowlist', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { body: [{ login: 'earenbaz80' }] },
        invitations: { body: [{ invitee: { login: 'invited-person' } }], requiresBearer: 'admin-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('pending invitation for "invited-person"');
  });

  it('exits with an error when the GitHub API refuses the request', async () => {
    const result = await withServer(
      {
        contributors: { body: [{ login: 'earenbaz80' }] },
        collaborators: { status: 500, body: { message: 'boom' } },
        invitations: { body: [], requiresBearer: 'admin-token' },
      },
      (apiUrl) => runCli(apiUrl),
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('returned HTTP 500');
  });
});
