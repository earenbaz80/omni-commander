import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileOperations } from './useFileOperations';
import { setPlatformInfo, type PlatformInfo } from '../services/platform';
import type { ConflictResolution, FileItem, PanelTab, UserSettings } from '../types';
import type { ExtractConflict } from '../services/fileArchiveOps';

const {
  addTask,
  updateTaskMeta,
  playSuccess,
  deleteItems,
  createPasswordRecord,
  setSettings,
  extractArchive,
  setServerExtractionPaused,
} = vi.hoisted(() => ({
  addTask: vi.fn(() => 'task-1'),
  updateTaskMeta: vi.fn(),
  playSuccess: vi.fn(),
  deleteItems: vi.fn<(items: unknown, useTrash: boolean) => Promise<void>>(async () => undefined),
  createPasswordRecord: vi.fn(async () => ({ hash: 'derivado', salt: 'sal' })),
  setSettings: vi.fn(),
  extractArchive: vi.fn(),
  setServerExtractionPaused: vi.fn(async () => undefined),
}));

vi.mock('../services/serverArchive', () => ({ setServerExtractionPaused }));

vi.mock('../services/taskQueueManager', () => ({
  taskQueue: { addTask, updateTaskMeta, updateTaskFiles: vi.fn() },
}));

vi.mock('../services/soundEffects', () => ({
  soundManager: { playSuccess, playDiskAccess: vi.fn() },
}));

vi.mock('../services/appLock', () => ({ createPasswordRecord }));

vi.mock('../services/fileSystem', () => ({
  fsEngine: {
    deleteItems,
    getArchiveSource: () => undefined,
    createArchive: vi.fn(),
    isRealFile: () => false,
    extractArchive,
  },
}));

const item = (id: string): FileItem =>
  ({ id, name: id, path: 'carpeta', fullName: id, isDirectory: false, size: 1 }) as FileItem;
const tab = (driveId: string) => ({ driveId, currentPath: 'carpeta' }) as unknown as PanelTab;

const render = (settings: Partial<UserSettings> = {}) =>
  renderHook(() =>
    useFileOperations({
      lang: 'es',
      transferItems: [item('a'), item('b')],
      currentActiveTab: tab('real_C'),
      currentInactiveTab: tab('real_D'),
      settings: { useRecycleBin: true, protectedFolders: {}, ...settings } as unknown as UserSettings,
      setSettings,
      selectedFileForModal: null,
      modalData: null,
      setActiveModal: vi.fn(),
      setLeftPanel: vi.fn(),
      setRightPanel: vi.fn(),
      setFsTick: vi.fn(),
      getSelectedOrFocusedItems: () => [],
    }),
  );

/** Applies the updater the hook handed to setSettings, like React would. */
const appliedUpdater = (previous: Partial<UserSettings>) => {
  const updater = setSettings.mock.calls[setSettings.mock.calls.length - 1][0];
  return updater(previous);
};

const windowsPlatform: PlatformInfo = {
  platform: 'win32',
  caseSensitive: false,
  separator: '\\',
  capabilities: { paths: true, volumes: true, cleanup: true, trash: true, openWith: true },
};

afterEach(() => setPlatformInfo(windowsPlatform));

beforeEach(() => {
  addTask.mockReset();
  addTask.mockReturnValue('task-1');
  updateTaskMeta.mockClear();
  deleteItems.mockClear();
  setSettings.mockClear();
  createPasswordRecord.mockClear();
  extractArchive.mockReset();
  setServerExtractionPaused.mockClear();
});

describe('useFileOperations delete', () => {
  /**
   * Where the adapter declares no trash, the request must not ask the server for
   * one: a delete that names a bin the host lacks would fail on the machine, or
   * claim a recovery the app cannot offer.
   */
  it('deletes permanently on a host whose adapter declares no trash', async () => {
    setPlatformInfo({
      platform: 'linux',
      caseSensitive: true,
      separator: '/',
      capabilities: { paths: true, volumes: true, cleanup: false, trash: false, openWith: false },
    });
    let run: (() => Promise<void>) | undefined;
    addTask.mockImplementation(((
      _type: string,
      _title: string,
      _detail: unknown,
      _total: number,
      executor: (progress: () => void, signal: { paused: boolean; cancelled: boolean }) => Promise<void>,
    ) => {
      run = () => executor(() => {}, { paused: false, cancelled: false });
      return 'task-1';
    }) as never);
    const { result } = render({ useRecycleBin: true });

    result.current.handleConfirmDelete();
    await run!();

    // Second argument is the trash flag the engine passes on to the server.
    expect(deleteItems.mock.calls[0][1]).toBe(false);
  });

  it('still asks for the trash where the adapter implements one', async () => {
    setPlatformInfo(windowsPlatform);
    let run: (() => Promise<void>) | undefined;
    addTask.mockImplementation(((
      _type: string,
      _title: string,
      _detail: unknown,
      _total: number,
      executor: (progress: () => void, signal: { paused: boolean; cancelled: boolean }) => Promise<void>,
    ) => {
      run = () => executor(() => {}, { paused: false, cancelled: false });
      return 'task-1';
    }) as never);
    const { result } = render({ useRecycleBin: true });

    result.current.handleConfirmDelete();
    await run!();

    expect(deleteItems.mock.calls[0][1]).toBe(true);
  });
});

