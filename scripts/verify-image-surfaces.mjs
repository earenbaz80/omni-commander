#!/usr/bin/env node
/**
 * Five-pass image-surface verification against the packaged Electron app.
 *
 * It creates its own temporary folder with a PNG, a WebP, a GIF, an SVG and a
 * JPG control, launches the app with a fresh profile, and drives the interface
 * five times:
 *
 * - the thumbnail grid must load every raster image from `/api/media`;
 * - the F3 viewer must show the raster images from `/api/media` and the SVG
 *   from a `data:image/svg+xml` URL built from the bytes it read;
 * - `POST /api/fs/read-bytes` must return the exact bytes and SHA-256, while
 *   `/api/media` must return the same raster bytes and reject SVG with 415;
 * - the document's CSP must allow the local/data/blob image routes used by the
 *   app, and must block a remote fetch, a remote image and an inline script.
 *
 * Every round also records unexpected CSP violations during the normal UI work.
 * The app is started with `--user-data-dir` under the temporary folder, so the
 * user's profile is never touched, and the folder is removed afterwards.
 *
 * Usage:
 *   npm run verify:image-surfaces -- --app "release/win-unpacked/OmniCommander Pro.exe"
 *   npm run verify:image-surfaces -- --app "/path/to/OmniCommander Pro" --rounds 5
 *
 * `OMNI_APP_PATH` is accepted instead of `--app`. Without either, the script
 * looks for the usual `release/win-unpacked` and `release/linux-unpacked`
 * artifacts, so a fresh checkout only needs `npm run electron:build` first.
 *
 * The SVG thumbnail is reported separately: the current grid falls back to the
 * file icon for SVG, while the SVG viewer is explicitly exercised through its
 * data-URL route.
 */
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const FIXTURE_NAMES = ['control.jpg', 'prueba.gif', 'prueba.png', 'prueba.svg', 'prueba.webp'];
const RASTER_NAMES = FIXTURE_NAMES.filter((name) => !name.endsWith('.svg'));
const DIMENSIONS = {
  'control.jpg': [96, 72],
  'prueba.gif': [1, 1],
  'prueba.png': [192, 192],
  'prueba.webp': [96, 72],
};
const MIME = {
  'control.jpg': 'image/jpeg',
  'prueba.gif': 'image/gif',
  'prueba.png': 'image/png',
  'prueba.webp': 'image/webp',
};
const GIF_1X1 = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const SVG_TEXT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="72" viewBox="0 0 96 72">' +
  '<rect width="96" height="72" fill="#0ea5e9"/>' +
  '<circle cx="48" cy="34" r="18" fill="#fde047"/>' +
  '<text x="48" y="64" text-anchor="middle" font-family="Arial" font-size="12" fill="#ffffff">SVG</text>' +
  '</svg>';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function option(name) {
  const exact = args.findIndex((argument) => argument === name);
  if (exact >= 0) return args[exact + 1];
  const prefixed = args.find((argument) => argument.startsWith(`${name}=`));
  return prefixed ? prefixed.slice(name.length + 1) : undefined;
}

