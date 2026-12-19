/**
 * Windows phone access over MTP, behind the platform contract.
 *
 * A phone in MTP mode has no drive letter and no filesystem path, so Node's
 * `fs` cannot see it: Windows exposes it through the shell (This PC, namespace
 * 17) and copies files out of it with the shell's CopyHere verb. This module
 * keeps all of that in one place: it lists the devices as read-only drives,
 * lists a folder, measures an entry, and copies an entry to a staging folder
 * on the destination volume so the regular copy engine can move it the rest of
 * the way.
 *
 * The shell conversation is a single PowerShell helper. The command runner is
 * injectable so the parsing and path rules can be tested without a phone.
 *
 * Paths are pseudo paths shaped like a drive root, `MTP:\\<key>\\...`, where
 * `<key>` is a hash of the device's shell id. They never reach `fs`: the
 * transfer, read and media routes recognize them and hand them to this module.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const MTP_PREFIX = /^MTP:\\([^\\/]+)(?:\\(.*))?$/i;
const DEVICES_CACHE_MS = 8000;
const COPY_TIMEOUT_SECONDS = 600;

// The helper prints one JSON document for the requested action. Arguments
// travel base64-encoded so accents and spaces in device or file names survive
// the console code page.
const MTP_SCRIPT = String.raw`
param([Parameter(Mandatory=$true)][string]$ArgB64)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$arg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgB64)) | ConvertFrom-Json
$shell = New-Object -ComObject Shell.Application

function Get-ItemName($item) {
  $name = [string]$item.Name
  if (-not $item.IsFolder) {
    try {
      $full = [string]$item.ExtendedProperty('System.FileName')
      if ($full) { $name = $full }
    } catch {}
  }
  return $name
}

function Get-ItemDate($item) {
  try {
    $d = $item.ExtendedProperty('System.DateModified')
    if ($d) { return ([datetime]$d).ToString('yyyy-MM-dd HH:mm:ss') }
  } catch {}
  return ''
}

function Get-ItemSize($item) {
  $size = [int64]0
  try { $size = [int64]$item.ExtendedProperty('System.Size') } catch {}
  if (-not $size) {
    try { $size = [int64]$item.Size } catch {}
  }
  return $size
}

function Measure-Items($folder, [int]$depth) {
  $total = [int64]0
  $count = 0
  $folders = 0
  if ($depth -gt 64) { throw 'Folder is too deep to measure' }
  foreach ($item in @($folder.Items())) {
    if ($item.IsFolder) {
      $sub = Measure-Items $item.GetFolder ($depth + 1)
      $total += [int64]$sub.bytes
      $count += [int]$sub.files
      $folders += 1 + [int]$sub.dirs
    } else {
      $total += (Get-ItemSize $item)
      $count += 1
    }
  }
  return @{ bytes = $total; files = $count; dirs = $folders }
}

# The shell preallocates a large file to its full size before writing the
# bytes, so a matching length alone does not mean the copy is complete. The
# writer keeps the file open while it works; an exclusive open only succeeds
# after the shell has closed it.
function Test-FileClosed([string]$path) {
  try {
    $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
    $stream.Close()
    return $true
  } catch {
    return $false
  }
}

function Test-TreeClosed([string]$dir) {
  try {
    foreach ($f in @(Get-ChildItem -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue)) {
      if ($f.PSIsContainer) { continue }
      if (-not (Test-FileClosed $f.FullName)) { return $false }
    }
    return $true
  } catch {
    return $false
  }
}

function Open-Folder([string]$device, $parts) {
  $folder = $shell.NameSpace($device)
  if (-not $folder) { throw 'Device not available' }
  foreach ($part in @($parts)) {
    if (-not $part) { continue }
    $next = $null
    foreach ($item in @($folder.Items())) {
      if (-not $item.IsFolder) { continue }
      if ((Get-ItemName $item) -ieq [string]$part) { $next = $item; break }
    }
    if (-not $next) { throw 'Folder not found' }
    $folder = $next.GetFolder
    if (-not $folder) { throw 'Folder not available' }
  }
  return $folder
}

switch ([string]$arg.action) {
  'devices' {
    $result = @()
    $ns = $shell.NameSpace(17)
    foreach ($item in @($ns.Items())) {
      try {
        if ($item.IsFileSystem) { continue }
        if (-not $item.IsFolder) { continue }
        $devicePath = [string]$item.Path
        if (-not $devicePath) { continue }
        # Only WPD/MTP devices: a DLNA media server is also a non-filesystem
        # folder under This PC, but its parsing name is a uuid, not a USB device.
        $parsing = ''
        try { $parsing = [string]$item.ExtendedProperty('System.ParsingName') } catch {}
        $wpd = $devicePath -match '(?i)#\{6ac27878-a6fa-4155-ba85-f98f491d4f33\}'
        $usb = $parsing -match '(?i)^\\\\\?\\usb#'
        if (-not ($wpd -or $usb)) { continue }
        $result += [pscustomobject]@{ name = [string]$item.Name; path = $devicePath }
      } catch {}
    }
    if ($result.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($result) -Compress }
  }
  'list' {
    $folder = Open-Folder ([string]$arg.device) $arg.parts
    $items = @()
    foreach ($item in @($folder.Items())) {
      try {
        if ($item.IsFolder) {
          $items += [pscustomobject]@{
            name = [string]$item.Name
            isDirectory = $true
            size = 0
            modifiedAt = (Get-ItemDate $item)
          }
        } else {
          $items += [pscustomobject]@{
            name = (Get-ItemName $item)
            isDirectory = $false
            size = (Get-ItemSize $item)
            modifiedAt = (Get-ItemDate $item)
          }
        }
      } catch {}
    }
    if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($items) -Compress }
  }
  'stat' {
    $root = Open-Folder ([string]$arg.device) $arg.parts
    $target = $null
    foreach ($item in @($root.Items())) {
      if ((Get-ItemName $item) -ieq [string]$arg.name) { $target = $item; break }
    }
    if (-not $target) {
      [pscustomobject]@{ exists = $false; isDirectory = $false; size = 0; modifiedMs = 0 } | ConvertTo-Json -Compress
    } else {
      $modifiedMs = [int64]0
      try {
        $d = $target.ExtendedProperty('System.DateModified')
        if ($d) { $modifiedMs = ([DateTimeOffset]$d).ToUnixTimeMilliseconds() }
      } catch {}
      $size = [int64]0
      if (-not $target.IsFolder) { $size = Get-ItemSize $target }
      [pscustomobject]@{
        exists = $true
        isDirectory = [bool]$target.IsFolder
        size = $size
        modifiedMs = $modifiedMs
      } | ConvertTo-Json -Compress
    }
  }
  'measure' {
    $root = Open-Folder ([string]$arg.device) $arg.parts
    $bytes = [int64]0
    $files = 0
    if ($arg.name) {
      $target = $null
      foreach ($item in @($root.Items())) {
        if ((Get-ItemName $item) -ieq [string]$arg.name) { $target = $item; break }
      }
      if (-not $target) { throw 'Item not found' }
      if ($target.IsFolder) {
        $m = Measure-Items $target.GetFolder 0
        $bytes = [int64]$m.bytes
        $files = [int]$m.files
      } else {
        $bytes = Get-ItemSize $target
        $files = 1
      }
    } else {
      $m = Measure-Items $root 0
      $bytes = [int64]$m.bytes
      $files = [int]$m.files
    }
    [pscustomobject]@{ bytes = $bytes; files = $files } | ConvertTo-Json -Compress
  }
  'copy' {
    $root = Open-Folder ([string]$arg.device) $arg.parts
    $target = $null
    foreach ($item in @($root.Items())) {
      if ((Get-ItemName $item) -ieq [string]$arg.name) { $target = $item; break }
    }
    if (-not $target) { throw 'Item not found' }
    # Record what the entry holds before starting the asynchronous shell copy.
    # Waiting only for the size to stop changing can catch a pause mid-folder
    # and report a partial copy as finished; the count and bytes give an exact
    # finish line to reach.
    $wantBytes = [int64]0
    $wantFiles = 0
          if ($target.IsFolder) {
        $m = Measure-Items $target.GetFolder 0
        $wantBytes = [int64]$m.bytes
        $wantFiles = [int]$m.files
        $wantDirs = [int]$m.dirs
      } else {
        $wantBytes = Get-ItemSize $target
        $wantFiles = 1
        $wantDirs = 0
      }
    $dest = $shell.NameSpace([string]$arg.dest)
    if (-not $dest) { throw 'Destination not available' }
    $dest.CopyHere($target, 0x14)
    $destFile = Join-Path ([string]$arg.dest) ([string]$arg.name)
    $deadline = (Get-Date).AddSeconds([double]$arg.timeoutSeconds)
    $lastSize = [int64]-1
    $stable = 0
    $ready = $false
    $nextDeviceCheck = Get-Date
    $missingChecks = 0
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 700
      if ((Get-Date) -ge $nextDeviceCheck) {
        $nextDeviceCheck = (Get-Date).AddSeconds(3)
        $present = $false
        try {
          foreach ($d in @($shell.NameSpace(17).Items())) {
            if ([string]$d.Path -eq [string]$arg.device) { $present = $true; break }
          }
        } catch {}
        if ($present) {
          $missingChecks = 0
        } else {
          $missingChecks += 1
          if ($missingChecks -ge 2) { throw 'The phone was disconnected during the copy' }
        }
      }
      if ($target.IsFolder) {
        if (-not (Test-Path -LiteralPath $destFile)) { continue }
        $bytes = [int64]0
        $files = 0
        $dirs = 0
        try {
          foreach ($f in @(Get-ChildItem -LiteralPath $destFile -Recurse -Force -ErrorAction SilentlyContinue)) {
            if ($f.PSIsContainer) { $dirs += 1 } else { $bytes += [int64]$f.Length; $files += 1 }
          }
        } catch {}
        if ($wantFiles -gt 0 -or $wantBytes -gt 0 -or $wantDirs -gt 0) {
          if ($files -ge $wantFiles -and $bytes -ge $wantBytes -and $dirs -ge $wantDirs -and (Test-TreeClosed $destFile)) {
            $stable += 1
          } else {
            $stable = 0
          }
        } else {
          if ($bytes -eq $lastSize) { $stable += 1 } else { $lastSize = $bytes; $stable = 0 }
        }
        if ($stable -ge 2) { $ready = $true; break }
      } else {
        $fi = Get-Item -LiteralPath $destFile -Force -ErrorAction SilentlyContinue
        if ($fi) {
          if ($wantBytes -le 0 -or $fi.Length -ge $wantBytes) {
            if (Test-FileClosed $destFile) { $stable += 1 } else { $stable = 0 }
          } else {
            $stable = 0
          }
          if ($stable -ge 2) { $ready = $true; break }
        }
      }
    }
    if (-not $ready) { throw 'Timed out waiting for the device copy' }
    [pscustomobject]@{ ok = $true; path = $destFile } | ConvertTo-Json -Compress
  }
}
`.trim();

function deviceKey(shellPath) {
  return crypto.createHash('sha1').update(String(shellPath)).digest('hex').slice(0, 12);
}

function makeRoot(key) {
  return `MTP:\\${key}\\`;
}

/**
 * Splits a pseudo path into its device key and the folder names below the
 * device. Rejects traversal and empty segments; returns null for anything that
 * is not an MTP path.
 */