describe('useFileOperations', () => {
  /**
   * A delete used to resolve even after the engine threw, which marked the task
   * completed at 100% with the failure stored where nothing rendered it.
   */
  it('queues the delete as one task and clears the misleading byte speed', () => {
    const { result } = render();

    result.current.handleConfirmDelete();

    expect(addTask).toHaveBeenCalledWith('delete', expect.any(String), undefined, 2, expect.any(Function));
    expect(updateTaskMeta).toHaveBeenCalledWith('task-1', { speed: '' });
  });

  /**
   * Settings live in localStorage as JSON, so what is stored has to be the
   * derived record: a password written there would be readable by anyone with
   * the settings file.
   */
  it('stores a derived record for a protected folder, never the password', async () => {
    const { result } = render();

    await result.current.handleSetFolderPassword('carpeta/compartida', 'secreta');

    expect(createPasswordRecord).toHaveBeenCalledWith('secreta');
    const next = appliedUpdater({ protectedFolders: {} });
    expect(next.protectedFolders).toEqual({ 'carpeta/compartida': { hash: 'derivado', salt: 'sal' } });
    expect(JSON.stringify(next)).not.toContain('secreta');
  });

  it('removing the password drops only that folder', async () => {
    const { result } = render();

    await result.current.handleSetFolderPassword('carpeta/compartida', null);

    const next = appliedUpdater({
      protectedFolders: { 'carpeta/compartida': { hash: 'h', salt: 's' }, otra: { hash: 'x', salt: 'y' } },
    });
    expect(next.protectedFolders).toEqual({ otra: { hash: 'x', salt: 'y' } });
  });

  it('starts nothing when there is no selection to compress', async () => {
    const { result } = render();

    await result.current.handleCompressZip('respaldo', 'ZIP');

    expect(addTask).not.toHaveBeenCalled();
  });

  /**
   * The extraction asks through the task it is running: the prompt is state this
   * hook keeps, and the answer is what settles the promise the engine is parked
   * on. A missing answer would leave the task running forever.
   */
  it('parks the extraction on a taken name and answers it from the prompt', async () => {
    let answered: ConflictResolution | undefined;
    addTask.mockImplementation(((
      _type: string,
      _title: string,
      _detail: unknown,
      _total: number,
      executor: (
        progress: (transferred: number, total: number) => void,
        signal: { paused: boolean; cancelled: boolean },
      ) => Promise<void>,
    ) => {
      void executor(() => {}, { paused: false, cancelled: false });
      return 'task-9';
    }) as never);
    extractArchive.mockImplementation((async (
      _source: FileItem,
      _drive: string,
      _path: string,
      _entry: string | undefined,
      hooks: { onConflict?: (conflict: ExtractConflict) => Promise<{ action: ConflictResolution }> },
    ) => {
      const answer = await hooks.onConflict!({
        entry: 'nota.txt',
        destination: 'D:\\carpeta\\nota.txt',
        name: 'nota.txt',
      });
      answered = answer.action;
      return 1;
    }) as never);
    const { result } = render();

    await act(async () => {
      await result.current.handleExtractZip(item('demo.zip'));
    });
    await waitFor(() => expect(result.current.extractConflict?.name).toBe('nota.txt'));

    act(() => result.current.handleResolveExtractConflict('overwrite', false));

    await waitFor(() => expect(answered).toBe('overwrite'));
    expect(result.current.extractConflict).toBeNull();
  });

  /**
   * Each extracted member is its own native job. When the task is paused while
   * one finishes, the next id must be held too instead of running at full pace.
   */
  it('resends the paused state to the next native entry job', async () => {
    vi.useFakeTimers();
    try {
      let run:
        | ((
            progress: (transferred: number, total: number) => void,
            signal: { paused: boolean; cancelled: boolean },
          ) => Promise<void>)
        | undefined;
      addTask.mockImplementation(((
        _type: string,
        _title: string,
        _detail: unknown,
        _total: number,
        executor: (
          progress: (transferred: number, total: number) => void,
          signal: { paused: boolean; cancelled: boolean },
        ) => Promise<void>,
      ) => {
        run = (progress, signal) => executor(progress, signal);
        return 'task-2';
      }) as never);
      let release: (() => void) | undefined;
      const pending = new Promise<number>((resolve) => {
        release = () => resolve(1);
      });
      let hooksRef: { onJob?: (id: string) => void } | null = null;
      extractArchive.mockImplementation((async (
        _source: FileItem,
        _drive: string,
        _path: string,
        _entry: string | undefined,
        hooks: { onJob?: (id: string) => void },
      ) => {
        hooksRef = hooks;
        hooks.onJob?.('entry-1');
        return pending;
      }) as never);
      const { result } = render();
      await result.current.handleExtractZip(item('demo.zip'));

      const signal = { paused: false, cancelled: false };
      const finish = run!(() => {}, signal);
      await vi.advanceTimersByTimeAsync(0);

      signal.paused = true;
      await vi.advanceTimersByTimeAsync(200);
      expect(setServerExtractionPaused).toHaveBeenCalledWith('entry-1', true);

      // The first member finishes while the task is still paused.
      hooksRef!.onJob?.('entry-2');
      await vi.advanceTimersByTimeAsync(200);
      expect(setServerExtractionPaused).toHaveBeenCalledWith('entry-2', true);

      release!();
      await finish;
    } finally {
      vi.useRealTimers();
    }
  });
});
