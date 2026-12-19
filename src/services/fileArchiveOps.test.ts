// @vitest-environment node
// The module writes bytes and gzips them; neither needs a DOM, and jsdom here
// has no CompressionStream, so TAR.GZ could not be exercised in it.
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPlatformInfo, type PlatformInfo } from './platform';
import type { FileItem } from '../types';
import {
  createArchiveOps,
  type ArchiveOpsDeps,
  type ExtractConflict,
  type ExtractConflictAnswer,
} from './fileArchiveOps';

function item(overrides: Partial<FileItem> = {}): FileItem {
  return {
    id: 'f1',
    driveId: 'C:',
    path: '\\',
    fullName: 'nota.txt',
    name: 'nota',
    ext: 'txt',
    isDirectory: false,
    size: 4,
    createdAt: '2024-01-01T00:00:00.000Z',
    modifiedAt: '2024-01-01T00:00:00.000Z',
    attributes: { readOnly: false, hidden: false, system: false, archive: false },
    ...overrides,
  };
}

/**
 * The module takes its whole world as arguments, so the test can describe a
 * virtual drive without a server, a mount or a real archive on disk.
 */
function harness(overrides: Partial<ArchiveOpsDeps> = {}) {
  const remembered: FileItem[] = [];
  const deps: ArchiveOpsDeps = {
    normalizePath: (path) => path.replace(/\\+$/, '') || '\\',
    getParentPath: (path) => path.split('\\').slice(0, -1).join('\\') || '\\',
    childAbsolutePath: (parent, name) => `${parent === '\\' ? '' : parent}\\${name}`,
    absoluteForDrive: (_driveId, path) => path,
    realAbsolutePath: (file) => `${!file.path || file.path === '\\' ? '' : file.path}\\${file.fullName}`,
    realEntryName: (file) => file.fullName ?? '',
    isSystemDrive: () => false,
    getFiles: () => [],
    readFileBytes: async () => new TextEncoder().encode('hola'),
    createDirectory: () => item(),
    callServerFs: async () => null,
    lastCallError: () => 'el servidor rechazó la carpeta',
    rememberFile: (entry) => remembered.push(entry),
    saveToStorage: () => {},
    loadSystemDriveDirectory: async () => true,
    ...overrides,
  };
  return { ops: createArchiveOps(deps), remembered };
}

/**
 * The Linux spelling, mirroring `fileListing`: the mount point and the archive are
 * POSIX paths, while the levels inside the archive keep the `\` that every archive
 * entry is addressed with. `normalizePath` here reproduces the real one's habit of
 * turning a `\` in a POSIX path into `/`, which is what made a subfolder look like
 * it belonged to a different archive.
 */
function posixPath(path: string): string {
  const collapsed = path.replace(/\\+/g, '/').trim();
  return collapsed.replace(/\/+$/, '') || (collapsed.startsWith('/') ? '/' : '');
}

function posixHarness(overrides: Partial<ArchiveOpsDeps> = {}) {
  return harness({
    normalizePath: posixPath,
    getParentPath: (path) => {
      const norm = posixPath(path);
      if (norm === '/') return '';
      const slash = norm.lastIndexOf('/');
      return slash <= 0 ? '/' : norm.slice(0, slash);
    },
    childAbsolutePath: (parent, name) => `${parent === '/' ? '' : parent}/${name}`,
    absoluteForDrive: (_driveId, path) => path,
    realAbsolutePath: (file) => `${file.path === '/' ? '' : file.path}/${file.fullName}`,
    ...overrides,
  });
}

