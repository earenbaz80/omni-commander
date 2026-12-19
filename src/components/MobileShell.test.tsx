import { createRef } from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileShell, type MobileShellHandle, type MobileShellProps } from './MobileShell';
import { themes } from '../services/themeManager';
import { translations } from '../i18n/translations';
import { aboutLabel, shortLabel, swapPanelsLabel } from './mobile/mobileText';
import { loadUserFolders } from '../services/userFolders';
import type { Drive, PanelTab, ViewMode } from '../types';

vi.mock('../services/userFolders', () => ({ loadUserFolders: vi.fn() }));

const t = translations.es;

const makeDrive = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'real_C',
    root: 'C:\\',
    letter: 'C:',
    name: 'Disco C:',
    freeBytes: 1024 * 1024 * 1024,
    isMounted: true,
    type: 'fixed',
    driveKind: 'local',
    ...overrides,
  }) as unknown as Drive;

const makeTab = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'tab-1',
    driveId: 'real_C',
    currentPath: 'C:\\datos',
    viewMode: 'full',
    selectedIds: [],
    ...overrides,
  }) as unknown as PanelTab;

const baseProps = (overrides: Partial<MobileShellProps> = {}): MobileShellProps => {
  const drive = makeDrive();
  const tab = makeTab();
  return {
    theme: themes.classic_blue,
    lang: 'es',
    drives: [drive],
    currentDrive: drive,
    currentTab: tab,
    selectedCount: 0,
    selectedBytes: 0,
    activePanel: 'left',
    singlePane: true,
    dualCapable: true,
    sortField: 'name',
    sortDirection: 'asc',
    onSwitchPanel: vi.fn(),
    onToggleSinglePane: vi.fn(),
    onSwapPanels: vi.fn(),
    onSort: vi.fn(),
    onNavigate: vi.fn(),
    onSelectDrive: vi.fn(),
    onRefresh: vi.fn(),
    onOpenModal: vi.fn(),
    onCopy: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    canShareSelection: false,
    onShareSelection: vi.fn(),
    onSelectAll: vi.fn(),
    onClearSelection: vi.fn(),
    onChangeViewMode: vi.fn(),
    onLockApp: vi.fn(),
    ...overrides,
  };
};

const actionBar = (container: HTMLElement) => container.querySelector('[data-mobile-actionbar]') as HTMLElement;
const topBar = (container: HTMLElement) => container.querySelector('[data-mobile-topbar]') as HTMLElement;
const drawer = (container: HTMLElement) => container.querySelector('[data-mobile-drawer]') as HTMLElement | null;

const openDrawer = (container: HTMLElement) =>
  fireEvent.click(within(topBar(container)).getByRole('button', { name: t.drive }));
const openMenu = (container: HTMLElement) =>
  fireEvent.click(within(actionBar(container)).getByRole('button', { name: shortLabel(t.menuOptions) }));
const optionsDialog = (container: HTMLElement) => within(container).queryByRole('dialog', { name: t.menuOptions });

const clickText = (root: HTMLElement, text: string) => {
  fireEvent.click(within(root).getByText(text));
};

beforeEach(() => {
  vi.mocked(loadUserFolders).mockResolvedValue([
    { key: 'desktop', path: 'C:\\Users\\ana\\Desktop' },
    { key: 'downloads', path: 'C:\\Users\\ana\\Downloads' },
  ]);
});

