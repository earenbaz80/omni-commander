import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileTopBar } from './MobileTopBar';
import { themes } from '../../services/themeManager';
import { translations } from '../../i18n/translations';
import { formatBytes } from '../../utils/formatBytes';
import { shortLabel } from './mobileText';
import type { Drive, PanelTab } from '../../types';

const t = translations.es;
const drive = { id: 'real_C', root: 'C:\\', letter: 'C:', name: 'Disco C:' } as unknown as Drive;
const tab = {
  id: 'tab-1',
  driveId: 'real_C',
  currentPath: 'C:\\datos',
  selectedIds: ['a', 'b'],
} as unknown as PanelTab;

const props = (overrides: Record<string, unknown> = {}) => ({
  theme: themes.classic_blue,
  lang: 'es' as const,
  currentDrive: drive,
  currentTab: tab,
  activePanel: 'left' as const,
  singlePane: true,
  dualCapable: false,
  onOpenDrawer: vi.fn(),
  onSwitchPanel: vi.fn(),
  onToggleSinglePane: vi.fn(),
  onSearch: vi.fn(),
  ...overrides,
});

describe('MobileTopBar selection mode', () => {
  it('shows the selection counter, total size, select-all and cancel', () => {
    const onSelectAll = vi.fn();
    const onClearSelection = vi.fn();
    const { container, getByRole } = render(
      <MobileTopBar {...props({ selectedCount: 2, selectedBytes: 2048, onSelectAll, onClearSelection })} />,
    );

    const header = container.querySelector('[data-mobile-topbar]') as HTMLElement;
    const counter = container.querySelector('[data-selection-count]') as HTMLElement;
    expect(header.getAttribute('data-selection-mode')).toBe('true');
    expect(counter.textContent).toContain(t.selectionMode);
    expect(counter.textContent).toContain(`2 ${t.selectedCount}`);
    expect(counter.textContent).toContain(formatBytes(2048));

    fireEvent.click(getByRole('button', { name: t.btnCancel }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);

    fireEvent.click(getByRole('button', { name: shortLabel(t.selectAll) }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
  });

  it('keeps the folder bar when nothing is selected', () => {
    const { container } = render(<MobileTopBar {...props({ selectedCount: 0 })} />);

    expect(container.querySelector('[data-mobile-topbar]')!.getAttribute('data-selection-mode')).toBeNull();
    expect(container.querySelector('[data-selection-count]')).toBeNull();
    expect(container.textContent).toContain('datos');
  });
});