describe('fileArchiveOps', () => {
  it('has nothing mounted until an archive is opened', () => {
    const { ops } = harness();
    expect(ops.findArchive('C:', '\\copia.zip')).toBeUndefined();
    expect(ops.getArchiveSource('C:', '\\copia.zip')).toBeUndefined();
    expect(ops.findMountedItem('archive_C_\\copia.zip\\a.txt')).toBeUndefined();
  });

  it('writes a created TAR into the catalogue', async () => {
    const { ops, remembered } = harness();
    const created = await ops.createArchive([item()], 'copia', 'C:', '\\', 'TAR');
    expect(created.fullName).toBe('copia.tar');
    expect(created.contentEncoding).toBe('base64');
    expect(created.size).toBeGreaterThan(0);
    expect(remembered).toEqual([created]);
  });

  it('names the file after the format that was actually written', async () => {
    const { ops } = harness();
    const created = await ops.createArchive([item()], 'copia.zip', 'C:', '\\', 'TAR.GZ');
    expect(created.fullName).toBe('copia.tar.gz');
  });

  it('refuses to overwrite a name the panel already lists', async () => {
    const { ops, remembered } = harness({ getFiles: () => [item({ fullName: 'copia.tar' })] });
    await expect(ops.createArchive([item()], 'copia', 'C:', '\\', 'TAR')).rejects.toThrow('copia.tar');
    expect(remembered).toHaveLength(0);
  });

  it('spells a POSIX mount and its two levels with the mount separator', async () => {
    const bytes = await zipBytes({ 'carpeta/dentro.txt': 'hola' });
    const { ops } = posixHarness({ readFileBytes: async () => bytes });
    const source = item({
      id: 'zip',
      driveId: 'real_vol',
      path: '/mnt/vol',
      fullName: 'demo.zip',
      name: 'demo',
      ext: 'zip',
      size: bytes.length,
    });

    await expect(ops.openArchive(source)).resolves.toBe('/mnt/vol/demo.zip');

    const mount = ops.findArchive('real_vol', '/mnt/vol/demo.zip/carpeta');
    expect(mount?.root).toBe('/mnt/vol/demo.zip');
    // The entry lives one level down, and that level is spelled like the mount:
    // no backslash survives into a path the catalogue looks a listing up by.
    expect(mount?.items.find((entry) => entry.fullName === 'dentro.txt')?.path).toBe('/mnt/vol/demo.zip/carpeta');
    expect(ops.getArchiveSource('real_vol', '/mnt/vol/demo.zip/carpeta')?.id).toBe('zip');
  });

  it('keeps the archive boundary after a POSIX root', async () => {
    const bytes = await zipBytes({ 'nota.txt': 'hola' });
    const { ops } = posixHarness({ readFileBytes: async () => bytes });
    const source = item({
      id: 'zip',
      driveId: 'real_vol',
      path: '/mnt/vol',
      fullName: 'demo.zip',
      name: 'demo',
      ext: 'zip',
    });

    await ops.openArchive(source);

    // The mount itself, and a path inside it, both belong to it.
    expect(ops.findArchive('real_vol', '/mnt/vol/demo.zip')?.root).toBe('/mnt/vol/demo.zip');
    expect(ops.findArchive('real_vol', '/mnt/vol/demo.zip/sub')?.root).toBe('/mnt/vol/demo.zip');
    // A sibling whose name merely starts the same way does not.
    expect(ops.findArchive('real_vol', '/mnt/vol/demo.zip.old')).toBeUndefined();
    expect(ops.findArchive('real_vol', '/mnt/vol/demozilla.zip')).toBeUndefined();
  });

  it('writes bytes into a virtual folder and keeps them as base64', async () => {
    const { ops, remembered } = harness();
    const written = await ops.writeBytes('C:', '\\', 'carpeta\\saludo.txt', new TextEncoder().encode('hola'));
    expect(written.path).toBe('\\carpeta');
    expect(written.fullName).toBe('saludo.txt');
    expect(written.name).toBe('saludo');
    expect(written.ext).toBe('txt');
    expect(written.size).toBe(4);
    expect(written.content).toBe('aG9sYQ==');
    expect(remembered).toEqual([written]);
  });
});

async function zipBytes(files: Record<string, string>, date?: Date): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text, date ? { date } : undefined);
  return zip.generateAsync({ type: 'uint8array' });
}

/**
 * An extraction into a virtual destination folder, with the answers a prompt
 * would give in order. The catalogue is the listed folder: what is written into
 * it joins the same array, so a second conflict sees the first one's result.
 */