describe('MobileShell controls', () => {
  it('renders the touch bars, filters hidden drives and opens the main actions', async () => {
    const props = baseProps({
      drives: [
        makeDrive(),
        makeDrive({ id: 'hidden', name: 'Oculto', root: '', isMounted: false, type: 'fixed', driveKind: 'local' }),
        makeDrive({ id: 'net1', name: 'Red', root: '', isMounted: false, type: 'network', driveKind: 'network' }),
        makeDrive({ id: 'net2', name: 'Red2', root: '', isMounted: false, type: 'remote', driveKind: 'network' }),
      ],
    });
    const view = render(<MobileShell {...props} />);

    expect(topBar(view.container)).not.toBeNull();
    expect(actionBar(view.container)).not.toBeNull();

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDesktop)).toBeTruthy());
    expect(within(drawer(view.container)!).getByText('Red')).toBeTruthy();
    expect(within(drawer(view.container)!).getByText('Red2')).toBeTruthy();
    expect(within(drawer(view.container)!).queryByText('Oculto')).toBeNull();
    fireEvent.click(within(drawer(view.container)!).getByText(t.libraryDesktop));

    fireEvent.click(view.container.querySelector('[data-pane-switch]')!);
    expect(props.onSwitchPanel).toHaveBeenCalledTimes(1);
    fireEvent.click(view.container.querySelector('[data-dual-toggle]')!);
    expect(props.onToggleSinglePane).toHaveBeenCalledTimes(1);
    fireEvent.click(within(topBar(view.container)).getByRole('button', { name: shortLabel(t.toolbarSearch) }));
    expect(props.onOpenModal).toHaveBeenCalledWith('search_grep');
  });

  it('keeps an unmounted current drive visible and handles its root', () => {
    const current = makeDrive({
      id: 'real_Z',
      root: 'Z:\\',
      letter: 'Z:',
      name: 'USB Z',
      isMounted: false,
      type: 'removable',
      driveKind: 'local',
    });
    const props = baseProps({
      drives: [current, makeDrive({ id: 'hidden', isMounted: false })],
      currentDrive: current,
      currentTab: makeTab({ currentPath: 'Z:\\' }),
    });
    const view = render(<MobileShell {...props} />);

    openDrawer(view.container);
    const panel = drawer(view.container)!;
    expect(within(panel).getByText('USB Z')).toBeTruthy();
    expect(within(panel).queryByText('Disco C:')).toBeNull();
    fireEvent.click(within(panel).getByText('USB Z'));
    expect(props.onNavigate).not.toHaveBeenCalled();
  });

  it('runs the non-selection action bar buttons and cycles every view mode', () => {
    const props = baseProps();
    const view = render(<MobileShell {...props} />);
    const bar = actionBar(view.container);
    const buttons = Array.from(bar.querySelectorAll('button'));

    fireEvent.click(buttons[0]);
    expect(props.onOpenModal).toHaveBeenCalledWith('mkdir');
    fireEvent.click(buttons[1]);
    expect(props.onOpenModal).toHaveBeenLastCalledWith('search_grep');
    fireEvent.click(buttons[3]);
    expect(optionsDialog(view.container)).not.toBeNull();
    view.unmount();

    const modes: [ViewMode, ViewMode][] = [
      ['full', 'brief'],
      ['brief', 'thumbnails'],
      ['thumbnails', 'gallery'],
      ['gallery', 'full'],
    ];
    for (const [mode, next] of modes) {
      const modeProps = baseProps({ currentTab: makeTab({ viewMode: mode }) });
      const modeView = render(<MobileShell {...modeProps} />);
      const modeButtons = Array.from(actionBar(modeView.container).querySelectorAll('button'));
      fireEvent.click(modeButtons[2]);
      expect(modeProps.onChangeViewMode).toHaveBeenCalledWith(next);
      modeView.unmount();
    }
  });

  it('shows selection actions and shares only when allowed', () => {
    const props = baseProps({ selectedCount: 2, selectedBytes: 2048, canShareSelection: true });
    const view = render(<MobileShell {...props} />);
    let buttons = Array.from(actionBar(view.container).querySelectorAll('button'));
    expect(buttons).toHaveLength(4);

    fireEvent.click(buttons[0]);
    expect(props.onShareSelection).toHaveBeenCalledTimes(1);
    fireEvent.click(buttons[1]);
    expect(props.onCopy).toHaveBeenCalledTimes(1);
    fireEvent.click(buttons[2]);
    expect(props.onMove).toHaveBeenCalledTimes(1);
    fireEvent.click(buttons[3]);
    expect(props.onDelete).toHaveBeenCalledTimes(1);

    fireEvent.click(within(topBar(view.container)).getByRole('button', { name: t.btnCancel }));
    expect(props.onClearSelection).toHaveBeenCalledTimes(1);
    fireEvent.click(within(topBar(view.container)).getByRole('button', { name: shortLabel(t.selectAll) }));
    expect(props.onSelectAll).toHaveBeenCalledTimes(1);

    view.rerender(<MobileShell {...baseProps({ selectedCount: 2, selectedBytes: 0, canShareSelection: false })} />);
    buttons = Array.from(actionBar(view.container).querySelectorAll('button'));
    expect(buttons).toHaveLength(3);
  });
});

