#!/usr/bin/env node
// Fails when the GitHub repository lists a contributor, collaborator or pending
// invitation whose account is not allowed in `.github/allowed-contributors.json`.
//
// Usage: GITHUB_REPOSITORY=owner/repo GITHUB_TOKEN=...
//        ACCESS_AUDIT_TOKEN=... node scripts/check-github-access.cjs
// GITHUB_TOKEN reads contributors and collaborators. ACCESS_AUDIT_TOKEN must be
// a token with administration read (or a classic token with repo scope) so the
// pending invitations can be read too. GITHUB_API_URL overrides the API base
// (used by the tests).
const path = require('node:path');
const { loadAllowlist, normalizeEmail, normalizeLogin } = require(path.join(__dirname, 'contributor-guard.cjs'));

const API_URL = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const REPOSITORY = process.env.GITHUB_REPOSITORY || '';
const TOKEN = process.env.GITHUB_TOKEN || '';
const AUDIT_TOKEN = process.env.ACCESS_AUDIT_TOKEN || '';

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

async function fetchAll(pathName, query, token) {
  const results = [];
  for (let page = 1; page <= 50; page += 1) {
    const url = `${API_URL}/repos/${REPOSITORY}/${pathName}?per_page=100&page=${page}${query}`;
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'omni-commander-contributor-guard',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 200);
      throw new Error(`GET ${url} returned HTTP ${response.status}: ${body}`);
    }
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error(`GET ${url} did not return a JSON list`);
    results.push(...data);
    if (data.length < 100) break;
  }
  return results;
}

async function main() {
  if (!REPOSITORY) throw new Error('GITHUB_REPOSITORY is not set (expected owner/repo)');
  if (!AUDIT_TOKEN) {
    throw new Error(
      'ACCESS_AUDIT_TOKEN is not set; add a repository secret with Administration read (or repo scope) so pending invitations are checked',
    );
  }
  const allowlist = loadAllowlist();
  const contributors = await fetchAll('contributors', '&anon=1', TOKEN);
  const collaborators = await fetchAll('collaborators', '&affiliation=all', TOKEN);
  const invitations = await fetchAll('invitations', '', AUDIT_TOKEN);

  const problems = accessViolations({ contributors, collaborators, invitations }, allowlist);
  if (problems.length > 0) {
    console.error(`github-access: ${problems.length} GitHub contributor, collaborator or invitation problem(s) found:`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('Remove the access in GitHub or add the account to .github/allowed-contributors.json if allowed.');
    process.exit(1);
  }

  const accounts = [
    ...new Set([...contributors, ...collaborators].map((entry) => entry?.login).filter((login) => Boolean(login))),
  ].sort();
  console.log(
    `github-access: checked ${contributors.length} contributor(s), ${collaborators.length} collaborator(s), ${invitations.length} invitation(s); only allowlisted accounts found` +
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
