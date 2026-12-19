import React, { useEffect, useState } from 'react';
import { FileText, Folder } from 'lucide-react';
import { FileItem, LanguageCode } from '../../types';
import { ThemeConfig } from '../../services/themeManager';
import { getTranslations } from '../../i18n/translations';
import { soundManager } from '../../services/soundEffects';
import { fsEngine } from '../../services/fileSystem';
import { formatBytesDetailed } from '../../utils/formatBytes';

import ModalShell from '../ModalShell';

interface PropertiesModalProps {
  theme: ThemeConfig;
  lang: LanguageCode;
  file: FileItem | null;
  onUpdateAttributes: (fileId: string, attributes: FileItem['attributes']) => void;
  onClose: () => void;
}

/** Absolute path of a folder, spelled like the drive it lives on. */
function folderLocation(item: FileItem): string {
  return fsEngine.childAbsolutePath(item.path, item.fullName ?? item.name);
}

export const PropertiesModal: React.FC<PropertiesModalProps> = ({ theme, lang, file, onUpdateAttributes, onClose }) => {
  const t = getTranslations(lang);
  const [attributes, setAttributes] = useState(
    file?.attributes || { readOnly: false, hidden: false, system: false, archive: true },
  );
  // A folder has no size of its own: the listing reports 0 bytes, so the total
  // of its contents is measured on disk. `undefined` means the walk is running
  // and `null` that it failed.
  const [folderSize, setFolderSize] = useState<number | null | undefined>(() => (file?.isDirectory ? undefined : null));

  useEffect(() => {
    if (!file?.isDirectory) return;
    const folderPath = folderLocation(file);
    if (!fsEngine.isSystemDrive(file.driveId)) {
      setFolderSize(fsEngine.getFolderSizes(folderPath, file.driveId)?.sizeBytes ?? 0);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    fsEngine
      .getTreeSize(file.driveId, folderPath, { signal: controller.signal })
      .then((result) => {
        if (!cancelled) setFolderSize(result.status === 'ok' ? result.tree.sizeBytes : null);
      })
      .catch(() => {
        if (!cancelled) setFolderSize(null);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [file]);

  if (!file) return null;

  const readOnly = fsEngine.getDrive(file?.driveId || '')?.readOnly === true;
  const handleToggle = (key: keyof FileItem['attributes']) => {
    if (readOnly) return;
    soundManager.playKeyTick();
    const updated = { ...attributes, [key]: !attributes[key] };
    setAttributes(updated);
    onUpdateAttributes(file.id, updated);
  };

  const displayName = `${file.name}${file.ext ? `.${file.ext}` : ''}`;
  const sizeBytes = file.isDirectory ? folderSize : file.size;
  const sizeText =
    sizeBytes === undefined ? t.cleanupScanning : sizeBytes === null ? '—' : formatBytesDetailed(sizeBytes);
  const diskText =
    typeof sizeBytes === 'number' ? formatBytesDetailed(Math.ceil(Math.max(sizeBytes, 4096) / 4096) * 4096) : '—';

  return (
    <ModalShell
      title={`${t.properties}: ${displayName}`}
      theme={theme}
      onClose={onClose}
      closeButtonLabel={t.btnCancel}
    >
      <div className="font-mono select-none">
        <div className="p-[var(--space-4)] space-y-[var(--space-4)] font-mono text-[var(--fs-sm)]">
          {/* Header Icon + Name */}
          <div className="flex items-center gap-[var(--space-3)] pb-3 border-b border-white/10">
            <div className="w-10 h-10 rounded bg-black/40 border border-white/20 flex items-center justify-center">
              {file.isDirectory ? (
                <Folder className="w-6 h-6 text-amber-400" />
              ) : (
                <FileText className="w-6 h-6 text-sky-400" />
              )}
            </div>
            <div className="truncate">
              <span className="font-bold text-white text-sm block truncate">{displayName}</span>
              <span className="opacity-60 text-[var(--fs-sm)]">
                {file.isDirectory ? t.propFolderDirectory : `${t.file} .${file.ext || 'DAT'}`}
              </span>
            </div>
          </div>

          {/* Details Table */}
          <div className="space-y-[var(--space-2)] opacity-90 text-[var(--fs-sm)]">
            <div className="flex">
              <span className="w-28 opacity-60">{t.propLocation}</span>{' '}
              <span className="text-white truncate">{file.path}</span>
            </div>
            <div className="flex">
              <span className="w-28 opacity-60">{t.sizeLabel}</span> <span className="text-white">{sizeText}</span>
            </div>
            <div className="flex">
              <span className="w-28 opacity-60">{t.propSizeOnDisk}</span> <span className="text-white">{diskText}</span>
            </div>
            <div className="flex">
              <span className="w-28 opacity-60">{t.createdLabel}</span>{' '}
              <span className="text-white">{file.createdAt}</span>
            </div>
            <div className="flex">
              <span className="w-28 opacity-60">{t.modifiedLabel}</span>{' '}
              <span className="text-white">{file.modifiedAt}</span>
            </div>
          </div>

          {/* Attributes Checkboxes */}
          <div className="pt-2 border-t border-white/10">
            <span className="font-bold text-amber-300 block mb-[var(--space-2)]">{t.propAttributesNtfs}</span>
            <div className="grid grid-cols-2 gap-[var(--space-2)]">
              <label
                className={`flex items-center gap-[var(--space-2)] ${readOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={attributes.readOnly}
                  onChange={() => handleToggle('readOnly')}
                />
                <span>{t.propReadOnly}</span>
              </label>

              <label
                className={`flex items-center gap-[var(--space-2)] ${readOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={attributes.hidden}
                  onChange={() => handleToggle('hidden')}
                />
                <span>{t.propHidden}</span>
              </label>

              <label
                className={`flex items-center gap-[var(--space-2)] ${readOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={attributes.archive}
                  onChange={() => handleToggle('archive')}
                />
                <span>{t.propArchive}</span>
              </label>

              <label
                className={`flex items-center gap-[var(--space-2)] ${readOnly ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={attributes.system}
                  onChange={() => handleToggle('system')}
                />
                <span>{t.propSystem}</span>
              </label>
            </div>
          </div>

          {/* Footer buttons */}
          <div className="flex items-center justify-end gap-[var(--space-2)] pt-2 border-t border-white/10">
            <button
              onClick={onClose}
              className="px-5 py-[var(--space-2)] bg-amber-400 hover:bg-amber-300 text-black font-extrabold rounded cursor-pointer shadow"
            >
              {t.btnOk}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};
