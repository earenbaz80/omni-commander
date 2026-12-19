import { useEffect, useRef } from 'react';
import type { TouchEvent } from 'react';

export interface TouchSwipeOptions {
  /** Return false to ignore a touch before it becomes a swipe (inputs, drags of other controls). */
  canStart?: (event: TouchEvent) => boolean;
  /** Runs on every new touch, before the swipe is armed. */
  onStart?: () => void;
  /** Runs while one finger moves, with the distance from the start point. */
  onMove?: (dx: number, dy: number) => void;
  /** Runs after `onSwipe`, or when a cancelled touch ends. */
  onEnd?: () => void;
  onCancel?: () => void;
}

/**
 * One-finger swipe recognition shared by the mobile shell, the path bar and the
 * single-pane carousel. It only reads coordinates; each caller decides which
 * axis and distance count, and which action to run.
 */
export function useTouchSwipe(onSwipe: (dx: number, dy: number) => void, options: TouchSwipeOptions = {}) {
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const swipeRef = useRef(onSwipe);
  swipeRef.current = onSwipe;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const onTouchStart = (event: TouchEvent) => {
    optionsRef.current.onStart?.();
    if (event.touches.length !== 1 || (optionsRef.current.canStart && !optionsRef.current.canStart(event))) {
      startRef.current = null;
      return;
    }
    startRef.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  };

  const onTouchMove = (event: TouchEvent) => {
    const start = startRef.current;
    if (!start || event.touches.length !== 1) return;
    const touch = event.touches[0];
    optionsRef.current.onMove?.(touch.clientX - start.x, touch.clientY - start.y);
  };

  const onTouchEnd = (event: TouchEvent) => {
    const start = startRef.current;
    startRef.current = null;
    if (start) {
      const touch = event.changedTouches?.[0] ?? event.touches?.[0];
      if (touch) swipeRef.current(touch.clientX - start.x, touch.clientY - start.y);
    }
    optionsRef.current.onEnd?.();
  };

  const onTouchCancel = () => {
    startRef.current = null;
    optionsRef.current.onCancel?.();
  };

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
}

/**
 * Cancels the click a browser synthesizes after a swipe or a long press.
 * A gesture calls `suppress` when it handles a touch; a new touch, or the
 * timeout, arms it again so a later tap is never swallowed.
 */
export function useClickSuppression() {
  const activeRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const clear = () => {
    clearTimer();
    activeRef.current = false;
  };

  const suppress = (ms: number) => {
    clearTimer();
    activeRef.current = true;
    timerRef.current = window.setTimeout(clear, ms);
  };

  const isSuppressed = () => activeRef.current;

  useEffect(() => clearTimer, []);

  return { suppress, clear, isSuppressed };
}

/** Horizontal swipe with enough distance and limited vertical drift. */
export function isHorizontalSwipe(dx: number, dy: number, minDistance = 60, maxSlope = 0.6): boolean {
  return Math.abs(dx) >= minDistance && Math.abs(dy) <= Math.abs(dx) * maxSlope;
}

/** Vertical swipe with enough distance and limited horizontal drift. */
export function isVerticalSwipe(dx: number, dy: number, minDistance = 60, maxSlope = 0.6): boolean {
  return Math.abs(dy) >= minDistance && Math.abs(dx) <= Math.abs(dy) * maxSlope;
}
