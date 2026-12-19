import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isCoarsePointer, resolvePaneLayout, useDeviceLayout, type DeviceLayout } from './useDeviceLayout';

/**
 * The phone and foldable layout depends on two CSS media features the app
 * cannot observe from width alone: a coarse pointer (a phone in landscape is
 * wide but short) and the viewport segments Chromium exposes for a hinge. The
 * hook reads both, and the pure resolver turns them into the pane mode App
 * renders. jsdom has no real media engine, so the tests drive a fake one.
 */
const COARSE = '(pointer: coarse)';
const FOLD_COLUMNS = '(horizontal-viewport-segments: 2)';
const FOLD_ROWS = '(vertical-viewport-segments: 2)';

const mediaState = new Map<string, boolean>();
const mediaListeners = new Map<string, Set<() => void>>();

const installMatchMedia = () => {
  window.matchMedia = ((query: string) => ({
    get matches() {
      return mediaState.get(query) ?? false;
    },
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (type: string, listener: () => void) => {
      if (type !== 'change') return;
      const listeners = mediaListeners.get(query) ?? new Set();
      listeners.add(listener);
      mediaListeners.set(query, listeners);
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type !== 'change') return;
      mediaListeners.get(query)?.delete(listener);
    },
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
};

const fireMediaChange = (query: string, matches: boolean) => {
  mediaState.set(query, matches);
  act(() => {
    for (const listener of mediaListeners.get(query) ?? []) listener();
  });
};

beforeEach(() => {
  mediaState.clear();
  mediaListeners.clear();
  setViewport(1280, 800);
  installMatchMedia();
});

afterEach(() => {
  cleanup();
});

describe('useDeviceLayout', () => {
  it('keeps the full desktop layout on a wide screen with a mouse', () => {
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current).toMatchObject({
      width: 1280,
      height: 800,
      compact: false,
      touch: false,
      foldColumns: false,
      foldRows: false,
    });
  });

  it('uses one pane on a phone in portrait', () => {
    setViewport(390, 844);
    fireMediaChange(COARSE, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);
    expect(result.current.touch).toBe(true);
  });

  it('keeps one pane on a phone in landscape because the touch height is short', () => {
    setViewport(844, 390);
    fireMediaChange(COARSE, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);
  });

  it('uses the phone shell on a foldable unfolded in landscape', () => {
    setViewport(816, 581);
    fireMediaChange(COARSE, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);
    expect(result.current.touch).toBe(true);
  });

  it('uses the mobile shell on a tablet touch screen', () => {
    setViewport(1280, 800);
    fireMediaChange(COARSE, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);
  });

  it('does not treat a short desktop window with a mouse as a phone', () => {
    setViewport(1200, 400);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(false);
  });

  it('still compacts a narrow desktop window below the width threshold', () => {
    setViewport(500, 800);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);
    expect(result.current.touch).toBe(false);
  });

  it('detects a book-style foldable with two side-by-side segments', () => {
    setViewport(900, 700);
    mediaState.set(FOLD_COLUMNS, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.foldColumns).toBe(true);
    expect(result.current.foldRows).toBe(false);
    expect(result.current.compact).toBe(false);
  });

  it('detects a flip-style foldable with two stacked segments', () => {
    setViewport(700, 900);
    mediaState.set(FOLD_ROWS, true);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.foldRows).toBe(true);
    expect(result.current.foldColumns).toBe(false);
  });

  it('reacts when the phone rotates or the window resizes', () => {
    setViewport(390, 844);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.compact).toBe(true);

    setViewport(900, 844);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current.compact).toBe(false);
    expect(result.current.width).toBe(900);
  });

  it('reacts when the hinge segments change while the app stays open', () => {
    setViewport(800, 800);
    const { result } = renderHook(() => useDeviceLayout());
    expect(result.current.foldColumns).toBe(false);

    fireMediaChange(FOLD_COLUMNS, true);
    expect(result.current.foldColumns).toBe(true);

    fireMediaChange(FOLD_COLUMNS, false);
    expect(result.current.foldColumns).toBe(false);
  });

  it('stops listening after unmount', () => {
    setViewport(800, 800);
    const { unmount, result } = renderHook(() => useDeviceLayout());
    unmount();
    mediaState.set(FOLD_COLUMNS, true);
    for (const listener of mediaListeners.get(FOLD_COLUMNS) ?? []) listener();
    expect(result.current.foldColumns).toBe(false);
    expect(mediaListeners.get(FOLD_COLUMNS)?.size ?? 0).toBe(0);
  });

  it('exposes the coarse pointer check to row sizing', () => {
    mediaState.set(COARSE, true);
    expect(isCoarsePointer()).toBe(true);
    mediaState.set(COARSE, false);
    expect(isCoarsePointer()).toBe(false);
  });
});

describe('resolvePaneLayout', () => {
  const base: DeviceLayout = {
    width: 1280,
    height: 800,
    compact: false,
    touch: false,
    foldColumns: false,
    foldRows: false,
  };
  const settings = { splitLayout: 'horizontal' as const };

  it('shows a single pane in the mobile shell on a compact touch phone', () => {
    const mode = resolvePaneLayout({ ...base, width: 390, compact: true, touch: true }, settings);
    expect(mode).toEqual({
      mobile: true,
      dualCapable: false,
      stackedPanels: false,
      singlePane: true,
    });
  });

  it('allows two panes on a foldable or tablet touch screen', () => {
    const mode = resolvePaneLayout({ ...base, width: 816, height: 581, compact: true, touch: true }, settings);
    expect(mode.mobile).toBe(true);
    expect(mode.dualCapable).toBe(true);
    expect(mode.singlePane).toBe(false);
    expect(mode.stackedPanels).toBe(false);
  });

  it('keeps one pane on a phone in landscape even when it is wide', () => {
    const mode = resolvePaneLayout({ ...base, width: 844, height: 390, compact: true, touch: true }, settings);
    expect(mode.dualCapable).toBe(false);
    expect(mode.singlePane).toBe(true);
  });

  it('keeps one pane on a narrow window with a mouse', () => {
    const mode = resolvePaneLayout({ ...base, compact: true, touch: false }, settings);
    expect(mode.mobile).toBe(true);
    expect(mode.dualCapable).toBe(false);
    expect(mode.singlePane).toBe(true);
  });

  it('forces columns across a vertical hinge even when the saved layout is stacked', () => {
    const mode = resolvePaneLayout({ ...base, foldColumns: true }, { ...settings, splitLayout: 'vertical' });
    expect(mode.stackedPanels).toBe(false);
    expect(mode.singlePane).toBe(false);
  });

  it('forces rows across a horizontal hinge even when the saved layout is columns', () => {
    const mode = resolvePaneLayout({ ...base, foldRows: true }, settings);
    expect(mode.stackedPanels).toBe(true);
    expect(mode.singlePane).toBe(false);
  });

  it('keeps the stacked arrangement if both segment features report at once', () => {
    const mode = resolvePaneLayout({ ...base, foldColumns: true, foldRows: true }, settings);
    expect(mode.stackedPanels).toBe(true);
  });

  it('honours the saved split on a desktop screen', () => {
    expect(resolvePaneLayout(base, { ...settings, splitLayout: 'vertical' }).stackedPanels).toBe(true);
    expect(resolvePaneLayout(base, { ...settings, splitLayout: 'single' }).singlePane).toBe(true);
    expect(resolvePaneLayout(base, settings)).toMatchObject({ singlePane: false, stackedPanels: false });
  });
});
