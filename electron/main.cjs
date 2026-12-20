const {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  dialog,
  shell,
  session,
  Notification,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { launchElevated } = require('./elevation.cjs');
const { launchAsUser } = require('./deElevate.cjs');
const { appendLogSync } = require('../server/scratch.cjs');
const { logShutdown, noteQuitReason, registerExitLog } = require('./shutdownLog.cjs');
const crypto = require('node:crypto');
const { isAllowedNavigationUrl } = require('./navigationGuard.cjs');
const { isAllowedExternalTarget } = require('./externalLinks.cjs');
const { denyAllPermissions } = require('./permissions.cjs');
const { normalizeChannel, readUpdateChannel } = require('./updateChannel.cjs');
const { nextStateForEvent } = require('./updateOffer.cjs');
const { restartFailure } = require('./updateRestart.cjs');
const { canReloadRenderer, rendererGoneLine } = require('./rendererRecovery.cjs');
const { isTransientUpdateError, nextRetryDelay } = require('./updateRetry.cjs');
const { normalizeBrowserUrl } = require('./browserUrl.cjs');
const { dashboardUrl } = require('./dashboardUrl.cjs');
const { normalizeTrayState } = require('./trayState.cjs');
const { trayMenuTemplate, trayTooltip } = require('./trayMenu.cjs');
const { createJobToasts } = require('./jobToasts.cjs');

// Electron's main process is the one that owns the exit trail; tests load this
// file under Node, where the event would only write into the user's logs.
if (process.type === 'browser') registerExitLog();

// Windows draws the taskbar button from this id, and an id that resolves to no
// installed app makes the button fall back to Electron's own name and icon: the
// window's icon is not consulted then. The executable's path always resolves and
// carries the icon and the name the build writes into it, and it also groups the
// toasts, so one id serves both.
if (process.platform === 'win32') app.setAppUserModelId(process.execPath);

// Per-launch session token. It is the shared secret between this process, the
// embedded API server and the renderer: every mutating request, and every GET
// that describes the disk, must carry it, so a remote web page (which cannot
// know it) can never drive the loopback API -- not even with an opaque
// `Origin: null` sandboxed iframe. It lives only in this process's memory and
// never touches disk or the network.
const sessionToken = crypto.randomBytes(32).toString('hex');

// The server reads this from process.env at require time (the same channel it
// uses to announce its port through OMNI_API_PORT), so it must be set before
// server.cjs is loaded.
process.env.OMNI_SESSION_TOKEN = sessionToken;
// The map's offline cache belongs beside the app's other data, not in the
// temporary folder: an area saved before a flight has to survive a reboot.
process.env.OMNI_MAP_CACHE_DIR = path.join(app.getPath('userData'), 'map-tiles');
// The diagnostic logs belong with the rest of the app's data too, and the server
// reads this at require time like the two above.
process.env.OMNI_LOG_DIR = path.join(app.getPath('userData'), 'logs');

// Start the local real-drive API inside Electron so the packaged app is standalone.
// The server never crashes on a busy port: it walks forward to the first free one,
// so we must learn which port it actually bound before the renderer can talk to it.
let apiPort = null;
let serverApi = null;
/** True while a window exists that was created before the port was known. */
let windowBuiltWithoutPort = false;
try {
  // server.cjs only uses dependencies already included in the app package.
  serverApi = require(path.join(__dirname, '..', 'server.cjs'));
  serverApi.onPortReady((port) => {
    apiPort = port;
    // A window created during that four-second window carries an empty port, and
    // preload falls back to 3001 on its own. When the server bound somewhere
    // else -- another copy of the app holding 3001 is enough -- the renderer
    // then talks to nothing: the interface answers clicks, and no drive is ever
    // listed, for the whole session. Reload it once now that it can be told.
    if (!windowBuiltWithoutPort) return;
    windowBuiltWithoutPort = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  });
  // A transfer can end with the window closed; the toast is the only way back to it.
  serverApi.onJobFinished(notifyJobEnded);
  // A parked transfer is still alive: it hears about it while there is time to answer.
  serverApi.onJobWaiting(notifyJobWaiting);
} catch (error) {
  console.error('Unable to start local drive server:', error);
}

/**
 * Resolves with the bound API port, or null when the server could not start.
 * The timeout keeps a dead server from blocking window creation forever.
 */
function whenApiPortReady() {
  if (apiPort != null) return Promise.resolve(apiPort);
  if (!serverApi || typeof serverApi.onPortReady !== 'function') {
    return new Promise((resolve) => setTimeout(() => resolve(apiPort), 1500));
  }
  return new Promise((resolve) => {
    serverApi.onPortReady(resolve);
    setTimeout(() => resolve(apiPort), 4000);
  });
}

// Development-only: the tray probe loads the built bundle and owns the tray
// state while it runs. Packaged builds never take this path, and scripts/ is
// not part of the package; see scripts/tray-probe.mjs.
const trayProbe = !app.isPackaged && process.env.TRAY_PROBE === '1';
const isDev = !app.isPackaged && !trayProbe;

let mainWindow;
// Renderer deaths since the last load that managed to finish: a window that
// dies on every load must not be reloaded forever.
let rendererCrashes = 0;

// ---------------------------------------------------------------------------
// Updates
//
// The packaged NSIS build carries the `app-update.yml` electron-builder writes,
// so the updater reads the same `latest.yml` the release pipeline publishes and
// verifies. Nothing here runs in development: there is no such file next to a
// dev build, and a check would only add noise. A portable build unpacks itself
// into a temporary folder on every launch, so it has no installed copy to
// replace and is left out too.
// ---------------------------------------------------------------------------

const UPDATE_FIRST_CHECK_DELAY_MS = 8000;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_STATUSES = new Set(['idle', 'checking', 'available', 'downloading', 'downloaded', 'up-to-date', 'error']);

/** The bounded snapshot the interface is allowed to know about the updater. */
let updateState = {
  status: 'idle',
  version: null,
  percent: 0,
  error: null,
  // Whether the updater exists at all: development builds and the portable one
  // have no installed copy to replace, so the interface hides the controls
  // instead of offering something that cannot work.
  enabled: false,
  // `stable` or `beta`. A beta build is offered only after the user opts in:
  // test versions are published as GitHub prereleases, which the stable feed
  // never reads.
  channel: 'stable',
};
let updater = null;
// Checks that failed against a GitHub 5xx, and the timer that repeats one.
let updateRetryAttempt = 0;
let updateRetryTimer = null;

function isUpdaterSupported() {
  return !isDev && !process.env.PORTABLE_EXECUTABLE_FILE;
}

function pushUpdateState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('update:state', updateState);
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  pushUpdateState();
}