async function extraction(
  existing: FileItem[],
  answers: ExtractConflictAnswer[],
  files: Record<string, string> = { 'nota.txt': 'hola', 'sub/dentro.txt': 'dentro' },
  date?: Date,
) {
  const bytes = await zipBytes(files, date);
  const catalogue = [...existing];
  const written: FileItem[] = [];
  const asked: ExtractConflict[] = [];
  const { ops } = harness({
    getFiles: (_driveId, path) => catalogue.filter((file) => file.path === path),
    readFileBytes: async () => bytes,
    rememberFile: (entry) => {
      written.push(entry);
      catalogue.push(entry);
    },
  });
  const source = item({ id: 'zip', driveId: 'C:', fullName: 'demo.zip', name: 'demo', ext: 'zip', size: bytes.length });
  const run = () =>
    ops.extractArchive(source, 'C:', '\\dest', undefined, {
      onConflict: async (conflict) => {
        asked.push(conflict);
        return answers.shift() ?? { action: 'skip', applyToAll: false };
      },
    });
  return { run, asked, written, catalogue };
}

describe('fileArchiveOps on a case-sensitive root', () => {
  const platform = (caseSensitive: boolean, separator: '/' | '\\'): PlatformInfo => ({
    platform: caseSensitive ? 'linux' : 'win32',
    caseSensitive,
    separator,
    capabilities: { paths: true, volumes: true, cleanup: true, trash: true, openWith: true },
  });

  afterEach(() => {
    setPlatformInfo(platform(false, '\\'));
  });

  it('keeps two archives apart when their names differ only in case', async () => {
    setPlatformInfo(platform(true, '/'));
    const bytes = await zipBytes({ 'nota.txt': 'hola' });
    const { ops } = posixHarness({ readFileBytes: async () => bytes });
    const source = item({
      id: 'zip',
      driveId: 'real_vol',
      path: '/mnt/vol',
      fullName: 'demo.zip',
      name: 'demo',
      ext: 'zip',
    });

    await ops.openArchive(source);

    expect(ops.findArchive('real_vol', '/mnt/vol/demo.zip/carpeta')?.root).toBe('/mnt/vol/demo.zip');
    // `/mnt/vol/Demo.zip` is another file on this filesystem, not this mount.
    expect(ops.findArchive('real_vol', '/mnt/vol/Demo.zip')).toBeUndefined();
    expect(ops.findArchive('real_vol', '/mnt/vol/Demo.zip/carpeta')).toBeUndefined();
  });

  it('still folds case on a Windows drive', async () => {
    setPlatformInfo(platform(false, '\\'));
    const bytes = await zipBytes({ 'nota.txt': 'hola' });
    const { ops } = harness({ readFileBytes: async () => bytes });
    const source = item({
      id: 'zip',
      driveId: 'C:',
      path: 'C:\\vol',
      fullName: 'demo.zip',
      name: 'demo',
      ext: 'zip',
    });

    await ops.openArchive(source);

    expect(ops.findArchive('C:', 'c:\\vol\\DEMO.zip\\carpeta')?.root).toBe('C:\\vol\\demo.zip');
  });

  it('writes an extracted member one level down on a POSIX destination', async () => {
    setPlatformInfo(platform(true, '/'));
    const bytes = await zipBytes({ 'sub/dentro.txt': 'hola' });
    const written: FileItem[] = [];
    const { ops } = posixHarness({
      readFileBytes: async () => bytes,
      rememberFile: (entry) => written.push(entry),
    });
    const source = item({
      id: 'zip',
      driveId: 'real_vol',
      path: '/mnt/vol',
      fullName: 'demo.zip',
      name: 'demo',
      ext: 'zip',
      size: bytes.length,
    });

    await ops.extractArchive(source, 'real_vol', '/mnt/vol/dest');

    // The member is `sub/dentro.txt`. Its levels are archive vocabulary and come
    // back backslash-joined, so the catalogue only records it in `sub` if they are
    // joined with the destination's own separator; a single child flattened it.
    expect(written.map((file) => [file.path, file.fullName])).toEqual([['/mnt/vol/dest/sub', 'dentro.txt']]);
  });
});

