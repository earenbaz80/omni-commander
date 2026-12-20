#!/usr/bin/env node
// Restricts commit authors, co-authors, GitHub contributors and GitHub
// collaborators to the people the repository owner has allowed in
// `.github/allowed-contributors.json`.
//
// GitHub builds its Contributors list from every commit author and every
// `Co-Authored-By` trailer, and a login can also appear through collaborator
// access. Both the commit-msg hook, the CI range check and the GitHub access
// check use this module, so the allowlist is the single place to permit a new
// contributor.
const fs = require('node:fs');
const path = require('node:path');

const ALLOWLIST_PATH = path.join(__dirname, '..', '.github', 'allowed-contributors.json');

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

function normalizeLogin(login) {
  return String(login || '')
    .trim()
    .toLowerCase();
}

// Reads `Name <email>` as Git writes identities, or a bare email address.
function extractEmail(identity) {
  const text = String(identity || '').trim();
  const match = text.match(/<([^<>]+)>/);
  if (match) return normalizeEmail(match[1]);
  if (/^[^\s@]+@[^\s@]+$/.test(text)) return normalizeEmail(text);
  return '';
}

function contributorEntries(config) {
  return Array.isArray(config) ? config : Array.isArray(config?.contributors) ? config.contributors : [];
}

function emailSet(config) {
  const emails = new Set();
  for (const contributor of contributorEntries(config)) {
    if (!contributor || typeof contributor !== 'object') continue;
    const entries = Array.isArray(contributor.emails) ? contributor.emails : [contributor.email];
    for (const email of entries) {
      const normalized = normalizeEmail(email);
      if (normalized) emails.add(normalized);
    }
  }
  return emails;
}

// GitHub logins are case-insensitive. A config entry without `logins` falls
// back to `name` so the two formats stay readable.
function loginSet(config) {
  const logins = new Set();
  for (const contributor of contributorEntries(config)) {
    if (!contributor || typeof contributor !== 'object') continue;
    const entries = Array.isArray(contributor.logins) ? contributor.logins : [contributor.login ?? contributor.name];
    for (const login of entries) {
      const normalized = normalizeLogin(login);
      if (normalized) logins.add(normalized);
    }
  }
  return logins;
}

function loadAllowlist(file = ALLOWLIST_PATH) {
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const emails = emailSet(config);
  const logins = loginSet(config);
  if (emails.size === 0) throw new Error(`no allowed contributor emails in ${file}`);
  return { file, config, emails, logins };
}

// Returns '' when the identity is allowed, or the reason it is not.
function identityViolation(identity, allowed) {
  const email = extractEmail(identity);
  if (!email) return `could not read an email from contributor identity "${String(identity || '').trim()}"`;
  if (!allowed.has(email)) return `"${String(identity).trim()}" is not an allowed contributor (${email})`;
  return '';
}

// Every `Co-Authored-By:` line must name an email on the allowlist. A trailer
// without an email cannot be matched to a GitHub account, so it is rejected.
function coAuthorViolations(message, allowed) {
  const violations = [];
  const lines = String(message || '').split(/\r?\n/);
  lines.forEach((line, index) => {
    const match = line.match(/^\s*co-authored-by:\s*(.+?)\s*$/i);
    if (!match) return;
    const email = extractEmail(match[1]);
    if (!email || !allowed.has(email)) {
      violations.push({
        line,
        index: index + 1,
        email,
        reason: email
          ? `"${match[1]}" is not an allowed contributor (${email})`
          : `"${match[1]}" has no email to match against the allowlist`,
      });
    }
  });
  return violations;
}

module.exports = {
  ALLOWLIST_PATH,
  coAuthorViolations,
  emailSet,
  extractEmail,
  identityViolation,
  loadAllowlist,
  loginSet,
  normalizeEmail,
  normalizeLogin,
};
