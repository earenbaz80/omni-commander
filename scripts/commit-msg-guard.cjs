#!/usr/bin/env node
// Rejects commit messages that attribute work to an AI assistant, and rejects
// authors or co-authors that are not in `.github/allowed-contributors.json`.
//
// The project's AGENTS.md bans "Generated with ..." footers and Co-Authored-By
// trailers naming an AI tool. Those trailers make GitHub show the assistant as
// a contributor, and any other unlisted identity does the same, so this guard
// stops both before the commit object exists.
//
// Usage: node scripts/commit-msg-guard.cjs <commit-message-file>
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { coAuthorViolations, identityViolation, loadAllowlist } = require(path.join(__dirname, 'contributor-guard.cjs'));

const AI_NAME =
  'codebuff|freebuff|claude|anthropic|chatgpt|openai|github\\s+copilot|copilot|cursor|windsurf|aider|gemini|codex|devin|openhands|lovable|tabnine|qodo|sourcegraph\\s+cody|sweep';

const FORBIDDEN = [
  // Assistant-generated footers, with or without a leading emoji.
  { pattern: /^\s*\p{Extended_Pictographic}.*\bgenerated with\b/iu, label: 'emoji footer' },
  { pattern: /^\s*generated with\b/i, label: '"Generated with" footer' },
  // Co-author trailers naming an AI tool or one of its known mail domains.
  {
    pattern: new RegExp(
      `^\\s*co-authored-by:\\s*.*(?:${AI_NAME}|(?:noreply@)?(?:codebuff|freebuff|anthropic|openai)\\.com)`,
      'i',
    ),
    label: 'AI Co-Authored-By trailer',
  },
];

function blockedLines(message) {
  return message
    .split(/\r?\n/)
    .map((line, index) => ({ line, index: index + 1 }))
    .filter(({ line }) => FORBIDDEN.some((rule) => rule.pattern.test(line)));
}

// During `git commit`, GIT_AUTHOR_* is set for the new commit; `git var` covers
// the cases where only the repository config or `--author` supplies it.
function currentAuthor() {
  if (process.env.GIT_AUTHOR_EMAIL) {
    return `${process.env.GIT_AUTHOR_NAME || ''} <${process.env.GIT_AUTHOR_EMAIL}>`;
  }
  try {
    return execFileSync('git', ['var', 'GIT_AUTHOR_IDENT'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('commit-msg-guard: missing commit message file');
    process.exit(2);
  }
  let message;
  try {
    message = fs.readFileSync(file, 'utf8');
  } catch {
    // Git may pass a comment-only or unreadable file on the first commit.
    process.exit(0);
  }

  let allowlist;
  try {
    allowlist = loadAllowlist();
  } catch (error) {
    console.error(`commit-msg-guard: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const blocked = blockedLines(message);
  const contributorProblems = [];
  const author = currentAuthor();
  if (author) {
    const violation = identityViolation(author, allowlist.emails);
    if (violation) contributorProblems.push(`author ${violation}`);
  }
  for (const { line, index, reason } of coAuthorViolations(message, allowlist.emails)) {
    contributorProblems.push(`line ${index}: ${line} (${reason})`);
  }

  if (blocked.length === 0 && contributorProblems.length === 0) process.exit(0);

  if (blocked.length > 0) {
    console.error('commit-msg: commit rejected: messages must not name AI assistants as authors or generators.');
    console.error('Remove these lines (see AGENTS.md):');
    for (const { line, index } of blocked) console.error(`  ${index}: ${line}`);
    console.error('The commit message must end with its own content, without assistant attribution.');
  }
  if (contributorProblems.length > 0) {
    console.error(
      'commit-msg: commit rejected: authors and co-authors must be listed in .github/allowed-contributors.json.',
    );
    for (const problem of contributorProblems) console.error(`  ${problem}`);
    console.error('Ask the repository owner to add the contributor to .github/allowed-contributors.json if allowed.');
  }
  process.exit(1);
}

if (require.main === module) main();

module.exports = { blockedLines, FORBIDDEN };
