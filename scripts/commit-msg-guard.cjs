#!/usr/bin/env node
// Rejects commit messages that attribute work to an AI assistant.
//
// The project's AGENTS.md bans "Generated with ..." footers and Co-Authored-By
// trailers naming an AI tool. Those trailers make GitHub show the assistant as
// a contributor, so this guard stops them before the commit object exists.
//
// Usage: node scripts/commit-msg-guard.cjs <commit-message-file>
const fs = require('node:fs');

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
  const blocked = blockedLines(message);
  if (blocked.length === 0) process.exit(0);

  console.error('commit-msg: commit rejected: messages must not name AI assistants as authors or generators.');
  console.error('Remove these lines (see AGENTS.md):');
  for (const { line, index } of blocked) console.error(`  ${index}: ${line}`);
  console.error('The commit message must end with its own content, without assistant attribution.');
  process.exit(1);
}

if (require.main === module) main();

module.exports = { blockedLines, FORBIDDEN };