/** Only the window that hosts the app may drive the updater. */
function isFromAppWindow(event) {
  return !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
}

/**
 * Where the chosen channel is kept. Its own one-line file beside the token, for
 * the same reason: the main process reads it at startup, before any renderer
 * exists to say what was chosen.
 */
function updateChannelPath() {
  return path.join(app.getPath('userData'), 'update-channel');
}

/**
 * Applies the channel to the live updater. `allowPrerelease` is what makes the
 * library look at the prerelease list instead of `/releases/latest`; without it,
 * a beta is simply invisible. Called at start and whenever the setting changes,
 * because a switch must take effect without a restart.
 */
function applyUpdateChannel() {
  const channel = readUpdateChannel({
    channelPath: updateChannelPath(),
    readFile: (file) => fs.readFileSync(file, 'utf8'),
  });
  if (updater) updater.allowPrerelease = channel === 'beta';
  updateState = { ...updateState, channel };
  return channel;
}

/**
 * Starts a check without letting it escape: rejections arrive through the error
 * event, and a failure thrown before the provider exists never becomes a
 * rejection, so both are handled here.
 */
function checkNow() {
  if (!updater) return;
  try {
    updater.checkForUpdates()?.catch(() => {});
  } catch (error) {
    reportUpdateError(error);
  }
}

function cancelUpdateRetry() {
  if (!updateRetryTimer) return;
  clearTimeout(updateRetryTimer);
  updateRetryTimer = null;
}

/** A check that worked, or one the user asked for, starts the ladder over. */
function resetUpdateRetry() {
  updateRetryAttempt = 0;
  cancelUpdateRetry();
}

/**
 * A 5xx is GitHub having a bad half hour, and copying it into the interface
 * until the six-hour timer looks the same as a broken feed. Repeat the check
 * here instead, backing off, and leave every other failure alone: a 404 is our
 * own manifest being wrong and an offline machine has nothing to ask.
 */
function scheduleUpdateRetry(message) {
  if (!isTransientUpdateError(message)) return;
  const delay = nextRetryDelay(updateRetryAttempt);
  if (delay === null) return;
  updateRetryAttempt += 1;
  cancelUpdateRetry();
  console.log(`Update check failed with a server error; retrying in ${Math.round(delay / 1000)}s`);
  updateRetryTimer = setTimeout(checkNow, delay);
  // The wait must not be what keeps the process alive.
  updateRetryTimer.unref?.();
}

/**
 * The state an updater failure leaves behind, whichever call reported it. The
 * reducer is what keeps a finished download: a failure arriving while one waits
 * is the check that ran after it, and says nothing about the file on disk.
 */
