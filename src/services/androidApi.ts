/**
 * Local API adapter for the standalone Android app.
 *
 * The packaged UI still speaks the same `/api/*` contract it used with the
 * desktop server. On Android, `installAndroidLocalApi()` replaces `window.fetch`
 * for those routes and answers them through `window.omniAndroid`, the Java
 * filesystem bridge. No HTTP server runs on the phone or on a PC.
 */

export interface AndroidBridge {
  roots(): string;
  list(path: string): string;
  stat(path: string): string;
  mkdir(path: string): string;
  writeText(path: string, content: string): string;
  writeBase64(path: string, base64: string, overwrite: boolean): string;
  readBase64(path: string, maxBytes: number): string;
  hash(path: string): string;
  rename(path: string, newName: string): string;
  deletePath(path: string): string;
  copyPath(source: string, destination: string, overwrite: boolean, mode: string): string;
  movePath(source: string, destination: string, overwrite: boolean, mode: string): string;
  tree(path: string, maxDepth: number): string;
  treeSize(path: string): string;
  userFolders(): string;
  systemStats(): string;
  storageForPath(path: string): string;
  openWith(path: string, title: string): string;
  shareFiles(pathsJson: string, title: string): string;
  zipList(path: string): string;
  zipStartCreate(jobId: string, sourcesJson: string, archivePath: string, overwrite: boolean): string;
  zipStartExtractEntry(
    jobId: string,
    archivePath: string,
    entry: string,
    destination: string,
    overwrite: boolean,
  ): string;
  zipJob(jobId: string): string;
  zipCancelJob(jobId: string): string;
  zipPauseJob(jobId: string, paused: boolean): string;
}

type DriveLike = { id: string; root: string };

interface JobSnapshot {
  id: string;
  op: string;
  status: 'running' | 'paused' | 'waiting' | 'done' | 'done-with-errors' | 'cancelled' | 'error';
  totalBytes: number;
  copiedBytes: number;
  itemsTotal: number;
  itemsDone: number;
  itemsSkipped: number;
  currentFile: string;
  pendingConflict: null;
  recentFiles: Array<{ path: string; name: string; size: number; copied: number; status: string }>;
  speedBps: number;
  etaSeconds: number;
  errors: Array<{ path: string; message: string }>;
}

export class BridgeFailure extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'BridgeFailure';
    this.status = status;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new BridgeFailure(500, 'Respuesta nativa no válida');
  }
}

function callBridge(raw: string): unknown {
  const value = parseJson(raw);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (record.ok === false) {
      throw new BridgeFailure(Number(record.status) || 400, String(record.error || 'Error'));
    }
  }
  return value;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fail(status: number, error: string): Response {
  return jsonResponse({ error }, status);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function joinPath(parent: string, child: string): string {
  const trimmed = parent.replace(/\/+$/, '');
  return `${trimmed || ''}/${child}`.replace(/^([^/])/, '/$1');
}

function baseName(value: string): string {
  const trimmed = value.replace(/\/+$/, '');
  const parts = trimmed.split('/').filter(Boolean);
  return parts.pop() || trimmed || '/';
}

function parentPath(value: string): string {
  const trimmed = value.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index <= 0 ? '/' : trimmed.slice(0, index);
}

function volumeRootOf(drives: DriveLike[], value: string): string {
  let match = '';
  for (const drive of drives) {
    const root = drive.root.replace(/\/+$/, '') || '/';
    if (value === root || value.startsWith(`${root}/`)) {
      if (root.length > match.length) match = root;
    }
  }
  if (match) return match;
  const parts = value.split('/').filter(Boolean);
  return parts.length >= 2 ? `/${parts[0]}/${parts[1]}` : '/';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...Array.from(chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const result = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index);
  return result;
}

async function readTextBody(init?: RequestInit): Promise<string> {
  const body = init?.body;
  if (body == null) return '';
  if (typeof body === 'string') return body;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.text();
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) {
    return new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
  const candidate = body as { text?: () => Promise<string> };
  if (typeof candidate.text === 'function') return candidate.text();
  return '';
}

async function readJsonBody(init?: RequestInit): Promise<Record<string, unknown>> {
  const text = await readTextBody(init);
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function readBytesBody(init?: RequestInit): Promise<Uint8Array> {
  const body = init?.body;
  if (body == null) return new Uint8Array(0);
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (typeof Blob !== 'undefined' && body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice();
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return new TextEncoder().encode(body.toString());
  }
  const candidate = body as { arrayBuffer?: () => Promise<ArrayBuffer> };
  if (typeof candidate.arrayBuffer === 'function') return new Uint8Array(await candidate.arrayBuffer());
  return new Uint8Array(0);
}

function mimeForName(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot + 1) : '';
  const table: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/mp4',
    flac: 'audio/flac',
    txt: 'text/plain',
    json: 'application/json',
    pdf: 'application/pdf',
  };
  return table[ext] || 'application/octet-stream';
}

