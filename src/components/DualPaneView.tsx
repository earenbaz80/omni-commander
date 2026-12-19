import React, { useRef, useState } from 'react';
import { ThemeConfig } from '../services/themeManager';
import { Drive, FileItem, LanguageCode, PanelState, PanelTab, SortField, UserSettings } from '../types';
import { getTranslations } from '../i18n/translations';
import { PanelView } from './PanelView';
import { useClickSuppression, useTouchSwipe } from '../hooks/useTouchSwipe';
import type { RowQuickAction } from './FileListRow';

/** Everything one side of the split owns, minus the handlers both sides share. */
export interface PaneBinding {
  panel: PanelState;
  setPanel: React.Dispatch<React.SetStateAction<PanelState>>;
  tab: PanelTab;
  items: FileItem[];
  otherItems: FileItem[];
  otherTab: PanelTab;
  drive: Drive;
  isFilterOpen: boolean;
  setIsFilterOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** The left side's directory tree; the right side has none. */
  treePaneRef?: React.RefObject<HTMLDivElement | null>;
  treeVisible?: boolean;
  onToggleTree?: () => void;
  onRefresh: () => void;
  /** Pinned folders the tree found deleted, so the app can forget them. */
  onMissingFavorites?: (paths: string[]) => void;
  onGoParent: () => void;
  onSort: (field: SortField) => void;
  onSelectIndex: (index: number) => void;
  onToggleSelect: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, item: FileItem | null) => void;
  onItemHover: (e: React.MouseEvent, item: FileItem | null) => void;
  /** Address this side shows instead of its files, when the browser is open in it. */
  browserUrl?: string;
  onCloseBrowser?: () => void;
}

/**
 * The handlers that are the same for both sides. Each one takes the side it was
 * called for, which is what lets the view bind them without App writing the
 * same arrow twice with 'left' and 'right' in it.
 */
export interface PaneHandlers {
  navigate: (side: 'left' | 'right', path: string) => void;
  selectDrive: (side: 'left' | 'right', driveId: string) => void;
  /** Tree panes follow the active panel; they carry no side of their own. */
  navigateTree: (path: string) => void;
  selectDriveTree: (driveId: string) => void;
  selectTab: (side: 'left' | 'right', tabId: string) => void;
  newTab: (side: 'left' | 'right') => void;
  closeTab: (side: 'left' | 'right', tabId: string) => void;
  toggleLockTab: (side: 'left' | 'right', tabId: string) => void;
  duplicateTab: (side: 'left' | 'right', tabId: string) => void;
  goBack: (side: 'left' | 'right') => void;
  goForward: (side: 'left' | 'right') => void;
  dropItems: (draggedItems: FileItem[], targetPath: string, targetDriveId: string, operation: 'copy' | 'move') => void;
  dropNativeFiles?: (files: globalThis.FileList, targetPath: string, targetDriveId: string) => void;
  openItem: (item: FileItem) => void;
  quickAction?: (side: 'left' | 'right', action: RowQuickAction, item: FileItem) => void;
}

export interface DualPaneViewProps {
  theme: ThemeConfig;
  themeForFileList: ThemeConfig;
  lang: LanguageCode;
  settings: UserSettings;
  activePanel: 'left' | 'right';
  setActivePanel: React.Dispatch<React.SetStateAction<'left' | 'right'>>;
  quickSearchQuery: string;
  drives: Drive[];
  /** Panels stacked (top/bottom) instead of side by side. */
  stacked: boolean;
  /**
   * Only the active side is on screen, at full size. There is no divider in that
   * mode: the pane the shortcuts act on is the pane that is shown.
   */
  single?: boolean;
  /** Phone layout: panes go edge to edge and the inner chrome is minimized. */
  compact?: boolean;
  /** Share of the split the left pane takes, along the axis they are arranged on. */
  ratio: number;
  dragging: boolean;
  onDragStart: () => void;
  left: PaneBinding;
  right: PaneBinding;
  handlers: PaneHandlers;
}

