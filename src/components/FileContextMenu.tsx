import React, { type Dispatch, type SetStateAction } from 'react';
import { ContextMenu } from './ContextMenu';
import { ActiveModal, FileItem, LanguageCode, ModalData, PanelTab, UserSettings } from '../types';
import { ThemeConfig } from '../services/themeManager';
import { fsEngine } from '../services/fileSystem';
import { soundManager } from '../services/soundEffects';
import { consoleCommandFor } from '../services/appOpeners';
import { formatFromExtension, isOpenable } from '../services/archiveBackend';
import { appendPath } from '../services/platform';
import { usePlatformInfo } from '../hooks/usePlatformInfo';
import { getTranslations } from '../i18n/translations';

/** What the menu is open on: where it was clicked and what it was clicked over. */
export interface FileContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  targetItem: FileItem | null;
  panelSide: 'left' | 'right';
}

export interface FileContextMenuProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  state: FileContextMenuState;
  settings: UserSettings;
  currentActiveTab: PanelTab;
  leftTab: PanelTab;
  rightTab: PanelTab;
  onClose: () => void;
  setSelectedFileForModal: Dispatch<SetStateAction<FileItem | null>>;
  setActiveModal: Dispatch<SetStateAction<ActiveModal>>;
  setModalData: Dispatch<SetStateAction<ModalData | null>>;
  setSettings: Dispatch<SetStateAction<UserSettings>>;
  onCopy: () => void;
  onMove: () => void;
  onDelete: () => void;
  /** Re-reads the folder the menu was opened over. */
  onRefresh: () => void;
  /** Brings the command console forward, for "open in terminal". */
  onShowConsole: () => void;
  onExecuteCommand: (command: string) => Promise<void>;
  /** Starts an extraction of the target into the destination the menu named. */
  onExtract: (item: FileItem, destination: { driveId: string; path: string }) => void;
}

/**
 * An absolute path for a folder the user can pin; a file has no entry in the tree.
 *
 * The separator comes from the folder it hangs from, so a folder inside an
 * archive keeps its mount's spelling, and a drive root does not end up with two.
 */
export function favoritePath(item: FileItem): string {
  return appendPath(item.path, item.name);
}

/**
 * The file context menu, wired to the engine and the modal stack.
 *
 * Extracted from App, which had ~30 closures over engine, settings and the modal
 * setters inline in its JSX. Nothing here is new behaviour: the menu still opens
 * the same dialogs on the same target, and the target is read from the state
 * snapshot the menu is drawn from, so a panel that navigates while the menu is
 * open cannot retarget a command that was already chosen.
 */
