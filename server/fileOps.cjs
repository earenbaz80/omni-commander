/**
 * Everything the server does to real files: the cleanup routines, the copy and
 * move engine with its collision prompts, Send-To and the job runner on top.
 *
 * It used to be the second half of `server.cjs`. It is a factory because the
 * work shares the job table with the HTTP routes: the engine is handed the
 * bookkeeping it needs (snapshots, pause checks, the finished-job hook) instead
 * of reaching into the server, so a copy can be started from a test.
 *
 * The timeout constants and the platform adapter are injected; the cleanup
 * target rules live in the Windows adapter, and the rest of this file is about
 * the filesystem.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { once } = require('events');

const { createPathPolicy } = require('./pathSafety.cjs');
const { formatBytes } = require('./formatBytes.cjs');
const { renameWithRetry } = require('./fsRetry.cjs');
const { appendLog, scratchFile } = require('./scratch.cjs');
const { requireCapability } = require('./platform/contract.cjs');
const { createPlatform } = require('./platform/index.cjs');

function createFileOps(deps = {}) {
  const {
    noteFile,
    waitWhilePaused,
    sleep,
    finishJob,
    onJobWaiting = () => {},
    jobTickMs = 120,
    conflictAnswerMs = 5 * 60 * 1000,
    writeStallMs = 60000,
    powershellTimeoutMs = 60000,
    wmiTimeoutMs = 300000,
  } = deps;

  const platform = deps.platform || createPlatform();
  const pathPolicy = deps.pathPolicy || createPathPolicy(platform.id);
  const pathApi = pathPolicy.pathApi;
  const { assertSafePath, isDriveRoot } = pathPolicy;
  const execFileAsync = promisify(execFile);
  // The moved code keeps the constant names it had in the server.
  const JOB_TICK_MS = jobTickMs;
  const CONFLICT_ANSWER_MS = conflictAnswerMs;
  // How long the destination may refuse to accept a single chunk before the
  // copy gives up on that file. Long enough for a slow but live share to catch
  // up, short enough that a dead one is not an all-night hang.
  const WRITE_STALL_MS = writeStallMs;
  const POWERSHELL_TIMEOUT_MS = powershellTimeoutMs;
  const WMI_TIMEOUT_MS = wmiTimeoutMs;

  // A pathologically large folder should not hold a request open forever.
  const CLEANUP_MAX_ENTRIES = 200000;

  // The table, its test override and the administrator rule live in the Windows
  // adapter now. `fileOps` only names the capability it needs.
  const cleanup = platform.capabilities.cleanup
    ? requireCapability(platform, 'cleanup')
    : {
        targets: Object.freeze({}),
        targetPath: () => '',
        resolveRoot: () => {
          throw new Error('Cleanup is not supported on this platform');
        },
      };
  const { targets: CLEANUP_TARGETS, targetPath: cleanupTargetPath, resolveRoot: resolveCleanupRoot } = cleanup;
  const trash = platform.capabilities.trash ? requireCapability(platform, 'trash') : null;
  const mtp = platform.capabilities.mtp ? requireCapability(platform, 'mtp') : null;

  /** Clamps the age filter and turns it into the cutoff the walk compares against. */
  function cleanupAgeCutoff(minAgeDays) {
    return Date.now() - clampCleanupDays(minAgeDays) * 24 * 60 * 60 * 1000;
  }

  function clampCleanupDays(minAgeDays) {
    const days = Number(minAgeDays);
    if (!Number.isFinite(days) || days <= 0) return 0;
    return Math.min(Math.floor(days), 3650);
  }

  /**
   * Walks a cleanup root and returns the entries old enough to delete. A directory
   * is a removal candidate only when it is old itself and every entry under it is
   * a candidate, so a folder still holding something we must keep stays in place.
   * Reparse points (junctions, symlinks) are never followed: they can point
   * outside the root, and following one would delete files this operation has no
   * business touching.
   */
  async function scanCleanup(root, minAgeDays) {
    const cutoff = cleanupAgeCutoff(minAgeDays);
    const files = [];
    const dirs = [];
    let skipped = 0;
    let seen = 0;
    let truncated = false;

    async function walk(dir) {
      let entries = [];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        skipped += 1;
        return false;
      }
      let allCandidates = true;
      for (const entry of entries) {
        if (seen >= CLEANUP_MAX_ENTRIES) {
          truncated = true;
          allCandidates = false;
          break;
        }
        seen += 1;
        const full = pathApi.join(dir, entry.name);
        let stat = null;
        try {
          stat = await fs.promises.lstat(full);
        } catch {
          skipped += 1;
          allCandidates = false;
          continue;
        }
        if (stat.isSymbolicLink()) {
          skipped += 1;
          allCandidates = false;
          continue;
        }
        if (stat.isDirectory()) {
          const childrenAll = await walk(full);
          if (childrenAll && stat.mtimeMs < cutoff) dirs.push({ path: full, modifiedMs: stat.mtimeMs });
          if (!childrenAll) allCandidates = false;
        } else if (stat.isFile()) {
          if (stat.mtimeMs < cutoff) {
            files.push({ path: full, name: entry.name, size: stat.size, modifiedMs: stat.mtimeMs });
          } else {
            allCandidates = false;
          }
        } else {
          skipped += 1;
          allCandidates = false;
        }
      }
      return allCandidates;
    }

    await walk(root);
    return {
      files,
      dirs,
      bytes: files.reduce((sum, file) => sum + file.size, 0),
      skipped,
      truncated,
    };
  }

  /**
   * Deletes what the scan found, best effort. A file another program holds open
   * cannot be removed, so it is reported and the walk continues instead of
   * abandoning the rest of the folder.
   */
  async function runCleanup(root, minAgeDays) {
    const scan = await scanCleanup(root, minAgeDays);
    const failed = [];
    let freedBytes = 0;
    let deletedFiles = 0;
    let deletedDirs = 0;

    for (const file of scan.files) {
      try {
        const stat = await fs.promises.lstat(file.path).catch(() => null);
        // Gone or replaced by a folder since the scan: nothing to count.
        if (!stat || !stat.isFile()) continue;
        await fs.promises.unlink(file.path);
        freedBytes += stat.size;
        deletedFiles += 1;
      } catch (err) {
        failed.push({ path: file.path, message: err.code || err.message });
      }
    }

    // Deepest first: a parent can only be removed once its children are gone.
    for (const dir of [...scan.dirs].sort((a, b) => b.path.length - a.path.length)) {
      try {
        await fs.promises.rmdir(dir.path);
        deletedDirs += 1;
      } catch (err) {
        // ENOTEMPTY means a file inside survived (already reported above) and
        // ENOENT means someone else removed it first; neither is news.
        if (err.code !== 'ENOTEMPTY' && err.code !== 'ENOENT') {
          failed.push({ path: dir.path, message: err.code || err.message });
        }
      }
    }

    return {
      freedBytes,
      deletedFiles,
      deletedDirs,
      failed: failed.slice(0, 50),
      failedCount: failed.length,
      skipped: scan.skipped,
      truncated: scan.truncated,
    };
  }

  async function assertArchiveDestination(rootValue, target) {
    const root = assertSafePath(rootValue);
    const relative = pathApi.relative(root, target);
    if (!relative || relative === '..' || relative.startsWith(`..${pathApi.sep}`) || pathApi.isAbsolute(relative))
      throw new Error('Invalid destination');
    let cursor = target;
    while (true) {
      const stat = await fs.promises.lstat(cursor).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
        return null;
      });
      if (stat?.isSymbolicLink()) throw new Error('Destination contains a symbolic link');
      const parent = pathApi.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }

  /**
   * Sizes a tree before a transfer starts. Walks in batches instead of one entry
   * at a time: a folder like Program Files holds tens of thousands of files, and a
   * sequential walk left the job sitting at zero for minutes with nothing to show
   * for it. Reparse points are skipped so a junction cannot walk in circles.
   */
  async function measureTree(target) {
    if (mtp && mtp.isMtpPath(target)) return mtp.measureTree(target);
    let bytes = 0;
    let files = 0;
    const pending = [target];
    const MEASURE_BATCH = 32;

    while (pending.length > 0) {
      const batch = pending.splice(0, MEASURE_BATCH);
      const children = await Promise.all(
        batch.map(async (current) => {
          let stat;
          try {
            stat = await fs.promises.lstat(current);
          } catch {
            return [];
          }
          if (stat.isSymbolicLink()) return [];
          if (stat.isDirectory()) {
            try {
              const entries = await fs.promises.readdir(current);
              return entries.map((name) => pathApi.join(current, name));
            } catch {
              return [];
            }
          }
          bytes += stat.size;
          files += 1;
          return [];
        }),
      );

      for (const list of children) {
        for (const child of list) pending.push(child);
      }
    }

    return { bytes, files };
  }

  async function pathExists(target) {
    try {
      await fs.promises.access(target);
      return true;
    } catch {
      return false;
    }
  }

  /** Same size and date on both sides, using the phone metadata when the source is MTP. */
  async function sameFileContent(src, dest, sourceFact) {
    const [source, target] = await Promise.all([sourceFact || conflictFact(src), conflictFact(dest)]);
    return (
      source.exists &&
      target.exists &&
      !source.isDirectory &&
      !target.isDirectory &&
      source.size === target.size &&
      source.modifiedMs === target.modifiedMs
    );
  }

  /** Records an entry the batch decided not to touch, with the bytes it saved. */
  async function markSkipped(job, src, dest, sourceFact) {
    try {
      const source = sourceFact || (await conflictFact(src));
      if (source.exists && !source.isDirectory) job.bytesSkipped += source.size;
    } catch {
      /* unreadable source is reported by the copy itself */
    }
    const skipped = noteFile(job, dest, 0);
    skipped.status = 'skipped';
    return null;
  }

  async function uniqueName(dir, name) {
    const parsed = pathApi.parse(name);
    for (let i = 2; i < 1000; i++) {
      const candidate = `${parsed.name} (${i})${parsed.ext}`;
      if (!(await pathExists(pathApi.join(dir, candidate)))) return candidate;
    }
    return `${parsed.name} (${Date.now()})${parsed.ext}`;
  }

  // Collision policy: overwrite replaces, skip leaves the existing entry, rename
  // creates a unique sibling name (mirrors "Keep both files" in Explorer) and ask
  // parks the transfer until a human answers for this one destination.
  async function effectiveCollision(job, src, dest) {
    // An "apply to all" answer already settled the policy for the rest of the job.
    if (job.conflictOverride) return job.conflictOverride;
    if (job.collision !== 'ask') return job.collision;
    return awaitConflictAnswer(job, src, dest);
  }

  // Parks the transfer until the client answers. The snapshot exposes
  // `pendingConflict` so the UI can render the prompt, and the answer arrives
  // through POST /api/fs/job/:id/resolve. Cancel is honoured while waiting.
  // Real metadata for the two sides of a collision. The prompt shows it so the
  // user can tell a stale copy from a newer one instead of guessing by name, and
  // `identical` lets the UI point out the answer that changes nothing. A phone
  // source has no local path to stat, so its size and date come from the MTP
  // adapter instead of reading as zero.
  async function conflictFact(target) {
    if (mtp && mtp.isMtpPath(target)) {
      const fact = await mtp.statEntry(target);
      if (!fact || !fact.exists) return { exists: false, isDirectory: false, size: 0, modifiedMs: 0 };
      return {
        exists: true,
        isDirectory: fact.isDirectory === true,
        size: Number(fact.size) || 0,
        modifiedMs: Number(fact.modifiedMs) || 0,
      };
    }
    const stat = await fs.promises.lstat(target).catch(() => null);
    if (!stat) return { exists: false, isDirectory: false, size: 0, modifiedMs: 0 };
    return { exists: true, isDirectory: stat.isDirectory(), size: stat.size, modifiedMs: stat.mtimeMs };
  }

  async function awaitConflictAnswer(job, src, dest) {
    job.conflictDecision = null;
    const sourceFact = await conflictFact(src);
    const destinationFact = await conflictFact(dest);
    job.pendingConflict = {
      source: src,
      destination: dest,
      isDirectory: sourceFact.isDirectory || destinationFact.isDirectory,
      sourceSize: sourceFact.size,
      sourceModified: sourceFact.modifiedMs,
      destinationSize: destinationFact.size,
      destinationModified: destinationFact.modifiedMs,
      identical:
        sourceFact.exists &&
        destinationFact.exists &&
        !sourceFact.isDirectory &&
        !destinationFact.isDirectory &&
        sourceFact.size === destinationFact.size &&
        sourceFact.modifiedMs === destinationFact.modifiedMs,
    };
    // The deadline travels with the job so the tray and the dashboard can show the
    // wait running out, instead of reporting a stop that silently becomes a failure.
    job.conflictDeadline = Date.now() + conflictAnswerMs;
    // Announced before parking: the wait is bounded, and a window behind something
    // else is exactly the case a notice exists for. A listener that throws must not
    // fail a transfer that is only waiting for a human.
    try {
      // The listener gets the deadline with the conflict: it is what lets the toast say
      // how long is left and come back before the wait runs out.
      onJobWaiting({ ...job, pendingConflict: { ...job.pendingConflict, expiresInMs: conflictAnswerMs } });
    } catch (error) {
      console.error('Job waiting listener failed:', error);
    }
    const deadline = job.conflictDeadline;
    // A UI that died, crashed or simply walked away must not park this job for the
    // life of the process: the wait is bounded and expiry fails the transfer.
    while (!job.cancelled && job.pendingConflict && Date.now() < deadline) await sleep(JOB_TICK_MS);
    job.pendingConflict = null;
    job.conflictDeadline = 0;
    if (job.cancelled) throw new Error('__cancelled__');
    if (job.conflictDecision == null) {
      throw new Error(`No answer for the conflict on ${dest} within ${Math.round(CONFLICT_ANSWER_MS / 1000)}s`);
    }
    const answer = job.conflictDecision;
    job.conflictDecision = null;
    return answer;
  }

  /**
   * Decides the final destination for one entry and returns null when it must be
   * skipped. Entries nested inside a copied tree come through here too, so a
   * policy covers the whole tree rather than only the top-level sources.
   */
  async function planDestination(src, dest, job) {
    if (!(await pathExists(dest))) return dest;
    // A repeat continues a batch that did not finish: the destination already holds
    // the same bytes on the same date, so this entry is work the earlier run got done.
    // Skipping it here is what keeps a repeat from copying it again and from asking a
    // collision the user already answered by letting that copy land.
    if (job.resumeExisting) {
      const sourceFact = await conflictFact(src);
      if (await sameFileContent(src, dest, sourceFact)) return markSkipped(job, src, dest, sourceFact);
    }
    const policy = await effectiveCollision(job, src, dest);
    if (policy === 'skip') return markSkipped(job, src, dest);
    if (policy === 'cancel') {
      // "Cancel the whole copy": one conflict is enough to stop the whole job.
      job.cancelled = true;
      throw new Error('Copy cancelled by the user');
    }
    if (policy === 'overwrite-if-different') {
      // Only replace when something actually changed; identical files are skipped
      // so an incremental re-copy does not rewrite everything.
      const sourceFact = await conflictFact(src);
      if (await sameFileContent(src, dest, sourceFact)) return markSkipped(job, src, dest, sourceFact);
      return dest;
    }
    if (policy === 'rename-old') {
      // Keep the existing file under a backup name, then copy the new one in.
      const dir = pathApi.dirname(dest);
      const parsed = pathApi.parse(dest);
      let backup = pathApi.join(dir, `${parsed.name} (old)${parsed.ext}`);
      if (await pathExists(backup)) backup = pathApi.join(dir, `${parsed.name} (old) ${Date.now()}${parsed.ext}`);
      try {
        // The file that is there has to move aside or the copy overwrites it, so
        // a lock that lasts a moment is worth waiting out.
        await renameWithRetry(fs, dest, backup);
      } catch {
        /* fall through, overwrite anyway */
      }
      return dest;
    }
    if (policy === 'rename') {
      const dir = pathApi.dirname(dest);
      return pathApi.join(dir, await uniqueName(dir, pathApi.basename(dest)));
    }
    return dest;
  }

  async function resolveDestination(src, destDir, job) {
    return planDestination(src, pathApi.join(destDir, pathApi.basename(src)), job);
  }

  // Interrupted-job recovery contract: a copy in progress writes to
  // `.<basename>.omni-part-<random>` in the SAME directory as the destination, so
  // the rename into the final name is atomic and same-volume. The original
  // destination (if any) is never touched until the temp is complete, so a
  // cancel, crash or server death leaves the previous file intact. A leftover
  // `*.omni-part-*` file therefore means an interrupted copy and is safe to
  // delete; nothing else ever reads it.
  function partNameFor(dest) {
    const dir = pathApi.dirname(dest);
    const base = pathApi.basename(dest);
    const suffix = `${process.pid.toString(36)}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return pathApi.join(dir, `.${base}.omni-part-${suffix}`);
  }

  /**
   * Creates `dir` when it is missing and leaves it alone when it is there.
   *
   * Windows answers EPERM -- not EEXIST -- when `mkdir` is asked for a path that
   * already is a directory root, so creating the destination unconditionally
   * made a copy onto `E:\` fail in milliseconds without moving a byte. An
   * existing folder needs no work at all, and a root always exists.
   */
  async function ensureDirectory(dir) {
    try {
      if ((await fs.promises.stat(dir)).isDirectory()) return;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await fs.promises.mkdir(dir, { recursive: true });
  }

  async function copyOneFile(src, dest, job) {
    const stat = await fs.promises.stat(src);
    await ensureDirectory(pathApi.dirname(dest));
    job.currentFile = dest;
    const entry = noteFile(job, dest, stat.size);
    jobLog('file-start', job.id, `size=${stat.size}`, dest);
    const partPath = partNameFor(dest);
    const reader = fs.createReadStream(src, { highWaterMark: 1024 * 1024 });
    const writer = fs.createWriteStream(partPath);
    const fileStart = Date.now();
    let bytesThisFile = 0;
    // A permanent 'error' listener for the whole transfer. Without it an async
    // write failure (ENOSPC, EIO) that lands outside the `once(writer, 'drain')`
    // window is an unhandled stream error that takes the whole in-process server
    // -- and every sibling job -- down with it. The promise below is the single
    // place a stream error is turned into a rejected job.
    let failTransfer;
    const transferError = new Promise((_, reject) => {
      failTransfer = reject;
    });
    writer.on('error', failTransfer);
    reader.on('error', failTransfer);
    const write = (async () => {
      for await (const chunk of reader) {
        await waitWhilePaused(job);
        bytesThisFile += chunk.length;
        if (!writer.write(chunk)) {
          const waitedFrom = Date.now();
          // A destination that stops accepting bytes used to hang this loop with
          // no trace at all: the bar simply stopped and the job never ended.
          // Waiting for the drain without a limit is an endless wait, so an
          // unplugged drive, a dead share or a filter driver holding the handle
          // becomes a named failure instead of a progress bar frozen at 3%.
          let stallTimer;
          const stalled = new Promise((_, reject) => {
            stallTimer = setTimeout(() => {
              reject(
                new Error(
                  `The destination stopped accepting data for ${Math.round(WRITE_STALL_MS / 1000)}s at ${dest} after ${bytesThisFile} of ${stat.size} bytes from ${src}`,
                ),
              );
            }, WRITE_STALL_MS);
          });
          const drainWait = once(writer, 'drain');
          // Whoever loses the race can still settle afterwards -- a drain that
          // arrives after the stall, an error after the drain -- and a settled
          // race does not handle its losers. Mark both as handled so a late
          // rejection cannot take the server down.
          stalled.catch(() => {});
          drainWait.catch(() => {});
          try {
            await Promise.race([drainWait, stalled]);
          } catch (err) {
            jobLog('write-stall', job.id, `ms=${Date.now() - waitedFrom}`, `bytes=${bytesThisFile}`, dest);
            throw err;
          } finally {
            clearTimeout(stallTimer);
          }
          // Record a slow destination too: it explains a bar that crawls long
          // before it stops.
          const waited = Date.now() - waitedFrom;
          if (waited > 2000) jobLog('write-wait', job.id, `ms=${waited}`, `bytes=${bytesThisFile}`, dest);
        }
        job.copiedBytes += chunk.length;
        entry.copied = bytesThisFile;
        if (job.throttleBps > 0) {
          const expectedMs = (bytesThisFile / job.throttleBps) * 1000;
          const actualMs = Date.now() - fileStart;
          if (expectedMs > actualMs) await sleep(expectedMs - actualMs);
        }
      }
      await new Promise((resolve, reject) => writer.end((err) => (err ? reject(err) : resolve())));
    })();
    try {
      // Whichever settles first wins: a completed write or a stream error.
      await Promise.race([write, transferError]);
    } catch (err) {
      reader.destroy();
      writer.destroy();
      // Remove the partial temp so an interrupted copy leaves no debris; the
      // original destination was never opened for writing, so it is intact.
      await fs.promises.rm(partPath, { force: true }).catch(() => {});
      entry.status = 'error';
      throw err;
    } finally {
      writer.removeListener('error', failTransfer);
      reader.removeListener('error', failTransfer);
    }
    // The temp is complete: swap it into place. rename within one directory is
    // atomic, so a reader either sees the old file or the whole new one.
    try {
      await renameWithRetry(fs, partPath, dest);
    } catch (err) {
      await fs.promises.rm(partPath, { force: true }).catch(() => {});
      entry.status = 'error';
      throw err;
    }
    entry.copied = stat.size;
    entry.status = 'done';
    jobLog('file-done', job.id, `bytes=${stat.size}`, dest);
    // Timestamps and the write bit are part of the file, not decoration: an
    // incremental backup compares by date, and losing it would make every copied
    // file look newer than the original. chmod is how Windows expresses read-only.
    try {
      await fs.promises.utimes(dest, stat.atime, stat.mtime);
    } catch {}
    if (!(stat.mode & 0o200)) {
      try {
        await fs.promises.chmod(dest, 0o444);
      } catch {}
    }
  }

  /**
   * Copies one entry that lives on an MTP phone. The phone has no filesystem
   * path, so the shell copies it into a staging folder beside the destination
   * and the regular engine moves the local copy the rest of the way. The
   * staging folder is always removed, so a failed copy leaves no debris.
   */
  async function copyFromMtp(src, dest, job, alreadyPlanned = false) {
    const planned = alreadyPlanned ? dest : await planDestination(src, dest, job);
    if (!planned) {
      job.itemsSkipped += 1;
      return;
    }
    const parent = pathApi.dirname(planned);
    await ensureDirectory(parent);
    const staging = await fs.promises.mkdtemp(pathApi.join(parent, '.omni-mtp-'));
    try {
      let staged = '';
      for (;;) {
        await waitWhilePaused(job);
        const controller = new AbortController();
        // The shell copy runs in one PowerShell process, so pausing or cancelling
        // the job cannot stop it from inside. Killing the process and retrying
        // after a pause is what keeps a stopped job from filling the staging
        // folder with the rest of a phone video.
        const stopWatch = setInterval(() => {
          if (job.cancelled || job.paused) controller.abort();
        }, 200);
        try {
          staged = await mtp.stageEntry(src, staging, { signal: controller.signal });
          await waitWhilePaused(job);
          break;
        } catch (error) {
          if (job.cancelled) throw new Error('__cancelled__');
          if (controller.signal.aborted) {
            // Paused: clear the partial staging entry and start this file again
            // once the job is running.
            await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
            await fs.promises.mkdir(staging, { recursive: true });
            continue;
          }
          throw error;
        } finally {
          clearInterval(stopWatch);
        }
      }
      await copyTree(staged, planned, job, true);
    } finally {
      await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  }

  // `alreadyPlanned` marks an entry whose destination the caller has already
  // cleared through resolveDestination, so it is not asked about a second time.
  // Entries below it are always planned, because a copied tree can collide at any
  // depth.
  async function copyTree(src, dest, job, alreadyPlanned = false) {
    await waitWhilePaused(job);
    if (mtp && mtp.isMtpPath(src)) {
      await copyFromMtp(src, dest, job, alreadyPlanned);
      return;
    }
    const stat = await fs.promises.lstat(src);
    if (stat.isDirectory()) {
      await ensureDirectory(dest);
      for (const name of await fs.promises.readdir(src)) {
        await copyTree(pathApi.join(src, name), pathApi.join(dest, name), job);
      }
      return;
    }
    const planned = alreadyPlanned ? dest : await planDestination(src, dest, job);
    if (!planned) {
      job.itemsSkipped += 1;
      return;
    }
    await copyOneFile(src, planned, job);
    job.itemsDone += 1;
  }

  // Same-volume moves are an instant rename; across volumes rename fails with
  // EXDEV and we fall back to copy-then-delete.
  async function moveTree(src, dest, job, alreadyPlanned = false) {
    // Belt and braces: the route refuses a drive root before a job exists, and
    // the engine refuses it again so no other caller can start one.
    if (isDriveRoot(src)) throw new Error(`Refusing to move a drive root: ${src}`);
    if (mtp && mtp.isMtpPath(src)) throw new Error('Moving from a phone is not supported; copy the items instead');
    await waitWhilePaused(job);
    try {
      // A rename the system refuses for a moment is still a move; only a rename
      // that keeps failing falls through to copy-then-delete.
      await renameWithRetry(fs, src, dest);
      const measured = await measureTree(dest);
      job.copiedBytes += measured.bytes;
      job.itemsDone += Math.max(1, measured.files);
      // A same-volume move is one instant rename, so it lands as a single finished
      // row rather than a stream of per-byte updates.
      const moved = noteFile(job, dest, measured.bytes);
      moved.copied = measured.bytes;
      moved.status = 'done';
    } catch (err) {
      if (err.code !== 'EXDEV' && err.code !== 'EPERM') throw err;
      await copyTree(src, dest, job, alreadyPlanned);
      await fs.promises.rm(src, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  let shortcutScriptPath = null;

  async function deleteTarget(target, useTrash) {
    // Same invariant as the route: a volume is not a folder, whether it goes to
    // the Recycle Bin or to rm -rf.
    if (isDriveRoot(target)) throw new Error(`Refusing to delete a drive root: ${target}`);
    if (useTrash) {
      if (!trash) throw new Error('Moving files to the Recycle Bin is not supported on this platform');
      await trash.move([target], { timeoutMs: WMI_TIMEOUT_MS });
      return;
    }
    await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3 });
  }

  // ---------------------------------------------------------------------------
  // "Send to" shortcuts
  //
  // The renderer names a destination from this table and the server resolves the
  // folder itself, so a request can never drop a .lnk wherever it likes. The
  // shortcut is written through WScript.Shell because a .lnk is a COM object, not
  // a format that can be typed out by hand.
  const SEND_TO_DESTINATIONS = {
    desktop: (known) => known.desktop,
    documents: (known) => known.documents,
    downloads: () => path.win32.join(process.env.USERPROFILE || '', 'Downloads'),
  };

  // Test hook, mirroring OMNI_CLEANUP_USER_TEMP_ROOT: every destination points at
  // one scratch folder, so a run never leaves shortcuts on the real desktop.
  const SEND_TO_ROOT_OVERRIDE = String(process.env.OMNI_SEND_TO_ROOT || '').trim();

  let knownUserFoldersPromise = null;

  /** Desktop and Documents, which can be redirected (OneDrive) and so are not guessable. */
  function knownUserFolders() {
    if (!knownUserFoldersPromise) {
      const command =
        "@{ desktop = [Environment]::GetFolderPath('Desktop'); documents = [Environment]::GetFolderPath('MyDocuments') } | ConvertTo-Json -Compress";
      knownUserFoldersPromise = execFileAsync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
        { encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024, timeout: POWERSHELL_TIMEOUT_MS },
      )
        .then(({ stdout }) => JSON.parse(String(stdout || '').trim() || '{}'))
        .catch((err) => {
          // A failed lookup must not be remembered as "no folders exist".
          knownUserFoldersPromise = null;
          throw err;
        });
    }
    return knownUserFoldersPromise;
  }

  // The libraries the panel presents first are per-profile on Windows and per
  // desktop on Linux, so the resolution belongs to the adapter; this module only
  // names the capability, the same way it does for cleanup and the trash. A
  // platform that has no notion of them answers with no rows rather than with
  // guessed paths.
  const userFolders =
    platform.capabilities && platform.capabilities.userFolders ? requireCapability(platform, 'userFolders') : null;

  async function readUserLibraries() {
    return userFolders ? userFolders.list() : [];
  }

  /** An absolute path that must already be a folder the shortcut can land in. */
  async function assertFolder(value) {
    const folder = assertSafePath(value);
    const stat = await fs.promises.stat(folder).catch(() => null);
    if (!stat || !stat.isDirectory()) throw new Error(`Not a folder: ${folder}`);
    return folder;
  }

  async function sendToFolder(destinationId) {
    const destination = SEND_TO_DESTINATIONS[String(destinationId || '')];
    if (!destination) throw new Error(`Unknown destination: ${String(destinationId || '')}`);
    if (SEND_TO_ROOT_OVERRIDE) return assertFolder(SEND_TO_ROOT_OVERRIDE);
    const raw = destination(await knownUserFolders());
    if (!raw) throw new Error(`No folder for destination: ${String(destinationId || '')}`);
    return assertFolder(raw);
  }

  function ensureShortcutScript() {
    if (shortcutScriptPath) return shortcutScriptPath;
    const scriptPath = scratchFile(`omnicommander-shortcut-${process.pid}.ps1`);
    const lines = [
      'param([Parameter(Mandatory=$true)][string]$TargetB64, [Parameter(Mandatory=$true)][string]$ShortcutB64)',
      // Paths travel base64-encoded: arguments are decoded with the console code page
      // otherwise, which mangles accented file names.
      '$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TargetB64))',
      '$shortcut = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ShortcutB64))',
      '$shell = New-Object -ComObject WScript.Shell',
      '$link = $shell.CreateShortcut($shortcut)',
      '$link.TargetPath = $target',
      '$link.WorkingDirectory = Split-Path -LiteralPath $target -Parent',
      '$link.Save()',
    ];
    fs.writeFileSync(scriptPath, lines.join('\r\n'), 'utf8');
    shortcutScriptPath = scriptPath;
    return scriptPath;
  }

  async function copyIntoFolder(target, folder) {
    const wanted = pathApi.basename(target);
    const direct = pathApi.join(folder, wanted);
    const destination = (await pathExists(direct)) ? pathApi.join(folder, await uniqueName(folder, wanted)) : direct;
    await fs.promises.cp(target, destination, { recursive: true, force: false, errorOnExist: true });
    return destination;
  }

  async function createShortcut(target, shortcutPath) {
    const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64');
    await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        ensureShortcutScript(),
        b64(target),
        b64(shortcutPath),
      ],
      { encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024, timeout: POWERSHELL_TIMEOUT_MS },
    );
  }

  /**
   * Records each transfer phase in the app's diagnostic log. A copy that stalls
   * on the user's side leaves no other trace, so the phases are written down to
   * make the next report diagnosable instead of guessed at. The file is rotated:
   * a stall appends a line every couple of seconds.
   */
  function jobLog(...parts) {
    appendLog('omnicommander-job.log', `${new Date().toISOString()} ${parts.join(' ')}`);
  }

  /**
   * Asks the destination to take one byte before the copy starts. A protected
   * folder only reveals itself when the first write fails, which for a tree of
   * thousands of files is a long way in; here it answers immediately and the
   * reason (EPERM, ENOENT, EACCES) lands in the log with the target path.
   */
  async function probeTarget(dir) {
    const probe = pathApi.join(dir, `.omni-probe-${process.pid.toString(36)}${Date.now().toString(36)}`);
    try {
      await fs.promises.writeFile(probe, 'ok');
      await fs.promises.rm(probe, { force: true });
      return `dir=${dir} writable=yes`;
    } catch (err) {
      return `dir=${dir} writable=no code=${(err && err.code) || 'ERR'} ${(err && err.message) || ''}`;
    }
  }

  function startJob(job, runner) {
    runner
      .then(() => finishJob(job))
      .catch((err) => {
        if (err && err.message === '__cancelled__') {
          job.cancelled = true;
        } else {
          jobLog('job-threw', job.id, err && err.message ? err.message : String(err));
          job.errors.push({ path: '', message: err && err.message ? err.message : String(err) });
        }
        finishJob(job);
      });
    return job;
  }

  async function runTransferJob(job, sources, targetDir) {
    jobLog('start', job.id, `op=${job.op}`, `sources=${sources.length}`, `target=${targetDir}`);
    // Measure before copying so progress has a denominator. This runs inside the
    // job, not in the start request: a big tree would otherwise hold the HTTP
    // response for as long as the walk takes.
    const hasMtpSource = !!(mtp && sources.some((source) => mtp.isMtpPath(source)));
    try {
      let bytes = 0;
      let files = 0;
      for (const src of sources) {
        const measured = await measureTree(src);
        bytes += measured.bytes;
        files += measured.files;
      }
      job.totalBytes = bytes;
      job.itemsTotal = files;
      jobLog('measured', job.id, `bytes=${bytes}`, `files=${files}`);
    } catch (err) {
      jobLog('measure-failed', job.id, err.message);
      // A phone that dropped during the walk cannot copy either; continuing
      // only repeated the same failure once per source after another long wait.
      if (hasMtpSource) throw err;
      job.errors.push({ path: sources.join(', '), message: err.message });
    }

    // Running out of room leaves a half-copied tree that looks corrupted, and the
    // real failure only shows up somewhere in the middle. Ask the filesystem
    // before the first byte instead. Moves free space as they go, so they skip it.
    if (job.op === 'copy' && job.totalBytes > 0) {
      let free = 0;
      try {
        const root = pathApi.parse(targetDir).root || targetDir;
        const space = await fs.promises.statfs(root);
        free = Number(space.bavail) * Number(space.bsize);
      } catch {
        // An exotic mount may not answer statfs; a missing check is better than a
        // refused copy.
        free = 0;
      }
      // A phone copy is staged beside the destination first, so the bytes exist
      // twice at the peak: staging plus the final copy. Checking only the final
      // size let a large phone folder fill the disk at the very end.
      const requiredBytes = hasMtpSource ? job.totalBytes * 2 : job.totalBytes;
      if (free > 0 && requiredBytes > free) {
        const message = `Not enough space on the target: ${formatBytes(requiredBytes)} needed, ${formatBytes(free)} free`;
        if (job.force) {
          // The user saw these same numbers and chose to proceed. The disk stays
          // the final authority: an ENOSPC still fails the job, but this guard
          // does not get to overrule an explicit decision.
          jobLog('no-space-forced', job.id, message);
        } else {
          jobLog('no-space', job.id, message);
          job.errors.push({ path: targetDir, message });
          throw new Error(message);
        }
      }
    }

    // What the destination answers when asked to take a byte, before any of it
    // is walked. A protected folder then explains itself here instead of after a
    // partial copy that looks like a freeze.
    jobLog('target-probe', job.id, await probeTarget(targetDir));

    // A copy that stops moving writes no line at all, which is why "the bar
    // froze at 3 %" could only be guessed at. The heartbeat says where it was
    // and how far it had got, every few seconds, for as long as it runs.
    const beat = setInterval(() => {
      jobLog('alive', job.id, `bytes=${job.copiedBytes}`, `items=${job.itemsDone}`, `file=${job.currentFile || '-'}`);
    }, 5000);
    try {
      for (const src of sources) {
        await waitWhilePaused(job);
        const dest = await resolveDestination(src, targetDir, job);
        if (!dest) {
          jobLog('skipped', job.id, src);
          job.itemsSkipped += 1;
          continue;
        }
        try {
          if (job.op === 'move') await moveTree(src, dest, job, true);
          else await copyTree(src, dest, job, true);
          jobLog('entry-done', job.id, src);
        } catch (err) {
          if (err.message === '__cancelled__') throw err;
          jobLog('entry-failed', job.id, src, err.message);
          job.errors.push({ path: src, message: err.message });
        }
      }
    } finally {
      clearInterval(beat);
    }
  }

  return {
    readUserLibraries,
    measureTree,
    assertArchiveDestination,
    pathExists,
    ensureDirectory,
    uniqueName,
    assertFolder,
    sendToFolder,
    createShortcut,
    copyIntoFolder,
    deleteTarget,
    CLEANUP_TARGETS,
    cleanupTargetPath,
    resolveCleanupRoot,
    clampCleanupDays,
    scanCleanup,
    runCleanup,
    startJob,
    runTransferJob,
  };
}

module.exports = { createFileOps };
