import { useEffect, useState } from 'react';

/**
 * What the screen in front of the app can offer.
 *
 * A phone shows one pane; a foldable shows one pane while closed and two once
 * it opens. Chromium exposes the hinge as viewport segments: two horizontal
 * segments are side by side (vertical hinge) and two vertical segments are one
 * above the other (horizontal hinge). The CSS environment exposes the same
 * features, so the matchMedia probe agrees with the media queries in index.css.
 */
export interface DeviceLayout {
  width: number;
  height: number;
  /** Too narrow (or a phone in landscape) for two comfortable panes. */
  compact: boolean;
  touch: boolean;
  /** Two side-by-side viewport segments: a foldable opened like a book. */
  foldColumns: boolean;
  /** Two stacked viewport segments: a flip phone opened flat. */
  foldRows: boolean;
}

function mediaMatches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function readDeviceLayout(): DeviceLayout {
  const width = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const height = typeof window !== 'undefined' ? window.innerHeight : 800;
  const touch = mediaMatches('(pointer: coarse)');
  return {
    width,
    height,
    // A phone in landscape is wide but short, so the height counts too when the
    // pointer is touch. A small desktop window keeps the two panes it asked for.
    compact: width < 640 || (touch && height < 480),
    touch,
    foldColumns: mediaMatches('(horizontal-viewport-segments: 2)'),
    foldRows: mediaMatches('(vertical-viewport-segments: 2)'),
  };
}

/** Synchronous read for hooks that must size a virtualized row before paint. */
export function isCoarsePointer(): boolean {
  return mediaMatches('(pointer: coarse)');
}

/**
 * Turns what the screen offers into the layout the app actually renders.
 *
 * A compact screen always shows one pane and ignores the saved split, because
 * the user cannot usefully place two panes on it. An opened foldable overrides
 * the saved direction with the hinge: a vertical hinge gives columns, a
 * horizontal one gives rows. On desktop the saved choice stands. The function
 * bar stays on a small desktop window with a mouse, but a compact touch screen
 * loses a row it cannot spare.
 */
export interface PaneLayoutSettings {
  splitLayout: 'horizontal' | 'vertical' | 'single';
  showFunctionBar: boolean;
}

export interface PaneLayoutMode {
  autoSingle: boolean;
  stackedPanels: boolean;
  singlePane: boolean;
  showFunctionBar: boolean;
}

export function resolvePaneLayout(layout: DeviceLayout, settings: PaneLayoutSettings): PaneLayoutMode {
  const autoSingle = layout.compact;
  const stackedPanels = autoSingle
    ? false
    : layout.foldRows
      ? true
      : layout.foldColumns
        ? false
        : settings.splitLayout === 'vertical';
  return {
    autoSingle,
    stackedPanels,
    singlePane: autoSingle || settings.splitLayout === 'single',
    showFunctionBar: settings.showFunctionBar && !(autoSingle && layout.touch),
  };
}

function sameLayout(a: DeviceLayout, b: DeviceLayout): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.compact === b.compact &&
    a.touch === b.touch &&
    a.foldColumns === b.foldColumns &&
    a.foldRows === b.foldRows
  );
}

/**
 * Tracks the viewport as it changes: rotation, resizing a window, and unfolding
 * or folding a phone. The activity in the Android wrapper handles those changes
 * without recreating the WebView, so this listener is what makes the layout
 * react while the app stays alive.
 */
export function useDeviceLayout(): DeviceLayout {
  const [layout, setLayout] = useState<DeviceLayout>(() => readDeviceLayout());

  useEffect(() => {
    const update = () => {
      setLayout((previous) => {
        const next = readDeviceLayout();
        return sameLayout(previous, next) ? previous : next;
      });
    };

    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);

    const queries = ['(pointer: coarse)', '(horizontal-viewport-segments: 2)', '(vertical-viewport-segments: 2)'];
    const lists = queries.map((query) => window.matchMedia?.(query)).filter(Boolean) as MediaQueryList[];
    for (const list of lists) list.addEventListener?.('change', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
      for (const list of lists) list.removeEventListener?.('change', update);
    };
  }, []);

  return layout;
}
