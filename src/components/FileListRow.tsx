import React from 'react';
import { Copy, Scissors, Trash2 } from 'lucide-react';
import { FileItem } from '../types';
import { ThemeConfig } from '../services/themeManager';
import { bestInk, readableInk } from '../utils/contrast';
import { soundManager } from '../services/soundEffects';
import { FileIcon } from './FileListIcon';
import { CURSOR_BLOCK_INK, formatAttributes, formatSize, getItemType, type Translations } from './fileListDisplay';
import { shortLabel } from './mobile/mobileText';

export type CursorColor = 'amber' | 'cyan' | 'green' | 'red' | 'white';
export type RowQuickAction = 'copy' | 'move' | 'delete';

/** Width of one swipe action button, and of the whole tray with its three actions. */
const ROW_SWIPE_ACTION_WIDTH = 56;
export const ROW_SWIPE_WIDTH = ROW_SWIPE_ACTION_WIDTH * 3;

/** What a row delegates back to the list that owns selection, drag and navigation. */
export interface FileListHandlers {
  startDrag: (e: React.DragEvent, item: FileItem, index: number) => void;
  endDrag: () => void;
  dragOver: (e: React.DragEvent, item: FileItem) => void;
  dragLeave: (e: React.DragEvent, item: FileItem) => void;
  drop: (e: React.DragEvent, item: FileItem) => void;
  hover: (e: React.MouseEvent, item: FileItem | null) => void;
  toggleSelect: (id: string) => void;
  selectIndex: (index: number) => void;
  openItem: (item: FileItem) => void;
  contextMenu: (e: React.MouseEvent, item: FileItem | null) => void;
}

interface FileListRowProps {
  item: FileItem;
  index: number;
  start: number;
  measureElement: (element: Element | null) => void;
  isFocused: boolean;
  isSelected: boolean;
  isHoveredTarget: boolean;
  isBeingDragged: boolean;
  textColor: string;
  theme: ThemeConfig;
  t: Translations;
  colWidths: Record<string, number>;
  thumbSize: number;
  blinkingCursorEnabled: boolean;
  blinkingCursorColor: CursorColor;
  dragOperation: 'copy' | 'move';
  handlers: FileListHandlers;
  /** Touch list: one tap opens the item instead of only moving the cursor. */
  openOnTap?: boolean;
  /** Touch list with items already selected: one tap toggles selection. */
  selectionMode?: boolean;
  /** Horizontal offset while the row is swiped open, in pixels. */
  swipeOffset?: number;
  swipeDragging?: boolean;
  onQuickAction?: (action: RowQuickAction) => void;
}

/**
 * One row of the classic full listing. It carries the item's name as `data-name`,
 * a stable hook for end-to-end tests, instead of parsing how the name and the
 * extension are split into separate columns.
 */