function updateFailureState(error) {
  return nextStateForEvent(updateState, 'error', { message: String(error?.message ?? error) });
}

function reportUpdateError(error) {
  // Offline machines are normal for this app, so a failed check is a state to
  // display, never something that interrupts the session.
  console.error('Update error:', error);
  setUpdateState(updateFailureState(error));
  scheduleUpdateRetry(String(error?.message ?? error));
}

function setupUpdater() {
  if (!isUpdaterSupported()) return;

  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (error) {
    // A missing updater is a degraded app, not a broken one: everything else
    // keeps working and the interface simply never offers an update.
    console.error('Updater unavailable:', error);
    return;
  }

  // Fetching 100+ MB is the user's decision: the interface offers the button and
  // nothing is downloaded until it is pressed.
  autoUpdater.autoDownload = false;
  // Once downloaded, finishing the update on exit does not interrupt anything
  // and needs no extra click. The interface also offers an explicit restart.
  autoUpdater.autoInstallOnAppQuit = true;

  // The feed is the `app-update.yml` electron-builder wrote into the package,
  // which points at the public GitHub repository: the library reads it on its
  // own, with no credential involved. Only the channel is ours to apply, and it
  // must be in place before the first check.
  updater = autoUpdater;
  applyUpdateChannel();

  // Every event that moves the state goes through one reducer: a check starts
  // and answers on its own schedule, sometimes after a download finished, and
  // the decision to keep that restart has to survive the check announcing
  // itself as well as its answer.
  autoUpdater.on('checking-for-update', () => setUpdateState(nextStateForEvent(updateState, 'checking-for-update')));
  // A check that got as far as an answer ends the retry ladder.
  autoUpdater.on('update-available', () => resetUpdateRetry());
  autoUpdater.on('update-not-available', () => resetUpdateRetry());
  autoUpdater.on('update-available', (info) =>
    setUpdateState(nextStateForEvent(updateState, 'update-available', info)),
  );
  autoUpdater.on('update-not-available', () => setUpdateState(nextStateForEvent(updateState, 'update-not-available')));
  autoUpdater.on('download-progress', (progress) =>
    setUpdateState(nextStateForEvent(updateState, 'download-progress', progress)),
  );
  autoUpdater.on('update-downloaded', (info) =>
    setUpdateState(nextStateForEvent(updateState, 'update-downloaded', info)),
  );
  autoUpdater.on('error', reportUpdateError);

  const firstCheck = setTimeout(checkNow, UPDATE_FIRST_CHECK_DELAY_MS);
  const periodicCheck = setInterval(checkNow, UPDATE_CHECK_INTERVAL_MS);
  // Neither timer may keep the process alive on its own.
  firstCheck.unref?.();
  periodicCheck.unref?.();

  // Only now can the interface offer anything: the updater is wired and the
  // feed is applied.
  setUpdateState({ enabled: true });
}

// ---------------------------------------------------------------------------
// Tray
//
// A transfer can outlive the window: closing it while a copy is still writing
// used to kill the renderer, and with it the only pause/cancel control. The tray
// keeps a live transfer reachable and is the way back to a hidden window.
//
// The renderer owns the truth about tasks, so this process mirrors a tiny,
// strictly bounded snapshot of it and forwards commands back over IPC. Nothing
// here reads the file system or blocks: a tray that lags a frame is harmless, a
// main process that waits is not.
// ---------------------------------------------------------------------------

let tray = null;
let trayMenu = null;
// Real quitting must be distinguishable from closing the window, otherwise the
// close handler below would hide the window during `app.quit()` and the process
// would never exit.
let quitting = false;
// The empty snapshot comes from the same normalizer the renderer's snapshots go
// through, so a label added there cannot be missing from the menu before the first
// one arrives -- it was, and the row was drawn with no text at all.
let trayState = normalizeTrayState({});
// The jobs whose next answer covers every remaining conflict. The tick belongs to one
// parked transfer -- two parks are two different answers -- and the menu is rebuilt on
// every poll, so the choice lives here rather than in an item that gets thrown away.
let trayApplyToAll = new Set();

/**
 * The installer's artwork, shipped beside the asar: electron-builder keeps its
 * buildResources folder out of the package, so the PNG travels as an extra
 * resource there and stays where the build keeps it in development.
 */
const WINDOW_ICON = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(__dirname, '..', 'build', 'icon.png');

/**
 * An icon image read from its bytes, because fs sees inside the asar while
 * nativeImage's own path loader does not. The tray takes a 32px PNG derived from
 * the installer icon, which Windows scales for the notification area; the window
 * takes the installer's artwork as it is, because a frameless window has no icon
 * of its own on Windows and otherwise keeps the one Electron was built with.
 */