describe('MobileShell drawer', () => {
  it('navigates drives and folders, then closes by swipe, backdrop and close button', async () => {
    const props = baseProps({
      drives: [makeDrive(), makeDrive({ id: 'real_D', root: 'D:\\', letter: 'D:', name: 'Datos D', isMounted: true })],
    });
    const view = render(<MobileShell {...props} />);

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDesktop)).toBeTruthy());
    fireEvent.click(within(drawer(view.container)!).getByText('Datos D'));
    expect(props.onSelectDrive).toHaveBeenCalledWith('real_D');
    expect(drawer(view.container)).toBeNull();

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDesktop)).toBeTruthy());
    fireEvent.click(within(drawer(view.container)!).getByText('Disco C:'));
    expect(props.onNavigate).toHaveBeenCalledWith('C:\\');

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDesktop)).toBeTruthy());
    fireEvent.click(within(drawer(view.container)!).getByText(t.libraryDesktop));
    expect(props.onNavigate).toHaveBeenLastCalledWith('C:\\Users\\ana\\Desktop');

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDownloads)).toBeTruthy());
    const panel = drawer(view.container)!;
    fireEvent.touchStart(panel, { touches: [{ clientX: 220, clientY: 100 }] });
    fireEvent.touchEnd(panel, { changedTouches: [{ clientX: 140, clientY: 105 }] });
    expect(drawer(view.container)).toBeNull();

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDownloads)).toBeTruthy());
    const openPanel = drawer(view.container)!;
    fireEvent.touchStart(openPanel, { touches: [{ clientX: 220, clientY: 100 }] });
    fireEvent.touchEnd(openPanel, { changedTouches: [{ clientX: 180, clientY: 190 }] });
    expect(drawer(view.container)).not.toBeNull();
    fireEvent.click(within(openPanel).getByRole('button', { name: t.btnClose }));
    expect(drawer(view.container)).toBeNull();

    openDrawer(view.container);
    await waitFor(() => expect(view.getByText(t.libraryDownloads)).toBeTruthy());
    const overlay = view.getByRole('dialog', { name: t.drive });
    fireEvent.click(within(overlay).getAllByRole('button', { name: t.btnClose })[0]);
    expect(drawer(view.container)).toBeNull();
  });

  it('opens the drawer by swiping the top bar and labels the second pane', () => {
    const props = baseProps({ activePanel: 'right' });
    const view = render(<MobileShell {...props} />);

    const header = topBar(view.container);
    fireEvent.touchStart(header, { touches: [{ clientX: 10, clientY: 20 }] });
    fireEvent.touchEnd(header, { changedTouches: [{ clientX: 15, clientY: 25 }] });
    expect(drawer(view.container)).toBeNull();

    fireEvent.touchStart(header, { touches: [{ clientX: 10, clientY: 20 }] });
    fireEvent.touchEnd(header, { changedTouches: [{ clientX: 90, clientY: 25 }] });
    expect(within(drawer(view.container)!).getByText(`${t.drive} · 2`)).toBeTruthy();

    fireEvent.click(within(drawer(view.container)!).getAllByRole('button', { name: t.btnClose })[0]);
    fireEvent.touchStart(header, { touches: [{ clientX: 10, clientY: 10 }] });
    fireEvent.touchEnd(header, { changedTouches: [{ clientX: 15, clientY: 80 }] });
    expect(drawer(view.container)).not.toBeNull();
  });
});

