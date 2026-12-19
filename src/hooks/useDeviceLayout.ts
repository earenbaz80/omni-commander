import { useEffect, useState } from 'react';

/**
 * What the screen in front of the app can offer.
 *
 * The touch shell covers phones, foldables and tablets. A phone and a folded
 * foldable show one pane; an opened foldable or a tablet can show two.
 * Chromium exposes the hinge as viewport segments: two horizontal segments are
 * side by side (vertical hinge) and two vertical segments are one above the
 * other (horizontal hinge). The CSS environment exposes the same features, so
 * the matchMedia probe agrees with the media queries in index.css.
 */
export interface DeviceLayout {
  width: number;
  height: number;
  /** Uses the touch-first mobile shell (phones, foldables, tablets). */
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
    // A phone in landscape is wide but short, and an unfolded foldable or a
    // tablet is wide and tall; both take the mobile shell when the pointer is
    // touch. A desktop window keeps the layout it asked for.
    compact: width < 640 || (touch && (height < 480 || width < 1360)),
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
 * Compact screens take the touch shell. A compact touch screen needs enough
 * width and height to hold two panes; otherwise it ignores the saved split and
 * shows one. An opened foldable overrides the saved direction with the hinge:
 * a vertical hinge gives columns, a horizontal one gives rows. On desktop the
 * saved choice stands.
 */
export interface PaneLayoutSettings {
  splitLayout: 'horizontal' | 'vertical' | 'single';
}

export interface PaneLayoutMode {
  mobile: boolean;
  /** Touch shell wide and tall enough for two panes (unfolded foldable, tablet). */
  dualCapable: boolean;
  stackedPanels: boolean;
  singlePane: boolean;
}

export function resolvePaneLayout(layout: DeviceLayout, settings: PaneLayoutSettings): PaneLayoutMode {
  const mobile = layout.compact;
  const dualCapable = mobile && layout.touch && layout.width >= 768 && layout.height >= 480;
  const forcedSingle = mobile && !dualCapable;
  const stackedPanels = forcedSingle
    ? false
    : layout.foldRows
      ? true
      : layout.foldColumns
        ? false
        : settings.splitLayout === 'vertical';
  return {
    mobile,
    dualCapable,
    stackedPanels,
    singlePane: forcedSingle || settings.splitLayout === 'single',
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
