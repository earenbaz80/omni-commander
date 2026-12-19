#!/usr/bin/env node
// Rejects AI assistant attribution in the commits a CI run introduces.
//
// The local commit-msg hook only guards commits made with hooks installed. A
// clone without them, a --no-verify commit or a merge created on GitHub can
// still bring an attribution trailer, so CI checks the commit range itself.
//
// Usage: node scripts/check-commit-messages.cjs [--base <rev>] [--head <rev>]
// Without --base (or with an all-zero base, as GitHub sends for a new ref) only
// the head commit is checked.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { blockedLines } = require(path.join(__dirname, 'commit-msg-guard.cjs'));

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
  const commits = base
    ? git(['rev-list', `${base}..${head}`])
        .split(/\r?\n/)
        .filter(Boolean)
    : [git(['rev-parse', head]).trim()];

  const failures = [];
  for (const hash of commits) {
    const message = git(['show', '-s', '--format=%B', hash]);
    const blocked = blockedLines(message);
    if (blocked.length > 0) failures.push({ hash, blocked });
  }

  if (failures.length > 0) {
    console.error(`commit-msg: ${failures.length} new commit(s) name an AI assistant as author or generator:`);
    for (const { hash, blocked } of failures) {
      console.error(`  ${hash.slice(0, 12)} (${hash}):`);
      for (const { line, index } of blocked) console.error(`    line ${index}: ${line}`);
    }
    console.error('Remove those lines (see AGENTS.md); the commit message must end with its own content.');
    process.exit(1);
  }

  console.log(`commit-msg: checked ${commits.length} new commit(s), no AI attribution found.`);
}

try {
  main();
} catch (error) {
  console.error(`commit-msg-check: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