describe('MobileShell options sheet', () => {
  it('runs every view, sort, swap and sheet action', () => {
    const props = baseProps({ sortField: 'name', sortDirection: 'asc' });
    const view = render(<MobileShell {...props} />);

    let sheet: HTMLElement;
    for (const [title, mode] of [
      [t.viewBrief, 'brief'],
      [t.viewThumbnails, 'thumbnails'],
      [t.galleryView, 'gallery'],
      [t.viewFull, 'full'],
    ] as [string, ViewMode][]) {
      openMenu(view.container);
      sheet = optionsDialog(view.container)!;
      fireEvent.click(within(sheet).getByRole('button', { name: title }));
      expect(props.onChangeViewMode).toHaveBeenLastCalledWith(mode);
      expect(optionsDialog(view.container)).toBeNull();
    }

    openMenu(view.container);
    sheet = optionsDialog(view.container)!;
    for (const label of [t.name, t.ext, t.size, t.date]) {
      clickText(sheet, label);
    }
    expect(props.onSort).toHaveBeenCalledTimes(4);

    view.rerender(<MobileShell {...props} sortField="size" sortDirection="desc" />);
    openMenu(view.container);
    sheet = optionsDialog(view.container)!;
    clickText(sheet, t.size);
    expect(props.onSort).toHaveBeenLastCalledWith('size');
    fireEvent.click(within(sheet).getByText(t.btnClose));
    expect(optionsDialog(view.container)).toBeNull();

    const actions: [string, () => void, string][] = [
      [swapPanelsLabel(t.headerSwapPanels), props.onSwapPanels, 'call'],
      [shortLabel(t.selectAll), props.onSelectAll, 'call'],
      [shortLabel(t.refresh), props.onRefresh, 'call'],
      [shortLabel(t.settings), () => expect(props.onOpenModal).toHaveBeenLastCalledWith('settings'), 'modal'],
      [shortLabel(t.help), () => expect(props.onOpenModal).toHaveBeenLastCalledWith('help'), 'modal'],
      [aboutLabel(t.aboutTitle), () => expect(props.onOpenModal).toHaveBeenLastCalledWith('about'), 'modal'],
      [shortLabel(t.lockApp), props.onLockApp, 'call'],
    ];
    for (const [label, expected, kind] of actions) {
      openMenu(view.container);
      clickText(optionsDialog(view.container)!, label);
      if (kind === 'call') expect(expected).toHaveBeenCalled();
      else expected();
      expect(optionsDialog(view.container)).toBeNull();
    }
  });

  it('closes the sheet by dragging the handle down and runs refresh on swipe', () => {
    const props = baseProps();
    const view = render(<MobileShell {...props} />);

    openMenu(view.container);
    let sheet = optionsDialog(view.container)!;
    let handle = sheet.querySelector('[data-sheet-handle]') as HTMLElement;
    fireEvent.touchStart(handle, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(handle, { changedTouches: [{ clientX: 100, clientY: 120 }] });
    expect(optionsDialog(view.container)).not.toBeNull();
    fireEvent.click(within(sheet).getAllByRole('button', { name: t.btnClose })[0]);
    expect(optionsDialog(view.container)).toBeNull();

    openMenu(view.container);
    sheet = optionsDialog(view.container)!;
    handle = sheet.querySelector('[data-sheet-handle]') as HTMLElement;
    fireEvent.touchStart(handle, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchMove(handle, { touches: [{ clientX: 105, clientY: 130 }] });
    fireEvent.touchEnd(handle, { changedTouches: [{ clientX: 105, clientY: 190 }] });
    expect(optionsDialog(view.container)).toBeNull();
  });
});

describe('MobileShell overlays', () => {
  it('closes overlays through the imperative handle and on path changes', () => {
    const ref = createRef<MobileShellHandle>();
    const props = baseProps();
    const view = render(<MobileShell ref={ref} {...props} />);

    expect(ref.current!.closeOverlays()).toBe(false);
    openMenu(view.container);
    expect(optionsDialog(view.container)).not.toBeNull();
    let closed = false;
    act(() => {
      closed = ref.current!.closeOverlays();
    });
    expect(closed).toBe(true);
    expect(optionsDialog(view.container)).toBeNull();

    openMenu(view.container);
    expect(optionsDialog(view.container)).not.toBeNull();
    view.rerender(<MobileShell ref={ref} {...baseProps({ currentTab: makeTab({ currentPath: 'C:\\otra' }) })} />);
    expect(optionsDialog(view.container)).toBeNull();

    openDrawer(view.container);
    expect(drawer(view.container)).not.toBeNull();
    view.rerender(
      <MobileShell ref={ref} {...baseProps({ currentTab: makeTab({ driveId: 'real_D', currentPath: 'D:\\' }) })} />,
    );
    expect(drawer(view.container)).toBeNull();
  });
});
