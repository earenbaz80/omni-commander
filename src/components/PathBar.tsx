import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  RefreshCw,
  LayoutGrid,
  List,
  Columns,
  FolderTree,
  Image as ImageIcon,
} from 'lucide-react';
import { ViewMode, LanguageCode } from '../types';
import { ThemeConfig } from '../services/themeManager';
import { soundManager } from '../services/soundEffects';
import { appendPath, isPathAtOrInside, samePath } from '../services/platform';
import { getTranslations } from '../i18n/translations';
import { isHorizontalSwipe, useTouchSwipe } from '../hooks/useTouchSwipe';

interface PathBarProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  currentPath: string;
  /** Absolute root of the drive the path belongs to, e.g. `C:\` or `/mnt/data`. */
  driveRoot: string;
  onNavigate: (newPath: string) => void;
  onGoParent: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onRefresh: () => void;
  filterText: string;
  onFilterChange: (text: string) => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  isActive: boolean;
  isTreeVisible?: boolean;
  onToggleTree?: () => void;
  /** Phone layout: only back/up/path/refresh, with finger-sized buttons. */
  compact?: boolean;
}

export const PathBar: React.FC<PathBarProps> = ({
  theme,
  lang,
  currentPath,
  driveRoot,
  onNavigate,
  onGoParent,
  onGoBack,
  onGoForward,
  canGoBack,
  canGoForward,
  onRefresh,
  viewMode,
  onChangeViewMode,
  isActive,
  isTreeVisible,
  onToggleTree,
  compact = false,
}) => {
  const t = getTranslations(lang);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(currentPath);
  const [showFilterInput] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);

  // Vertical wheel (mouse) -> horizontal scroll of the path bar
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;
      const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  // Touch / stylus drag -> horizontal scroll (mirrors DriveBar behaviour)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let startX = 0;
    let startLeft = 0;
    let touching = false;

    const ts = (e: TouchEvent) => {
      if (!e.touches.length) return;
      touching = true;
      startX = e.touches[0].clientX;
      startLeft = el.scrollLeft;
    };
    const tm = (e: TouchEvent) => {
      if (!touching || !e.touches.length) return;
      const delta = e.touches[0].clientX - startX;
      el.scrollLeft = startLeft - delta;
      if (Math.abs(delta) > 4) e.preventDefault();
    };
    const te = () => {
      touching = false;
    };

    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
    };
  }, []);

  useEffect(() => {
    setEditValue(currentPath);
  }, [currentPath]);
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  useEffect(() => {
    if (showFilterInput && filterInputRef.current) {
      filterInputRef.current.focus();
    }
  }, [showFilterInput]);

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setIsEditing(false);
    if (editValue.trim() && editValue !== currentPath) {
      soundManager.playDiskAccess();
      onNavigate(editValue.trim());
    }
  };

  // The root is drawn once, in amber. Its own separator decides how the rest of
  // the path is split, so `C:\Windows` and `/home/ana` both produce crumbs
  // below the root without a second copy of the root itself.
  const separator = driveRoot.startsWith('/') ? '/' : '\\';
  const rootKey = driveRoot.replace(/[\\/]+$/, '');
  const atRoot = samePath(currentPath, driveRoot);
  const insideRoot = !atRoot && isPathAtOrInside(driveRoot, currentPath);
  const relative = atRoot ? '' : insideRoot ? currentPath.slice(rootKey.length).replace(/^[\\/]+/, '') : currentPath;
  // Each crumb points at a prefix of the path it came from, separators included.
  // Slicing keeps the spelling the path really has; re-joining the names would
  // invent one, and a level of a mounted archive is only addressable in the form
  // its mount gave it.
  const segments: { name: string; end: number }[] = [];
  const segmentPattern = /[^\\/]+/g;
  let segment: RegExpExecArray | null;
  while (relative && (segment = segmentPattern.exec(relative))) {
    segments.push({ name: segment[0], end: segment.index + segment[0].length });
  }
  const rootPrefix = driveRoot ? (driveRoot.endsWith(separator) ? driveRoot : `${driveRoot}${separator}`) : '';

  // Swiping the path bar walks the panel history: right is back, left is forward.
  const compactSwipe = useTouchSwipe(
    (dx, dy) => {
      if (!isHorizontalSwipe(dx, dy)) return;
      if (dx > 0 && canGoBack) {
        soundManager.playKeyTick();
        onGoBack();
      } else if (dx < 0 && canGoForward) {
        soundManager.playKeyTick();
        onGoForward();
      }
    },
    { canStart: (event) => !(event.target as Element | null)?.closest?.('input') },
  );

  if (compact) {
    const btnClass =
      'w-11 h-11 shrink-0 flex items-center justify-center rounded border border-white/15 bg-black/25 hover:bg-black/40 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-white';
    return (
      <div
        data-pane-swipe-ignore
        className="flex items-center gap-1 px-1 py-1 border-b shrink-0 font-mono select-none w-full min-w-0"
        {...compactSwipe}
        style={{
          backgroundColor: isActive ? theme.bgPanel : theme.bgPanelInactive,
          borderColor: theme.borderPanel,
          color: theme.itemText,
        }}
      >
        <button
          type="button"
          onClick={() => {
            soundManager.playKeyTick();
            onGoBack();
          }}
          disabled={!canGoBack}
          title={t.navBack}
          aria-label={t.navBack}
          className={btnClass}
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            soundManager.playDiskAccess();
            onGoParent();
          }}
          disabled={atRoot}
          title={t.navUp}
          aria-label={t.navUp}
          className={btnClass}
        >
          <ArrowUp className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0 h-11 flex items-center bg-black/35 border border-white/20 rounded px-2">
          {isEditing ? (
            <form onSubmit={handleEditSubmit} className="w-full">
              <input
                ref={inputRef}
                type="text"
                data-path-input
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={() => setIsEditing(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setIsEditing(false);
                }}
                className="w-full bg-transparent border-none outline-none text-white font-mono text-sm"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              title={t.pathEditHint}
              data-path-bar
              className="w-full min-w-0 truncate text-left text-xs cursor-text py-2"
            >
              {currentPath || '/'}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            soundManager.playKeyTick();
            onRefresh();
          }}
          title={t.refresh}
          aria-label={t.refresh}
          className={btnClass}
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="flex items-center gap-[var(--space-1)] px-[var(--space-1)] py-[var(--space-1)] text-xs border-b shrink-0 font-mono select-none w-full min-w-0"
      style={{
        backgroundColor: isActive ? theme.bgPanel : theme.bgPanelInactive,
        borderColor: theme.borderPanel,
        color: theme.itemText,
      }}
    >
      {/* Horizontal gesture scroller: shrinks with the panel and scrolls its content */}
      <div
        ref={scrollRef}
        data-pane-swipe-ignore
        className="flex-1 min-w-0 overflow-x-auto no-scrollbar scrollbar-hidden overscroll-x-contain"
      >
        <div className="flex min-w-max items-center gap-[var(--space-2)] px-[var(--space-2)] py-[var(--space-1)]">
          {/* Left controls: Back, Forward, Up, Refresh */}
          <div className="flex items-center gap-[var(--space-1)] shrink-0">
            <button
              onClick={() => {
                soundManager.playKeyTick();
                onGoBack();
              }}
              disabled={!canGoBack}
              title={t.navBack}
              className={`p-[var(--space-1)] rounded ${canGoBack ? 'hover:bg-black/30 cursor-pointer text-white' : 'opacity-30 cursor-not-allowed'}`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                soundManager.playKeyTick();
                onGoForward();
              }}
              disabled={!canGoForward}
              title={t.navForward}
              className={`p-[var(--space-1)] rounded ${canGoForward ? 'hover:bg-black/30 cursor-pointer text-white' : 'opacity-30 cursor-not-allowed'}`}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                soundManager.playDiskAccess();
                onGoParent();
              }}
              title={t.navUp}
              className="p-[var(--space-1)] hover:bg-black/30 rounded cursor-pointer text-white"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                soundManager.playKeyTick();
                onRefresh();
              }}
              title={t.refresh}
              className="p-[var(--space-1)] hover:bg-black/30 rounded cursor-pointer text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Path Display / Breadcrumbs or Text Input */}
          <div className="flex-1 min-w-max bg-black/40 border border-white/20 rounded px-[var(--space-2)] py-[var(--space-1)] text-xs flex items-center">
            {isEditing ? (
              <form onSubmit={handleEditSubmit} className="w-full">
                <input
                  ref={inputRef}
                  type="text"
                  data-path-input
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onBlur={() => setIsEditing(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setIsEditing(false);
                  }}
                  className="w-full bg-transparent border-none outline-none text-white font-mono text-xs"
                />
              </form>
            ) : (
              // The title is translated, so a suite that pins a language cannot
              // find this bar by it; the hook is what it clicks instead.
              <div
                onClick={() => setIsEditing(true)}
                className="flex items-center gap-[var(--space-1)] whitespace-nowrap cursor-text w-full py-[var(--space-1)]"
                title={t.pathEditHint}
                data-path-bar
              >
                <span className="font-bold text-amber-300 shrink-0">{rootPrefix}</span>
                {segments.map((seg, idx) => {
                  const fullSegPath = insideRoot
                    ? `${rootKey}${separator}${relative.slice(0, seg.end)}`
                    : appendPath(
                        driveRoot,
                        segments
                          .slice(0, idx + 1)
                          .map((part) => part.name)
                          .join(separator),
                      );
                  return (
                    <React.Fragment key={seg.end}>
                      {idx > 0 && <span className="opacity-40 shrink-0">{separator}</span>}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          soundManager.playDiskAccess();
                          onNavigate(fullSegPath);
                        }}
                        className="hover:underline hover:text-yellow-200 whitespace-nowrap cursor-pointer font-medium shrink-0"
                      >
                        {seg.name}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Tools: Filter input & View modes */}
          <div className="flex items-center gap-[var(--space-1)] shrink-0">
            {/* View Mode Buttons */}
            <div className="flex items-center bg-black/30 rounded border border-white/10 p-[var(--space-1)]">
              <button
                onClick={() => {
                  soundManager.playKeyTick();
                  onChangeViewMode('full');
                }}
                title={t.viewFull}
                className={`p-[var(--space-1)] rounded cursor-pointer ${viewMode === 'full' ? 'bg-amber-400 text-black font-bold' : 'hover:bg-white/10 text-white/80'}`}
              >
                <List className="w-3 h-3" />
              </button>
              <button
                onClick={() => {
                  soundManager.playKeyTick();
                  onChangeViewMode('brief');
                }}
                title={t.viewBrief}
                className={`p-[var(--space-1)] rounded cursor-pointer ${viewMode === 'brief' ? 'bg-amber-400 text-black font-bold' : 'hover:bg-white/10 text-white/80'}`}
              >
                <Columns className="w-3 h-3" />
              </button>
              <button
                onClick={() => {
                  soundManager.playKeyTick();
                  onChangeViewMode('thumbnails');
                }}
                title={t.viewThumbnails}
                className={`p-[var(--space-1)] rounded cursor-pointer ${viewMode === 'thumbnails' ? 'bg-amber-400 text-black font-bold' : 'hover:bg-white/10 text-white/80'}`}
              >
                <LayoutGrid className="w-3 h-3" />
              </button>
              <button
                onClick={() => {
                  soundManager.playKeyTick();
                  onChangeViewMode('gallery');
                }}
                title={t.galleryView}
                className={`p-[var(--space-1)] rounded cursor-pointer ${viewMode === 'gallery' ? 'bg-amber-400 text-black font-bold' : 'hover:bg-white/10 text-white/80'}`}
              >
                <ImageIcon className="w-3 h-3" />
              </button>
            </div>

            {/* Tree Sidebar Toggle Button */}
            {onToggleTree && (
              <button
                onClick={() => {
                  soundManager.playKeyTick();
                  onToggleTree();
                }}
                title={isTreeVisible ? t.hideDirectoryTree : t.showDirectoryTree}
                className={`p-[var(--space-1)] rounded cursor-pointer border flex items-center gap-[var(--space-1)] text-[11px] font-bold transition-all ${
                  isTreeVisible
                    ? 'bg-amber-400 text-black border-amber-300 shadow'
                    : 'bg-black/30 hover:bg-black/50 text-white/80 border-white/15'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span className="hidden xl:inline text-[10px]">{t.tree}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
