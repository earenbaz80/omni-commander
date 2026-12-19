import { fireEvent, render } from '@testing-library/react';
import type { Dispatch, SetStateAction } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DualPaneView, swipeTargetPane, type PaneBinding, type PaneHandlers } from './DualPaneView';
import type { Drive, PanelState, PanelTab } from '../types';
import type { ThemeConfig } from '../services/themeManager';

const captured: Array<Record<string, unknown>> = [];

vi.mock('./PanelView', () => ({
  PanelView: (props: Record<string, unknown>) => {
    captured.push(props);
    return null;
  },
}));

const theme = {} as ThemeConfig;
const drive = { id: 'real_C', root: 'C:\\', letter: 'C:' } as unknown as Drive;
const tab = { id: 'tab-1', driveId: 'real_C', currentPath: 'C:\\', selectedIds: [] } as unknown as PanelTab;
const panelState = { panelView: 'files' } as unknown as PanelState;

const binding = (overrides: Partial<PaneBinding> = {}): PaneBinding => ({
  panel: panelState,
  setPanel: vi.fn(),
  tab,
  items: [],
  otherItems: [],
  otherTab: tab,
  drive,
  isFilterOpen: false,
  setIsFilterOpen: vi.fn(),
  onRefresh: vi.fn(),
  onGoParent: vi.fn(),
  onSort: vi.fn(),
  onSelectIndex: vi.fn(),
  onToggleSelect: vi.fn(),
  onContextMenu: vi.fn(),
  onItemHover: vi.fn(),
  ...overrides,
});

const makeHandlers = (): PaneHandlers => ({
  navigate: vi.fn(),
  selectDrive: vi.fn(),
  navigateTree: vi.fn(),
  selectDriveTree: vi.fn(),
  selectTab: vi.fn(),
  newTab: vi.fn(),
  closeTab: vi.fn(),
  toggleLockTab: vi.fn(),
  duplicateTab: vi.fn(),
  goBack: vi.fn(),
  goForward: vi.fn(),
  dropItems: vi.fn(),
  openItem: vi.fn(),
});

const renderView = (
  options: {
    handlers?: PaneHandlers;
    stacked?: boolean;
    ratio?: number;
    onDragStart?: () => void;
    single?: boolean;
    activePanel?: 'left' | 'right';
    setActivePanel?: Dispatch<SetStateAction<'left' | 'right'>>;
  } = {},
) =>
  render(
    <DualPaneView
      theme={theme}
      themeForFileList={theme}
      lang="es"
      settings={{} as never}
      single={options.single ?? false}
      activePanel={options.activePanel ?? 'left'}
      setActivePanel={options.setActivePanel ?? vi.fn()}
      quickSearchQuery=""
      drives={[drive]}
      stacked={options.stacked ?? false}
      ratio={options.ratio ?? 55}
      dragging={false}
      onDragStart={options.onDragStart ?? vi.fn()}
      left={binding()}
      right={binding()}
      handlers={options.handlers ?? makeHandlers()}
    />,
  );

beforeEach(() => {
  captured.length = 0;
});

describe('DualPaneView', () => {
  /**
   * The sides share one set of handlers, so the view is what supplies the side:
   * a click on the right pane must never navigate the left one.
   */
  it('binds the shared handlers to the side that called them', () => {
    const handlers = makeHandlers();
    renderView({ handlers });

    const [leftProps, rightProps] = captured;
    (leftProps.onNavigate as (path: string) => void)('raiz');
    (rightProps.onNewTab as () => void)();

    expect(handlers.navigate).toHaveBeenCalledWith('left', 'raiz');
    expect(handlers.newTab).toHaveBeenCalledWith('right');
  });

  it('gives each pane its share of the split, and says which axis it is on', () => {
    const { getByRole } = renderView({ ratio: 55 });

    expect(captured[0].widthPercent).toBe(55);
    expect(captured[1].widthPercent).toBe(45);
    expect(getByRole('separator').getAttribute('aria-orientation')).toBe('vertical');
  });

  it('reports a drag from the divider instead of tracking it here', () => {
    const onDragStart = vi.fn();
    const { getByRole } = renderView({ stacked: true, onDragStart });

    const divider = getByRole('separator');
    fireEvent.mouseDown(divider);

    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(divider.getAttribute('aria-orientation')).toBe('horizontal');
  });
});

describe('swipe between panes', () => {
  const swipe = (dx: number, dy = 0) => {
    const setActivePanel = vi.fn();
    const { container } = renderView({ single: true, activePanel: 'left', setActivePanel });
    const area = container.querySelector('#dual-panel-container')!;
    fireEvent.touchStart(area, { touches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(area, { changedTouches: [{ clientX: 300 + dx, clientY: 200 + dy }] });
    return setActivePanel;
  };

  it('reveals the right pane when the finger swipes left', () => {
    expect(swipe(-120)).toHaveBeenCalledWith('right');
  });

  it('reveals the left pane when the finger swipes right from the right pane', () => {
    const setActivePanel = vi.fn();
    renderView({ single: true, activePanel: 'right', setActivePanel });
    const area = document.querySelector('#dual-panel-container')!;
    fireEvent.touchStart(area, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchEnd(area, { changedTouches: [{ clientX: 220, clientY: 205 }] });
    expect(setActivePanel).toHaveBeenCalledWith('left');
  });

  it('leaves short drags, vertical drags and swipes with no pane beyond untouched', () => {
    expect(swipe(-30)).not.toHaveBeenCalled();
    expect(swipe(-120, 200)).not.toHaveBeenCalled();
    expect(swipe(120)).not.toHaveBeenCalled();
  });

  it('ignores a swipe that starts on an input or a horizontal scroller', () => {
    const setActivePanel = vi.fn();
    const { container } = renderView({ single: true, activePanel: 'left', setActivePanel });
    const area = container.querySelector('#dual-panel-container')!;
    const ignored = document.createElement('div');
    ignored.setAttribute('data-pane-swipe-ignore', '');
    area.appendChild(ignored);
    fireEvent.touchStart(ignored, { touches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(ignored, { changedTouches: [{ clientX: 100, clientY: 200 }] });
    expect(setActivePanel).not.toHaveBeenCalled();
  });

  it('swallows the click from a swipe but not a new tap', () => {
    const setActivePanel = vi.fn();
    const { container } = renderView({ single: true, activePanel: 'left', setActivePanel });
    const area = container.querySelector('#dual-panel-container')!;

    fireEvent.touchStart(area, { touches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(area, { changedTouches: [{ clientX: 180, clientY: 200 }] });
    expect(setActivePanel).toHaveBeenCalledWith('right');
    // The click synthesized at the end of the swipe is cancelled.
    expect(fireEvent.click(area)).toBe(false);

    // A new tap clears any leftover suppression, even before the timer expires.
    fireEvent.touchStart(area, { touches: [{ clientX: 50, clientY: 50 }] });
    fireEvent.touchEnd(area, { changedTouches: [{ clientX: 50, clientY: 50 }] });
    expect(fireEvent.click(area)).toBe(true);
  });

  it('classifies gestures through swipeTargetPane', () => {
    expect(swipeTargetPane('left', -80, 10)).toBe('right');
    expect(swipeTargetPane('right', 80, 10, 200)).toBe('left');
    expect(swipeTargetPane('left', -120, 0, 900)).toBeNull();
    expect(swipeTargetPane('right', -120, 0)).toBeNull();
    expect(swipeTargetPane('left', 0, 120)).toBeNull();
  });
});
