import React from 'react';
import { HardDrive } from 'lucide-react';
import { ThemeConfig } from '../services/themeManager';
import { getTranslations } from '../i18n/translations';
import { Drive, FileItem, LanguageCode, PanelState, PanelTab, SortField, UserSettings } from '../types';
import { soundManager } from '../services/soundEffects';
import { samePath } from '../services/platform';
import { TreeNavigationPane } from './TreeNavigationPane';
import { DriveBar } from './DriveBar';
import { PanelTabs } from './PanelTabs';
import { DiskUsagePane } from './DiskUsagePane';
import { PathBar } from './PathBar';
import { QuickViewPane } from './QuickViewPane';
import { FileList } from './FileList';
import { PanelBrowser } from './PanelBrowser';
import { usePlatformInfo } from '../hooks/usePlatformInfo';
import type { RowQuickAction } from './FileListRow';

interface PanelViewProps {
  side: 'left' | 'right';
  /** Share of the split along the axis the panels are arranged on. */
  widthPercent: number;
  /** Panels stacked (top/bottom) instead of side by side. */
  stacked?: boolean;
  /** Phone layout: no drive bar or tab strip, compact path bar and touch list. */
  compact?: boolean;
  /** Two compact panes share the screen: mark which one owns the bottom bar. */
  compactDual?: boolean;
  currentTheme: ThemeConfig;
  themeForFileList: ThemeConfig;
  lang: LanguageCode;
  settings: UserSettings;
  activePanel: 'left' | 'right';
  setActivePanel: React.Dispatch<React.SetStateAction<'left' | 'right'>>;
  onRefresh: () => void;
  quickSearchQuery: string;
  drives: Drive[];
  panel: PanelState;
  setPanel: React.Dispatch<React.SetStateAction<PanelState>>;
  tab: PanelTab;
  items: FileItem[];
  otherItems: FileItem[];
  otherTab: PanelTab;
  drive: Drive;
  isFilterOpen: boolean;
  setIsFilterOpen: React.Dispatch<React.SetStateAction<boolean>>;
  treePaneRef?: React.RefObject<HTMLDivElement | null>;
  isTreeVisible?: boolean;
  onToggleTree?: () => void;
  onDropItems: (
    draggedItems: FileItem[],
    targetPath: string,
    targetDriveId: string,
    operation: 'copy' | 'move',
  ) => void;
  onDropNativeFiles?: (files: globalThis.FileList, targetPath: string, targetDriveId: string) => void;
  /** Pinned folders the tree found deleted, so the app can forget them. */
  onMissingFavorites?: (paths: string[]) => void;
  onNavigate: (path: string) => void;
  /**
   * What the tree pane asks for. It is a sidebar rather than a control of the
   * panel it sits in, so its choice belongs to the panel the user is working in.
   * The path bar, by contrast, always edits its own panel.
   */
  onTreeNavigate?: (path: string) => void;
  onTreeSelectDrive?: (driveId: string) => void;
  onSelectDrive: (driveId: string) => void;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
  onToggleLockTab: (tabId: string) => void;
  onDuplicateTab: (tabId: string) => void;
  onGoParent: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onSort: (field: SortField) => void;
  onSelectIndex: (index: number) => void;
  onToggleSelect: (id: string) => void;
  onOpenItem: (item: FileItem) => void;
  onContextMenu: (e: React.MouseEvent, item: FileItem | null) => void;
  onItemHover: (e: React.MouseEvent, item: FileItem | null) => void;
  onQuickAction?: (action: RowQuickAction, item: FileItem) => void;
  /** Address the pane shows instead of its files, while the browser is open in it. */
  browserUrl?: string;
  onCloseBrowser?: () => void;
}

/**
 * A single pane (left or right) of the dual-pane view: optional directory tree,
 * drive bar, tabs, path bar and either the quick view or the file list.
 * Extracted from App and shared by both sides.
 */