function loadIcon(file, what) {
  try {
    const image = nativeImage.createFromBuffer(fs.readFileSync(file));
    if (!image.isEmpty()) return image;
  } catch (error) {
    console.error(`${what} icon could not be read:`, error);
  }
  return null;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendTrayCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('tray:command', command);
}

/**
 * The engine page in a browser. The tray item and a finished transfer's toast both
 * lead here, and the helper is what decides whether there is a page to open at all.
 */
function openDashboard(jobId) {
  const url = dashboardUrl(apiPort, sessionToken, jobId);
  if (url) void shell.openExternal(url);
}

/**
 * The rules for when a transfer is worth a toast live in `jobToasts`; this only
 * supplies what the platform owns -- how to show one, when the window already has
 * the user's attention, and where a click leads.
 */
const jobToasts = createJobToasts({
  Notification,
  isSupported: () => Notification.isSupported(),
  // Whoever has the window in front of them is looking at the prompt already.
  inFront: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()),
  openDashboard,
  schedule: (callback, delay) => setTimeout(callback, delay),
  cancel: (timer) => clearTimeout(timer),
});

/** A transfer that reached a final state, or one parked on a conflict. */
function notifyJobEnded(job) {
  jobToasts.finished(job);
}

function notifyJobWaiting(job) {
  jobToasts.waiting(job);
}

// The countdown the tray shows while a transfer is parked is a renderer timer, and a
// window in the tray may be throttled: Chromium is free to slow its timers down, and the
// clock would then freeze at the seconds it had when the window hid. Throttling is
// turned off exactly while a deadline is running — the only time the tray reads a clock
// — and back on as soon as it is answered, so the app keeps its normal throttling.
let followingTrayClock = false;

function followTrayClock(waiting) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const parked = waiting.some((park) => park.conflict && Number(park.conflict.expiresInMs) > 0);
  if (parked === followingTrayClock) return;
  followingTrayClock = parked;
  mainWindow.webContents.setBackgroundThrottling(!parked);
  console.log(`Tray clock: background throttling ${parked ? 'off' : 'on'}`);
}

/**
 * Rebuilds the menu from the mirrored snapshot. Resume and Pause are mutually
 * exclusive so the menu always states what a click will actually do.
 */
function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setToolTip(trayTooltip(trayState));
  trayMenu = Menu.buildFromTemplate(
    trayMenuTemplate(trayState, {
      showWindow: showMainWindow,
      command: sendTrayCommand,
      openDashboard,
      applyToAll: (jobId) => trayApplyToAll.has(jobId),
      toggleApplyToAll: (jobId) => {
        if (!trayApplyToAll.delete(jobId)) trayApplyToAll.add(jobId);
        refreshTrayMenu();
      },
      // The engine page is a browser tab, and a navigation cannot send the token
      // header, so the URL carries it once and the page keeps it for the requests
      // it makes. This process is where the port and the token meet, and the row
      // is enabled exactly when a page can be addressed at all.
      dashboardReady: dashboardUrl(apiPort, sessionToken) !== null,
      quit: () => {
        noteQuitReason('tray');
        logShutdown('tray-quit');
        quitting = true;
        app.quit();
      },
    }),
  );

  // Windows shows a context menu on left click as well when one is attached, and
  // a left click must restore the window instead. Right click owns the menu
  // there; other platforms attach it the usual way.
  if (process.platform === 'win32') tray.setContextMenu(null);
  else tray.setContextMenu(trayMenu);
}

function createTray() {
  if (tray) return;
  const icon = loadIcon(path.join(__dirname, 'tray.png'), 'Tray');
  if (!icon) {
    // A tray-less launch is degraded, not broken: transfers still work while the
    // window is open. Say so instead of failing the whole app.
    console.error('Tray icon not found; continuing without tray controls.');
    return;
  }
  tray = new Tray(icon);
  tray.setToolTip('OmniCommander Pro');
  tray.on('click', showMainWindow);
  tray.on('right-click', () => {
    if (trayMenu) tray.popUpContextMenu(trayMenu);
  });
  refreshTrayMenu();
  console.log('Tray controls ready.');
}

// ---------------------------------------------------------------------------
// Built-in web browser
//
// A page of its own inside the app. It is a WebContentsView — real Chromium —
// rather than an iframe, because most sites refuse to be framed. The view lives
// in a memory-only partition (no `persist:`), has no preload and no Node, drops
// downloads and denies every permission, so it shows the web without becoming a
// second application inside this one. The main window keeps its own rules: this
// view is the only place in the product that may leave the machine.
// ---------------------------------------------------------------------------
const BROWSER_PARTITION = 'omni-browser-view';
const BROWSER_COMMANDS = new Set(['back', 'forward', 'reload']);

