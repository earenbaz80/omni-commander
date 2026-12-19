import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import type { Drive, LanguageCode, PanelTab, SortDirection, SortField, ViewMode } from '../types';
import type { ThemeConfig } from '../services/themeManager';
import { loadUserFolders, type UserFolder } from '../services/userFolders';
import { MobileTopBar } from './mobile/MobileTopBar';
import { MobileDrawer } from './mobile/MobileDrawer';
import { MobileActionBar } from './mobile/MobileActionBar';
import { MobileOptionsSheet } from './mobile/MobileOptionsSheet';
import type { MobileModalTarget } from './mobile/mobileText';

export type { MobileModalTarget } from './mobile/mobileText';

export interface MobileShellProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  drives: Drive[];
  currentDrive: Drive;
  currentTab: PanelTab;
  selectedCount: number;
  selectedBytes?: number;
  activePanel: 'left' | 'right';
  singlePane: boolean;
  dualCapable: boolean;
  sortField: SortField;
  sortDirection: SortDirection;
  onSwitchPanel: () => void;
  onToggleSinglePane: () => void;
  onSwapPanels: () => void;
  onSort: (field: SortField) => void;
  onNavigate: (path: string) => void;
  onSelectDrive: (driveId: string) => void;
  onRefresh: () => void;
  onOpenModal: (modal: MobileModalTarget) => void;
  onCopy: () => void;
  onMove: () => void;
  onDelete: () => void;
  canShareSelection?: boolean;
  onShareSelection?: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onLockApp: () => void;
}

export interface MobileShellHandle {
  /** Close the drawer or options sheet. Returns false when neither is open. */
  closeOverlays: () => boolean;
}

/**
 * Touch-first frame for phones, foldables and tablets: one slim top bar, a
 * drive/folder drawer, a contextual bottom bar and a bottom sheet for the
 * occasional actions. All desktop chrome stays out of the way so the file list
 * gets the screen. The pieces live in `mobile/`; this component owns the state
 * they share and the Android back contract.
 */
export const MobileShell = forwardRef<MobileShellHandle, MobileShellProps>(
  (
    {
      theme,
      lang,
      drives,
      currentDrive,
      currentTab,
      selectedCount,
      selectedBytes = 0,
      activePanel,
      singlePane,
      dualCapable,
      sortField,
      sortDirection,
      onSwitchPanel,
      onToggleSinglePane,
      onSwapPanels,
      onSort,
      onNavigate,
      onSelectDrive,
      onRefresh,
      onOpenModal,
      onCopy,
      onMove,
      onDelete,
      canShareSelection = false,
      onShareSelection,
      onSelectAll,
      onClearSelection,
      onChangeViewMode,
      onLockApp,
    },
    ref,
  ) => {
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [userFolders, setUserFolders] = useState<UserFolder[]>([]);

    const closeOverlays = () => {
      setDrawerOpen(false);
      setMenuOpen(false);
    };

    useImperativeHandle(
      ref,
      () => ({
        closeOverlays: () => {
          if (!drawerOpen && !menuOpen) return false;
          closeOverlays();
          return true;
        },
      }),
      [drawerOpen, menuOpen],
    );

    // The path changes on navigation (including the drawer itself); close the
    // overlays so the new folder is never hidden behind an open sheet.
    useEffect(() => {
      closeOverlays();
    }, [currentTab.currentPath, currentTab.driveId]);

    const serverAnswered = drives.length > 0;
    useEffect(() => {
      let alive = true;
      void loadUserFolders().then((folders) => {
        if (alive) setUserFolders(folders);
      });
      return () => {
        alive = false;
      };
    }, [serverAnswered]);

    const visibleDrives = useMemo(
      () =>
        drives.filter(
          (drive) =>
            drive.isMounted ||
            drive.type === 'network' ||
            drive.driveKind === 'network' ||
            drive.id === currentDrive.id,
        ),
      [drives, currentDrive.id],
    );

    const openModal = (modal: MobileModalTarget) => {
      closeOverlays();
      onOpenModal(modal);
    };

    return (
      <>
        <MobileTopBar
          theme={theme}
          lang={lang}
          currentDrive={currentDrive}
          currentTab={currentTab}
          activePanel={activePanel}
          singlePane={singlePane}
          dualCapable={dualCapable}
          selectedCount={selectedCount}
          selectedBytes={selectedBytes}
          onSelectAll={onSelectAll}
          onClearSelection={onClearSelection}
          onOpenDrawer={() => setDrawerOpen(true)}
          onSwitchPanel={onSwitchPanel}
          onToggleSinglePane={onToggleSinglePane}
          onSearch={() => openModal('search_grep')}
        />

        {drawerOpen && (
          <MobileDrawer
            theme={theme}
            lang={lang}
            drives={visibleDrives}
            currentDrive={currentDrive}
            currentTab={currentTab}
            activePanel={activePanel}
            userFolders={userFolders}
            onSelectDrive={onSelectDrive}
            onNavigate={onNavigate}
            onClose={closeOverlays}
          />
        )}

        <MobileActionBar
          theme={theme}
          lang={lang}
          selectedCount={selectedCount}
          viewMode={currentTab.viewMode}
          onCopy={onCopy}
          onMove={onMove}
          onDelete={onDelete}
          canShareSelection={canShareSelection}
          onShareSelection={onShareSelection}
          onNewFolder={() => openModal('mkdir')}
          onSearch={() => openModal('search_grep')}
          onChangeViewMode={onChangeViewMode}
          onOpenMenu={() => setMenuOpen(true)}
        />

        {menuOpen && (
          <MobileOptionsSheet
            theme={theme}
            lang={lang}
            viewMode={currentTab.viewMode}
            sortField={sortField}
            sortDirection={sortDirection}
            onClose={closeOverlays}
            onChangeViewMode={onChangeViewMode}
            onSort={onSort}
            onSwapPanels={onSwapPanels}
            onSelectAll={onSelectAll}
            onRefresh={onRefresh}
            onOpenModal={openModal}
            onLockApp={onLockApp}
          />
        )}
      </>
    );
  },
);

MobileShell.displayName = 'MobileShell';