function resolveAppPath() {
  const configured = option('--app') || process.env.OMNI_APP_PATH;
  const candidates = configured
    ? [configured]
    : [
        path.join(root, 'release', 'win-unpacked', 'OmniCommander Pro.exe'),
        path.join(root, 'release', 'win-unpacked', 'omnicommander-pro.exe'),
        path.join(root, 'release', 'linux-unpacked', 'omnicommander-pro'),
      ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (found) return path.resolve(found);
  throw new Error(
    'No packaged app found. Pass --app <path> or set OMNI_APP_PATH, or run `npm run electron:build` first.',
  );
}

function roundsToRun() {
  const raw = option('--rounds');
  if (raw === undefined) return 5;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`--rounds must be a positive integer, got ${raw}`);
  return parsed;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForDebuggingPort(child, port, log) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) {
      const tail = log.join('').split('\n').slice(-40).join('\n');
      throw new Error(`the app exited with code ${child.exitCode} before opening its debugging port\n${tail}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return;
    } catch {
      // Nothing listening yet.
    }
    if (Date.now() > deadline) throw new Error('the app never opened its debugging port');
    await sleep(250);
  }
}

async function findAppWindow(browser) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().endsWith('index.html')) return page;
      }
    }
    if (Date.now() > deadline) throw new Error('no window loaded the packaged index.html');
    await sleep(250);
  }
}

async function stopApp(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], () => resolve());
    });
    for (let index = 0; index < 30 && child.exitCode === null; index++) await sleep(100);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
  await sleep(1500);
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The tree exited cleanly.
  }
}

/** Windows releases a profile's handles a moment after the app exits. */
async function removeWithRetry(directory) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await fs.rm(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 11) throw error;
      await sleep(250);
    }
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function createFixtures(page, directory) {
  await fs.mkdir(directory, { recursive: true });
  const icon = await fs.readFile(path.join(root, 'public', 'icon-192.png'));
  await fs.writeFile(path.join(directory, 'prueba.png'), icon);

  const converted = await page.evaluate(async (iconBase64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${iconBase64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 72;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      webp: canvas.toDataURL('image/webp', 0.9),
      jpg: canvas.toDataURL('image/jpeg', 0.9),
    };
  }, icon.toString('base64'));

  for (const [name, dataUrl] of Object.entries(converted)) {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    await fs.writeFile(
      path.join(directory, name === 'webp' ? 'prueba.webp' : 'control.jpg'),
      Buffer.from(base64, 'base64'),
    );
  }
  await fs.writeFile(path.join(directory, 'prueba.gif'), Buffer.from(GIF_1X1, 'base64'));
  await fs.writeFile(path.join(directory, 'prueba.svg'), SVG_TEXT, 'utf8');

  const fixtures = [];
  for (const name of FIXTURE_NAMES) {
    const buffer = await fs.readFile(path.join(directory, name));
    fixtures.push({
      name,
      path: path.join(directory, name),
      bytes: buffer.length,
      sha: sha256(buffer),
    });
  }
  return fixtures;
}

async function clickView(right, pattern) {
  const buttons = right.locator('button[title]');
  const count = await buttons.count();
  for (let index = 0; index < count; index++) {
    const title = (await buttons.nth(index).getAttribute('title')) || '';
    if (pattern.test(title)) {
      await buttons.nth(index).click();
      return;
    }
  }
  throw new Error(`no view button matching ${pattern} in the right panel`);
}

async function enterRightPath(right, directory) {
  await right.locator('[data-path-bar]').evaluate((element) => element.click());
  const input = right.locator('[data-path-input]');
  await input.waitFor({ timeout: 10_000 });
  await input.fill(directory);
  await input.press('Enter');
  await sleep(300);
  await clickView(right, /detalles|details/i);
  await right.locator('[data-name="prueba.png"]').waitFor({ timeout: 30_000 });
  await sleep(300);
}

async function verifyThumbnails(right, page, apiPort) {
  await clickView(right, /miniatur|thumbnail/i);
  await sleep(700);
  const images = await right.locator('img').evaluateAll((elements) =>
    elements.map((image) => {
      const url = new URL(image.src);
      const absolute = url.searchParams.get('path') || '';
      return {
        basename: absolute.split(/[\\/]/).pop() || '',
        width: image.naturalWidth,
        height: image.naturalHeight,
        complete: image.complete,
        protocol: url.protocol,
        host: url.host,
      };
    }),
  );

  const checks = RASTER_NAMES.map((name) => {
    const image = images.find((candidate) => candidate.basename.toLowerCase() === name.toLowerCase());
    const [width, height] = DIMENSIONS[name];
    return {
      name,
      image: image || null,
      pass:
        Boolean(image) &&
        image.complete &&
        image.width === width &&
        image.height === height &&
        image.protocol === 'http:' &&
        image.host === `127.0.0.1:${apiPort}`,
    };
  });

  const svgCell = right
    .getByText(/^prueba\.svg$/i)
    .first()
    .locator('..');
  const svgFallback = {
    images: await svgCell.locator('img').count(),
    icons: await svgCell.locator('svg[data-file-icon]').count(),
  };
  return {
    pass: checks.every((check) => check.pass) && svgFallback.images === 0 && svgFallback.icons > 0,
    checks,
    svgFallback,
  };
}

async function verifyViewer(right, page, fixtures) {
  await clickView(right, /detalles|details/i);
  await sleep(400);
  const checks = [];

  for (const file of fixtures) {
    const row = right.locator(`[data-name="${file.name}"]`).first();
    await row.click();
    await page.keyboard.press('F3');
    const dialog = page.locator('[role="dialog"]').first();
    await dialog.waitFor({ timeout: 10_000 });
    const header = await dialog.innerText();
    const formatted = [file.bytes.toLocaleString('en-US'), file.bytes.toLocaleString('es-ES')];
    const sizeShown = formatted.some((value) => header.includes(`${value} bytes`));

    await dialog
      .getByRole('button', { name: /previsual|preview/i })
      .first()
      .click();
    await page.waitForTimeout(700);
    const images = await dialog.locator('img').evaluateAll((elements) =>
      elements.map((image) => ({
        src: image.getAttribute('src') || '',
        width: image.naturalWidth,
        height: image.naturalHeight,
        complete: image.complete,
      })),
    );
    const image = images.find((candidate) => candidate.width > 0);
    const isSvg = file.name.endsWith('.svg');
    const svgHash =
      isSvg && image ? sha256(Buffer.from(decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1)))) : null;
    const noInjectedMarkup =
      (await dialog.locator('script').count()) === 0 && (await dialog.locator('[onload]').count()) === 0;
    const pass =
      Boolean(image) &&
      image.complete &&
      sizeShown &&
      noInjectedMarkup &&
      (isSvg
        ? image.src.startsWith('data:image/svg+xml') &&
          image.width === 96 &&
          image.height === 72 &&
          svgHash === file.sha
        : image.src.includes('/api/media?') &&
          image.width === DIMENSIONS[file.name][0] &&
          image.height === DIMENSIONS[file.name][1]);

    checks.push({ name: file.name, pass, sizeShown, image: image || null, svgHash, noInjectedMarkup });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached', timeout: 5_000 });
    await sleep(250);
  }
  return { pass: checks.every((check) => check.pass), checks };
}

async function verifyBytes(page, fixtures) {
  const result = await page.evaluate(async (files) => {
    const base = `http://127.0.0.1:${window.electronAPI.apiPort}`;
    const token = window.electronAPI.apiToken;
    const digest = async (buffer) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const out = {};
    for (const file of files) {
      const read = await fetch(`${base}/api/fs/read-bytes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-omni-token': token },
        body: JSON.stringify({ path: file.path }),
      });
      const readBuffer = await read.arrayBuffer();
      const media = await fetch(`${base}/api/media?${new URLSearchParams({ path: file.path, t: token })}`);
      const mediaBuffer = await media.arrayBuffer();
      out[file.name] = {
        read: {
          status: read.status,
          type: read.headers.get('content-type'),
          bytes: readBuffer.byteLength,
          sha: await digest(readBuffer),
        },
        media: {
          status: media.status,
          type: media.headers.get('content-type'),
          bytes: mediaBuffer.byteLength,
          sha: mediaBuffer.byteLength ? await digest(mediaBuffer) : '',
        },
      };
    }
    return out;
  }, fixtures);

  const checks = fixtures.map((file) => {
    const got = result[file.name];
    const isSvg = file.name.endsWith('.svg');
    const readExact = got.read.status === 200 && got.read.bytes === file.bytes && got.read.sha === file.sha;
    const mediaExact =
      got.media.status === 200 &&
      got.media.bytes === file.bytes &&
      got.media.sha === file.sha &&
      got.media.type === MIME[file.name];
    return {
      name: file.name,
      pass: isSvg ? readExact && got.media.status === 415 : readExact && mediaExact,
      got,
    };
  });
  return { pass: checks.every((check) => check.pass), checks };
}

async function verifyCsp(page, consoleMessages, roundStart) {
  const meta = await page.locator('meta[http-equiv="Content-Security-Policy"]').first().getAttribute('content');
  const normalViolations = consoleMessages
    .slice(roundStart)
    .filter((message) =>
      /violates the following Content Security Policy|Refused to (load|connect|execute)/i.test(message),
    );

  const probe = await page.evaluate(async () => {
    const out = {};
    try {
      const response = await fetch('https://example.invalid/csp-test');
      out.fetch = `ALLOWED ${response.status}`;
    } catch (error) {
      out.fetch = `${error.name}: ${error.message}`;
    }
    out.image = await new Promise((resolve) => {
      const image = new Image();
      const timer = setTimeout(() => resolve('TIMEOUT'), 2500);
      image.onload = () => {
        clearTimeout(timer);
        resolve('LOADED');
      };
      image.onerror = () => {
        clearTimeout(timer);
        resolve('BLOCKED');
      };
      image.src = 'https://example.invalid/csp-test.png';
    });
    delete window.__omniCspInline;
    const script = document.createElement('script');
    script.textContent = 'window.__omniCspInline = 7;';
    document.head.appendChild(script);
    await new Promise((resolve) => setTimeout(resolve, 150));
    out.inline = window.__omniCspInline === 7 ? 'EXECUTED' : 'BLOCKED';
    return out;
  });
  await page.waitForTimeout(500);

  const intentionalViolations = consoleMessages
    .slice(roundStart)
    .filter((message) =>
      /violates the following Content Security Policy|Refused to (load|connect|execute)/i.test(message),
    );
  const hasDirective = (directive) => typeof meta === 'string' && meta.includes(directive);
  const pass =
    normalViolations.length === 0 &&
    hasDirective("default-src 'self'") &&
    hasDirective("script-src 'self'") &&
    hasDirective('img-src') &&
    hasDirective('data:') &&
    hasDirective('blob:') &&
    hasDirective('http://127.0.0.1:*') &&
    probe.fetch !== 'ALLOWED' &&
    probe.image === 'BLOCKED' &&
    probe.inline === 'BLOCKED' &&
    intentionalViolations.length > 0;

  return { pass, meta, normalViolations, intentionalViolations, probe };
}

function printRound(round) {
  if (round.error) {
    console.log(`\nRound ${round.number}/${round.total} FAIL`);
    console.log(`  error: ${round.error}`);
    return;
  }
  const { thumbnails, viewer, bytes, csp } = round;
  console.log(`\nRound ${round.number}/${round.total} ${round.pass ? 'PASS' : 'FAIL'}`);
  console.log('  thumbnails:');
  for (const check of thumbnails.checks) {
    const image = check.image;
    console.log(
      `    ${check.name.padEnd(12)} ${check.pass ? 'loaded' : 'MISSING'} ` +
        `${image ? `${image.width}x${image.height} ${image.protocol}//${image.host}` : 'no image'}`,
    );
  }
  console.log(
    `    ${'prueba.svg'.padEnd(12)} ${thumbnails.svgFallback.images === 0 ? 'icon fallback' : 'image'}` +
      ` (images=${thumbnails.svgFallback.images}, icons=${thumbnails.svgFallback.icons})`,
  );
  console.log('  viewer:');
  for (const check of viewer.checks) {
    const route = check.image?.src.startsWith('data:') ? 'data:image/svg+xml' : '/api/media';
    console.log(
      `    ${check.name.padEnd(12)} ${check.pass ? 'loaded' : 'FAIL'} ` +
        `${route} ${check.image ? `${check.image.width}x${check.image.height}` : 'no image'}`,
    );
  }
  console.log('  bytes:');
  for (const check of bytes.checks) {
    const got = check.got;
    console.log(
      `    ${check.name.padEnd(12)} ${check.pass ? 'exact' : 'MISMATCH'} ` +
        `${got.read.bytes} B read=${got.read.status} media=${got.media.status}` +
        ` sha=${got.read.sha.slice(0, 16)}…`,
    );
  }
  console.log(
    `  CSP: normal violations=${csp.normalViolations.length} ` +
      `fetch=${csp.probe.fetch} image=${csp.probe.image} inline=${csp.probe.inline} ` +
      `expected blocks=${csp.intentionalViolations.length}`,
  );
  if (csp.normalViolations.length) {
    for (const message of csp.normalViolations) console.log(`    unexpected: ${message}`);
  }
}

function printReport(rounds, fixtures) {
  console.log('\n=== Summary ===');
  const passed = rounds.filter((round) => round.pass).length;
  console.log(`${passed}/${rounds.length} rounds passed`);
  for (const round of rounds) {
    const status = round.error ? `ERROR: ${round.error}` : round.pass ? 'PASS' : 'FAIL';
    console.log(`  round ${round.number}: ${status}`);
  }
  console.log('\n=== Bytes and SHA-256 ===');
  for (const file of fixtures) {
    console.log(`  ${file.name.padEnd(12)} ${String(file.bytes).padStart(7)} B  ${file.sha}`);
  }
  const first = rounds.find((round) => !round.error);
  if (first) {
    console.log('\n=== Routes ===');
    for (const check of first.viewer.checks) {
      const route = check.image?.src.startsWith('data:') ? 'data:image/svg+xml' : '/api/media';
      console.log(`  ${check.name.padEnd(12)} ${route}`);
    }
    console.log('\n=== CSP ===');
    const csp = first.csp;
    console.log(`  ${csp.meta}`);
    console.log(`  normal violations: ${csp.normalViolations.length}`);
    console.log(`  expected blocks: ${csp.intentionalViolations.length}`);
    for (const message of csp.intentionalViolations) {
      console.log(`    - ${message}`);
    }
  }
  if (passed !== rounds.length) {
    console.log('\nA round failed; see its detail above.');
  }
}

async function main() {
  const appPath = resolveAppPath();
  const rounds = roundsToRun();
  const workRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-image-surfaces-'));
  const fixturesDir = path.join(workRoot, 'fixtures');
  const profileDir = path.join(workRoot, 'profile');
  const log = [];
  let child;
  let browser;
  let failed = false;

  try {
    console.log(`App: ${appPath}`);
    console.log(`Rounds: ${rounds}`);
    console.log(`Fixtures: ${fixturesDir}`);
    if (!existsSync(path.join(root, 'public', 'icon-192.png'))) {
      throw new Error('public/icon-192.png is missing; this script uses it as the PNG fixture source');
    }

    const cdpPort = await freePort();
    child = spawn(
      appPath,
      [
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profileDir}`,
      ],
      {
        env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1' },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stdout.on('data', (data) => log.push(String(data)));
    child.stderr.on('data', (data) => log.push(String(data)));

    await waitForDebuggingPort(child, cdpPort, log);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const page = await findAppWindow(browser);
    await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => {});
    await page.locator('[data-panel-side="right"]').waitFor({ timeout: 30_000 });
    await sleep(500);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

    const consoleMessages = [];
    page.on('console', (message) => consoleMessages.push(message.text()));
    const fixtures = await createFixtures(page, fixturesDir);
    const right = page.locator('[data-panel-side="right"]');
    const results = [];

    for (let index = 0; index < rounds; index++) {
      const roundStart = consoleMessages.length;
      const round = { number: index + 1, total: rounds };
      try {
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('[data-panel-side="right"]').waitFor({ timeout: 30_000 });
        await sleep(500);
        await enterRightPath(right, fixturesDir);
        round.thumbnails = await verifyThumbnails(right, page, await page.evaluate(() => window.electronAPI.apiPort));
        round.viewer = await verifyViewer(right, page, fixtures);
        round.bytes = await verifyBytes(page, fixtures);
        round.csp = await verifyCsp(page, consoleMessages, roundStart);
        round.pass = round.thumbnails.pass && round.viewer.pass && round.bytes.pass && round.csp.pass;
      } catch (error) {
        round.error = error instanceof Error ? error.message : String(error);
        round.pass = false;
      }
      printRound(round);
      if (!round.pass) failed = true;
      results.push(round);
    }
    printReport(results, fixtures);
    if (failed) process.exitCode = 1;
  } catch (error) {
    failed = true;
    console.error(`Image-surface verification failed: ${error instanceof Error ? error.message : error}`);
    const tail = log.join('').split('\n').slice(-40).join('\n');
    if (tail) console.error(tail);
    process.exitCode = 1;
  } finally {
    await browser?.close().catch(() => {});
    await stopApp(child);
    await removeWithRetry(workRoot).catch((error) => {
      console.error(`Could not remove the temporary profile ${workRoot}: ${error.message}`);
    });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