export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  theme,
  lang,
  state,
  settings,
  currentActiveTab,
  leftTab,
  rightTab,
  onClose,
  setSelectedFileForModal,
  setActiveModal,
  setModalData,
  setSettings,
  onCopy,
  onMove,
  onDelete,
  onRefresh,
  onShowConsole,
  onExecuteCommand,
  onExtract,
}) => {
  // Whether this host has an "Open with" at all is the adapter's answer: Linux
  // has none yet, and its server does not even register the routes.
  const platformInfo = usePlatformInfo();
  const capabilities = platformInfo.capabilities;
  const isAndroid = platformInfo.platform === 'android';
  const t = getTranslations(lang);

  if (!state.visible) return null;

  const item = state.targetItem;
  // The phone has no local path for the shell or the hash route to open.
  const isPhone = !!item && item.driveId.startsWith('mtp_');
  const activeDriveId = item ? item.driveId : currentActiveTab.driveId;
  const readOnly = fsEngine.getDrive(activeDriveId)?.readOnly === true;
  const fullName = item ? `${item.name}${item.ext ? `.${item.ext}` : ''}` : '';
  const isArchive = !!item && !item.isDirectory && isOpenable(formatFromExtension(fullName));

  /**
   * Where "extract" writes: the folder the archive lives in, a folder named after
   * it beside the archive, or the pane on the other side. The middle one is
   * created first, because the extraction only makes the folders *inside* its
   * destination and writing into a folder that is not there fails.
   */
  const extractTo = (where: 'here' | 'folder' | 'panel') => {
    if (!item) return;
    if (where === 'panel') {
      const other = state.panelSide === 'left' ? rightTab : leftTab;
      onExtract(item, { driveId: other.driveId, path: other.currentPath });
      return;
    }
    if (where === 'folder') {
      try {
        if (
          !fsEngine.getFiles(item.driveId, item.path).some((entry) => entry.isDirectory && entry.name === item.name)
        ) {
          fsEngine.createDirectory(item.driveId, item.path, item.name);
        }
      } catch (error) {
        alert(error instanceof Error ? error.message : String(error));
        return;
      }
      onExtract(item, { driveId: item.driveId, path: appendPath(item.path, item.name) });
      return;
    }
    onExtract(item, { driveId: item.driveId, path: item.path });
  };

  /** Opens one of the app's own tools on the item the menu was opened over. */
  const openTool = (modal: ActiveModal) => {
    if (!item) return;
    setSelectedFileForModal(item);
    setActiveModal(modal);
  };

  /** Hands files to Android's Share sheet and reports why when it cannot. */
  const shareFiles = (targets: FileItem[]) => {
    void (async () => {
      try {
        if (await fsEngine.shareFiles(targets, t.share)) return;
        const reason = fsEngine.lastServerError;
        alert(reason === 'NO_APP' ? t.shareNoApps : reason || t.shareMenuFailed);
      } catch {
        alert(t.shareMenuFailed);
      }
    })();
  };

  return (
    <ContextMenu
      theme={theme}
      lang={lang}
      x={state.x}
      y={state.y}
      targetItem={item}
      onClose={onClose}
      onView={() => openTool('viewer')}
      onEdit={() => openTool('editor')}
      onCopy={onCopy}
      onMove={onMove}
      onDelete={onDelete}
      onRename={() => openTool('rename')}
      onMkDir={() => setActiveModal('mkdir')}
      onNewFile={() => {
        setModalData({ isNewFile: true });
        setActiveModal('new_file');
      }}
      onZip={() => setActiveModal('zipArchive')}
      isArchive={isArchive}
      onExtractHere={() => extractTo('here')}
      onExtractIntoFolder={() => extractTo('folder')}
      onExtractToOtherPanel={() => extractTo('panel')}
      onChecksum={() => openTool('checksum')}
      onProperties={() => openTool('properties')}
      onDownload={() => {
        if (!item) return;
        const blob = new Blob([item.content || ''], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${item.name}.${item.ext || 'txt'}`;
        a.click();
        URL.revokeObjectURL(url);
      }}
      onUpload={() => {
        const input = document.createElement('input');
        input.type = 'file';
        input.onchange = async (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) {
            await fsEngine.importBrowserFile(file, currentActiveTab.driveId, currentActiveTab.currentPath);
            soundManager.playSuccess();
          }
        };
        input.click();
      }}
      onRefresh={onRefresh}
      onProtectFolder={() => {
        if (item && item.isDirectory) {
          setModalData({ targetFolderPath: favoritePath(item) });
        } else {
          setModalData({ targetFolderPath: currentActiveTab.currentPath });
        }
        setActiveModal('protect_folder');
      }}
      onShareFolder={() => {
        // Sharing takes a folder, so a file target opens the folder that holds
        // it and the empty-space menu shares the panel's own folder.
        const folderPath = item?.isDirectory
          ? appendPath(item.path, item.fullName ?? item.name)
          : currentActiveTab.currentPath;
        setModalData({ shareFolderPath: folderPath });
        setActiveModal('share');
      }}
      onSplitFile={() => openTool('file_splitter')}
      onArchiveInfo={() => openTool('archive_info')}
      canOpenWith={capabilities.openWith && !!item && !item.isDirectory && fsEngine.isRealFile(item) && !isPhone}
      openWithDirect={isAndroid}
      onShareFiles={
        isAndroid && item && !item.isDirectory && fsEngine.isRealFile(item) ? () => shareFiles([item]) : undefined
      }
      canChecksum={!isPhone}
      canDownload={!!item && !fsEngine.isRealFile(item)}
      readOnly={readOnly}
      loadOpenWithPrograms={() => (item ? fsEngine.openWithPrograms(item) : Promise.resolve([]))}
      onOpenWithProgram={(program) => {
        if (!item) return;
        void (async () => {
          try {
            if (await fsEngine.openWithProgram(item, program.id)) return;
            alert(fsEngine.lastServerError || t.openWithProgramFailed.replace('{name}', program.name));
          } catch {
            alert(t.openWithProgramUnreachable.replace('{name}', program.name));
          }
        })();
      }}
      onOpenWith={() => {
        if (!item) return;
        // The dialog belongs to the shell and can still be refused (a path the
        // server will not hand to a program, an unregistered type), so the
        // answer is surfaced instead of dropped: silence is what made this look
        // like a dead menu item.
        void (async () => {
          try {
            if (await fsEngine.openWith(item, t.openWith)) return;
            const reason = fsEngine.lastServerError;
            alert(reason === 'NO_APP' ? t.openWithNoApps : reason || t.openWithDialogFailed);
          } catch {
            // A request that never got an answer rejects instead of returning
            // false, and an unhandled rejection is just as silent as the dead
            // menu item this used to look like.
            alert(t.openWithDialogUnreachable);
          }
        })();
      }}
      canSendTo={
        !!item &&
        fsEngine.isSystemDrive(item.driveId) &&
        !item.archiveRoot &&
        !fsEngine.getDrive(item.driveId)?.readOnly
      }
      onOpenInApp={(target) => {
        if (!item) return;
        if (target === 'terminal') {
          // The console prints the file in place; no window is launched.
          onShowConsole();
          void onExecuteCommand(consoleCommandFor(item));
          return;
        }
        setSelectedFileForModal(item);
        setModalData(target === 'media' ? { viewerTab: 'preview' } : null);
        setActiveModal(target === 'image' ? 'image_studio' : target === 'media' ? 'viewer' : 'editor');
      }}
      onSendTo={(destination) => {
        if (!item) return;
        void (async () => {
          const created = await fsEngine.sendTo(destination, item);
          if (created) {
            soundManager.playSuccess();
            return;
          }
          alert(fsEngine.lastServerError || t.sendToFailed);
        })();
      }}
      onSendToFolder={() => {
        if (!item) return;
        // The other pane is the destination picker, whichever pane is active.
        const other = state.panelSide === 'left' ? rightTab : leftTab;
        setSelectedFileForModal(item);
        setModalData({ sendToDriveId: other.driveId, sendToPath: other.currentPath });
        setActiveModal('choose_folder');
      }}
      // A folder is pinned by its absolute path, which is what the tree lists.
      isFavorite={!!item?.isDirectory && (settings.favoriteFolders ?? []).includes(favoritePath(item))}
      onToggleFavorite={() => {
        if (!item?.isDirectory) return;
        const target = favoritePath(item);
        setSettings((s) => {
          const current = s.favoriteFolders ?? [];
          const next = current.includes(target) ? current.filter((entry) => entry !== target) : [...current, target];
          return { ...s, favoriteFolders: next };
        });
        soundManager.playSuccess();
      }}
    />
  );
};
