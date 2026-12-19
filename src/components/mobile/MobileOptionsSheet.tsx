import React from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckSquare,
  Columns,
  HelpCircle,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  List,
  Lock,
  RefreshCw,
  Settings,
} from 'lucide-react';
import type { LanguageCode, SortDirection, SortField, ViewMode } from '../../types';
import type { ThemeConfig } from '../../services/themeManager';
import { getTranslations } from '../../i18n/translations';
import { soundManager } from '../../services/soundEffects';
import { useTouchSwipe } from '../../hooks/useTouchSwipe';
import { aboutLabel, shortLabel, swapPanelsLabel, type MobileModalTarget } from './mobileText';

export interface MobileOptionsSheetProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  viewMode: ViewMode;
  sortField: SortField;
  sortDirection: SortDirection;
  onClose: () => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onSort: (field: SortField) => void;
  onSwapPanels: () => void;
  onSelectAll: () => void;
  onRefresh: () => void;
  onOpenModal: (modal: MobileModalTarget) => void;
  onLockApp: () => void;
}

interface SheetActionProps {
  theme: ThemeConfig;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  className?: string;
}

const SheetAction: React.FC<SheetActionProps> = ({ theme, icon, label, onClick, className = '' }) => (
  <button
    type="button"
    className={`min-h-[46px] flex items-center gap-2 px-3 rounded border text-left text-xs font-bold cursor-pointer hover:bg-white/10 ${className}`}
    style={{ borderColor: theme.borderPanel }}
    onClick={onClick}
  >
    {icon}
    <span className="truncate">{label}</span>
  </button>
);

const actionIconClass = 'w-4 h-4 shrink-0 text-amber-300';

