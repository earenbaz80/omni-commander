import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePanels } from './usePanels';
import type { Drive, UserSettings } from '../types';

/**
 * Each pane draws the volume of the tab it is showing.
 *
 * The packaged build showed the failure this pins: with the right pane on `D:\`
 * and the left one focused, both path bars drew the other pane's root, and the
 * roots followed the focused side instead of the pane. Every face of a pane --
 * the breadcrumb's amber root, the drive meter -- reads this drive, so the swap
 * was invisible to the file list, which was right all along.
 */
const drives = [
  { id: 'real_C', root: 'C:\\', letter: 'C' },
  { id: 'real_G', root: 'G:\\', letter: 'G' },
] as Drive[];

const makeDeps = (activePanel: 'left' | 'right' = 'left') => ({
  drives,
  settings: {} as unknown as UserSettings,
  activePanel,
  activeModal: null,
  setActiveModal: vi.fn(),
  setQuickSearchQuery: vi.fn(),
  quickSearchTimerRef: { current: null },
  setSelectedFileForModal: vi.fn(),
  setUnlockTarget: vi.fn(),
  setHoveredItem: vi.fn(),
  setHoverPos: vi.fn(),
  setContextMenuState: vi.fn(),
  fsTick: 0,
  setFsTick: vi.fn(),
});

const harness = () => {
  const deps = makeDeps();
  const { result, rerender } = renderHook((props: ReturnType<typeof makeDeps>) => usePanels(props), {
    initialProps: deps,
  });
  return { result, deps, rerender };
};

describe('usePanels pane drives', () => {
  it('moves one pane to another volume without moving the other pane', () => {
    const { result } = harness();
    expect(result.current.leftDrive.root).toBe('C:\\');

    act(() => result.current.handleNavigate('right', 'G:\\Proyectos'));

    // The tab the right pane shows now names the other volume...
    expect(result.current.rightTab.driveId).toBe('real_G');
    // ...and each pane's drive follows its own tab.
    expect(result.current.rightDrive.root).toBe('G:\\');
    expect(result.current.leftDrive.root).toBe('C:\\');
    // The left pane kept the focus, so the active drive is still that one.
    expect(result.current.currentActiveDrive.root).toBe('C:\\');
  });

  it('keeps both pane drives when the focus moves to the other side', () => {
    const { result, deps, rerender } = harness();
    act(() => result.current.handleNavigate('right', 'G:\\Proyectos'));

    rerender({ ...deps, activePanel: 'right' });

    // Focusing the right pane changes which drive is "active", and that must not
    // be what either path bar reads: the swap was exactly that coupling.
    expect(result.current.currentActiveDrive.root).toBe('G:\\');
    expect(result.current.leftDrive.root).toBe('C:\\');
    expect(result.current.rightDrive.root).toBe('G:\\');
  });
});