export interface AndroidBackend {
  handle(pathname: string, query: URLSearchParams, method: string, init?: RequestInit): Promise<Response>;
}

export function createAndroidBackend(bridge: AndroidBridge): AndroidBackend {
  const jobs = new Map<string, JobSnapshot>();
  let jobCounter = 0;
  const startedAt = Date.now();

  const nextJobId = () => `android_${Date.now()}_${++jobCounter}`;

  const rememberJob = (snapshot: JobSnapshot) => {
    jobs.set(snapshot.id, snapshot);
    while (jobs.size > 30) {
      const oldest = jobs.keys().next().value;
      if (oldest === undefined) break;
      jobs.delete(oldest);
    }
  };

  const makeJob = (partial: Partial<JobSnapshot> & { id: string }): JobSnapshot => ({
    op: 'copy',
    status: 'done',
    totalBytes: 0,
    copiedBytes: 0,
    itemsTotal: 0,
    itemsDone: 0,
    itemsSkipped: 0,
    currentFile: '',
    pendingConflict: null,
    recentFiles: [],
    speedBps: 0,
    etaSeconds: 0,
    errors: [],
    ...partial,
  });

  const drivesNow = (): DriveLike[] => {
    try {
      const value = callBridge(bridge.roots());
      return Array.isArray(value) ? (value as DriveLike[]) : [];
    } catch {
      return [];
    }
  };

  async function runTransfer(op: 'copy' | 'move', init?: RequestInit): Promise<Response> {
    const body = await readJsonBody(init);
    const sources = Array.isArray(body.sources) ? body.sources.map(String) : [];
    const targetDir = String(body.targetDir || '');
    if (sources.length === 0 || !targetDir) return fail(400, 'sources and targetDir are required');
    const overwrite = body.overwrite === true;
    const collision = String(body.collision || '');
    let mode = 'rename';
    if (collision === 'skip' || collision === 'cancel') mode = 'skip';
    else if (collision === 'rename' || collision === 'rename-old') mode = 'rename';
    else if (collision === 'overwrite' || collision === 'overwrite-if-different' || overwrite) mode = 'overwrite';
    else if (collision === 'error') mode = 'error';

    const id = nextJobId();
    const errors: Array<{ path: string; message: string }> = [];
    const recentFiles: JobSnapshot['recentFiles'] = [];
    let totalBytes = 0;
    let itemsTotal = 0;
    let itemsDone = 0;
    let itemsSkipped = 0;

    for (const source of sources) {
      const name = baseName(source);
      const destination = joinPath(targetDir, name);
      try {
        const result = callBridge(
          op === 'copy'
            ? bridge.copyPath(source, destination, overwrite, mode)
            : bridge.movePath(source, destination, overwrite, mode),
        ) as { path?: string; bytes?: number; items?: number; skipped?: boolean };
        const bytes = Number(result.bytes) || 0;
        const items = Math.max(1, Number(result.items) || 0);
        const finalPath = result.path || destination;
        totalBytes += bytes;
        itemsTotal += items;
        if (result.skipped) {
          itemsSkipped += 1;
          recentFiles.push({
            path: finalPath,
            name: baseName(finalPath),
            size: bytes,
            copied: 0,
            status: 'skipped',
          });
        } else {
          itemsDone += items;
          recentFiles.push({
            path: finalPath,
            name: baseName(finalPath),
            size: bytes,
            copied: bytes,
            status: 'done',
          });
        }
      } catch (error) {
        const message = errorMessage(error);
        errors.push({ path: source, message });
        itemsTotal += 1;
        recentFiles.push({ path: destination, name, size: 0, copied: 0, status: 'error' });
      }
    }

    rememberJob(
      makeJob({
        id,
        op,
        status: errors.length ? 'done-with-errors' : 'done',
        totalBytes,
        copiedBytes: totalBytes,
        itemsTotal,
        itemsDone,
        itemsSkipped,
        currentFile: '',
        recentFiles,
        errors,
      }),
    );
    return jsonResponse({ jobId: id, totalBytes, itemsTotal });
  }

  async function handleRoute(
    pathname: string,
    query: URLSearchParams,
    method: string,
    init?: RequestInit,
  ): Promise<Response> {
    if (method === 'GET' && pathname === '/api/platform') {
      return jsonResponse({
        platform: 'android',
        caseSensitive: true,
        separator: '/',
        capabilities: { paths: true, volumes: true, cleanup: false, trash: false, openWith: true },
      });
    }

    if (method === 'GET' && pathname === '/api/drives') {
      return jsonResponse(callBridge(bridge.roots()));
    }

    if (method === 'GET' && pathname === '/api/list') {
      const driveId = query.get('driveId') || '';
      let target = query.get('path') || '';
      if (!target) {
        const drive = drivesNow().find((candidate) => candidate.id === driveId);
        target = drive?.root || '';
      }
      if (!target) return fail(400, 'Missing path');
      return jsonResponse(callBridge(bridge.list(target)));
    }

    if (method === 'GET' && pathname === '/api/user-folders') {
      return jsonResponse(callBridge(bridge.userFolders()));
    }

    if (method === 'GET' && pathname === '/api/system/stats') {
      return jsonResponse(callBridge(bridge.systemStats()));
    }

    if (method === 'GET' && pathname === '/api/share') {
      return jsonResponse({ active: false, folder: null, port: null, token: null, startedAt: null, urls: [] });
    }
    if (method === 'POST' && (pathname === '/api/share/start' || pathname === '/api/share/stop')) {
      return fail(501, 'Compartir por red no está disponible en la app Android');
    }

    if (method === 'GET' && pathname === '/api/fs/jobs') {
      return jsonResponse([...jobs.values()]);
    }
    if (method === 'GET' && pathname === '/api/fs/dashboard') {
      return jsonResponse({
        port: 0,
        platform: 'android',
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        activeCount: 0,
      });
    }
    const jobMatch = /^\/api\/fs\/job\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (jobMatch) {
      const job = jobs.get(decodeURIComponent(jobMatch[1]));
      if (!job) return fail(404, 'Unknown job');
      if (method === 'GET') return jsonResponse(job);
      if (method === 'POST') return jsonResponse(job);
      return fail(405, 'Method not allowed');
    }

    if (method === 'POST' && pathname === '/api/fs/mkdir') {
      const body = await readJsonBody(init);
      const requested = String(body.path || '');
      // Archive extraction builds paths from a panel-relative folder on some
      // hosts; the bridge only accepts absolute storage paths.
      let target = requested;
      if (target && !target.startsWith('/')) {
        const root = drivesNow()[0]?.root || '';
        if (root) target = joinPath(root, target.replace(/\\/g, '/').replace(/^\/+/, ''));
      }
      const result = callBridge(bridge.mkdir(target)) as { path?: string };
      return jsonResponse({ ok: true, path: result.path || requested });
    }

    if (method === 'POST' && pathname === '/api/fs/rename') {
      const body = await readJsonBody(init);
      const source = String(body.path || '');
      const newName = String(body.newName || '').trim();
      const result = callBridge(bridge.rename(source, newName)) as { path?: string };
      return jsonResponse({ ok: true, path: result.path || joinPath(parentPath(source), newName) });
    }

    if (method === 'POST' && pathname === '/api/fs/write') {
      const body = await readJsonBody(init);
      const target = String(body.path || '');
      const result = callBridge(bridge.writeText(target, body.content == null ? '' : String(body.content))) as {
        path?: string;
      };
      return jsonResponse({ ok: true, path: result.path || target });
    }

    if (method === 'POST' && pathname === '/api/fs/write-bytes') {
      const target = query.get('path') || '';
      if (!target) return fail(400, 'Missing path');
      const bytes = await readBytesBody(init);
      const overwrite = query.get('overwrite') === '1';
      const result = callBridge(bridge.writeBase64(target, bytesToBase64(bytes), overwrite)) as {
        path?: string;
      };
      return jsonResponse({ ok: true, path: result.path || target });
    }

    if (method === 'POST' && pathname === '/api/fs/read-bytes') {
      const body = await readJsonBody(init);
      const target = String(body.path || '');
      if (!target) return fail(400, 'Missing path');
      const requested = Number(body.maxBytes);
      const unlimited = body.unlimited === true;
      let limit = 0;
      if (Number.isFinite(requested) && requested > 0) {
        limit = Math.floor(requested);
      } else if (!unlimited) {
        const limitBytes = 64 * 1024 * 1024;
        try {
          const info = callBridge(bridge.stat(target)) as { exists?: boolean; size?: number };
          const size = Number(info.size) || 0;
          if (info.exists && size > limitBytes) {
            return jsonResponse(
              { error: `File is too large to read (${size} bytes, limit ${limitBytes})`, size, limit: limitBytes },
              413,
            );
          }
        } catch {
          // Let readBase64 report the concrete error (missing file, permission...).
        }
      }
      const result = callBridge(bridge.readBase64(target, limit)) as { data?: string };
      const bytes = base64ToBytes(result.data || '');
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    }

    if (method === 'POST' && pathname === '/api/fs/exists') {
      const body = await readJsonBody(init);
      const requested = Array.isArray(body.paths) ? body.paths.slice(0, 200).map(String) : [];
      const existing: string[] = [];
      const unchecked: string[] = [];
      for (const candidate of requested) {
        try {
          const info = callBridge(bridge.stat(candidate)) as { exists?: boolean; isDirectory?: boolean };
          if (info.exists && info.isDirectory) existing.push(candidate);
        } catch {
          unchecked.push(candidate);
        }
      }
      return jsonResponse({ existing, unchecked });
    }

    if (method === 'POST' && pathname === '/api/fs/stat') {
      const body = await readJsonBody(init);
      if (!Array.isArray(body.paths)) return fail(400, 'paths must be an array');
      const requested = body.paths.slice(0, 500).map(String);
      const entries: Array<Record<string, unknown>> = [];
      const missing: Array<{ path: string; reason: string }> = [];
      for (const candidate of requested) {
        try {
          const info = callBridge(bridge.stat(candidate)) as {
            exists?: boolean;
            name?: string;
            isDirectory?: boolean;
            size?: number;
            modified?: number;
          };
          if (!info.exists) {
            missing.push({ path: candidate, reason: 'not found' });
            continue;
          }
          entries.push({
            path: candidate,
            name: info.name || baseName(candidate),
            isDirectory: !!info.isDirectory,
            size: Number(info.size) || 0,
            modified: Number(info.modified) || 0,
          });
        } catch (error) {
          missing.push({ path: candidate, reason: errorMessage(error) });
        }
      }
      return jsonResponse({ entries, missing });
    }

    if (method === 'GET' && pathname === '/api/fs/hash') {
      const target = query.get('path') || '';
      const result = callBridge(bridge.hash(target)) as {
        path?: string;
        size?: number;
        md5?: string;
        sha1?: string;
        sha256?: string;
      };
      return jsonResponse({
        path: result.path || target,
        size: Number(result.size) || 0,
        md5: result.md5 || '',
        sha1: result.sha1 || '',
        sha256: result.sha256 || '',
      });
    }

    if (method === 'POST' && pathname === '/api/fs/delete') {
      const body = await readJsonBody(init);
      const targets = Array.isArray(body.targets) ? body.targets.map(String) : [];
      if (targets.length === 0) return fail(400, 'No targets');
      const id = nextJobId();
      const errors: Array<{ path: string; message: string }> = [];
      const recentFiles: JobSnapshot['recentFiles'] = [];
      let itemsDone = 0;
      for (const target of targets) {
        try {
          callBridge(bridge.deletePath(target));
          itemsDone += 1;
          recentFiles.push({ path: target, name: baseName(target), size: 0, copied: 0, status: 'done' });
        } catch (error) {
          const message = errorMessage(error);
          errors.push({ path: target, message });
          recentFiles.push({ path: target, name: baseName(target), size: 0, copied: 0, status: 'error' });
        }
      }
      rememberJob(
        makeJob({
          id,
          op: 'delete',
          status: errors.length ? 'done-with-errors' : 'done',
          itemsTotal: targets.length,
          itemsDone,
          recentFiles,
          errors,
        }),
      );
      return jsonResponse({ jobId: id });
    }

    if (method === 'POST' && pathname === '/api/fs/copy') return runTransfer('copy', init);
    if (method === 'POST' && pathname === '/api/fs/move') return runTransfer('move', init);

    if (method === 'POST' && pathname === '/api/fs/freespace') {
      const body = await readJsonBody(init);
      const plans = Array.isArray(body.plans) ? body.plans : [];
      if (plans.length > 100) return fail(400, 'Too many plans (max 100)');
      const drives = drivesNow();
      const groups = new Map<
        string,
        { volume: string; size: number; free: number | null; lacking: number; complete: boolean }
      >();
      for (const rawPlan of plans) {
        if (!rawPlan || typeof rawPlan !== 'object') continue;
        const plan = rawPlan as Record<string, unknown>;
        const targetDir = String(plan.targetDir || '');
        if (!targetDir) continue;
        const volume = volumeRootOf(drives, targetDir);
        let group = groups.get(volume);
        if (!group) {
          let free: number | null = null;
          try {
            const info = callBridge(bridge.storageForPath(targetDir)) as { freeBytes?: number };
            if (typeof info.freeBytes === 'number') free = info.freeBytes;
          } catch {
            free = null;
          }
          group = { volume, size: 0, free, lacking: 0, complete: true };
          groups.set(volume, group);
        }
        const op = String(plan.op || 'copy').toLowerCase() === 'move' ? 'move' : 'copy';
        const sources = Array.isArray(plan.sources) ? plan.sources.slice(0, 1000).map(String) : [];
        for (const source of sources) {
          if (op === 'move' && volumeRootOf(drives, source) === volume) continue;
          try {
            const info = callBridge(bridge.stat(source)) as {
              exists?: boolean;
              isDirectory?: boolean;
              size?: number;
            };
            if (!info.exists) continue;
            if (info.isDirectory) {
              const scanned = callBridge(bridge.treeSize(source)) as { tree?: { sizeBytes?: number } };
              group.size += Number(scanned.tree?.sizeBytes) || 0;
            } else {
              group.size += Number(info.size) || 0;
            }
          } catch {
            group.complete = false;
          }
        }
      }
      for (const group of groups.values()) {
        group.lacking = group.free == null ? 0 : Math.max(0, group.size - group.free);
      }
      return jsonResponse({ volumes: [...groups.values()] });
    }

    if (method === 'POST' && pathname === '/api/fs/sendto') {
      const body = await readJsonBody(init);
      const source = String(body.path || '');
      if (!source) return fail(400, 'Missing path');
      let folder = String(body.destinationDir || '').trim();
      if (!folder) {
        const destination = String(body.destination || '');
        const folders = callBridge(bridge.userFolders()) as Array<{ key?: string; path?: string }>;
        const match = Array.isArray(folders)
          ? folders.find((entry) => entry.key === destination && typeof entry.path === 'string')
          : undefined;
        folder = match?.path || drivesNow()[0]?.root || '';
      }
      if (!folder) return fail(400, 'No destination folder');
      const destination = joinPath(folder, baseName(source));
      const result = callBridge(bridge.copyPath(source, destination, false, 'rename')) as { path?: string };
      return jsonResponse({ ok: true, kind: 'copy', path: result.path || destination });
    }

    if (method === 'POST' && pathname === '/api/fs/copylist/save') {
      const body = await readJsonBody(init);
      const list = Array.isArray(body.list) ? body.list : [];
      const storedPath = typeof body.path === 'string' && body.path ? body.path : 'android://copy-list';
      try {
        localStorage.setItem('omni-android-copylist', JSON.stringify({ version: 1, list }));
      } catch {
        return fail(507, 'No hay espacio para guardar la lista');
      }
      return jsonResponse({ ok: true, path: storedPath, saved: list.length });
    }

    if (method === 'POST' && pathname === '/api/fs/copylist/load') {
      const body = await readJsonBody(init);
      const storedPath = typeof body.path === 'string' && body.path ? body.path : 'android://copy-list';
      try {
        const raw = localStorage.getItem('omni-android-copylist');
        if (!raw) return jsonResponse({ ok: true, path: storedPath, list: [], found: false });
        const parsed = JSON.parse(raw) as { list?: unknown };
        const list = Array.isArray(parsed.list) ? parsed.list : [];
        return jsonResponse({ ok: true, path: storedPath, list, found: true });
      } catch {
        return jsonResponse({ ok: true, path: storedPath, list: [], found: false });
      }
    }

    if (pathname.startsWith('/api/fs/cleanup/')) {
      if (pathname === '/api/fs/cleanup/targets') return jsonResponse({ targets: [] });
      return fail(501, 'La limpieza del sistema no está disponible en Android');
    }

    if (method === 'GET' && pathname === '/api/tree') {
      const target = query.get('path') || '';
      const depth = Number(query.get('depth')) || 2;
      const result = callBridge(bridge.tree(target, depth)) as Record<string, unknown>;
      return jsonResponse({
        path: result.path || target,
        entries: result.entries || [],
        unreadable: result.unreadable || [],
        truncated: !!result.truncated,
      });
    }

    if (method === 'GET' && pathname === '/api/treesize') {
      const target = query.get('path') || '';
      const result = callBridge(bridge.treeSize(target)) as { tree?: unknown };
      const line = `${JSON.stringify({ type: 'done', tree: result.tree })}\n`;
      return new Response(line, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    }

    if (method === 'GET' && pathname === '/api/media') {
      const target = query.get('path') || '';
      if (!target) return fail(400, 'Missing path');
      const result = callBridge(bridge.readBase64(target, 0)) as { data?: string };
      const bytes = base64ToBytes(result.data || '');
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: { 'Content-Type': mimeForName(baseName(target)) },
      });
    }

    if (pathname.startsWith('/api/maps/')) {
      return fail(503, 'Los mapas no están disponibles sin conexión en la app Android');
    }

    if (pathname.startsWith('/api/archives/zip/')) {
      if (method === 'POST' && pathname === '/api/archives/zip/list') {
        const body = await readJsonBody(init);
        const target = String(body.path || '');
        if (!target) return fail(400, 'Missing path');
        const result = callBridge(bridge.zipList(target)) as { entries?: unknown };
        return jsonResponse({ entries: Array.isArray(result.entries) ? result.entries : [] });
      }
      if (method === 'POST' && pathname === '/api/archives/zip/create') {
        const body = await readJsonBody(init);
        const jobId = String(body.jobId || '');
        const target = String(body.path || '');
        const sources = Array.isArray(body.sources) ? body.sources.map(String).filter(Boolean) : [];
        if (!jobId || !target || sources.length === 0) {
          return fail(400, 'jobId, path and sources are required');
        }
        callBridge(bridge.zipStartCreate(jobId, JSON.stringify(sources), target, body.overwrite === true));
        return jsonResponse({ ok: true, jobId });
      }
      if (method === 'POST' && pathname === '/api/archives/zip/extract-entry') {
        const body = await readJsonBody(init);
        const jobId = String(body.jobId || '');
        const archivePath = String(body.path || '');
        const entry = String(body.entry || '');
        const destination = String(body.destination || '');
        if (!jobId || !archivePath || !entry || !destination) {
          return fail(400, 'jobId, path, entry and destination are required');
        }
        callBridge(bridge.zipStartExtractEntry(jobId, archivePath, entry, destination, body.overwrite === true));
        return jsonResponse({ ok: true, jobId });
      }
      if (method === 'GET' && pathname === '/api/archives/zip/job') {
        const jobId = query.get('id') || '';
        if (!jobId) return fail(400, 'Missing job id');
        return jsonResponse(callBridge(bridge.zipJob(jobId)));
      }
      if (method === 'POST' && pathname === '/api/archives/zip/cancel') {
        const body = await readJsonBody(init);
        const jobId = String(body.jobId || '');
        if (!jobId) return fail(400, 'Missing job id');
        callBridge(bridge.zipCancelJob(jobId));
        return jsonResponse({ ok: true });
      }
      return fail(404, 'Not found');
    }

    if (
      method === 'POST' &&
      (pathname === '/api/archives/extract/pause' || pathname === '/api/archives/extract/resume')
    ) {
      const body = await readJsonBody(init);
      const jobId = String(body.job || '');
      if (!jobId) return fail(400, 'Missing job id');
      callBridge(bridge.zipPauseJob(jobId, pathname.endsWith('/pause')));
      return jsonResponse({ ok: true });
    }

    if (pathname.startsWith('/api/archives/')) {
      return fail(501, 'Este formato de archivo necesita el servidor de escritorio');
    }

    if (method === 'GET' && pathname === '/api/open-with/programs') {
      return jsonResponse({ programs: [] });
    }
    if (method === 'POST' && pathname === '/api/open-with') {
      const body = await readJsonBody(init);
      const target = String(body.path || '');
      if (!target) return fail(400, 'Missing path');
      const title = typeof body.title === 'string' ? body.title : '';
      callBridge(bridge.openWith(target, title));
      return jsonResponse({ ok: true });
    }
    if (method === 'POST' && pathname === '/api/share-files') {
      const body = await readJsonBody(init);
      const paths = Array.isArray(body.paths) ? body.paths.map(String).filter(Boolean) : [];
      if (paths.length === 0) return fail(400, 'No files to share');
      const title = typeof body.title === 'string' ? body.title : '';
      callBridge(bridge.shareFiles(JSON.stringify(paths), title));
      return jsonResponse({ ok: true });
    }
    if (pathname.startsWith('/api/open-with') || pathname === '/api/open' || pathname === '/api/run') {
      return fail(501, 'Abrir programas externos no está disponible en la app Android');
    }

    if (method === 'GET' && pathname === '/api/net/adapters') return jsonResponse([]);
    if (method === 'GET' && pathname === '/api/processes') return jsonResponse([]);
    if (method === 'GET' && pathname === '/api/run/suggestions') return jsonResponse([]);

    return fail(404, 'Not found');
  }

  return {
    async handle(pathname, query, method, init) {
      try {
        return await handleRoute(pathname, query, method, init);
      } catch (error) {
        if (error instanceof BridgeFailure) return fail(error.status, error.message);
        return fail(500, errorMessage(error));
      }
    },
  };
}