export const MobileOptionsSheet: React.FC<MobileOptionsSheetProps> = ({
  theme,
  lang,
  viewMode,
  sortField,
  sortDirection,
  onClose,
  onChangeViewMode,
  onSort,
  onSwapPanels,
  onSelectAll,
  onRefresh,
  onOpenModal,
  onLockApp,
}) => {
  const t = getTranslations(lang);

  const viewOptions: {
    mode: ViewMode;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    title: string;
  }[] = [
    { mode: 'full', icon: List, label: t.mobileViewList, title: t.viewFull },
    { mode: 'brief', icon: Columns, label: t.mobileViewBrief, title: t.viewBrief },
    { mode: 'thumbnails', icon: LayoutGrid, label: t.mobileViewThumb, title: t.viewThumbnails },
    { mode: 'gallery', icon: ImageIcon, label: t.mobileViewGallery, title: t.galleryView },
  ];
  const sortOptions: { field: SortField; label: string }[] = [
    { field: 'name', label: t.name },
    { field: 'ext', label: t.ext },
    { field: 'size', label: t.size },
    { field: 'modifiedAt', label: t.date },
  ];

  // Close by dragging the handle down; the scrollable content keeps its own scroll.
  const handleSwipe = useTouchSwipe((dx, dy) => {
    if (dy > 60 && Math.abs(dy) > Math.abs(dx)) onClose();
  });

  const act =
    (after: () => void, sound: 'tick' | 'select' | 'none' = 'tick') =>
    () => {
      if (sound === 'tick') soundManager.playKeyTick();
      else if (sound === 'select') soundManager.playSelectSound();
      onClose();
      after();
    };

  const actions: { key: string; icon: React.ReactNode; label: string; onClick: () => void }[] = [
    {
      key: 'selectAll',
      icon: <CheckSquare className={actionIconClass} />,
      label: shortLabel(t.selectAll),
      onClick: act(onSelectAll, 'select'),
    },
    {
      key: 'refresh',
      icon: <RefreshCw className={actionIconClass} />,
      label: shortLabel(t.refresh),
      onClick: act(onRefresh),
    },
    {
      key: 'settings',
      icon: <Settings className={actionIconClass} />,
      label: shortLabel(t.settings),
      onClick: act(() => onOpenModal('settings')),
    },
    {
      key: 'help',
      icon: <HelpCircle className={actionIconClass} />,
      label: shortLabel(t.help),
      onClick: act(() => onOpenModal('help')),
    },
    {
      key: 'about',
      icon: <Info className={actionIconClass} />,
      label: aboutLabel(t.aboutTitle),
      onClick: act(() => onOpenModal('about')),
    },
    {
      key: 'lock',
      icon: <Lock className={actionIconClass} />,
      label: shortLabel(t.lockApp),
      onClick: act(onLockApp),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[55] flex flex-col justify-end font-mono"
      role="dialog"
      aria-modal="true"
      aria-label={t.menuOptions}
    >
      <button
        type="button"
        aria-label={t.btnClose}
        className="absolute inset-0 bg-black/60 border-0"
        onClick={onClose}
      />
      <div
        className="relative max-h-[82dvh] overflow-y-auto rounded-t-xl border-t shadow-2xl pb-2"
        style={{
          backgroundColor: theme.modalBg,
          color: theme.itemText,
          borderColor: theme.borderPanel,
        }}
      >
        <div
          data-sheet-handle
          className="flex justify-center px-2 pt-2 pb-2.5 touch-none"
          aria-hidden="true"
          {...handleSwipe}
        >
          <div className="h-1.5 w-12 rounded-full bg-white/35" />
        </div>

        <div className="px-2">
          <div className="mb-2">
            <div className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider opacity-60">
              {shortLabel(t.view)}
            </div>
            <div className="grid grid-cols-4 gap-1">
              {viewOptions.map((option) => {
                const OptionIcon = option.icon;
                const active = viewMode === option.mode;
                return (
                  <button
                    key={option.mode}
                    type="button"
                    title={option.title}
                    aria-label={option.title}
                    aria-pressed={active}
                    onClick={act(() => onChangeViewMode(option.mode))}
                    className={`min-h-[46px] flex flex-col items-center justify-center gap-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                      active ? 'bg-amber-400 text-black border-amber-300' : 'hover:bg-white/10'
                    }`}
                    style={{ borderColor: active ? undefined : theme.borderPanel }}
                  >
                    <OptionIcon className="w-4 h-4" />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mb-2">
            <div className="px-1 pb-1 text-[10px] font-bold uppercase tracking-wider opacity-60">{t.sortBy}</div>
            <div className="grid grid-cols-4 gap-1">
              {sortOptions.map((option) => {
                const active = sortField === option.field;
                return (
                  <button
                    key={option.field}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      soundManager.playKeyTick();
                      onSort(option.field);
                    }}
                    className={`min-h-[44px] flex items-center justify-center gap-1 rounded border text-[11px] font-bold cursor-pointer ${
                      active ? 'bg-amber-400 text-black border-amber-300' : 'hover:bg-white/10'
                    }`}
                    style={{ borderColor: active ? undefined : theme.borderPanel }}
                  >
                    <span className="truncate">{option.label}</span>
                    {active &&
                      (sortDirection === 'asc' ? (
                        <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                      ))}
                  </button>
                );
              })}
            </div>
          </div>

          <SheetAction
            theme={theme}
            icon={<ArrowLeftRight className={actionIconClass} />}
            label={swapPanelsLabel(t.headerSwapPanels)}
            onClick={act(onSwapPanels)}
            className="w-full mb-2"
          />

          <div className="grid grid-cols-2 gap-1.5">
            {actions.map((action) => (
              <SheetAction
                key={action.key}
                theme={theme}
                icon={action.icon}
                label={action.label}
                onClick={action.onClick}
              />
            ))}
          </div>

          <button
            type="button"
            className="mt-2 w-full min-h-[44px] rounded border font-bold text-xs cursor-pointer hover:bg-white/10"
            style={{ borderColor: theme.borderPanel }}
            onClick={onClose}
          >
            {t.btnClose}
          </button>
        </div>
      </div>
    </div>
  );
};
