// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * A modal nothing imports is not a window: no shortcut, no button and no lazy
 * entry reaches it, so it is never rendered and nobody sees it. One survived
 * several releases that way -- `TransferMonitorModal`, still typechecked,
 * formatted and refactored by every sweep while the transfer window itself
 * lived in two other modals -- and no gate noticed, because a file nobody
 * imports still compiles and still passes its own tests.
 *
 * What counts is the import, not the name in a string: a modal is reachable
 * when another file's import specifier names it, whether that is a static
 * `from` or a dynamic `import()` behind `React.lazy`. A file inside this folder
 * counts as another file too: a modal opened only from a sibling modal is
 * reachable, and a pair of orphans that import each other stays dead only
 * because nothing else reaches either of them.
 */

const root = path.resolve('.');
const modalDir = path.join(root, 'src', 'components', 'modals');

/**
 * Nothing to except today: every modal here has an importer outside its own
 * file. An entry does not rot into a permanent excuse -- its own test below
 * fails when the file it names is gone, and when something imports that file
 * again, so the list has to be emptied instead of forgotten.
 */
const ALLOWED_ORPHANS: ReadonlySet<string> = new Set<string>();

/** Only files that can carry an import, and only where the app is built from. */
const SCANNED_EXTENSIONS = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js', '.jsx']);

/**
 * Build output and installed trees carry copies of these files, and a copy of
 * the app is not an importer: `release/` alone holds a packaged renderer with
 * every modal in it. Dot-directories cover the scratch folders the scripts
 * write, and `.git` covers the logs and hooks this repository keeps there.
 */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'dev-dist',
  'release',
  'coverage',
  'test-results',
  'storybook-static',
]);

function walk(directory: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) continue;
      walk(path.join(directory, entry.name), found);
      continue;
    }
    if (SCANNED_EXTENSIONS.has(path.extname(entry.name))) found.push(path.join(directory, entry.name));
  }
  return found;
}

const modalFiles = fs
  .readdirSync(modalDir)
  .filter((file) => /Modal\.tsx$/.test(file) && !file.includes('.test.'))
  .sort();

const modalName = (file: string) => path.basename(file, '.tsx');

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The three ways a file can be named by an import specifier. */
function specifierPatterns(name: string): RegExp[] {
  const quoted = `['"][^'"]*${escapeRegExp(name)}(?:\\.tsx?)?['"]`;
  return [
    new RegExp(`\\bfrom\\s+${quoted}`),
    new RegExp(`\\bimport\\s*\\(\\s*${quoted}`),
    new RegExp(`\\brequire\\s*\\(\\s*${quoted}`),
  ];
}

const sources = walk(root).map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));

const MODAL_PATH = path.join('src', 'components', 'modals');

/** Every file outside the modal's own that imports it. */
function importersOf(name: string): string[] {
  const own = path.join(MODAL_PATH, `${name}.tsx`);
  const patterns = specifierPatterns(name);
  return sources
    .filter(
      ({ file, text }) =>
        path.relative(root, file) !== own && text.includes(name) && patterns.some((p) => p.test(text)),
    )
    .map(({ file }) => path.relative(root, file))
    .sort();
}

describe('modal reachability guard', () => {
  it('finds the modal components', () => {
    expect(modalFiles.length).toBeGreaterThan(20);
  });

  it.each(modalFiles)('%s is imported from another file', (file) => {
    const name = modalName(file);
    const importers = importersOf(name);
    const allowed = ALLOWED_ORPHANS.has(name);
    // The failure names the file and nothing else: whether the compiler is
    // happy is exactly what does not catch this, so the message has to say
    // where the fix goes.
    expect(
      importers.length > 0 || allowed,
      `${name} is imported by no file outside its own; wire it or delete it`,
    ).toBe(true);
  });

  it('the allowed orphans are real files that nothing imports', () => {
    for (const name of ALLOWED_ORPHANS) {
      expect(modalFiles, `${name} is excused but is not a modal in ${MODAL_PATH}`).toContain(`${name}.tsx`);
      expect(importersOf(name), `${name} is excused and imported, so drop it from ALLOWED_ORPHANS`).toEqual([]);
    }
  });

  it('reads the lazy entries the app opens its windows with', () => {
    // A guard that cannot see `React.lazy(() => import('./modals/X'))` would
    // report every window as orphaned while the app opens them all.
    const lazy = specifierPatterns('BackgroundTasksModal').some((p) =>
      p.test("const M = React.lazy(() => import('./modals/BackgroundTasksModal').then((m) => ({ default: m.X })));"),
    );
    expect(lazy).toBe(true);
  });
});