/** Shortest horizontal swipe that counts as a pane change. */
const SWIPE_MIN_DISTANCE = 60;
/** A hold that became a long press is not a swipe; reject it by duration. */
const SWIPE_MAX_DURATION_MS = 700;

/**
 * Which pane a horizontal swipe should reveal, or null when the gesture is not
 * a pane swipe.
 *
 * The gesture only moves the carousel in the direction there is a pane to see:
 * dragging the finger left reveals the right pane, dragging right reveals the
 * left one. A mostly vertical drag, a short drag or a slow hold (long press) is
 * left to the list underneath.
 */
export function swipeTargetPane(
  activePanel: 'left' | 'right',
  dx: number,
  dy: number,
  elapsedMs = 0,
): 'left' | 'right' | null {
  if (elapsedMs > SWIPE_MAX_DURATION_MS) return null;
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return null;
  if (Math.abs(dy) > Math.abs(dx) * 0.65) return null;
  if (dx < 0) return activePanel === 'left' ? 'right' : null;
  return activePanel === 'right' ? 'left' : null;
}

/**
 * The dual-pane viewport: one pane per side and the divider between them.
 *
 * Both halves are the same component fed from their own side's state, and the
 * divider is where a pointer drag starts. Splitting this out of App keeps the
 * two long prop lists in one place: the sides differ by which state they read,
 * not by what the view does with it.
 */
