import React from 'react';
import { HardDrive, FolderSync, Database, Cpu, Smartphone } from 'lucide-react';
import { Drive, DriveType } from '../types';
import { ThemeConfig } from '../services/themeManager';
import { soundManager } from '../services/soundEffects';
import { tGlobal } from '../i18n/translations';
import { formatBytesWithTerabytes } from '../utils/formatBytes';

interface DriveBarProps {
  theme: ThemeConfig;
  drives: Drive[];
  currentDriveId: string;
  onSelectDrive: (driveId: string) => void;
  panelSide: 'left' | 'right';
  isActive: boolean;
}

export const DriveBar: React.FC<DriveBarProps> = ({
  theme,
  drives,
  currentDriveId,
  onSelectDrive,
  panelSide,
  isActive,
}) => {
  if (!drives.length) {
    return (
      <div className="px-[var(--space-2)] py-[var(--space-1)] text-[11px] opacity-70 border-t">
        {tGlobal('driveNoRealDrives')}
      </div>
    );
  }
  const currentDrive = drives.find((d) => d.id === currentDriveId) || drives[0];

  const getDriveIcon = (type: DriveType, selected: boolean) => {
    const tone = (color: string) => (selected ? 'text-black' : color);
    switch (type) {
      case 'ram':
        return <Cpu className={`w-3 h-3 ${tone('text-emerald-400')} inline mr-[var(--space-1)]`} />;
      case 'network':
        // A network location is the live one among the drives, so it takes the
        // theme's accent instead of a fixed violet.
        return (
          <FolderSync
            className={`w-3 h-3 inline mr-[var(--space-1)] ${selected ? 'text-black' : ''}`}
            style={selected ? undefined : { color: theme.accent }}
          />
        );
      case 'host_fs':
        return <Database className={`w-3 h-3 ${tone('text-amber-400')} inline mr-[var(--space-1)]`} />;
      case 'mtp':
        return <Smartphone className={`w-3 h-3 ${tone('text-emerald-400')} inline mr-[var(--space-1)]`} />;
      default:
        return <HardDrive className={`w-3 h-3 ${tone('text-blue-300')} inline mr-[var(--space-1)]`} />;
    }
  };

  // A mapped drive whose server is away reports no size at all: there is no
  // percentage to draw, so the meter keeps its resting width.
  const usedPercent =
    currentDrive && currentDrive.totalBytes > 0
      ? Math.round(((currentDrive.totalBytes - currentDrive.freeBytes) / currentDrive.totalBytes) * 100)
      : 50;

  return (
    <div
      className="nc-drive-bar flex items-center justify-between px-[var(--space-2)] py-[var(--space-1)] text-xs border-b shrink-0 font-mono select-none"
      style={{
        backgroundColor: isActive ? theme.bgPanel : theme.bgPanelInactive,
        borderColor: theme.borderPanel,
        color: theme.itemText,
      }}
    >
      {/* Drive Selector Buttons */}
      {/* The gap is what separates one drive pill from the next: at --space-1
          (2px) the buttons read as one segmented control rather than a row of
          separate drives. --space-3 (6px) keeps the row compact and legible. */}
      <div className="flex items-center gap-[var(--space-3)] overflow-x-auto no-scrollbar py-[var(--space-1)]">
        <span className="text-[11px] opacity-75 font-semibold mr-0.5">
          {panelSide === 'left' ? 'Alt+F1' : 'Alt+F2'}:
        </span>

        {drives
          // A mapped drive keeps its letter while its server is unreachable, and
          // that is precisely when the user needs to see it: hiding it made the
          // share look unmapped. It is drawn dimmed instead.
          .filter((d) => d.isMounted || d.type === 'network')
          .map((drive) => {
            const isSelected = drive.id === currentDriveId;
            const offline = !drive.isMounted;
            return (
              <button
                key={drive.id}
                onClick={() => {
                  soundManager.playDiskAccess();
                  onSelectDrive(drive.id);
                }}
                title={`${drive.letter} ${drive.name}${drive.fileSystem ? ` [${drive.fileSystem}]` : ''}${drive.driveKind ? ` (${drive.driveKind})` : ''} - ${offline ? tGlobal('driveNotConnected') : drive.type === 'mtp' ? tGlobal('drivePhoneReadOnly') : `${formatBytesWithTerabytes(drive.freeBytes)} ${tGlobal('freeLabel')}`}`}
                className={`${offline ? 'opacity-60 border border-dashed border-white/30 ' : ''}px-[var(--space-2)] py-[var(--space-1)] text-xs font-bold transition-all rounded flex items-center gap-[var(--space-1)] shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-amber-400 text-black shadow-inner font-extrabold ring-1 ring-amber-300'
                    : 'bg-black/30 hover:bg-black/50 text-white/90 border border-white/20'
                }`}
              >
                {getDriveIcon(drive.type, isSelected)}
                <span>[{drive.letter}]</span>
              </button>
            );
          })}
      </div>

      {/* Disk Space Meter (a phone reports no capacity here) */}
      {currentDrive && currentDrive.type !== 'mtp' && (
        <div className="hidden lg:flex items-center gap-[var(--space-2)] text-[11px] opacity-90 shrink-0 pl-2">
          <div className="w-16 h-2 bg-black/40 rounded-full overflow-hidden border border-white/20">
            <div
              className={`h-full ${usedPercent > 85 ? 'nc-danger-fill' : usedPercent > 60 ? 'nc-warn-fill' : 'nc-ok-fill'}`}
              style={{ width: `${usedPercent}%` }}
            />
          </div>
          <span className="tabular-nums font-bold">
            {formatBytesWithTerabytes(currentDrive.freeBytes)}{' '}
            <span className="opacity-60 text-[10px]">{tGlobal('freeLabel')}</span>
          </span>
        </div>
      )}
    </div>
  );
};