function parseMtpPath(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\{2,}/g, '\\');
  const match = MTP_PREFIX.exec(text);
  if (!match) return null;
  const key = match[1].toLowerCase();
  const rest = match[2] || '';
  const parts = rest ? rest.split('\\') : [];
  if (parts.some((part) => !part || part === '.' || part === '..')) return null;
  return { key, parts };
}

function splitFileName(name) {
  const text = String(name || '');
  if (!text.startsWith('.')) {
    const dot = text.lastIndexOf('.');
    if (dot > 0) return { name: text.slice(0, dot), ext: text.slice(dot + 1).toUpperCase() };
  }
  return { name: text, ext: '' };
}

function formatDate(value) {
  const text = String(value || '').trim();
  return text || new Date().toISOString().replace('T', ' ').substring(0, 19);
}

/**
 * Turns a failed helper run into a short message for the user. PowerShell puts
 * the thrown text on the first stderr line and the command line, script path
 * and stack below it, which must never reach a dialog.
 */
function scriptErrorText(error) {
  const raw = String(error?.stderr || error?.message || error || '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^Command failed:/i.test(line));
  const line = lines[0] || '';
  if (/disconnected during the copy/i.test(raw)) {
    return 'The phone was disconnected during the copy. Reconnect the phone and try again.';
  }
  if (/device not available/i.test(line)) return 'The phone is not connected.';
  if ((error?.killed || error?.code === 'ETIMEDOUT') && !line) {
    return 'The phone did not answer in time.';
  }
  return line.replace(/^(?:Exception|OperationStopped):\s*/i, '') || 'Unexpected error';
}

function phoneScriptError(error) {
  const reason = scriptErrorText(error);
  if (/^The phone\b/i.test(reason)) return new Error(reason, { cause: error });
  return new Error(`The phone did not answer: ${reason}`, { cause: error });
}

function createWindowsMtp(options = {}) {
  const fsApi = options.fs || fs;
  const osApi = options.os || os;
  const pathApi = options.path || path.win32;
  const logDebug = options.logDebug || (() => {});
  const run = options.execFileAsync || execFileAsync;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 60000;
  const scratchFile =
    options.scratchFile ||
    ((name) => {
      // Required lazily: scratch.cjs builds the platform adapter at load time.
      return require('../scratch.cjs').scratchFile(name);
    });
  const customRunner = typeof options.runScript === 'function' ? options.runScript : null;

  let scriptPath = '';
  function ensureScript() {
    if (scriptPath) return scriptPath;
    const file = scratchFile(`omnicommander-mtp-${process.pid}.ps1`);
    fsApi.writeFileSync(file, MTP_SCRIPT, 'utf8');
    scriptPath = file;
    return file;
  }

  async function runDefault(action, payload, options = {}) {
    const encoded = Buffer.from(JSON.stringify({ action, ...payload }), 'utf8').toString('base64');
    // A copy waits for the shell up to its own deadline; the process timeout must
    // outlast that deadline instead of killing a long, valid phone copy at 240s.
    const copySeconds = action === 'copy' ? Number(payload.timeoutSeconds) || 0 : 0;
    const processTimeoutMs = Math.max(timeoutMs * 4, (copySeconds + 30) * 1000);
    let stdout;
    try {
      ({ stdout } = await run(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ensureScript(), encoded],
        {
          encoding: 'utf8',
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
          timeout: processTimeoutMs,
          ...(options.signal ? { signal: options.signal } : {}),
        },
      ));
    } catch (error) {
      throw phoneScriptError(error);
    }
    const text = String(stdout || '').trim();
    if (!text) return null;
    return JSON.parse(text);
  }

  async function runScript(action, payload, options = {}) {
    if (customRunner) return customRunner(action, payload, options);
    const parsed = await runDefault(action, payload, options);
    return parsed;
  }

  // Device map: key -> shell id, filled by the last discovery.
  let deviceById = new Map();
  let devicesCache = { at: 0, list: null, inflight: null };

  function driveFromDevice(device, index) {
    const key = deviceKey(device.path);
    const name = String(device.name || '').trim() || 'MTP device';
    return {
      id: `mtp_${key}`,
      root: makeRoot(key),
      letter: index === 0 ? 'MTP' : `MTP${index + 1}`,
      name,
      type: 'mtp',
      driveKind: 'portable',
      fileSystem: 'MTP',
      totalBytes: 0,
      freeBytes: 0,
      description: `${name} [portable] (MTP)`,
      isMounted: true,
      readOnly: true,
    };
  }

  async function discoverDevices() {
    const now = Date.now();
    if (devicesCache.list && now - devicesCache.at < DEVICES_CACHE_MS) return devicesCache.list;
    if (devicesCache.inflight) return devicesCache.inflight;
    devicesCache.inflight = (async () => {
      let rows = [];
      try {
        const parsed = await runScript('devices', {});
        rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      } catch (error) {
        logDebug('MTP device probe failed:', error?.message || error);
      }
      const seen = new Set();
      const nextDevices = [];
      for (const row of rows) {
        const shellId = typeof row?.path === 'string' ? row.path.trim() : '';
        if (!shellId) continue;
        const key = deviceKey(shellId);
        if (seen.has(key)) continue;
        seen.add(key);
        nextDevices.push({ key, path: shellId, name: String(row.name || '').trim() || 'MTP device' });
      }
      deviceById = new Map(nextDevices.map((device) => [device.key, device]));
      const list = nextDevices.map((device, index) => driveFromDevice(device, index));
      devicesCache = { at: Date.now(), list, inflight: null };
      return list;
    })();
    try {
      return await devicesCache.inflight;
    } catch {
      devicesCache.inflight = null;
      return [];
    }
  }

  async function listDevices() {
    return discoverDevices();
  }

  function isMtpDrive(driveId) {
    return /^mtp_[a-z0-9]+$/i.test(String(driveId || ''));
  }

  function isMtpPath(value) {
    return parseMtpPath(value) !== null;
  }

  function canonicalPath(value) {
    const parsed = parseMtpPath(value);
    if (!parsed) return null;
    return `MTP:\\${parsed.key}\\${parsed.parts.join('\\')}`;
  }

  function driveIdOfPath(value) {
    const parsed = parseMtpPath(value);
    return parsed ? `mtp_${parsed.key}` : null;
  }

  async function resolveDevice(key) {
    let device = deviceById.get(key);
    if (!device) {
      await discoverDevices();
      device = deviceById.get(key);
    }
    return device || null;
  }

  async function listFolder(driveId, requestedPath) {
    const key = String(driveId || '')
      .replace(/^mtp_/i, '')
      .toLowerCase();
    const device = await resolveDevice(key);
    if (!device) return { status: 404, error: 'The phone is not connected' };
    const raw = String(requestedPath || '').trim();
    let parts = [];
    if (raw) {
      const parsed = parseMtpPath(raw);
      if (!parsed || parsed.key !== key) return { status: 400, error: 'Path outside drive' };
      parts = parsed.parts;
    }
    const path = `MTP:\\${key}\\${parts.join('\\')}`;
    try {
      const parsedRows = await runScript('list', { device: device.path, parts });
      const rows = Array.isArray(parsedRows) ? parsedRows : parsedRows ? [parsedRows] : [];
      const items = [];
      for (const row of rows) {
        const fullName = String(row?.name || '').trim();
        if (!fullName || fullName === '.' || fullName === '..') continue;
        const isDirectory = row?.isDirectory === true;
        const split = isDirectory ? { name: fullName, ext: '' } : splitFileName(fullName);
        items.push({
          name: split.name,
          ext: split.ext,
          fullName,
          isDirectory,
          size: isDirectory ? 0 : Math.max(0, Number(row?.size) || 0),
          modifiedAt: formatDate(row?.modifiedAt),
          createdAt: formatDate(row?.modifiedAt),
          attributes: {
            readOnly: true,
            hidden: fullName.startsWith('.'),
            system: false,
            archive: !isDirectory,
          },
          content: '',
        });
      }
      return { path, items };
    } catch (error) {
      const message = scriptErrorText(error);
      logDebug('MTP listing failed:', message);
      if (/not found/i.test(message)) return { status: 404, error: `Folder not found: ${path}` };
      if (/not connected|not available/i.test(message)) return { status: 404, error: 'The phone is not connected' };
      const detail = /^The phone\b/i.test(message) ? message : `The phone did not answer: ${message}`;
      return { status: 502, error: detail };
    }
  }

  /** Size, folder flag and last-write time of one phone entry, for conflict prompts. */
  async function statEntry(target) {
    const parsed = parseMtpPath(target);
    if (!parsed || parsed.parts.length === 0) throw new Error('Unsafe path: not a phone entry');
    const device = await resolveDevice(parsed.key);
    if (!device) throw new Error('The phone is not connected');
    const name = parsed.parts[parsed.parts.length - 1];
    const parts = parsed.parts.slice(0, -1);
    try {
      const result = await runScript('stat', { device: device.path, parts, name });
      if (!result || result.exists !== true) {
        return { exists: false, isDirectory: false, size: 0, modifiedMs: 0 };
      }
      return {
        exists: true,
        isDirectory: result.isDirectory === true,
        size: Math.max(0, Number(result.size) || 0),
        modifiedMs: Math.max(0, Number(result.modifiedMs) || 0),
      };
    } catch (error) {
      throw phoneScriptError(error);
    }
  }

  async function measureTree(target) {
    const parsed = parseMtpPath(target);
    if (!parsed) throw new Error('Unsafe path: not a phone path');
    const device = await resolveDevice(parsed.key);
    if (!device) throw new Error('The phone is not connected');
    const name = parsed.parts[parsed.parts.length - 1] || '';
    const parts = name ? parsed.parts.slice(0, -1) : parsed.parts;
    try {
      const result = await runScript('measure', { device: device.path, parts, name });
      return { bytes: Math.max(0, Number(result?.bytes) || 0), files: Math.max(0, Number(result?.files) || 0) };
    } catch (error) {
      throw phoneScriptError(error);
    }
  }

  /**
   * Copies one entry (file or folder) from the phone into `stagingDir`, which
   * must be an existing local folder. Returns the local path of the copy.
   */
  async function stageEntry(target, stagingDir, options = {}) {
    const parsed = parseMtpPath(target);
    if (!parsed || parsed.parts.length === 0) throw new Error('Unsafe path: not a phone entry');
    const device = await resolveDevice(parsed.key);
    if (!device) throw new Error('The phone is not connected');
    const name = parsed.parts[parsed.parts.length - 1];
    const parts = parsed.parts.slice(0, -1);
    const dest = pathApi.resolve(String(stagingDir || ''));
    if (!dest) throw new Error('No staging folder');
    try {
      const result = await runScript(
        'copy',
        {
          device: device.path,
          parts,
          name,
          dest,
          size: 0,
          timeoutSeconds: COPY_TIMEOUT_SECONDS,
        },
        { signal: options.signal },
      );
      const staged = String(result?.path || '');
      if (!staged) throw new Error('The phone copy returned no file');
      const resolved = pathApi.resolve(staged);
      const relative = pathApi.relative(dest, resolved);
      if (!relative || relative === '..' || relative.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(relative)) {
        throw new Error('The phone copy landed outside the staging folder');
      }
      return resolved;
    } catch (error) {
      throw phoneScriptError(error);
    }
  }

  function tempDir(prefix) {
    return fsApi.promises.mkdtemp(pathApi.join(osApi.tmpdir(), prefix));
  }

  return Object.freeze({
    listDevices,
    listFolder,
    isMtpDrive,
    isMtpPath,
    canonicalPath,
    driveIdOfPath,
    statEntry,
    measureTree,
    stageEntry,
    tempDir,
    parseMtpPath,
  });
}

module.exports = { createWindowsMtp, parseMtpPath, MTP_SCRIPT };
