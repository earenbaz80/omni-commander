import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobilePaneSwitcher } from './MobilePaneSwitcher';
import type { PanelTab } from '../types';
import type { ThemeConfig } from '../services/themeManager';

vi.mock('../services/soundEffects', () => ({
  soundManager: { playKeyTick: vi.fn() },
}));

import { soundManager } from '../services/soundEffects';

const tab = (currentPath: string) => ({ currentPath }) as unknown as PanelTab;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('MobilePaneSwitcher', () => {
  const renderSwitcher = (activePanel: 'left' | 'right', setActivePanel = vi.fn()) =>
    render(
      <MobilePaneSwitcher
        theme={{} as ThemeConfig}
        lang="es"
        activePanel={activePanel}
        setActivePanel={setActivePanel}
        leftTab={tab('C:\\Usuarios')}
        rightTab={tab('D:\\Datos')}
      />,
    );

  it('shows one tab per pane with its folder and marks the active one', () => {
    const { getAllByRole, getByRole, getByText } = renderSwitcher('left');
    const tabs = getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');
    expect(getByText('C:\\Usuarios')).toBeTruthy();
    expect(getByText('D:\\Datos')).toBeTruthy();
    expect(getByRole('tablist')).toBeTruthy();
  });

  it('switches to the other pane and plays the key tick when tapped', () => {
    const setActivePanel = vi.fn();
    const { getAllByRole } = renderSwitcher('left', setActivePanel);
    fireEvent.click(getAllByRole('tab')[1]);
    expect(setActivePanel).toHaveBeenCalledTimes(1);
    expect(setActivePanel).toHaveBeenCalledWith('right');
    expect(soundManager.playKeyTick).toHaveBeenCalledTimes(1);
  });

  it('marks the right pane active when it is the visible one', () => {
    const { getAllByRole } = renderSwitcher('right');
    expect(getAllByRole('tab')[0].getAttribute('aria-selected')).toBe('false');
    expect(getAllByRole('tab')[1].getAttribute('aria-selected')).toBe('true');
  });
});
