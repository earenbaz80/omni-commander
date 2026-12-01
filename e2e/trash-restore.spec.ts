import { test, expect, type Page } from './support/appTest';
import { SETTINGS_KEY } from '../src/services/storage';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { removeWorkspace } from './support/tempWorkspaces';
import { BOOT_TIMEOUT_MS } from './support/boot';

/**
 * The freeing side of a delete: the file leaves the folder, lands in the
 * freedesktop trash with metadata a restore can be built from, and that metadata
 * puts it back byte for byte.
 *
 * The other specs stop at the folder (`delete-dialog.spec.ts`) or walk the app's
 * own virtual bin (`recycle-bin.spec.ts`), which is a catalogue for the drives it
 * manages and never touches the disk. Neither asks what the XDG trash holds, so
 * the promise "the Recycle Bin can undo this" had one check, in the hand-written
 * `scripts/linux-app-e2e.mjs`. It lives here so the packaged run of the suite --
 * `playwright.packaged.config.ts`, same files as the dev run -- carries it, and
 * the case can fail on the `.trashinfo` instead of on the list the window draws.
 *
 * It is skipped everywhere but the packaged Linux run: the trash layout, the
 * `gio trash` hand-off behind it and the F8 branch that fills it are Linux's,
 * and a dev server on another platform would be asserting about the wrong bin.
 */

const packaged = Boolean(process.env.OMNI_PACKAGED_APP);
const linux = process.platform === 'linux';

test.skip(
  !packaged || !linux,
  'the freedesktop trash and its .trashinfo exist in the packaged Linux run, not in a dev server elsewhere',
);

/** The bytes, so a truncated move or restore fails the case. */
const CONTENT = 'a la papelera\n';
/** Written once and never selected: the delete has to take the focused row. */
const KEPT = 'intacto.txt';

let workspace = '';

test.beforeEach(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-e2e-trash-'));
  await fs.writeFile(path.join(workspace, 'reciclado.txt'), CONTENT, 'utf8');
  await fs.writeFile(path.join(workspace, KEPT), 'intacto\n', 'utf8');
});

test.afterEach(async () => {
  if (workspace) await removeWorkspace(workspace);
});

/** The trash under `$XDG_DATA_HOME`, which is where the app's own fallback writes. */
const homeTrash = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'Trash');

async function exists(file: string) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** The file's text, or null while it is not there, so a wait can retry. */
async function readIfPresent(file: string) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** The top of the filesystem `dir` lives on, where a mount-local trash would sit. */
async function mountTopOf(dir: string) {
  let current = await fs.realpath(dir);
  const { dev } = await fs.stat(current);
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    if ((await fs.stat(parent)).dev !== dev) return current;
    current = parent;
  }
}

/**
 * Every trash that could hold something deleted from `dir`, home first.
 *
 * `gio trash` uses the home trash only when the file is on the home filesystem
 * and otherwise one at the top of the mount, while the app's fallback always
 * writes the home one. Both layouts hold `files/<name>` and
 * `info/<name>.trashinfo`, so the case looks in both instead of assuming which
 * path this run took.
 */
async function trashRootsFor(dir: string) {
  const top = await mountTopOf(dir);
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : '1000';
  const roots = [homeTrash, path.join(top, `.Trash-${uid}`), path.join(top, '.Trash', uid)];
  return [...new Set(roots)];
}

/** The entry for `name`, wherever this machine's trash put it, or null. */
async function findTrashEntry(dir: string, name: string) {
  for (const root of await trashRootsFor(dir)) {
    const file = path.join(root, 'files', name);
    const info = path.join(root, 'info', `${name}.trashinfo`);
    if ((await exists(info)) && (await exists(file))) return { root, file, info };
  }
  return null;
}

/**
 * The original path and deletion date the entry records.
 *
 * `Path` is URL-encoded per segment, which is how the app writes it and what the
 * spec asks for; decoding segment by segment keeps the separators and survives a
 * name that carries a stray `%`.
 */
async function readTrashInfo(info: string) {
  const text = await fs.readFile(info, 'utf8');
  if (!text.startsWith('[Trash Info]')) {
    throw new Error(`the trash entry has no [Trash Info] header: ${text.slice(0, 80)}`);
  }
  const pathLine = /^Path=(.*)$/m.exec(text);
  const dateLine = /^DeletionDate=(.*)$/m.exec(text);
  if (!pathLine) throw new Error('the trash entry names no original path');
  if (!dateLine) throw new Error('the trash entry records no deletion date');

  const original = pathLine[1]
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
  return { original, deletionDate: dateLine[1] };
}

