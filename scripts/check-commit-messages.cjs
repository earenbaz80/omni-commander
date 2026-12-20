#!/usr/bin/env node
// Rejects AI assistant attribution and unlisted contributors in the commits a
// CI run introduces.
//
// The local hooks only guard commits made with hooks installed. A clone without
// them, a --no-verify commit or a merge created on GitHub can still bring an
// attribution trailer or an unknown author, so CI checks the commit range
// itself.
//
// Usage: node scripts/check-commit-messages.cjs [--base <rev>] [--head <rev>]
// Without --base (or with an all-zero base, as GitHub sends for a new ref) only
// the head commit is checked.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { blockedLines } = require(path.join(__dirname, 'commit-msg-guard.cjs'));
const { coAuthorViolations, identityViolation, loadAllowlist } = require(path.join(__dirname, 'contributor-guard.cjs'));

function parseArgs(argv) {
  let base = '';
  let head = 'HEAD';
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--base' || arg === '--head') {
      const value = argv[index + 1];
      if (!value) throw new Error(`missing value for ${arg}`);
      if (arg === '--base') base = value;
      else head = value;
      index += 1;
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  if (/^0+$/.test(base)) base = '';
  return { base, head };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function main() {
  const { base, head } = parseArgs(process.argv.slice(2));
  const allowlist = loadAllowlist();
  const commits = base
    ? git(['rev-list', `${base}..${head}`])
        .split(/\r?\n/)
        .filter(Boolean)
    : [git(['rev-parse', head]).trim()];

  const failures = [];
  for (const hash of commits) {
    const message = git(['show', '-s', '--format=%B', hash]);
    const author = git(['show', '-s', '--format=%an <%ae>', hash]).trim();
    const blocked = blockedLines(message);
    const contributors = [];
    const authorProblem = identityViolation(author, allowlist.emails);
    if (authorProblem) contributors.push(`author ${authorProblem}`);
    for (const { line, index, reason } of coAuthorViolations(message, allowlist.emails)) {
      contributors.push(`line ${index}: ${line} (${reason})`);
    }
    if (blocked.length > 0 || contributors.length > 0) failures.push({ hash, blocked, contributors });
  }

  if (failures.length > 0) {
    console.error(
      `commit-msg: ${failures.length} new commit(s) break the commit policy (attribution or contributors):`,
    );
    for (const { hash, blocked, contributors } of failures) {
      console.error(`  ${hash.slice(0, 12)} (${hash}):`);
      for (const { line, index } of blocked) console.error(`    AI attribution at line ${index}: ${line}`);
      for (const contributor of contributors) console.error(`    ${contributor}`);
    }
    console.error(
      'Remove the offending lines or allow the contributor in .github/allowed-contributors.json (see AGENTS.md).',
    );
    process.exit(1);
  }

  console.log(`commit-msg: checked ${commits.length} new commit(s), no AI attribution or unlisted contributors found.`);
}

try {
  main();
} catch (error) {
  console.error(`commit-msg-check: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
