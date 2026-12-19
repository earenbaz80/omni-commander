// @vitest-environment node
// The Android ZIP bridge and archive flow do not need a DOM; Node has the
// Response and URL classes that androidApi uses.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAndroidBackend, type AndroidBridge } from './androidApi';
import { setPlatformInfo, type PlatformInfo } from './platform';
import {
  createArchiveOps,
  type ArchiveOpsDeps,
  type ExtractConflict,
  type ExtractConflictAnswer,
} from './fileArchiveOps';
import type { FileItem } from '../types';

type ZipStatus = {
  status: 'running' | 'done' | 'error' | 'cancelled';
  bytesDone?: number;
  bytesTotal?: number;
  currentEntry?: string;
  error?: string;
  code?: string;
};

type ZipEntryInfo = { name: string; dir: boolean; size: number; modified: number };
type FileInfo = { isDirectory: boolean; size: number; modified: number };

type JobRecord = {
  statuses: ZipStatus[];
  polls: number;
  target?: string;
  size?: number;
  modified?: number;
};

function fakeAndroid() {
  const calls = {
    create: [] as Array<{ jobId: string; sources: string[]; path: string; overwrite: boolean }>,
    extract: [] as Array<{ jobId: string; path: string; entry: string; destination: string; overwrite: boolean }>,
    cancel: [] as string[],
    pause: [] as Array<{ jobId: string; paused: boolean }>,
  };
  const files = new Map<string, FileInfo>();
  const listings = new Map<string, FileItem[]>();
  const zipListings = new Map<string, ZipEntryInfo[]>();
  const jobs = new Map<string, JobRecord>();
  const queuedCreate: ZipStatus[][] = [];
  const queuedExtract: ZipStatus[][] = [];

  const snapshot = (jobId: string) => {
    const job = jobs.get(jobId);
    if (!job) {
      return JSON.stringify({
        ok: true,
        id: jobId,
        status: 'done',
        bytesDone: 0,
        bytesTotal: 0,
        currentEntry: '',
        error: '',
      });
    }
    const status = job.statuses[Math.min(job.polls, job.statuses.length - 1)];
    job.polls += 1;
    if (status.status === 'done' && job.target) {
      files.set(job.target, {
        isDirectory: false,
        size: job.size ?? status.bytesDone ?? 0,
        modified: job.modified ?? 1_700_000_000_000,
      });
    }
    return JSON.stringify({
      ok: true,
      id: jobId,
      status: status.status,
      bytesDone: status.bytesDone ?? 0,
      bytesTotal: status.bytesTotal ?? 0,
      currentEntry: status.currentEntry ?? '',
      error: status.error ?? '',
      ...(status.code ? { code: status.code } : {}),
    });
  };

  const bridge: AndroidBridge = {
    roots: () => JSON.stringify([{ id: 'android', root: '/storage/emulated/0' }]),
    list: (path) => JSON.stringify(listings.get(path) ?? []),
    stat: (path) => {
      const entry = files.get(path);
      if (!entry) return JSON.stringify({ ok: true, exists: false });
      return JSON.stringify({
        ok: true,
        exists: true,
        name: path.split('/').pop(),
        isDirectory: entry.isDirectory,
        size: entry.size,
        modified: entry.modified,
      });
    },
    mkdir: (path) => {
      if (!files.has(path)) files.set(path, { isDirectory: true, size: 0, modified: 0 });
      return JSON.stringify({ ok: true, path });
    },
    writeText: (path) => JSON.stringify({ ok: true, path }),
    writeBase64: (path) => {
      files.set(path, { isDirectory: false, size: 0, modified: Date.now() });
      return JSON.stringify({ ok: true, path });
    },
    readBase64: () => JSON.stringify({ ok: true, data: '' }),
    hash: () => JSON.stringify({ ok: true }),
    rename: (path, newName) => {
      const parent = path.replace(/[^/]+$/, '');
      const entry = files.get(path);
      if (entry) files.set(`${parent}${newName}`, entry);
      return JSON.stringify({ ok: true, path: `${parent}${newName}` });
    },
    deletePath: () => JSON.stringify({ ok: true }),
    copyPath: () => JSON.stringify({ ok: true }),
    movePath: () => JSON.stringify({ ok: true }),
    tree: () => JSON.stringify({ ok: true }),
    treeSize: () => JSON.stringify({ ok: true }),
    userFolders: () => JSON.stringify([]),
    systemStats: () => JSON.stringify({ ok: true }),
    storageForPath: () => JSON.stringify({ ok: true }),
    openWith: () => JSON.stringify({ ok: true }),
    shareFiles: () => JSON.stringify({ ok: true }),
    zipList: (path) => JSON.stringify({ ok: true, entries: zipListings.get(path) ?? [] }),
    zipStartCreate: (jobId, sourcesJson, archivePath, overwrite) => {
      calls.create.push({ jobId, sources: JSON.parse(sourcesJson) as string[], path: archivePath, overwrite });
      jobs.set(jobId, {
        statuses: queuedCreate.shift() ?? [{ status: 'done' }],
        polls: 0,
        target: archivePath,
        size: 88,
        modified: 1_700_000_000_000,
      });
      return JSON.stringify({ ok: true, id: jobId, status: 'running' });
    },
    zipStartExtractEntry: (jobId, archivePath, entry, destination, overwrite) => {
      calls.extract.push({ jobId, path: archivePath, entry, destination, overwrite });
      jobs.set(jobId, {
        statuses: queuedExtract.shift() ?? [{ status: 'done' }],
        polls: 0,
        target: destination,
      });
      return JSON.stringify({ ok: true, id: jobId, status: 'running' });
    },
    zipJob: (jobId) => snapshot(jobId),
    zipCancelJob: (jobId) => {
      calls.cancel.push(jobId);
      return JSON.stringify({ ok: true, id: jobId, status: 'cancelled' });
    },
    zipPauseJob: (jobId, paused) => {
      calls.pause.push({ jobId, paused });
      return JSON.stringify({ ok: true, id: jobId });
    },
  };

  return {
    bridge,
    calls,
    files,
    listings,
    zipListings,
    queueCreate: (statuses: ZipStatus[]) => queuedCreate.push(statuses),
    queueExtract: (statuses: ZipStatus[]) => queuedExtract.push(statuses),
  };
}

