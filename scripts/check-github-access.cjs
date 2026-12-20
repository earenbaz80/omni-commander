#!/usr/bin/env node
// Fails when the GitHub repository lists a contributor, collaborator or pending
// invitation whose account is not allowed in `.github/allowed-contributors.json`.
//
// Usage: GITHUB_REPOSITORY=owner/repo GITHUB_TOKEN=... node scripts/check-github-access.cjs
// GITHUB_API_URL overrides the API base (used by the tests).
const path = require('node:path');
const { loadAllowlist, normalizeEmail, normalizeLogin } = require(path.join(__dirname, 'contributor-guard.cjs'));

const API_URL = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const REPOSITORY = process.env.GITHUB_REPOSITORY || '';
const TOKEN = process.env.GITHUB_TOKEN || '';

function accessViolations({ contributors = [], collaborators = [], invitations = [] }, allowlist) {
  const problems = [];
  const seen = new Set();
  const add = (kind, key, message) => {
    const id = `${kind}:${key}`;
    if (seen.has(id)) return;
    seen.add(id);
    problems.push(message);
  };

  for (const contributor of contributors) {
    if (!contributor || typeof contributor !== 'object') continue;
    if (contributor.login) {
      const login = normalizeLogin(contributor.login);
      if (!allowlist.logins.has(login)) {
        add('contributor', login, `contributor "${contributor.login}" is not on the allowlist`);
      }
      continue;
    }
    // Anonymous contributors have no GitHub account; match them by email.
    const email = normalizeEmail(contributor.email);
    if (!email || !allowlist.emails.has(email)) {
      const who = `${contributor.name || 'unknown name'}${email ? ` <${email}>` : ''}`;
      add('anon-contributor', email || who, `anonymous contributor ${who} is not on the allowlist`);
    }
  }

  for (const collaborator of collaborators) {
    const login = normalizeLogin(collaborator?.login);
    if (!login) continue;
    if (!allowlist.logins.has(login)) {
      add('collaborator', login, `collaborator "${collaborator.login}" has GitHub access and is not on the allowlist`);
    }
  }

  for (const invitation of invitations) {
    const login = normalizeLogin(invitation?.invitee?.login);
    if (!login) continue;
    if (!allowlist.logins.has(login)) {
      add('invitation', login, `pending invitation for "${invitation.invitee.login}" is not on the allowlist`);
    }
  }

  return problems;
}

async function fetchAll(pathName, query, { allowForbidden = false } = {}) {
  const results = [];
  for (let page = 1; page <= 50; page += 1) {
    const url = `${API_URL}/repos/${REPOSITORY}/${pathName}?per_page=100&page=${page}${query}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${TOKEN}`,
        'User-Agent': 'omni-commander-contributor-guard',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (allowForbidden && (response.status === 403 || response.status === 404)) {
      return { skipped: true, items: [] };
    }
    if (!response.ok) {
      const body = (await response.text()).slice(0, 200);
      throw new Error(`GET ${url} returned HTTP ${response.status}: ${body}`);
    }
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error(`GET ${url} did not return a JSON list`);
    results.push(...data);
    if (data.length < 100) break;
  }
  return { skipped: false, items: results };
}

async function main() {
  if (!REPOSITORY) throw new Error('GITHUB_REPOSITORY is not set (expected owner/repo)');
  const allowlist = loadAllowlist();
  const contributors = await fetchAll('contributors', '&anon=1');
  const collaborators = await fetchAll('collaborators', '&affiliation=all');
  // Pending invitations need Administration read; the default workflow token
  // often cannot see them, so a refusal is reported and does not fail a run.
  // Accepted invitees appear as collaborators and are always checked.
  const invitations = await fetchAll('invitations', '', { allowForbidden: true });
  if (invitations.skipped) {
    console.log('github-access: pending invitations not checked (the token cannot list repository invitations).');
  }

  const problems = accessViolations(
    { contributors: contributors.items, collaborators: collaborators.items, invitations: invitations.items },
    allowlist,
  );
  if (problems.length > 0) {
    console.error(`github-access: ${problems.length} GitHub contributor or collaborator problem(s) found:`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('Remove the access in GitHub or add the account to .github/allowed-contributors.json if allowed.');
    process.exit(1);
  }

  const accounts = [
    ...new Set(
      [...contributors.items, ...collaborators.items].map((entry) => entry?.login).filter((login) => Boolean(login)),
    ),
  ].sort();
  console.log(
    `github-access: checked ${contributors.items.length} contributor(s), ${collaborators.items.length} collaborator(s)` +
      `${invitations.skipped ? '' : `, ${invitations.items.length} invitation(s)`}; only allowlisted accounts found` +
      `${accounts.length ? ` (${accounts.join(', ')})` : ''}.`,
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`github-access: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}

module.exports = { accessViolations };
