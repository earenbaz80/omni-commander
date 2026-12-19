import React from 'react';
import { ThemeConfig } from '../services/themeManager';
import { LanguageCode, PanelTab } from '../types';
import { getTranslations } from '../i18n/translations';
import { soundManager } from '../services/soundEffects';

interface MobilePaneSwitcherProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  activePanel: 'left' | 'right';
  setActivePanel: React.Dispatch<React.SetStateAction<'left' | 'right'>>;
  leftTab: PanelTab;
  rightTab: PanelTab;
}

/**
 * The pane picker a phone needs.
 *
 * On a compact screen the app shows one pane at full size, so the other side
 * has to stay one tap away. Each button carries the folder its side is showing
 * so it is clear what switching will reveal.
 */
export const MobilePaneSwitcher: React.FC<MobilePaneSwitcherProps> = ({
  theme,
  lang,
  activePanel,
  setActivePanel,
  leftTab,
  rightTab,
}) => {
  const t = getTranslations(lang);
  const panes: Array<{ side: 'left' | 'right'; label: string; path: string }> = [
    { side: 'left', label: t.leftPanel, path: leftTab.currentPath },
    { side: 'right', label: t.rightPanel, path: rightTab.currentPath },
  ];

  return (
    <div
      className="nc-pane-switcher flex items-stretch gap-[var(--space-1)] px-[var(--space-2)] py-[var(--space-1)] border-b shrink-0"
      style={{ backgroundColor: theme.headerBg, borderColor: theme.borderPanel }}
      role="tablist"
      aria-label={t.menuLeft}
    >
      {panes.map((pane) => {
        const isActive = activePanel === pane.side;
        return (
          <button
            key={pane.side}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => {
              soundManager.playKeyTick();
              setActivePanel(pane.side);
            }}
            className={`flex-1 min-w-0 flex flex-col items-start rounded border px-[var(--space-2)] py-[var(--space-1)] text-left cursor-pointer transition-colors ${
              isActive
                ? 'bg-amber-400 text-black border-amber-300 font-bold'
                : 'bg-black/25 text-white/85 border-white/20'
            }`}
            style={{ minHeight: '2.75rem' }}
          >
            <span className="text-[10px] uppercase tracking-wide opacity-80 leading-tight">{pane.label}</span>
            <span className="w-full truncate text-[11px] font-semibold leading-tight" title={pane.path}>
              {pane.path || '/'}
            </span>
          </button>
        );
      })}
    </div>
  );
};