let browserView = null;

function browserState() {
  const contents = browserView?.webContents;
  if (!contents) return { url: '', title: '', loading: false, canGoBack: false, canGoForward: false };
  return {
    url: contents.getURL(),
    title: contents.getTitle(),
    loading: contents.isLoading(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
  };
}

function pushBrowserState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('browser:state', browserState());
}

/** Removes the view, and the page with it: a closed window leaves nothing running. */
function destroyBrowser() {
  if (!browserView) return;
  const view = browserView;
  browserView = null;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view);
    view.webContents.close();
  } catch (error) {
    console.error('Could not close the browser view:', error);
  }
}

function createBrowserView() {
  if (browserView) return browserView;
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const view = new WebContentsView({
    webPreferences: {
      partition: BROWSER_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const browserSession = view.webContents.session;
  denyAllPermissions(browserSession);
  // A download would be written by this process, in a folder the user never
  // chose; the view is for reading pages, so the transfer is dropped.
  browserSession.on('will-download', (event) => event.preventDefault());
  // A `window.open` target would be a window we cannot place, with none of the
  // rules above; the page stays where it is.
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of [
    'did-navigate',
    'did-navigate-in-page',
    'did-start-loading',
    'did-stop-loading',
    'page-title-updated',
  ]) {
    view.webContents.on(event, pushBrowserState);
  }
  mainWindow.contentView.addChildView(view);
  browserView = view;
  return view;
}

function createMainWindow() {
  // The taskbar button itself is drawn from the app identity set at the top; this
  // picture is what Alt-Tab and the window previews under that button show.
  const icon = loadIcon(WINDOW_ICON, 'Window');
  // Remembered so the port's arrival can fix a window that was handed nothing;
  // the alternative is a renderer guessing 3001 until the user restarts.
  windowBuiltWithoutPort = apiPort == null;
  if (windowBuiltWithoutPort) console.warn('Creating the window before the local server announced its port');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    resizable: true,
    backgroundColor: '#020617',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Hands the bound API port and the per-launch session token to
      // preload.cjs through argv, the same channel this process receives them.
      additionalArguments: [`--omni-api-port=${apiPort ?? ''}`, `--omni-api-token=${sessionToken}`],
    },
  });

  // A fresh renderer throttles again by default: the next snapshot from it decides
  // whether a clock is running, the same way the first one does.
  followingTrayClock = false;

  // The zoom limits belong to the frame, and a window that was just created has
  // none yet: asking then rejects with "Render frame was disposed before
  // WebFrameMain could be accessed", which went unhandled on every packaged
  // start and left the window zoomable all the same. Pinning them when the
  // document is ready is both safe and effective.
  mainWindow.webContents.on('dom-ready', () => {
    // Only a frame that goes away mid-setup rejects here, and the next dom-ready
    // applies the limits again.
    void mainWindow?.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  });

  // The product is offline by design, so the window is only ever allowed to stay
  // on its two legitimate local documents. Denying navigation and window.open
  // keeps a compromised renderer from turning the shell into a browser. The
  // comparison is by origin, and by the bundle's own folder for file URLs: see
  // navigationGuard.cjs for the two prefix holes that closed.
  const rendererRoot = path.join(__dirname, '..', 'dist');
  const isAllowedLocalUrl = (target) => isAllowedNavigationUrl(target, { isDev, distDir: rendererRoot });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    if (!isAllowedLocalUrl(target)) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    return isAllowedLocalUrl(url) ? { action: 'allow' } : { action: 'deny' };
  });

  // Closing the window while a transfer is live hides it instead of destroying
  // the renderer: the copy keeps writing, the tray keeps the controls, and the
  // header item brings the window back. With nothing running, close still exits.
  mainWindow.on('close', (event) => {
    if (quitting || !trayState.hasLiveWork) return;
    event.preventDefault();
    mainWindow.hide();
  });

  mainWindow.on('enter-full-screen', () => mainWindow?.webContents.send('window:fullscreen-changed', true));
  mainWindow.on('leave-full-screen', () => mainWindow?.webContents.send('window:fullscreen-changed', false));

  mainWindow.on('closed', () => {
    destroyBrowser();
    mainWindow = null;
  });

  // A renderer that dies leaves the shell running around a window that paints
  // nothing: the tray, the local API and any transfer in flight survive, so the
  // app looks hung instead of gone and nothing says why. Write the reason down
  // and rebuild the interface; a renderer that dies on every load is left alone.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const line = rendererGoneLine(details);
    console.error('Renderer gone:', line);
    try {
      appendLogSync('omnicommander-renderer.log', `${new Date().toISOString()} renderer gone ${line}`);
    } catch {
      // A log that cannot be written is no reason to keep the window dead.
    }
    if (!canReloadRenderer(rendererCrashes)) {
      console.error('Renderer gone again after reloads; leaving the window as it is.');
      return;
    }
    rendererCrashes += 1;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.reload();
  });

  // A load that finished means the interface came back, so the next death —
  // hours later, or after whatever caused it is gone — starts the count again.
  mainWindow.webContents.on('did-finish-load', () => {
    rendererCrashes = 0;
    // A reload rebuilds the interface from scratch, so the window that owned
    // the page is gone even though the view is not: close it rather than leave
    // a page floating over a window that no longer has a browser in it.
    destroyBrowser();
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(rendererRoot, 'index.html'));
  }
}