function connectFakeBridge(bridge: AndroidBridge) {
  const backend = createAndroidBackend(bridge);
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'https://appassets.omnicommander.local/');
    const method = (init?.method || 'GET').toUpperCase();
    return backend.handle(url.pathname, url.searchParams, method, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { backend, fetchMock };
}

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

function androidItem(overrides: Partial<FileItem> = {}): FileItem {
  return {
    id: 'f1',
    driveId: 'android',
    path: '/storage/emulated/0/Download',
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

function androidHarness(overrides: Partial<ArchiveOpsDeps> = {}) {
  const remembered: FileItem[] = [];
  const ops = createArchiveOps({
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
    getFiles: () => [],
    readFileBytes: async () => new Uint8Array(0),
    createDirectory: () => androidItem(),
    callServerFs: async (route, body) => {
      const response = await fetch(`/api/fs/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.ok ? response.json() : null;
    },
    lastCallError: () => 'el puente rechazó la operación',
    rememberFile: (entry) => remembered.push(entry),
    saveToStorage: () => {},
    loadSystemDriveDirectory: async () => true,
    ...overrides,
  });
  return { ops, remembered };
}

afterEach(() => {
  setPlatformInfo(windowsPlatform);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/archives/zip routes', () => {
  async function post(
    bridge: AndroidBridge,
    path: string,
    body: unknown,
    backend = createAndroidBackend(bridge),
  ): Promise<Response> {
    return backend.handle(path, new URLSearchParams(), 'POST', { body: JSON.stringify(body) });
  }

  it('lists entries through the bridge and refuses a missing path', async () => {
    const fake = fakeAndroid();
    const zipList = vi
      .spyOn(fake.bridge, 'zipList')
      .mockReturnValue(JSON.stringify({ ok: true, entries: [{ name: 'a.txt', dir: false, size: 4, modified: 123 }] }));
    const backend = createAndroidBackend(fake.bridge);

    const listed = await post(
      fake.bridge,
      '/api/archives/zip/list',
      { path: '/storage/emulated/0/Download/demo.zip' },
      backend,
    );

    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      entries: [{ name: 'a.txt', dir: false, size: 4, modified: 123 }],
    });
    expect(zipList).toHaveBeenCalledWith('/storage/emulated/0/Download/demo.zip');

    const missing = await post(fake.bridge, '/api/archives/zip/list', {}, backend);
    expect(missing.status).toBe(400);
    expect(zipList).toHaveBeenCalledTimes(1);
  });

  it('starts create and extract-entry jobs with the required fields', async () => {
    const fake = fakeAndroid();
    const startCreate = vi.spyOn(fake.bridge, 'zipStartCreate');
    const startExtract = vi.spyOn(fake.bridge, 'zipStartExtractEntry');
    const backend = createAndroidBackend(fake.bridge);

    const created = await post(
      fake.bridge,
      '/api/archives/zip/create',
      {
        jobId: 'zc-1',
        path: '/storage/emulated/0/Download/copia.zip',
        sources: ['/storage/emulated/0/Download/a.txt', '/storage/emulated/0/Download/b.txt'],
        overwrite: true,
      },
      backend,
    );
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ ok: true, jobId: 'zc-1' });
    expect(startCreate).toHaveBeenCalledWith(
      'zc-1',
      JSON.stringify(['/storage/emulated/0/Download/a.txt', '/storage/emulated/0/Download/b.txt']),
      '/storage/emulated/0/Download/copia.zip',
      true,
    );

    const extracted = await post(
      fake.bridge,
      '/api/archives/zip/extract-entry',
      {
        jobId: 'zx-1',
        path: '/storage/emulated/0/Download/demo.zip',
        entry: 'sub/a.txt',
        destination: '/storage/emulated/0/Download/dest/a.txt',
        overwrite: true,
      },
      backend,
    );
    expect(extracted.status).toBe(200);
    expect(await extracted.json()).toEqual({ ok: true, jobId: 'zx-1' });
    expect(startExtract).toHaveBeenCalledWith(
      'zx-1',
      '/storage/emulated/0/Download/demo.zip',
      'sub/a.txt',
      '/storage/emulated/0/Download/dest/a.txt',
      true,
    );

    const badCreate = await post(fake.bridge, '/api/archives/zip/create', { jobId: 'zc-2', path: '/x.zip' }, backend);
    expect(badCreate.status).toBe(400);
    const badExtract = await post(
      fake.bridge,
      '/api/archives/zip/extract-entry',
      { jobId: 'zx-2', path: '/x.zip', entry: 'a.txt' },
      backend,
    );
    expect(badExtract.status).toBe(400);
    expect(startCreate).toHaveBeenCalledTimes(1);
    expect(startExtract).toHaveBeenCalledTimes(1);
  });

  it('returns bridge errors with their status from the zip routes', async () => {
    const fake = fakeAndroid();
    vi.spyOn(fake.bridge, 'zipStartCreate').mockReturnValue(
      JSON.stringify({ ok: false, status: 409, error: 'A file with that name already exists' }),
    );
    const backend = createAndroidBackend(fake.bridge);

    const response = await post(
      fake.bridge,
      '/api/archives/zip/create',
      {
        jobId: 'zc-1',
        path: '/storage/emulated/0/Download/copia.zip',
        sources: ['/storage/emulated/0/Download/a.txt'],
      },
      backend,
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'A file with that name already exists' });
  });

  it('reads a job snapshot and maps a missing job to 404', async () => {
    const fake = fakeAndroid();
    const zipJob = vi
      .spyOn(fake.bridge, 'zipJob')
      .mockReturnValue(
        JSON.stringify({ ok: true, id: 'zc-1', status: 'running', bytesDone: 2, bytesTotal: 4, currentEntry: 'a.txt' }),
      );
    const backend = createAndroidBackend(fake.bridge);

    const got = await backend.handle('/api/archives/zip/job', new URLSearchParams('id=zc-1'), 'GET');
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({
      ok: true,
      id: 'zc-1',
      status: 'running',
      bytesDone: 2,
      bytesTotal: 4,
      currentEntry: 'a.txt',
    });
    expect(zipJob).toHaveBeenCalledWith('zc-1');

    const missingId = await backend.handle('/api/archives/zip/job', new URLSearchParams(), 'GET');
    expect(missingId.status).toBe(400);

    zipJob.mockReturnValue(JSON.stringify({ ok: false, status: 404, error: 'Unknown job' }));
    const unknown = await backend.handle('/api/archives/zip/job', new URLSearchParams('id=missing'), 'GET');
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'Unknown job' });
  });

  it('cancels, pauses and resumes jobs through the bridge', async () => {
    const fake = fakeAndroid();
    const cancel = vi.spyOn(fake.bridge, 'zipCancelJob');
    const pause = vi.spyOn(fake.bridge, 'zipPauseJob');
    const backend = createAndroidBackend(fake.bridge);

    const cancelled = await post(fake.bridge, '/api/archives/zip/cancel', { jobId: 'zc-1' }, backend);
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toEqual({ ok: true });
    expect(cancel).toHaveBeenCalledWith('zc-1');

    const badCancel = await post(fake.bridge, '/api/archives/zip/cancel', {}, backend);
    expect(badCancel.status).toBe(400);
    expect(cancel).toHaveBeenCalledTimes(1);

    const paused = await post(fake.bridge, '/api/archives/extract/pause', { job: 'zc-1' }, backend);
    expect(paused.status).toBe(200);
    expect(await paused.json()).toEqual({ ok: true });
    expect(pause).toHaveBeenLastCalledWith('zc-1', true);

    const resumed = await post(fake.bridge, '/api/archives/extract/resume', { job: 'zc-1' }, backend);
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toEqual({ ok: true });
    expect(pause).toHaveBeenLastCalledWith('zc-1', false);

    const badPause = await post(fake.bridge, '/api/archives/extract/pause', {}, backend);
    expect(badPause.status).toBe(400);
    expect(pause).toHaveBeenCalledTimes(2);
  });
});

describe('fileArchiveOps native Android flow with a fake bridge', () => {
  it('creates a native ZIP, reports progress and keeps the file the bridge stats', async () => {
    setPlatformInfo(androidPlatform);
    const fake = fakeAndroid();
    connectFakeBridge(fake.bridge);
    fake.queueCreate([
      { status: 'running', bytesDone: 6, bytesTotal: 12, currentEntry: 'nota.txt' },
      { status: 'done', bytesDone: 12, bytesTotal: 12 },
    ]);
    const { ops, remembered } = androidHarness();
    const progress = vi.fn();
    const entries = vi.fn();
    const jobs = vi.fn();

    const created = await ops.createArchive(
      [androidItem({ size: 12 })],
      'copia',
      'android',
      '/storage/emulated/0/Download',
      'ZIP',
      { onProgress: progress, onEntry: entries, onJob: jobs },
    );

    expect(fake.calls.create).toHaveLength(1);
    const call = fake.calls.create[0];
    expect(call.path).toBe('/storage/emulated/0/Download/copia.zip');
    expect(call.sources).toEqual(['/storage/emulated/0/Download/nota.txt']);
    expect(call.overwrite).toBe(false);
    expect(jobs).toHaveBeenCalledWith(call.jobId);
    expect(entries).toHaveBeenCalledWith('nota.txt');
    expect(progress.mock.calls).toContainEqual([6, 12]);
    expect(progress.mock.calls).toContainEqual([12, 12]);
    expect(progress).toHaveBeenLastCalledWith(12, 12);
    expect(created.fullName).toBe('copia.zip');
    expect(created.size).toBe(88);
    expect(created.createdAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(remembered).toEqual([created]);
    expect(fake.calls.cancel).toEqual([]);
  });

  it('extracts native entries with progress and overwrites a conflicting file when asked', async () => {
    setPlatformInfo(androidPlatform);
    const fake = fakeAndroid();
    const archive = '/storage/emulated/0/Download/demo.zip';
    fake.zipListings.set(archive, [
      { name: 'nota.txt', dir: false, size: 4, modified: 1_700_000_000_000 },
      { name: 'otra.txt', dir: false, size: 3, modified: 1_700_000_000_000 },
    ]);
    fake.files.set('/storage/emulated/0/Download/dest/nota.txt', { isDirectory: false, size: 2, modified: 1 });
    fake.queueExtract([
      { status: 'running', bytesDone: 2, bytesTotal: 4 },
      { status: 'done', bytesDone: 4, bytesTotal: 4 },
    ]);
    fake.queueExtract([
      { status: 'running', bytesDone: 1, bytesTotal: 3 },
      { status: 'done', bytesDone: 3, bytesTotal: 3 },
    ]);
    connectFakeBridge(fake.bridge);
    const { ops } = androidHarness();
    const conflicts: ExtractConflict[] = [];
    const progress = vi.fn();
    const entries = vi.fn();
    let answer = 0;

    const count = await ops.extractArchive(
      androidItem({ fullName: 'demo.zip', name: 'demo', ext: 'zip' }),
      'android',
      '/storage/emulated/0/Download/dest',
      undefined,
      {
        onProgress: progress,
        onEntry: entries,
        onConflict: async (conflict): Promise<ExtractConflictAnswer> => {
          conflicts.push(conflict);
          answer += 1;
          return { action: answer === 1 ? 'overwrite' : 'skip', applyToAll: false };
        },
      },
    );

    expect(count).toBe(2);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      entry: 'nota.txt',
      destination: '/storage/emulated/0/Download/dest/nota.txt',
      sourceSize: 4,
      destinationSize: 2,
    });
    expect(fake.calls.extract.map((entry) => [entry.entry, entry.destination, entry.overwrite])).toEqual([
      ['nota.txt', '/storage/emulated/0/Download/dest/nota.txt', true],
      ['otra.txt', '/storage/emulated/0/Download/dest/otra.txt', false],
    ]);
    expect(entries.mock.calls.flat()).toEqual(['nota.txt', 'otra.txt']);
    expect(progress.mock.calls).toContainEqual([2, 7]);
    expect(progress.mock.calls).toContainEqual([4, 7]);
    expect(progress.mock.calls).toContainEqual([5, 7]);
    expect(progress.mock.calls).toContainEqual([7, 7]);
    expect(progress).toHaveBeenLastCalledWith(7, 7);
    expect(fake.files.get('/storage/emulated/0/Download/dest/nota.txt')?.size).toBe(4);
    expect(fake.calls.cancel).toEqual([]);
  });

  it('opens a large ZIP natively and mounts its folders for navigation', async () => {
    setPlatformInfo(androidPlatform);
    const fake = fakeAndroid();
    const archive = '/storage/emulated/0/Download/grande.zip';
    fake.zipListings.set(archive, [
      { name: 'Carpeta/', dir: true, size: 0, modified: 1_700_000_000_000 },
      { name: 'Carpeta/dentro.txt', dir: false, size: 5, modified: 1_700_000_000_000 },
      { name: 'raiz.txt', dir: false, size: 3, modified: 1_700_000_000_000 },
    ]);
    const { fetchMock } = connectFakeBridge(fake.bridge);
    const { ops } = androidHarness();
    const source = androidItem({
      fullName: 'grande.zip',
      name: 'grande',
      ext: 'zip',
      size: 65 * 1024 * 1024,
    });

    const root = await ops.openArchive(source);

    expect(root).toBe(archive);
    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls).toEqual(['/api/archives/zip/list']);
    const mount = ops.findArchive('android', `${archive}/Carpeta`);
    expect(mount?.root).toBe(archive);
    expect(mount?.items.map((entry) => [entry.fullName, entry.isDirectory, entry.path, entry.archiveEntry])).toEqual([
      ['Carpeta', true, archive, 'Carpeta'],
      ['dentro.txt', false, `${archive}/Carpeta`, 'Carpeta/dentro.txt'],
      ['raiz.txt', false, archive, 'raiz.txt'],
    ]);
    expect(ops.findMountedItem(mount!.items[1].id)?.fullName).toBe('dentro.txt');
  });

  it('renames a conflicting extraction target through the bridge', async () => {
    setPlatformInfo(androidPlatform);
    const fake = fakeAndroid();
    const archive = '/storage/emulated/0/Download/demo.zip';
    fake.zipListings.set(archive, [{ name: 'nota.txt', dir: false, size: 4, modified: 1_700_000_000_000 }]);
    fake.files.set('/storage/emulated/0/Download/dest/nota.txt', { isDirectory: false, size: 2, modified: 1 });
    fake.files.set('/storage/emulated/0/Download/dest/nota (2).txt', { isDirectory: false, size: 1, modified: 1 });
    connectFakeBridge(fake.bridge);
    const { ops } = androidHarness();

    await ops.extractArchive(
      androidItem({ fullName: 'demo.zip', name: 'demo', ext: 'zip' }),
      'android',
      '/storage/emulated/0/Download/dest',
      undefined,
      { onConflict: async () => ({ action: 'rename', applyToAll: false }) },
    );

    expect(fake.calls.extract).toHaveLength(1);
    expect(fake.calls.extract[0]).toMatchObject({
      entry: 'nota.txt',
      destination: '/storage/emulated/0/Download/dest/nota (3).txt',
      overwrite: false,
    });
  });

  it('cancels the running native job and stops the remaining entries when aborted', async () => {
    setPlatformInfo(androidPlatform);
    const fake = fakeAndroid();
    const archive = '/storage/emulated/0/Download/demo.zip';
    fake.zipListings.set(archive, [
      { name: 'uno.txt', dir: false, size: 4, modified: 1_700_000_000_000 },
      { name: 'dos.txt', dir: false, size: 4, modified: 1_700_000_000_000 },
    ]);
    fake.queueExtract([{ status: 'running', bytesDone: 1, bytesTotal: 4 }]);
    connectFakeBridge(fake.bridge);
    const { ops } = androidHarness();
    const controller = new AbortController();
    const progress = vi.fn(() => controller.abort());
    const jobs = vi.fn();

    const run = ops.extractArchive(
      androidItem({ fullName: 'demo.zip', name: 'demo', ext: 'zip' }),
      'android',
      '/storage/emulated/0/Download/dest',
      undefined,
      { signal: controller.signal, onProgress: progress, onJob: jobs },
    );

    await expect(run).rejects.toThrow(/abort/i);
    expect(fake.calls.extract).toHaveLength(1);
    expect(fake.calls.cancel).toEqual([fake.calls.extract[0].jobId]);
    expect(jobs.mock.calls.flat()).toContain(fake.calls.extract[0].jobId);
    expect(progress).toHaveBeenCalledWith(1, 8);
  });
});