export function getAndroidBridge(): AndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { omniAndroid?: Partial<AndroidBridge> }).omniAndroid;
  if (!candidate || typeof candidate.roots !== 'function' || typeof candidate.list !== 'function') return null;
  return candidate as AndroidBridge;
}

/**
 * Replaces `window.fetch` so every same-origin `/api/*` call is answered by the
 * native bridge. Returns an uninstall function, used by tests.
 */
export function installAndroidLocalApi(bridge: AndroidBridge | null = getAndroidBridge()): () => void {
  if (!bridge || typeof window === 'undefined') return () => {};
  const originalFetch = window.fetch.bind(window);
  const backend = createAndroidBackend(bridge);

  const patched = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let url: URL | null;
    try {
      url = new URL(rawUrl, window.location.href);
    } catch {
      url = null;
    }
    if (url && url.pathname.startsWith('/api/')) {
      const sameOrigin = url.origin === window.location.origin;
      const relative = rawUrl.startsWith('/');
      if (sameOrigin || relative) {
        const method = (
          init?.method ||
          (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') ||
          'GET'
        ).toUpperCase();
        let requestInit = init;
        if (!requestInit && typeof input !== 'string' && !(input instanceof URL)) {
          const request = input as Request;
          requestInit = {
            method: request.method,
            headers: request.headers,
            body: request.body ? await request.clone().arrayBuffer() : undefined,
          };
        }
        return backend.handle(url.pathname, url.searchParams, method, requestInit);
      }
    }
    return originalFetch(input as RequestInfo, init);
  };

  window.fetch = patched as typeof window.fetch;
  return () => {
    window.fetch = originalFetch;
  };
}