app.whenReady().then(async () => {
  await whenApiPortReady();
  // Before the window exists, so the renderer never gets a chance to ask: the
  // app needs no device permission at all (see permissions.cjs).
  denyAllPermissions(session.defaultSession);
  createMainWindow();
  createTray();
  // After the window exists, so a state pushed early still has somewhere to go.
  setupUpdater();

  // Development harness for the tray's conflict menu; see scripts/tray-probe.mjs.
  if (trayProbe) {
    require('../scripts/tray-probe-main.cjs').run({
      inject: (payload) => {
        trayState = normalizeTrayState(payload);
        refreshTrayMenu();
      },
      menu: () => trayMenu,
      window: () => mainWindow,
      open: () => {
        if (!tray || tray.isDestroyed() || !trayMenu) return false;
        tray.popUpContextMenu(trayMenu);
        return true;
      },
      quit: (code) => app.exit(code),
    });
  }
});

// A real quit must not be intercepted by the close-to-tray handler above.
app.on('before-quit', () => {
  logShutdown('before-quit');
  quitting = true;
});

// Windows has no dock to bring the app back from, so closing every window ends it.
app.on('window-all-closed', () => {
  noteQuitReason('window-all-closed');
  logShutdown('window-all-closed');
  app.quit();
});

// The renderer pushes a bounded snapshot whenever a task starts, changes state
// or disappears of its own accord. Only the window that hosts the app may write
// it, so a stray frame or a devtools extra cannot take over the tray.
ipcMain.on('tray:state', (event, payload) => {
  // The development probe owns trayState while it runs: a renderer snapshot
  // would replace the injected parks.
  if (trayProbe) return;
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  const next = normalizeTrayState(payload);
  // Apply-to-all belongs to the transfer it was ticked on: the answer to all of one
  // transfer must never become the policy of another, and a job that stopped waiting
  // loses the choice.
  const parkedIds = new Set(next.waiting.map((park) => park.jobId));
  for (const jobId of trayApplyToAll) if (!parkedIds.has(jobId)) trayApplyToAll.delete(jobId);
  trayState = next;
  followTrayClock(next.waiting);
  refreshTrayMenu();
});

// The interface asks for the snapshot when it mounts: the first check starts
// before the renderer has subscribed, so an event alone would be missed.
ipcMain.handle('update:state', (event) => (isFromAppWindow(event) ? updateState : null));

ipcMain.handle('update:check', async (event) => {
  if (!isFromAppWindow(event) || !updater) return updateState;
  // The user asking is also the answer to a pending retry.
  resetUpdateRetry();
  try {
    await updater.checkForUpdates();
  } catch (error) {
    setUpdateState(updateFailureState(error));
  }
  return updateState;
});

// Switching channel is a preference, not a credential, so it is stored as one
// plain word. A change applies immediately and re-checks: otherwise the user
// would tick the box, see "up to date" from the previous feed, and conclude the
// switch did nothing.
ipcMain.handle('update:channel', (event, raw) => {
  if (!isFromAppWindow(event) || !updater) return updateState;
  const channel = normalizeChannel(raw);
  try {
    const file = updateChannelPath();
    if (channel === 'beta') fs.writeFileSync(file, `${channel}\n`, { mode: 0o600 });
    else fs.rmSync(file, { force: true });
  } catch (error) {
    console.error('Update channel could not be saved:', error?.message ?? error);
    return updateState;
  }
  applyUpdateChannel();
  // Any verdict from the previous channel is stale by definition.
  setUpdateState({ status: 'idle', version: null, percent: 0, error: null });
  checkNow();
  return updateState;
});

ipcMain.handle('update:download', async (event) => {
  if (!isFromAppWindow(event) || !updater) return updateState;
  // Only an offered update may be fetched; a stale click does nothing.
  if (updateState.status !== 'available') return updateState;
  resetUpdateRetry();
  try {
    await updater.downloadUpdate();
  } catch (error) {
    setUpdateState(updateFailureState(error));
  }
  return updateState;
});