export const FileListRow: React.FC<FileListRowProps> = ({
  item,
  index,
  start,
  measureElement,
  isFocused,
  isSelected,
  isHoveredTarget,
  isBeingDragged,
  textColor,
  theme,
  t,
  colWidths,
  thumbSize,
  blinkingCursorEnabled,
  blinkingCursorColor,
  dragOperation,
  handlers,
  openOnTap = false,
  selectionMode = false,
  swipeOffset = 0,
  swipeDragging = false,
  onQuickAction,
}) => {
  const showSwipeActions = openOnTap && !!onQuickAction && swipeOffset < 0;
  const swipeActions: Array<{ action: RowQuickAction; label: string; icon: React.ReactNode; danger?: boolean }> = [
    { action: 'copy', label: shortLabel(t.copy), icon: <Copy className="w-4 h-4" aria-hidden /> },
    { action: 'move', label: shortLabel(t.move), icon: <Scissors className="w-4 h-4" aria-hidden /> },
    { action: 'delete', label: shortLabel(t.delete), icon: <Trash2 className="w-4 h-4" aria-hidden />, danger: true },
  ];

  return (
    <div
      data-index={index}
      ref={measureElement}
      className="nc-row-swipe-shell overflow-hidden"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        transform: `translateY(${start}px)`,
      }}
    >
      {showSwipeActions && (
        <div
          className="nc-row-swipe-actions absolute inset-y-0 right-0 flex items-stretch"
          style={{ backgroundColor: theme.headerBg, color: theme.headerText }}
        >
          {swipeActions.map(({ action, label, icon, danger }) => (
            <button
              key={action}
              type="button"
              data-row-swipe-action={action}
              aria-label={label}
              title={label}
              onClick={(e) => {
                e.stopPropagation();
                onQuickAction?.(action);
              }}
              className="flex flex-col items-center justify-center gap-0.5 w-14 shrink-0 text-[9px] font-bold uppercase cursor-pointer hover:bg-black/15"
              style={{ width: ROW_SWIPE_ACTION_WIDTH, ...(danger ? { color: theme.accentDanger } : {}) }}
            >
              {icon}
              <span className="truncate max-w-full px-0.5">{label}</span>
            </button>
          ))}
        </div>
      )}

      <div
        data-name={item.fullName || (item.ext ? `${item.name}.${item.ext}` : item.name)}
        data-item-id={item.id}
        data-focused={isFocused}
        data-pane-swipe-ignore={openOnTap ? '' : undefined}
        draggable
        onDragStart={(e) => handlers.startDrag(e, item, index)}
        onDragEnd={handlers.endDrag}
        onDragOver={(e) => handlers.dragOver(e, item)}
        onDragLeave={(e) => handlers.dragLeave(e, item)}
        onDrop={(e) => handlers.drop(e, item)}
        onMouseEnter={(e) => handlers.hover(e, item)}
        onMouseLeave={(e) => handlers.hover(e, null)}
        onClick={(e) => {
          if (openOnTap && e.detail > 1) return;
          if (e.ctrlKey || e.metaKey || (openOnTap && selectionMode)) {
            soundManager.playSelectSound();
            handlers.toggleSelect(item.id);
          } else if (openOnTap) {
            soundManager.playDiskAccess();
            handlers.selectIndex(index);
            handlers.openItem(item);
          } else {
            soundManager.playKeyTick();
            handlers.selectIndex(index);
          }
        }}
        onDoubleClick={
          openOnTap
            ? undefined
            : () => {
                soundManager.playDiskAccess();
                handlers.openItem(item);
              }
        }
        onContextMenu={(e) => {
          e.stopPropagation();
          handlers.selectIndex(index);
          handlers.contextMenu(e, item);
        }}
        className={`nc-file-row relative flex items-center px-[var(--space-2)] ${
          openOnTap ? 'py-0' : 'py-[var(--space-1)]'
        } cursor-pointer transition-all ${
          isBeingDragged
            ? 'opacity-40 ring-1 ring-dashed ring-amber-400'
            : isHoveredTarget
              ? 'ring-2 ring-amber-400 bg-amber-400/30 font-bold text-amber-200 shadow-md'
              : isFocused
                ? 'font-bold'
                : isSelected
                  ? 'bg-amber-900/30'
                  : 'hover:bg-white/5'
        }`}
        style={{
          transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined,
          transition: swipeDragging ? 'none' : 'transform 160ms ease-out',
          touchAction: openOnTap && onQuickAction ? 'pan-y' : undefined,
          backgroundColor: isHoveredTarget
            ? undefined
            : isFocused
              ? theme.cursorBg
              : isSelected
                ? theme.selectedBg
                : theme.bgPanel,
          color: isHoveredTarget ? '#ffff55' : isFocused ? theme.cursorText : textColor,
        }}
      >
        <div
          className="nc-col-name flex items-center gap-[var(--space-2)] shrink-0 min-w-0 pr-2"
          style={{ width: `${colWidths.name}px`, minWidth: '44px' }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              soundManager.playSelectSound();
              handlers.toggleSelect(item.id);
            }}
            aria-label={`${isSelected ? t.deselectItem : t.selectItem} ${item.name}`}
            aria-pressed={isSelected}
            className={`nc-row-check flex items-center justify-center shrink-0 cursor-pointer ${
              openOnTap
                ? 'w-11 h-11'
                : `w-3 h-3 rounded-[2px] border text-[9px] ${
                    isSelected
                      ? 'bg-amber-400 text-black border-amber-300 font-extrabold'
                      : 'border-white/30 opacity-40 hover:opacity-100'
                  }`
            }`}
          >
            {openOnTap ? (
              <span
                aria-hidden="true"
                className={`nc-row-check-box w-5 h-5 flex items-center justify-center rounded-[3px] border text-[12px] leading-none ${
                  isSelected ? 'bg-amber-400 text-black border-amber-300 font-extrabold' : 'border-white/45 bg-black/15'
                }`}
              >
                {isSelected ? '✓' : ''}
              </span>
            ) : isSelected ? (
              '✓'
            ) : (
              ''
            )}
          </button>

          {isFocused && blinkingCursorEnabled && (
            <span
              className="nc-blink font-bold shrink-0 font-mono text-[11px] select-none"
              // The row behind the block carries the user's selection colour, so the
              // block keeps its hue only while that hue still reads against it.
              style={{
                color: readableInk(
                  CURSOR_BLOCK_INK[blinkingCursorColor] ?? CURSOR_BLOCK_INK.cyan,
                  theme.cursorBg,
                  // A white row text on a bright selection colour is no more
                  // readable than the block it hides, so the block falls back to
                  // whichever of black or white wins against that row.
                  bestInk(theme.cursorBg),
                ),
              }}
            >
              █
            </span>
          )}

          <FileIcon item={item} theme={theme} size="" style={{ width: thumbSize * 0.4, height: thumbSize * 0.4 }} />

          <span className={`truncate ${item.isDirectory ? 'font-bold' : ''}`} title={item.name}>
            {item.name}
          </span>

          {isHoveredTarget && item.isDirectory && (
            <span className="ml-auto text-[9px] bg-amber-400 text-black px-[var(--space-2)] py-[var(--space-1)] rounded font-extrabold uppercase shrink-0 shadow animate-pulse">
              ↵ {dragOperation === 'move' ? t.moveToFolderBadge : t.copyToFolderBadge}
            </span>
          )}
        </div>

        <div
          className="nc-col-ext text-center shrink-0 uppercase opacity-90 truncate font-semibold"
          style={{ width: `${colWidths.ext}px`, minWidth: '44px' }}
        >
          {item.isDirectory ? '' : item.ext}
        </div>
        <div
          className="nc-col-type text-left shrink-0 truncate opacity-90 text-[11px] px-1"
          style={{ width: `${colWidths.type}px`, minWidth: '72px' }}
        >
          {getItemType(item, t)}
        </div>

        <div
          className="nc-col-size text-right shrink-0 tabular-nums px-1"
          style={{ width: `${colWidths.size}px`, minWidth: '64px' }}
        >
          {formatSize(item, t)}
        </div>

        <div
          className="nc-col-date text-center shrink-0 opacity-80 text-[11px] tabular-nums"
          style={{ width: `${colWidths.date}px`, minWidth: '96px' }}
        >
          {item.modifiedAt.substring(0, 16)}
        </div>

        <div
          className="nc-col-attr text-center shrink-0 opacity-70 text-[10px] hidden sm:block tracking-widest"
          style={{ width: `${colWidths.attr}px`, minWidth: '44px' }}
        >
          {formatAttributes(item)}
        </div>
        <div className="flex-1" />
      </div>
    </div>
  );
};
