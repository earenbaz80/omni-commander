/**
 * The slice of the preload bridge this renderer actually calls.
 *
 * Every access used to be `(window as any).electronAPI`, which meant a renamed
 * or missing preload export failed at the call site with a runtime error and no
 * build ever noticed. Declaring it once keeps `window` a real Window and makes
 * the compiler check the names.
 */
export interface ElectronBridge {
  /** True only inside the packaged or development Electron renderer. */
  isElectron?: boolean;
  /** Port the embedded server actually bound; it is not assumed. */
  apiPort?: unknown;
  /** Per-launch token the server requires on mutating requests. */
  apiToken?: string;
  /** UAC restarts the process, so refusing is a normal answer rather than a throw. */
  relaunchAsAdmin?: () => Promise<ElevationResult>;
  /** Restarts through Explorer, which starts the app with the logged-in user's token. */
  relaunchAsUser?: () => Promise<ElevationResult>;
  /** Hands a URL to the shell: the app blocks navigation out of its window. */
  openExternal?: (url: string) => Promise<unknown>;
  /**
   * The built-in browser. The page is a native view owned by the main process,
   * so the renderer creates it, points it somewhere and reports where the box
   * that holds it is; it never receives the page's content.
   */
  openBrowser?: (url?: string) => Promise<BrowserAnswer>;
  navigateBrowser?: (url: string) => Promise<BrowserAnswer>;
  browserCommand?: (command: 'back' | 'forward' | 'reload') => Promise<boolean>;
  setBrowserBounds?: (bounds: { x: number; y: number; width: number; height: number }) => Promise<boolean>;
  closeBrowser?: () => Promise<boolean>;
  onBrowserState?: (callback: (state: BrowserPageState) => void) => () => void;
  /**
   * Native picker for paths outside the panels. Windows cannot mix files and
   * folders in one dialog, so the mode chooses; it answers absolute paths, and
   * an empty list when the dialog was cancelled.
   */
  pickPaths?: (mode: 'folders' | 'files', title?: string) => Promise<string[]>;
  minimizeWindow?: () => void;
  maximizeWindow?: () => void;
  closeWindow?: () => void;
  /** Toggles the native window fullscreen state and returns the new state. */
  toggleFullscreen?: () => Promise<boolean>;
  /** Current native window fullscreen state. */
  isFullscreen?: () => Promise<boolean>;
  /** Fires when the window enters or leaves fullscreen. */
  onFullscreenChange?: (callback: (isFullscreen: boolean) => void) => () => void;
}

/** What the main process answers when it is asked for a page. */
export interface BrowserAnswer {
  /** False when the address could not become an http(s) URL, or there is no view. */
  ok: boolean;
  /** The URL that was actually loaded, normalised by the main process. */
  url?: string | null;
}

/** The bounded snapshot of the page the renderer is allowed to know. */
export interface BrowserPageState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

/** What the main process answers to a UAC request. */
export interface ElevationResult {
  ok: boolean;
  reason?: string;
  /** Raw exit code or OS message behind a refusal, shown with the reason. */
  detail?: string;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridge;
  }
}