export const DualPaneView: React.FC<DualPaneViewProps> = ({
  theme,
  themeForFileList,
  lang,
  settings,
  activePanel,
  setActivePanel,
  quickSearchQuery,
  drives,
  stacked,
  single = false,
  compact = false,
  ratio,
  dragging,
  onDragStart,
  left,
  right,
  handlers,
}) => {
  const t = getTranslations(lang);
  const clickGuard = useClickSuppression();
  const swipeStartTimeRef = useRef(0);
  const [swipeOffset, setSwipeOffset] = useState(0);

  const swipe = useTouchSwipe(
    (dx, dy) => {
      const target = swipeTargetPane(activePanel, dx, dy, Date.now() - swipeStartTimeRef.current);
      if (!target) return;
      setActivePanel(target);
      // A swipe must not become a tap on the row underneath.
      clickGuard.suppress(400);
    },
    {
      // Inputs and horizontal scrollers (path bar, tab strip) own their drags.
      canStart: (event) =>
        !(event.target as Element | null)?.closest?.(
          'input, textarea, select, [contenteditable="true"], [data-pane-swipe-ignore]',
        ),
      onStart: () => {
        swipeStartTimeRef.current = Date.now();
        clickGuard.clear();
        setSwipeOffset(0);
      },
      onMove: (dx, dy) => {
        if (Math.abs(dx) < 8 || Math.abs(dy) > Math.abs(dx) * 0.65) {
          setSwipeOffset(0);
          return;
        }
        // Only follow the finger when there is a pane in that direction.
        const hasTarget = dx < 0 ? activePanel === 'left' : activePanel === 'right';
        setSwipeOffset(hasTarget ? Math.max(-44, Math.min(44, dx * 0.32)) : 0);
      },
      onEnd: () => setSwipeOffset(0),
      onCancel: () => setSwipeOffset(0),
    },
  );

  const renderPane = (
    side: 'left' | 'right',
    binding: PaneBinding,
    widthPercent: number,
    stackedLayout: boolean = stacked,
  ) => (
    <PanelView
      side={side}
      widthPercent={widthPercent}
      stacked={stackedLayout}
      compact={compact}
      compactDual={compact && !single}
      currentTheme={theme}
      themeForFileList={themeForFileList}
      lang={lang}
      settings={settings}
      activePanel={activePanel}
      setActivePanel={setActivePanel}
      onRefresh={binding.onRefresh}
      onMissingFavorites={binding.onMissingFavorites}
      quickSearchQuery={quickSearchQuery}
      drives={drives}
      panel={binding.panel}
      setPanel={binding.setPanel}
      tab={binding.tab}
      items={binding.items}
      otherItems={binding.otherItems}
      otherTab={binding.otherTab}
      drive={binding.drive}
      isFilterOpen={binding.isFilterOpen}
      setIsFilterOpen={binding.setIsFilterOpen}
      treePaneRef={binding.treePaneRef}
      isTreeVisible={binding.treeVisible}
      onToggleTree={binding.onToggleTree}
      onDropItems={handlers.dropItems}
      onDropNativeFiles={handlers.dropNativeFiles}
      onNavigate={(path) => handlers.navigate(side, path)}
      onTreeNavigate={handlers.navigateTree}
      onTreeSelectDrive={handlers.selectDriveTree}
      onSelectDrive={(driveId) => handlers.selectDrive(side, driveId)}
      onSelectTab={(tabId) => handlers.selectTab(side, tabId)}
      onNewTab={() => handlers.newTab(side)}
      onCloseTab={(tabId) => handlers.closeTab(side, tabId)}
      onToggleLockTab={(tabId) => handlers.toggleLockTab(side, tabId)}
      onDuplicateTab={(tabId) => handlers.duplicateTab(side, tabId)}
      onGoParent={binding.onGoParent}
      onGoBack={() => handlers.goBack(side)}
      onGoForward={() => handlers.goForward(side)}
      onSort={binding.onSort}
      onSelectIndex={binding.onSelectIndex}
      onToggleSelect={binding.onToggleSelect}
      onOpenItem={handlers.openItem}
      onContextMenu={binding.onContextMenu}
      onItemHover={binding.onItemHover}
      onQuickAction={handlers.quickAction ? (action, item) => handlers.quickAction?.(side, action, item) : undefined}
      browserUrl={binding.browserUrl}
      onCloseBrowser={binding.onCloseBrowser}
    />
  );

  if (single) {
    return (
      <div
        id="dual-panel-container"
        className={`nc-dual-panes nc-pane-swipe flex-1 flex flex-col min-h-0 relative ${compact ? 'order-2 p-0 gap-0' : 'p-1 gap-1'}`}
        {...swipe}
        onClickCapture={(e) => {
          if (!clickGuard.isSuppressed()) return;
          clickGuard.clear();
          e.preventDefault();
          e.stopPropagation();
        }}
        style={{
          transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined,
          transition: swipeOffset ? 'none' : 'transform 160ms ease-out',
        }}
      >
        {renderPane(activePanel, activePanel === 'left' ? left : right, 100, false)}
      </div>
    );
  }

  return (
    <div
      id="dual-panel-container"
      className={`nc-dual-panes flex-1 flex ${stacked ? 'flex-col' : 'flex-col md:flex-row'} min-h-0 relative ${compact ? 'order-2 p-0 gap-0' : 'p-1 gap-1'}`}
    >
      {renderPane('left', left, ratio)}

      {/* Interactive Resizable Divider Bar */}
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          onDragStart();
        }}
        onTouchStart={(e) => {
          e.preventDefault();
          onDragStart();
        }}
        role="separator"
        aria-orientation={stacked ? 'horizontal' : 'vertical'}
        aria-valuenow={Math.round(ratio)}
        data-dragging={dragging ? 'true' : 'false'}
        className={`${
          stacked
            ? `flex ${compact ? 'h-3' : 'h-2.5 hover:h-3.5'} w-full cursor-row-resize`
            : `hidden md:flex ${compact ? 'w-3' : 'w-2.5 hover:w-3.5'} cursor-col-resize`
        } shrink-0 bg-black/40 hover:bg-amber-400/90 items-center justify-center transition-all group z-30 select-none rounded border border-white/10 hover:border-amber-300`}
        title={t.appResizerTitle}
      >
        <div className={`${stacked ? 'w-10 h-0.5' : 'w-0.5 h-10'} bg-amber-400/60 group-hover:bg-black rounded-full`} />
      </div>

      {renderPane('right', right, 100 - ratio)}
    </div>
  );
};