ipcMain.handle('update:install', (event) => {
  if (!isFromAppWindow(event) || !updater) return false;
  if (updateState.status !== 'downloaded') return false;
  // A real quit must not be turned into "hide to tray" by the close handler.
  const wasQuitting = quitting;
  quitting = true;
  // Silent on purpose. The assistant left a wizard open between the app closing
  // and the same program reopening, and its last page still wanted a click: on
  // a machine nobody is watching, that is an app left half updated. The second
  // argument stays true because the user asked for an update, not to come back
  // to the app closed.
  const failure = restartFailure(updater);
  if (failure) {
    // The restart was refused, not the download: the installer is still in
    // `pending/`, so the card keeps offering it and the reason is recorded
    // beside it. Leaving `quitting` set would make the next close skip the
    // tray for a restart that never happened.
    quitting = wasQuitting;
    setUpdateState(updateFailureState(failure));
    return false;
  }
  return true;
});

// The renderer cannot navigate out of its document nor open windows, so a link
// that must leave the app asks here instead: an allowlisted page opens, and any
// other URL is refused rather than handed to the shell.
ipcMain.handle('app:open-external', async (event, target) => {
  if (!isFromAppWindow(event) || !isAllowedExternalTarget(target)) return false;
  await shell.openExternal(target);
  return true;
});

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:close', () => mainWindow?.close());
ipcMain.handle('window:toggle-fullscreen', (event) => {
  if (!isFromAppWindow(event) || !mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});
ipcMain.handle('window:is-fullscreen', (event) => {
  if (!isFromAppWindow(event) || !mainWindow) return false;
  return mainWindow.isFullScreen();
});

// The browser's window: the renderer places a box and asks for a page here. The
// box's geometry is what the native view follows, so the page always sits where
// the dialog says it does.
ipcMain.handle('browser:open', (event, target) => {
  if (!isFromAppWindow(event)) return { ok: false };
  const view = createBrowserView();
  if (!view) return { ok: false };
  const url = normalizeBrowserUrl(target);
  if (url) void view.webContents.loadURL(url);
  return { ok: true, url };
});

ipcMain.handle('browser:navigate', (event, target) => {
  if (!isFromAppWindow(event) || !browserView) return { ok: false };
  const url = normalizeBrowserUrl(target);
  if (!url) return { ok: false };
  void browserView.webContents.loadURL(url);
  return { ok: true, url };
});

ipcMain.handle('browser:command', (event, command) => {
  if (!isFromAppWindow(event) || !browserView || !BROWSER_COMMANDS.has(command)) return false;
  const contents = browserView.webContents;
  if (command === 'back') contents.navigationHistory.goBack();
  else if (command === 'forward') contents.navigationHistory.goForward();
  else contents.reload();
  return true;
});

ipcMain.handle('browser:set-bounds', (event, bounds) => {
  if (!isFromAppWindow(event) || !browserView) return false;
  const width = Math.max(0, Math.round(Number(bounds?.width) || 0));
  const height = Math.max(0, Math.round(Number(bounds?.height) || 0));
  // A rolled-up dialog reports an empty box; hiding keeps the page from floating
  // over the rest of the interface while its window is not showing it.
  if (width < 2 || height < 2) {
    browserView.setVisible(false);
    return true;
  }
  browserView.setVisible(true);
  browserView.setBounds({
    x: Math.max(0, Math.round(Number(bounds?.x) || 0)),
    y: Math.max(0, Math.round(Number(bounds?.y) || 0)),
    width,
    height,
  });
  return true;
});

ipcMain.handle('browser:close', (event) => {
  if (!isFromAppWindow(event)) return false;
  destroyBrowser();
  return true;
});

// Adds entries to an open transfer list from outside the panels. A sandboxed
// renderer cannot see arbitrary folders, so the picker runs here and only hands
// back the paths; sizing and validation stay behind the server's API.
// Windows cannot mix files and folders in one dialog, so the mode picks one.
ipcMain.handle('dialog:pick-paths', async (event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return [];
  const mode = payload?.mode === 'folders' ? 'folders' : 'files';
  const title = typeof payload?.title === 'string' ? payload.title.slice(0, 120) : undefined;
  const folders = mode === 'folders';
  const result = await dialog.showOpenDialog(mainWindow, {
    title,
    properties: folders ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
  });
  return result.canceled ? [] : result.filePaths;
});

// Explorer carries an elevated token for protected destinations, so a file
// manager that never elevates looks broken on the very same folder. Relaunching
// through ShellExecute's RunAs verb is the only way to gain that token from a
// non-elevated process; Windows shows the consent prompt itself.
ipcMain.handle('app:relaunch-admin', async () => {
  if (process.platform !== 'win32') return { ok: false, reason: 'unsupported' };
  // A portable build runs from a temporary extraction that the wrapper deletes
  // as soon as this process exits, so relaunching `process.execPath` would point
  // at a folder that is gone moments later and the new window never appears.
  // electron-builder exports the original portable file for exactly this case.
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  // Single quotes inside a PowerShell single-quoted literal are doubled.
  const exePath = target.replace(/'/g, "''");
  // The relaunch happens in a separate process after this one exits, so any
  // failure there is invisible. Record what was attempted and how it ended, in
  // the app's own log folder, and write it before returning: the elevated helper
  // reports its outcome into this same file and the reply is read back from it.
  const log = (message) => appendLogSync('omnicommander-relaunch.log', `${new Date().toISOString()} ${message}`);
  log(
    `request target=${target} portable=${process.env.PORTABLE_EXECUTABLE_FILE || 'unset'} execPath=${process.execPath}`,
  );
  try {
    // The elevated copy re-extracts and then launches, so let this process exit
    // first: starting both at once leaves two instances competing over the same
    // extraction folder, and the surviving window is the one that gets killed.
    // The launcher reports its outcome back into the log, and this process now
    // stays alive until that line arrives. That is what makes the relaunch
    // reliable: the previous version quit after 900ms while the launcher was
    // still waiting to start the elevated copy, so the helper was torn down with
    // us and no window ever appeared. Staying alive also keeps this window on
    // screen while the consent prompt is open, instead of vanishing behind it.
    // The launcher runs from a script file called by absolute path. Passing a
    // multi-line `-Command` string is fragile, and resolving `powershell.exe`
    // through PATH can fail inside a packaged app: both cases left nothing in
    // the log, which is exactly what a dead button looks like.
    // electron-builder ships its own elevation helper next to the app resources.
    // It opens the consent prompt and starts the target as administrator, which
    // is the same thing ShellExecute's RunAs verb does, without depending on
    // PowerShell being reachable or on a script surviving the trip through
    // `-Command`/`-File`. The PowerShell route left nothing in the log, which is
    // exactly what a dead button looks like.
    const elevatePath = path.join(process.resourcesPath || '', 'elevate.exe');
    if (!fs.existsSync(elevatePath)) {
      log(`elevate missing at ${elevatePath}`);
      return { ok: false, reason: 'elevate-missing' };
    }

    // The helper waits for the UAC prompt to be answered and then reports the
    // real outcome: zero means the elevated copy was started, anything else
    // means it was not. A timer cannot stand in for that answer -- the old
    // four-second "ok" quit this window while the prompt was still open, so
    // cancelling looked like a successful restart and no reason was shown.
    // The elevated copy is started with Chromium's sandbox off. On Windows an
    // elevated Electron process can fail to start its renderer here -- the window
    // stays black while the process lives on -- and the renderer's sandbox is what
    // fails under the elevated token. The renderer only loads this app's own
    // document, and the process already holds administrator rights.
    const result = await launchElevated({ elevatePath, target, args: ['--no-sandbox'], log });

    log(`outcome=${result.ok ? 'ok' : result.reason}`);
    if (!result.ok) return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'launch failed';
    log(`launch error ${message}`);
    return { ok: false, reason: message };
  }

  // The elevated instance starts its own file server, so this one steps aside
  // once the replacement is confirmed running.
  setTimeout(() => app.exit(0), 400);
  return { ok: true };
});

// The way back: an elevated process cannot drop its own token, so Explorer --
// which runs as the logged-in user -- starts the app again. Explorer answering
// is enough for this window to step aside; the new copy reports its own rights.
ipcMain.handle('app:relaunch-user', async () => {
  if (process.platform !== 'win32') return { ok: false, reason: 'unsupported' };
  // In development the executable is Electron itself, which needs the app path
  // as an argument Explorer cannot be given here. The packaged build is the one
  // that asked for a user mode.
  if (!app.isPackaged) return { ok: false, reason: 'unsupported' };
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const log = (message) => appendLogSync('omnicommander-relaunch.log', `${new Date().toISOString()} ${message}`);
  log(`user-mode target=${target} portable=${process.env.PORTABLE_EXECUTABLE_FILE || 'unset'}`);

  try {
    const result = await launchAsUser({ target, log });
    log(`user-mode outcome=${result.ok ? 'ok' : result.reason}`);
    if (!result.ok) return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'launch failed';
    log(`user-mode error ${message}`);
    return { ok: false, reason: message };
  }

  // Explorer may need a moment to resolve the target before this process goes
  // away; the new instance extracts and starts on its own after that.
  setTimeout(() => app.exit(0), 600);
  return { ok: true };
});
