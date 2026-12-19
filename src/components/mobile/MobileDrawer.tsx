import React from 'react';
import { Folder, HardDrive, X } from 'lucide-react';
import type { Drive, LanguageCode, PanelTab } from '../../types';
import type { ThemeConfig } from '../../services/themeManager';
import { getTranslations } from '../../i18n/translations';
import { soundManager } from '../../services/soundEffects';
import { formatBytesWithTerabytes } from '../../utils/formatBytes';
import { samePath } from '../../services/platform';
import type { UserFolder } from '../../services/userFolders';
import { useTouchSwipe } from '../../hooks/useTouchSwipe';
import { FOLDER_LABEL_KEYS } from './mobileText';

export interface MobileDrawerProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  drives: Drive[];
  currentDrive: Drive;
  currentTab: PanelTab;
  activePanel: 'left' | 'right';
  userFolders: UserFolder[];
  onSelectDrive: (driveId: string) => void;
  onNavigate: (path: string) => void;
  onClose: () => void;
}

export const MobileDrawer: React.FC<MobileDrawerProps> = ({
  theme,
  lang,
  drives,
  currentDrive,
  currentTab,
  activePanel,
  userFolders,
  onSelectDrive,
  onNavigate,
  onClose,
}) => {
  const t = getTranslations(lang);
  const paneNumber = activePanel === 'left' ? '1' : '2';

  // Swipe the drawer left to send it back off screen.
  const swipe = useTouchSwipe((dx, dy) => {
    if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5) onClose();
  });

  return (
    <div className="fixed inset-0 z-[55] flex font-mono" role="dialog" aria-modal="true" aria-label={t.drive}>
      <button
        type="button"
        aria-label={t.btnClose}
        className="absolute inset-0 bg-black/60 border-0"
        onClick={onClose}
      />
      <aside
        data-mobile-drawer
        className="relative h-full w-[min(20rem,86vw)] max-w-full flex flex-col border-r shadow-2xl"
        {...swipe}
        style={{
          backgroundColor: theme.modalBg,
          color: theme.itemText,
          borderColor: theme.borderPanel,
        }}
      >
        <div
          className="flex items-center justify-between px-3 py-2 border-b shrink-0"
          style={{
            backgroundColor: theme.modalHeaderBg,
            color: theme.modalHeaderText,
            borderColor: theme.borderPanel,
          }}
        >
          <span className="flex items-center gap-2 font-extrabold text-sm tracking-wide">
            OmniCommander
            <span className="rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-bold opacity-80">
              {t.drive} · {paneNumber}
            </span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.btnClose}
            className="w-10 h-10 flex items-center justify-center rounded hover:bg-black/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-4">
          <section>
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider opacity-60">{t.drive}</div>
            <div className="space-y-1">
              {drives.map((drive) => {
                const isCurrent = drive.id === currentDrive.id;
                return (
                  <button
                    key={drive.id}
                    type="button"
                    onClick={() => {
                      soundManager.playDiskAccess();
                      onClose();
                      if (!isCurrent) onSelectDrive(drive.id);
                      else if (drive.root && !samePath(currentTab.currentPath, drive.root)) onNavigate(drive.root);
                    }}
                    className={`w-full min-h-[52px] flex items-center gap-3 px-3 rounded border text-left cursor-pointer ${
                      isCurrent
                        ? 'bg-amber-400/20 border-amber-300 text-amber-200 font-bold'
                        : 'border-white/10 hover:bg-white/10'
                    }`}
                    style={{
                      borderColor: isCurrent ? undefined : theme.borderPanel,
                    }}
                  >
                    <HardDrive className="w-5 h-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{drive.name || drive.letter || drive.id}</span>
                      <span className="block truncate text-[10px] opacity-65">
                        {drive.letter ? `${drive.letter} · ` : ''}
                        {formatBytesWithTerabytes(drive.freeBytes)} {t.freeLabel}
                      </span>
                    </span>
                    {isCurrent && <span className="text-[10px] uppercase opacity-80">●</span>}
                  </button>
                );
              })}
            </div>
          </section>

          {userFolders.length > 0 && (
            <section>
              <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider opacity-60">{t.folders}</div>
              <div className="space-y-1">
                {userFolders.map((folder) => (
                  <button
                    key={folder.key}
                    type="button"
                    onClick={() => {
                      soundManager.playDiskAccess();
                      onClose();
                      onNavigate(folder.path);
                    }}
                    className="w-full min-h-[48px] flex items-center gap-3 px-3 rounded border border-white/10 hover:bg-white/10 text-left cursor-pointer"
                    style={{ borderColor: theme.borderPanel }}
                  >
                    <Folder className="w-5 h-5 shrink-0 text-amber-300" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {t[FOLDER_LABEL_KEYS[folder.key]] || folder.key}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
};