export const PanelView: React.FC<PanelViewProps> = ({
  side,
  widthPercent,
  stacked = false,
  currentTheme,
  themeForFileList,
  lang,
  settings,
  activePanel,
  setActivePanel,
  onRefresh,
  quickSearchQuery,
  drives,
  panel,
  setPanel,
  tab,
  items,
  otherItems,
  otherTab,
  drive,
  isFilterOpen,
  setIsFilterOpen,
  treePaneRef,
  isTreeVisible,
  onToggleTree,
  onDropItems,
  onDropNativeFiles,
  onMissingFavorites,
  onNavigate,
  onTreeNavigate,
  onTreeSelectDrive,
  onSelectDrive,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onToggleLockTab,
  onDuplicateTab,
  onGoParent,
  onGoBack,
  onGoForward,
  onSort,
  onSelectIndex,
  onToggleSelect,
  onOpenItem,
  onContextMenu,
  onItemHover,
  onQuickAction,
  browserUrl,
  onCloseBrowser,
  compact = false,
  compactDual = false,
}) => {
  const isActive = activePanel === side;
  // The row of drives is an offer to switch volumes; a host that declares none
  // keeps its single root and no selector.
  const capabilities = usePlatformInfo().capabilities;
  const t = getTranslations(lang);

  return (
    <div
      data-panel-side={side}
      className={`flex flex-row min-h-0 overflow-hidden transition-all ${
        compact
          ? `border-0 rounded-none shadow-none ${compactDual && isActive ? 'ring-1 ring-inset ring-amber-300' : ''}`
          : `border rounded shadow-md ${isActive ? 'ring-2' : 'opacity-90'}`
      }`}
      style={{
        // Stacked panes are sized by flex share rather than by percentage
        // height: two 50% children plus the divider and the container's padding
        // add up to more than the container, and the bottom pane would be
        // clipped by exactly that overflow. Sharing the leftover space applies
        // the same ratio without ever exceeding the box.
        ...(stacked
          ? { flexGrow: widthPercent, flexShrink: 1, flexBasis: 0, width: '100%' }
          : { width: typeof window !== 'undefined' && window.innerWidth >= 768 ? `${widthPercent}%` : '100%' }),
        borderColor: isActive ? currentTheme.borderFocus : currentTheme.borderPanel,
        outlineColor: currentTheme.borderFocus,
      }}
      onClick={() => {
        if (activePanel !== side) {
          soundManager.playKeyTick();
          setActivePanel(side);
        }
      }}
    >
      {/* Optional Directory Tree View */}
      {panel.isTreeVisible && (
        // Using the tree must not move the active panel: the whole point is that
        // it navigates the panel the user is already looking at, even when the
        // tree is drawn inside the other one.
        <div ref={treePaneRef} onClick={(event) => event.stopPropagation()}>
          <TreeNavigationPane
            lang={lang}
            theme={currentTheme}
            drives={drives}
            currentPath={tab.currentPath}
            currentDriveId={tab.driveId}
            onNavigate={onTreeNavigate ?? onNavigate}
            onSelectDrive={onTreeSelectDrive ?? onSelectDrive}
            onClose={() => setPanel((p) => ({ ...p, isTreeVisible: false }))}
            onDropItems={onDropItems}
            favoriteFolders={settings.favoriteFolders ?? []}
            onMissingFavorites={onMissingFavorites}
            // Virtual archive navigation
            archiveRoot={tab.archiveRoot}
            virtualPath={tab.virtualPath}
          />
        </div>
      )}

      <div className="flex-1 flex flex-col min-h-0 min-w-0">
        {capabilities.volumes && !compact && (
          <DriveBar
            theme={currentTheme}
            drives={drives}
            currentDriveId={tab.driveId}
            onSelectDrive={onSelectDrive}
            panelSide={side}
            isActive={isActive}
          />
        )}

        {panel.panelView === 'diskUsage' ? (
          <DiskUsagePane
            theme={currentTheme}
            lang={lang}
            followDriveId={otherTab.driveId}
            followPath={otherTab.currentPath}
            onClose={() => setPanel((p) => ({ ...p, panelView: 'files' }))}
          />
        ) : browserUrl !== undefined ? (
          // The pane's own files stay where they are: closing the browser puts
          // them back exactly as they were, without touching the tab's path.
          <PanelBrowser theme={currentTheme} lang={lang} startUrl={browserUrl} onClose={onCloseBrowser ?? (() => {})} />
        ) : (
          <>
            {!compact && (
              <PanelTabs
                theme={currentTheme}
                lang={lang}
                tabs={panel.tabs}
                activeTabId={panel.activeTabId}
                onSelectTab={onSelectTab}
                onNewTab={onNewTab}
                onCloseTab={onCloseTab}
                onToggleLockTab={onToggleLockTab}
                onDuplicateTab={onDuplicateTab}
                isActive={isActive}
              />
            )}

            <PathBar
              lang={lang}
              theme={currentTheme}
              currentPath={tab.currentPath}
              driveRoot={drive.root}
              onNavigate={onNavigate}
              onGoParent={onGoParent}
              onGoBack={onGoBack}
              onGoForward={onGoForward}
              canGoBack={tab.historyIndex > 0}
              canGoForward={tab.historyIndex < tab.history.length - 1}
              onRefresh={onRefresh}
              filterText={tab.filterText}
              onFilterChange={(txt) =>
                setPanel((p) => ({
                  ...p,
                  tabs: p.tabs.map((t) => (t.id === p.activeTabId ? { ...t, filterText: txt } : t)),
                }))
              }
              viewMode={tab.viewMode}
              onChangeViewMode={(mode) =>
                setPanel((p) => ({
                  ...p,
                  tabs: p.tabs.map((t) => (t.id === p.activeTabId ? { ...t, viewMode: mode } : t)),
                }))
              }
              isActive={isActive}
              isTreeVisible={isTreeVisible}
              onToggleTree={onToggleTree}
              compact={compact}
            />

            {drives.length === 0 ? (
              // A machine with no drive it can list is not an empty folder: the
              // file view would draw its own empty state over a folder that does
              // not exist, and offer a drop target for it.
              <div
                data-no-drives
                className="flex-1 flex flex-col items-center justify-center text-center p-6 gap-1 min-h-0"
                style={{ color: currentTheme.itemText }}
              >
                <HardDrive className="w-8 h-8 opacity-40 mb-1" aria-hidden />
                <div className="text-xs font-semibold opacity-80">{t.panelNoRealDrives}</div>
                <div className="text-[11px] opacity-50 max-w-[320px]">{t.panelNoRealDrivesDesc}</div>
              </div>
            ) : panel.isQuickView ? (
              <QuickViewPane
                lang={lang}
                theme={currentTheme}
                targetItem={otherItems[otherTab.focusedIndex] || null}
                onClose={() => setPanel((p) => ({ ...p, isQuickView: false }))}
              />
            ) : (
              <FileList
                theme={themeForFileList}
                lang={lang}
                items={items}
                currentPath={tab.currentPath}
                currentDriveId={tab.driveId}
                isRoot={samePath(tab.currentPath, drive.root)}
                focusedIndex={tab.focusedIndex}
                selectedIds={tab.selectedIds}
                viewMode={tab.viewMode}
                sortField={tab.sortField}
                sortDirection={tab.sortDirection}
                onSort={onSort}
                onSelectIndex={onSelectIndex}
                onToggleSelect={onToggleSelect}
                onOpenItem={onOpenItem}
                onGoParent={onGoParent}
                onContextMenu={onContextMenu}
                onItemHover={onItemHover}
                onQuickAction={onQuickAction}
                isActive={isActive}
                onActivate={() => setActivePanel(side)}
                panelSide={side}
                onDropItems={onDropItems}
                onDropNativeFiles={onDropNativeFiles}
                blinkingCursorEnabled={settings.blinkingCursorEnabled}
                blinkingCursorColor={settings.cursorBlinkColor}
                quickSearchQuery={isActive ? quickSearchQuery : ''}
                isFilterBarOpen={isActive && isFilterOpen}
                filterText={tab.filterText}
                onFilterChange={(txt) =>
                  setPanel((p) => ({
                    ...p,
                    tabs: p.tabs.map((t) => (t.id === p.activeTabId ? { ...t, filterText: txt } : t)),
                  }))
                }
                onCloseFilterBar={() => setIsFilterOpen(false)}
                compact={compact}
                onRefresh={onRefresh}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};