describe('fileArchiveOps extraction conflicts', () => {
  const taken = (overrides: Partial<FileItem> = {}) =>
    item({ path: '\\dest', fullName: 'nota.txt', name: 'nota', size: 2, content: 'b2xk', ...overrides });

  it('asks once with both sides of the name that is taken', async () => {
    const { run, asked } = await extraction([taken()], [{ action: 'skip', applyToAll: false }]);

    await run();

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      entry: 'nota.txt',
      name: 'nota.txt',
      destination: '\\dest\\nota.txt',
      sourceSize: 4,
      destinationSize: 2,
    });
  });

  it('gives the prompt the destination date the server reports', async () => {
    const bytes = await zipBytes({ 'nota.txt': 'hola' });
    const modified = 1_700_000_000_000;
    const asked: ExtractConflict[] = [];
    const onDisk = { entries: [{ path: '\\dest\\nota.txt', name: 'nota.txt', isDirectory: false, size: 2, modified }] };
    const { ops } = harness({
      isSystemDrive: () => true,
      readFileBytes: async () => bytes,
      callServerFs: async () => onDisk,
    });
    const source = item({ driveId: 'C:', fullName: 'demo.zip', name: 'demo', ext: 'zip' });

    await ops.extractArchive(source, 'C:', '\\dest', undefined, {
      onConflict: async (conflict) => {
        asked.push(conflict);
        return { action: 'skip', applyToAll: false };
      },
    });

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ destinationSize: 2, destinationModified: modified });
  });

  it('marks the conflict identical only when the date matches as well', async () => {
    // A ZIP states its dates to the even second, so the member is dated on one.
    const stated = new Date(2020, 4, 6, 7, 8, 10);
    const ask = async (existing: FileItem) => {
      const { run, asked } = await extraction(
        [existing],
        [{ action: 'skip', applyToAll: false }],
        { 'nota.txt': 'hola' },
        stated,
      );
      await run();
      return asked;
    };
    const at = (overrides: Partial<FileItem> = {}) => taken({ modifiedAt: stated.toISOString(), ...overrides });

    const [same] = await ask(at({ size: 4 }));
    const [otherDate] = await ask(at({ size: 4, modifiedAt: new Date(stated.getTime() - 60_000).toISOString() }));
    const [otherSize] = await ask(at({ size: 9 }));

    expect(same.identical, 'the same size and date is the same file').toBe(true);
    expect(otherDate.identical, 'a minute apart is a different file').toBe(false);
    expect(otherSize.identical, 'a different size is a different file').toBe(false);
  });

  it('leaves the file and the rest of the archive alone when told to skip', async () => {
    const existing = taken();
    const { run, written } = await extraction([existing], [{ action: 'skip', applyToAll: false }]);

    await run();

    expect(written.map((file) => file.fullName)).toEqual(['dentro.txt']);
    expect(existing.content).toBe('b2xk');
  });

  it('replaces the listed entry in place instead of adding a second one', async () => {
    const existing = taken();
    const { run, written } = await extraction([existing], [{ action: 'overwrite', applyToAll: false }]);

    await run();

    expect(existing.content).toBe('aG9sYQ==');
    expect(existing.size).toBe(4);
    expect(written.map((file) => file.fullName)).toEqual(['dentro.txt']);
  });

  it('keeps both by writing the member under the next free name', async () => {
    const existing = taken();
    const { run, written } = await extraction([existing], [{ action: 'rename', applyToAll: false }]);

    await run();

    expect(written.map((file) => file.fullName)).toEqual(['nota (2).txt', 'dentro.txt']);
    expect(existing.fullName).toBe('nota.txt');
  });

  it('renames the old file aside and keeps the member at its own name', async () => {
    const existing = taken();
    const { run, written } = await extraction([existing], [{ action: 'rename-old', applyToAll: false }]);

    await run();

    expect(existing.fullName).toBe('nota (2).txt');
    expect(written.map((file) => file.fullName)).toEqual(['nota.txt', 'dentro.txt']);
  });

  it('overwrites when either the size or the date says the file is different', async () => {
    // The date the archive states, so one of these can match it exactly.
    const stated = new Date(2020, 4, 6, 7, 8, 10);
    const identical = taken({ size: 4, modifiedAt: stated.toISOString() });
    const otherDate = taken({ size: 4, modifiedAt: new Date(stated.getTime() - 60_000).toISOString() });
    const otherSize = taken({ size: 9, modifiedAt: stated.toISOString() });
    // A fresh answer per run: the helper shifts the array, so sharing one would
    // leave the later extractions answering with the default skip.
    const answer = (): ExtractConflictAnswer[] => [{ action: 'overwrite-if-different', applyToAll: false }];

    await (await extraction([identical], answer(), { 'nota.txt': 'hola' }, stated)).run();
    await (await extraction([otherDate], answer(), { 'nota.txt': 'hola' }, stated)).run();
    await (await extraction([otherSize], answer(), { 'nota.txt': 'hola' }, stated)).run();

    expect(identical.content, 'the same size and date needs no rewrite').toBe('b2xk');
    expect(otherDate.content, 'the same size with another date is a different file').toBe('aG9sYQ==');
    expect(otherSize.content, 'a different size is a different file').toBe('aG9sYQ==');
  });

  it('applies one answer to every later conflict when asked to', async () => {
    const existing = [taken({ fullName: 'a.txt', name: 'a' }), taken({ fullName: 'b.txt', name: 'b' })];
    const { run, asked, written } = await extraction(existing, [{ action: 'skip', applyToAll: true }], {
      'a.txt': 'aaaa',
      'b.txt': 'bbbb',
    });

    await run();

    expect(asked).toHaveLength(1);
    expect(written).toHaveLength(0);
  });

  it('keeps refusing the name when nobody can answer', async () => {
    const bytes = await zipBytes({ 'nota.txt': 'hola' });
    const { ops } = harness({
      getFiles: (_driveId, path) => (path === '\\dest' ? [taken()] : []),
      readFileBytes: async () => bytes,
    });
    const source = item({ driveId: 'C:', fullName: 'demo.zip', name: 'demo', ext: 'zip' });

    await expect(ops.extractArchive(source, 'C:', '\\dest')).rejects.toThrow('nota.txt');
  });
});

