import React from 'react';
import { CheckSquare, ChevronRight, Columns2, HardDrive, Menu, PanelsTopLeft, Search, X } from 'lucide-react';
import type { Drive, LanguageCode, PanelTab } from '../../types';
import type { ThemeConfig } from '../../services/themeManager';
import { getTranslations } from '../../i18n/translations';
import { soundManager } from '../../services/soundEffects';
import { samePath } from '../../services/platform';
import { useTouchSwipe } from '../../hooks/useTouchSwipe';
import { formatBytes } from '../../utils/formatBytes';
import { folderName, shortLabel } from './mobileText';

export interface MobileTopBarProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  currentDrive: Drive;
  currentTab: PanelTab;
  activePanel: 'left' | 'right';
  singlePane: boolean;
  dualCapable: boolean;
  selectedCount?: number;
  selectedBytes?: number;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onOpenDrawer: () => void;
  onSwitchPanel: () => void;
  onToggleSinglePane: () => void;
  onSearch: () => void;
}

export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  theme,
  lang,
  currentDrive,
  currentTab,
  activePanel,
  singlePane,
  dualCapable,
  selectedCount = 0,
  selectedBytes = 0,
  onSelectAll,
  onClearSelection,
  onOpenDrawer,
  onSwitchPanel,
  onToggleSinglePane,
  onSearch,
}) => {
  const t = getTranslations(lang);
  const atDriveRoot = !!currentDrive.root && samePath(currentTab.currentPath, currentDrive.root);
  const currentFolder = atDriveRoot
    ? currentDrive.name || currentDrive.letter || folderName(currentTab.currentPath)
    : folderName(currentTab.currentPath);
  const breadcrumb = atDriveRoot
    ? folderName(currentTab.currentPath)
    : currentDrive.name || currentDrive.letter || currentDrive.id;
  const paneNumber = activePanel === 'left' ? '1' : '2';
  const paneTitle = activePanel === 'left' ? t.leftPanel : t.rightPanel;
  const dualToggleLabel = shortLabel(singlePane ? t.panelLayoutColumns : t.panelLayoutSingle);
  const selecting = selectedCount > 0;

  const openDrawer = () => {
    soundManager.playKeyTick();
    onOpenDrawer();
  };

  // Swipe the top bar right or down to reach the drawer, like opening a side menu.
  const swipe = useTouchSwipe((dx, dy) => {
    if ((dx > 45 && Math.abs(dx) > Math.abs(dy)) || (dy > 30 && Math.abs(dy) > Math.abs(dx))) openDrawer();
  });

  return (
    <header
      data-mobile-topbar
      data-selection-mode={selecting ? 'true' : undefined}
      className="order-1 flex items-center gap-1 px-1 py-1 border-b shrink-0 font-mono"
      {...(selecting ? {} : swipe)}
      style={{
        backgroundColor: theme.headerBg,
        color: theme.headerText,
        borderColor: theme.borderPanel,
      }}
    >
      {selecting ? (
        <>
          <button
            type="button"
            onClick={() => {
              soundManager.playKeyTick();
              onClearSelection?.();
            }}
            aria-label={t.btnCancel}
            title={t.btnCancel}
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div data-selection-count className="flex-1 min-w-0 flex flex-col justify-center px-1">
            <span className="text-[10px] uppercase tracking-wide opacity-80 truncate">{t.selectionMode}</span>
            <span className="text-sm font-extrabold leading-tight truncate tabular-nums">
              {selectedCount} {t.selectedCount}
              {selectedBytes > 0 ? ` · ${formatBytes(selectedBytes)}` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              soundManager.playKeyTick();
              onSelectAll?.();
            }}
            aria-label={shortLabel(t.selectAll)}
            title={t.selectAll}
            className="min-h-11 px-2 shrink-0 flex items-center gap-1.5 rounded font-bold text-[10px] hover:bg-black/15 cursor-pointer"
          >
            <CheckSquare className="w-4 h-4 shrink-0" />
            <span className="truncate max-w-[124px]">{shortLabel(t.selectAll)}</span>
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={openDrawer}
            aria-label={t.drive}
            title={t.drive}
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={openDrawer}
            className="flex-1 min-w-0 flex flex-col justify-center text-left px-1 h-11 rounded hover:bg-black/10 cursor-pointer"
          >
            <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide opacity-75 truncate">
              <HardDrive className="w-3 h-3 shrink-0" />
              <span className="truncate">{breadcrumb}</span>
              <ChevronRight className="w-3 h-3 shrink-0 opacity-60" />
            </span>
            <span className="block truncate text-sm font-extrabold leading-tight">{currentFolder}</span>
          </button>
          <button
            type="button"
            data-pane-switch
            onClick={() => {
              soundManager.playKeyTick();
              onSwitchPanel();
            }}
            aria-label={paneTitle}
            title={paneTitle}
            className="relative w-11 h-11 shrink-0 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer"
          >
            <PanelsTopLeft className="w-5 h-5" />
            <span className="absolute bottom-0.5 right-1 text-[9px] font-extrabold leading-none">{paneNumber}</span>
          </button>
          {dualCapable && (
            <button
              type="button"
              data-dual-toggle
              onClick={() => {
                soundManager.playKeyTick();
                onToggleSinglePane();
              }}
              aria-label={dualToggleLabel}
              title={dualToggleLabel}
              className={`w-11 h-11 shrink-0 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer ${
                singlePane ? '' : 'bg-black/20 text-amber-200'
              }`}
            >
              <Columns2 className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              soundManager.playKeyTick();
              onSearch();
            }}
            aria-label={shortLabel(t.toolbarSearch)}
            title={t.toolbarSearch}
            className="w-11 h-11 shrink-0 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer"
          >
            <Search className="w-5 h-5" />
          </button>
        </>
      )}
    </header>
  );
};
