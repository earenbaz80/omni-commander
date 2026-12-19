import type { TranslationKey } from '../../i18n/translations';

export type MobileModalTarget = 'mkdir' | 'search_grep' | 'settings' | 'help' | 'about';

export const FOLDER_LABEL_KEYS: Record<string, TranslationKey> = {
  desktop: 'libraryDesktop',
  documents: 'libraryDocuments',
  pictures: 'libraryPictures',
  music: 'libraryMusic',
  videos: 'libraryVideos',
  downloads: 'libraryDownloads',
};

/** "Copiar (F5)" reads like a keyboard hint; on a phone only the verb belongs on the button. */
export const shortLabel = (label: string) => label.replace(/\s*\([^)]*\)\s*$/, '').trim();

export const folderName = (path: string) => {
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || path || '/';
};

export const aboutLabel = (aboutTitle: string) =>
  aboutTitle
    .replace(/OmniCommander(\s+Pro)?/i, '')
    .replace(/\.\.\.$/, '')
    .trim() || aboutTitle;

/** Drop a leading emoji or symbol, keeping letters from any script. */
export const swapPanelsLabel = (label: string) =>
  label
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim() || label;