/** Puts an entry back where its metadata says it came from, as a desktop trash does. */
async function restoreTrashEntry(entry: { file: string; info: string }) {
  const { original } = await readTrashInfo(entry.info);
  if (!path.isAbsolute(original)) throw new Error(`the trash entry names no absolute path: ${original}`);
  await fs.mkdir(path.dirname(original), { recursive: true });
  try {
    await fs.rename(entry.file, original);
  } catch (error) {
    // The trash can sit on another filesystem than the file it took.
    if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
    await fs.copyFile(entry.file, original);
    await fs.rm(entry.file, { force: true });
  }
  await fs.rm(entry.info, { force: true });
  return original;
}

/** Polls `produce` until it returns something truthy; the app moves the file off the queue. */
async function waitForValue<T>(produce: () => Promise<T | null>, label: string, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await produce();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Pins the Recycle Bin on before the app loads, so the engine reads it at boot. */
async function seedSettings(page: Page) {
  await page.addInitScript(
    ({ key, seed }: { key: string; seed: Record<string, unknown> }) => {
      localStorage.setItem(key, JSON.stringify(seed));
    },
    { key: SETTINGS_KEY, seed: { language: 'es', useRecycleBin: true } },
  );
}

/** Points the left panel at the scratch folder and waits for its rows. */
async function openWorkspace(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-name]').first()).toBeVisible({ timeout: BOOT_TIMEOUT_MS });

  // The corner of the bar is the bar itself: its middle can hold a crumb, whose
  // click navigates to that level instead of opening the editor.
  await page
    .locator('[data-path-bar]')
    .nth(0)
    .click({ position: { x: 4, y: 2 } });
  const input = page.locator('[data-path-input]');
  await expect(input).toHaveCount(1);
  await input.fill(workspace);
  await input.press('Enter');

  await expect(page.locator('[data-name="reciclado.txt"]').first()).toBeVisible();
  await expect(page.locator(`[data-name="${KEPT}"]`).first()).toBeVisible();
}

test('a deleted file reaches the trash and its entry restores it', async ({ page }) => {
  test.setTimeout(180_000);
  await seedSettings(page);
  await openWorkspace(page);

  const original = path.join(workspace, 'reciclado.txt');
  // A name left in the trash by an earlier run would let this case pass on
  // someone else's entry.
  expect(await findTrashEntry(workspace, 'reciclado.txt')).toBeNull();

  await page.locator('[data-name="reciclado.txt"]').first().click();
  await page.keyboard.press('F8');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // The window labels its confirm button with the key that presses it, in every
  // language, which is why this does not depend on the UI language.
  await dialog.getByRole('button', { name: /\(Enter\)/ }).click();
  await expect(dialog).toHaveCount(0);

  // The delete is a queued server job, so the folder is read until it runs.
  await expect.poll(() => readIfPresent(original), { timeout: 30_000 }).toBeNull();

  // The entry, its payload and its metadata: a trash that only moved the bytes
  // would leave a desktop unable to say where they came from.
  const entry = await waitForValue(
    () => findTrashEntry(workspace, 'reciclado.txt'),
    'the file to appear in the trash with its .trashinfo',
  );

  expect(await readIfPresent(entry.file), 'the trash holds the entry but not the bytes of the file').toBe(CONTENT);

  const info = await readTrashInfo(entry.info);
  expect(info.original, 'the .trashinfo has to name the folder the file came from').toBe(original);
  expect(info.deletionDate, 'the .trashinfo needs a date a restore can be built from').toMatch(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/,
  );

  // Restoring is the second half of the promise: what the metadata records has
  // to be enough to put the file back where it was, bytes included.
  const restored = await restoreTrashEntry(entry);
  expect(restored).toBe(original);
  expect(await readIfPresent(original)).toBe(CONTENT);
  expect(await findTrashEntry(workspace, 'reciclado.txt')).toBeNull();

  // The delete took the focused row and nothing else.
  expect(await readIfPresent(path.join(workspace, KEPT))).toBe('intacto\n');
});