describe('fileArchiveOps native Android ZIP creation', () => {
  const androidPlatform: PlatformInfo = {
    platform: 'android',
    caseSensitive: true,
    separator: '/',
    capabilities: { paths: true, volumes: true, cleanup: false, trash: false, openWith: true },
  };
  const windowsPlatform: PlatformInfo = {
    platform: 'win32',
    caseSensitive: false,
    separator: '\\',
    capabilities: { paths: true, volumes: true, cleanup: true, trash: true, openWith: true },
  };

  const androidHarness = (overrides: Partial<ArchiveOpsDeps> = {}) =>
    harness({
      normalizePath: (path) => path.replace(/\/+$/, '') || '/',
      getParentPath: (path) => {
        const trimmed = path.replace(/\/+$/, '');
        const slash = trimmed.lastIndexOf('/');
        return slash <= 0 ? '/' : trimmed.slice(0, slash);
      },
      childAbsolutePath: (parent, name) => `${parent === '/' ? '' : parent}/${name}`,
      absoluteForDrive: (_driveId, path) => path,
      realAbsolutePath: (file) => `${file.path === '/' ? '' : file.path}/${file.fullName}`,
      realEntryName: (file) => file.fullName ?? '',
      isSystemDrive: () => true,
      ...overrides,
    });

  const androidItem = (overrides: Partial<FileItem> = {}) =>
    item({ driveId: 'android', path: '/storage/emulated/0/Download', ...overrides });

  afterEach(() => {
    setPlatformInfo(windowsPlatform);
    vi.unstubAllGlobals();
  });

  it('refuses a source name the extractor would reject before starting the job', async () => {
    setPlatformInfo(androidPlatform);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { ops } = androidHarness();

    await expect(
      ops.createArchive(
        [androidItem({ fullName: 'malo?.txt', name: 'malo?', ext: 'txt' })],
        'copia',
        'android',
        '/storage/emulated/0/Download',
        'ZIP',
      ),
    ).rejects.toThrow('malo?.txt');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a forbidden name inside a folder before the native job starts', async () => {
    setPlatformInfo(androidPlatform);
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (
        url.includes(`/api/list?driveId=android&path=${encodeURIComponent('/storage/emulated/0/Download/Carpeta')}`)
      ) {
        const child = androidItem({
          fullName: 'CON.txt',
          name: 'CON',
          ext: 'txt',
          path: '/storage/emulated/0/Download/Carpeta',
        });
        return new Response(JSON.stringify([child]), { status: 200 });
      }
      throw new Error('Unexpected request: ' + url);
    });
    const { ops } = androidHarness();
    const folder = androidItem({ fullName: 'Carpeta', name: 'Carpeta', ext: '', isDirectory: true });

    await expect(
      ops.createArchive([folder], 'copia', 'android', '/storage/emulated/0/Download', 'ZIP'),
    ).rejects.toThrow('CON.txt');
    expect(calls.some((url) => url.includes('/api/archives/zip/create'))).toBe(false);
  });

  it('refuses entries that collide when case is ignored', async () => {
    setPlatformInfo(androidPlatform);
    vi.stubGlobal('fetch', vi.fn());
    const { ops } = androidHarness();
    const sources = [
      androidItem({ id: 'a', fullName: 'Nota.txt', name: 'Nota', ext: 'txt' }),
      androidItem({ id: 'b', fullName: 'nota.txt', name: 'nota', ext: 'txt' }),
    ];

    await expect(ops.createArchive(sources, 'copia', 'android', '/storage/emulated/0/Download', 'ZIP')).rejects.toThrow(
      'nota.txt',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops before starting the native job when the task is aborted during validation', async () => {
    setPlatformInfo(androidPlatform);
    const controller = new AbortController();
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/api/list')) {
        controller.abort();
        return new Response(JSON.stringify([]), { status: 200 });
      }
      throw new Error('Unexpected request: ' + url);
    });
    const { ops } = androidHarness();
    const folder = androidItem({ fullName: 'Carpeta', name: 'Carpeta', ext: '', isDirectory: true });

    await expect(
      ops.createArchive([folder], 'copia', 'android', '/storage/emulated/0/Download', 'ZIP', {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/abort/i);
    expect(calls.some((url) => url.includes('/api/archives/zip/create'))).toBe(false);
  });

  it('reports a cancelled native extraction as cancelled, not as a corrupt archive', async () => {
    setPlatformInfo(androidPlatform);
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/archives/zip/list')) {
        return new Response(
          JSON.stringify({ entries: [{ name: 'nota.txt', dir: false, size: 4, modified: 1_700_000_000_000 }] }),
          { status: 200 },
        );
      }
      if (url.includes('/api/archives/zip/extract-entry')) {
        return new Response(JSON.stringify({ ok: true, jobId: 'zx-1' }), { status: 200 });
      }
      if (url.includes('/api/archives/zip/job')) {
        return new Response(JSON.stringify({ ok: true, status: 'cancelled', bytesDone: 0, bytesTotal: 4 }), {
          status: 200,
        });
      }
      if (url.includes('/api/archives/zip/cancel')) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      throw new Error('Unexpected request: ' + url);
    });
    const { ops } = androidHarness();
    const source = androidItem({ fullName: 'demo.zip', name: 'demo', ext: 'zip' });

    await expect(ops.extractArchive(source, 'android', '/storage/emulated/0/Download/dest')).rejects.toThrow(
      'ZIP job cancelled',
    );
  });

  it('starts the native job once every name is accepted', async () => {
    setPlatformInfo(androidPlatform);
    const requests: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.includes('/api/list')) {
        const child = androidItem({
          fullName: 'dentro.txt',
          name: 'dentro',
          ext: 'txt',
          path: '/storage/emulated/0/Download/Carpeta',
        });
        return new Response(JSON.stringify([child]), { status: 200 });
      }
      if (url.includes('/api/archives/zip/create')) {
        return new Response(JSON.stringify({ ok: true, jobId: 'zc-1' }), { status: 200 });
      }
      if (url.includes('/api/archives/zip/job')) {
        return new Response(
          JSON.stringify({ ok: true, status: 'done', bytesDone: 3, bytesTotal: 3, currentEntry: '' }),
          { status: 200 },
        );
      }
      throw new Error('Unexpected request: ' + url);
    });
    let statCalls = 0;
    const { ops } = androidHarness({
      callServerFs: async () => {
        statCalls++;
        return statCalls === 1 ? null : { entries: [{ size: 321, modified: 1_700_000_000_000 }] };
      },
    });
    const folder = androidItem({ fullName: 'Carpeta', name: 'Carpeta', ext: '', isDirectory: true });

    const created = await ops.createArchive([folder], 'copia', 'android', '/storage/emulated/0/Download', 'ZIP');

    expect(created.fullName).toBe('copia.zip');
    expect(created.size).toBe(321);
    expect(requests.some((request) => request.url.includes('/api/archives/zip/create'))).toBe(true);
    expect(requests.some((request) => /\/api\/archives\/zip\/job\?id=zc-/.test(request.url))).toBe(true);
  });
});
