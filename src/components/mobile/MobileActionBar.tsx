import React from 'react';
import {
  Columns,
  Copy,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MoreVertical,
  Scissors,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import type { LanguageCode, ViewMode } from '../../types';
import type { ThemeConfig } from '../../services/themeManager';
import { getTranslations } from '../../i18n/translations';
import { soundManager } from '../../services/soundEffects';
import { shortLabel } from './mobileText';

const VIEW_ORDER: ViewMode[] = ['full', 'brief', 'thumbnails', 'gallery'];

export interface MobileActionBarProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  selectedCount: number;
  viewMode: ViewMode;
  onCopy: () => void;
  onMove: () => void;
  onDelete: () => void;
  /** Android share sheet for the selected files. */
  canShareSelection?: boolean;
  onShareSelection?: () => void;
  onNewFolder: () => void;
  onSearch: () => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onOpenMenu: () => void;
}

interface BarButtonProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  theme: ThemeConfig;
  title?: string;
  danger?: boolean;
}

const BarButton: React.FC<BarButtonProps> = ({ icon, label, onClick, theme, title, danger }) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    onClick={onClick}
    className="flex flex-col items-center justify-center gap-0.5 min-h-[52px] px-1 text-[10px] font-bold uppercase tracking-tight cursor-pointer transition-colors hover:bg-black/15"
    style={danger ? { color: theme.accentDanger } : undefined}
  >
    {icon}
    <span className="truncate max-w-full">{label}</span>
  </button>
);

export const MobileActionBar: React.FC<MobileActionBarProps> = ({
  theme,
  lang,
  selectedCount,
  viewMode,
  onCopy,
  onMove,
  onDelete,
  canShareSelection = false,
  onShareSelection,
  onNewFolder,
  onSearch,
  onChangeViewMode,
  onOpenMenu,
}) => {
  const t = getTranslations(lang);
  const nextViewMode = VIEW_ORDER[(VIEW_ORDER.indexOf(viewMode) + 1) % VIEW_ORDER.length];
  const ViewIcon =
    viewMode === 'brief' ? Columns : viewMode === 'thumbnails' ? LayoutGrid : viewMode === 'gallery' ? ImageIcon : List;
  const viewTitle =
    viewMode === 'brief'
      ? t.viewBrief
      : viewMode === 'thumbnails'
        ? t.viewThumbnails
        : viewMode === 'gallery'
          ? t.galleryView
          : t.viewFull;

  const press = (action: () => void) => () => {
    soundManager.playKeyTick();
    action();
  };

  const selecting = selectedCount > 0;
  const canShare = selecting && canShareSelection && !!onShareSelection;

  return (
    <nav
      data-mobile-actionbar
      className={`order-3 grid ${selecting && !canShare ? 'grid-cols-3' : 'grid-cols-4'} border-t shrink-0 font-mono`}
      style={{
        backgroundColor: theme.headerBg,
        color: theme.headerText,
        borderColor: theme.borderPanel,
      }}
    >
      {selecting ? (
        <>
          {canShare && (
            <BarButton
              theme={theme}
              icon={<Share2 className="w-5 h-5" />}
              label={shortLabel(t.share)}
              onClick={press(onShareSelection!)}
            />
          )}
          <BarButton
            theme={theme}
            icon={<Copy className="w-5 h-5" />}
            label={shortLabel(t.copy)}
            onClick={press(onCopy)}
          />
          <BarButton
            theme={theme}
            icon={<Scissors className="w-5 h-5" />}
            label={shortLabel(t.move)}
            onClick={press(onMove)}
          />
          <BarButton
            theme={theme}
            danger
            icon={<Trash2 className="w-5 h-5" />}
            label={shortLabel(t.delete)}
            onClick={press(onDelete)}
          />
        </>
      ) : (
        <>
          <BarButton
            theme={theme}
            icon={<FolderPlus className="w-5 h-5" />}
            label={shortLabel(t.toolbarNewFolder)}
            onClick={press(onNewFolder)}
          />
          <BarButton
            theme={theme}
            icon={<Search className="w-5 h-5" />}
            label={shortLabel(t.toolbarSearch)}
            onClick={press(onSearch)}
          />
          <BarButton
            theme={theme}
            icon={<ViewIcon className="w-5 h-5" />}
            label={shortLabel(t.view)}
            title={viewTitle}
            onClick={press(() => onChangeViewMode(nextViewMode))}
          />
          <BarButton
            theme={theme}
            icon={<MoreVertical className="w-5 h-5" />}
            label={shortLabel(t.menuOptions)}
            onClick={press(onOpenMenu)}
          />
        </>
      )}
    </nav>
  );
};
