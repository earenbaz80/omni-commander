// @vitest-environment node
import { describe, expect, it } from 'vitest';

const { createWindowsMtp, parseMtpPath } = require('./windowsMtp.cjs');

type ScriptCall = { action: string; payload: Record<string, unknown> };

function fakeMtp(handlers: Record<string, (payload: Record<string, unknown>) => unknown>) {
  const calls: ScriptCall[] = [];
  const mtp = createWindowsMtp({
    logDebug: () => {},
    runScript: async (action: string, payload: Record<string, unknown>) => {
      calls.push({ action, payload });
      const handler = handlers[action];
      if (!handler) throw new Error(`unexpected action ${action}`);
      return handler(payload);
    },
  });
  return { mtp, calls };
}

const DEVICE = {
  name: 'Pixel 8',
  path: '::{20D04FE0-3AEA-1069-A2D8-08002B30309D}\\?usb#vid_18d1&pid_4ee1#123',
};

const DEVICES = {
  devices: () => [DEVICE],
};

describe('MTP pseudo paths', () => {
  it('parses a phone root and the folders below it', () => {
    expect(parseMtpPath('MTP:\\abc123\\')).toEqual({ key: 'abc123', parts: [] });
    expect(parseMtpPath('MTP:\\ABC123\\DCIM\\Camera')).toEqual({ key: 'abc123', parts: ['DCIM', 'Camera'] });
    expect(parseMtpPath('MTP:/abc123/DCIM')).toEqual({ key: 'abc123', parts: ['DCIM'] });
  });

  it('refuses paths that could escape the device or are not MTP', () => {
    expect(parseMtpPath('C:\\Users')).toBeNull();
    expect(parseMtpPath('\\\\server\\share')).toBeNull();
    expect(parseMtpPath('MTP:\\abc123\\..\\other')).toBeNull();
    expect(parseMtpPath('MTP:\\abc123\\a\\\\b')).toEqual({ key: 'abc123', parts: ['a', 'b'] });
    expect(parseMtpPath('')).toBeNull();
  });
});

describe('Windows MTP adapter', () => {
  it('lists a connected phone as a read-only MTP drive', async () => {
    const { mtp } = fakeMtp(DEVICES);

    const drives = await mtp.listDevices();

    expect(drives).toHaveLength(1);
    expect(drives[0]).toMatchObject({
      name: 'Pixel 8',
      type: 'mtp',
      driveKind: 'portable',
      isMounted: true,
      readOnly: true,
      letter: 'MTP',
    });
    expect(drives[0].id).toMatch(/^mtp_[a-z0-9]+$/);
    expect(drives[0].root).toBe(`MTP:\\${drives[0].id.slice(4)}\\`);
    expect(mtp.isMtpDrive(drives[0].id)).toBe(true);
    expect(mtp.driveIdOfPath(`${drives[0].root}DCIM`)).toBe(drives[0].id);
  });

  it('returns no drives when the shell probe fails', async () => {
    const { mtp } = fakeMtp({
      devices: () => {
        throw new Error('shell exploded');
      },
    });

    expect(await mtp.listDevices()).toEqual([]);
  });

  it('lists a folder with split names, sizes and dates', async () => {
    const { mtp, calls } = fakeMtp({
      ...DEVICES,
      list: () => [
        { name: 'DCIM', isDirectory: true, size: 0, modifiedAt: '2026-12-01 10:00:00' },
        { name: 'foto.PNG', isDirectory: false, size: 2048, modifiedAt: '2026-12-02 11:30:00' },
      ],
    });
    const drives = await mtp.listDevices();
    const drive = drives[0];

    const result = await mtp.listFolder(drive.id, `${drive.root}`);

    expect(result.path).toBe(`MTP:\\${drive.id.slice(4)}\\`);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ name: 'DCIM', ext: '', fullName: 'DCIM', isDirectory: true, size: 0 });
    expect(result.items[1]).toMatchObject({
      name: 'foto',
      ext: 'PNG',
      fullName: 'foto.PNG',
      isDirectory: false,
      size: 2048,
      modifiedAt: '2026-12-02 11:30:00',
    });
    expect(result.items[1].attributes.readOnly).toBe(true);
    expect(calls.find((call) => call.action === 'list')?.payload).toMatchObject({
      device: DEVICE.path,
      parts: [],
    });
  });

  it('only accepts paths that belong to the requested drive', async () => {
    const { mtp } = fakeMtp({ ...DEVICES, list: () => [] });
    const [drive] = await mtp.listDevices();

    expect(await mtp.listFolder(drive.id, 'MTP:\\otherkey\\DCIM')).toEqual({
      status: 400,
      error: 'Path outside drive',
    });
    expect(await mtp.listFolder('mtp_unknown', '')).toEqual({ status: 404, error: 'The phone is not connected' });
  });

  it('reports a missing folder and a phone that cannot answer', async () => {
    const missing = fakeMtp({
      ...DEVICES,
      list: () => {
        throw new Error('Folder not found');
      },
    });
    const [drive] = await missing.mtp.listDevices();
    expect(await missing.mtp.listFolder(drive.id, `${drive.root}Nope`)).toMatchObject({ status: 404 });

    const broken = fakeMtp({
      ...DEVICES,
      list: () => {
        throw new Error('RPC unavailable');
      },
    });
    const [brokenDrive] = await broken.mtp.listDevices();
    expect(await broken.mtp.listFolder(brokenDrive.id, `${brokenDrive.root}DCIM`)).toMatchObject({
      status: 502,
      error: expect.stringContaining('RPC unavailable'),
    });
  });

  it('reports size, folder flag and date of one entry for conflict prompts', async () => {
    const { mtp, calls } = fakeMtp({
      ...DEVICES,
      stat: () => ({ exists: true, isDirectory: false, size: 2048, modifiedMs: 1796299200000 }),
    });
    const [drive] = await mtp.listDevices();

    expect(await mtp.statEntry(`${drive.root}DCIM\\foto.PNG`)).toEqual({
      exists: true,
      isDirectory: false,
      size: 2048,
      modifiedMs: 1796299200000,
    });
    expect(calls.find((call) => call.action === 'stat')?.payload).toMatchObject({
      device: DEVICE.path,
      parts: ['DCIM'],
      name: 'foto.PNG',
    });

    const missing = fakeMtp({ ...DEVICES, stat: () => ({ exists: false }) });
    const [missingDrive] = await missing.mtp.listDevices();
    expect(await missing.mtp.statEntry(`${missingDrive.root}DCIM\\gone.txt`)).toEqual({
      exists: false,
      isDirectory: false,
      size: 0,
      modifiedMs: 0,
    });
  });

  it('measures an entry on the phone', async () => {
    const { mtp, calls } = fakeMtp({
      ...DEVICES,
      measure: () => ({ bytes: 4096, files: 3 }),
    });
    const [drive] = await mtp.listDevices();

    expect(await mtp.measureTree(`${drive.root}DCIM\\Camera`)).toEqual({ bytes: 4096, files: 3 });
    expect(calls.find((call) => call.action === 'measure')?.payload).toMatchObject({
      device: DEVICE.path,
      parts: ['DCIM'],
      name: 'Camera',
    });
  });

  it('reports a dropped phone with a short readable message and no PowerShell details', async () => {
    const device = { ...DEVICE };
    const mtp = createWindowsMtp({
      logDebug: () => {},
      scratchFile: () => 'C:\\Users\\tester\\AppData\\Local\\Temp\\omnicommander-mtp-1.ps1',
      fs: { writeFileSync: () => {} },
      os: { tmpdir: () => 'C:\\Users\\tester\\AppData\\Local\\Temp' },
      path: require('node:path').win32,
      execFileAsync: async (_file: string, args: string[]) => {
        const request = JSON.parse(Buffer.from(args[args.length - 1], 'base64').toString('utf8'));
        if (request.action === 'devices') return { stdout: JSON.stringify([device]) };
        const error: Error & { stderr?: string } = new Error(
          'Command failed: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\\Users\\tester\\AppData\\Local\\Temp\\omnicommander-mtp-1.ps1 ' +
            args[args.length - 1],
        );
        error.stderr =
          'The phone was disconnected during the copy\r\n' +
          'At C:\\Users\\tester\\AppData\\Local\\Temp\\omnicommander-mtp-1.ps1:273 char:11\r\n' +
          "+ if ($missingChecks -ge 2) { throw 'The phone was disconnected during the copy' }\r\n" +
          '    + CategoryInfo : OperationStopped: (The phone was d...during the copy:String) [], RuntimeException\r\n';
        throw error;
      },
    });
    const [drive] = await mtp.listDevices();

    const failure = await mtp
      .stageEntry(`${drive.root}DCIM\\video.mp4`, 'D:\\dest\\.omni-mtp-abc')
      .catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      'The phone was disconnected during the copy. Reconnect the phone and try again.',
    );
    expect((failure as Error).message).not.toMatch(/powershell|Command failed|\.ps1|AppData/i);
  });

  it('stages an entry in the destination folder and refuses a stray result', async () => {
    const dest = 'D:\\dest\\.omni-mtp-abc';
    const ok = fakeMtp({
      ...DEVICES,
      copy: (payload) => ({ ok: true, path: `${String(payload.dest)}\\foto.PNG` }),
    });
    const [drive] = await ok.mtp.listDevices();

    const staged = await ok.mtp.stageEntry(`${drive.root}DCIM\\foto.PNG`, dest);
    expect(staged).toBe(`${dest}\\foto.PNG`);
    expect(ok.calls.find((call) => call.action === 'copy')?.payload).toMatchObject({
      device: DEVICE.path,
      parts: ['DCIM'],
      name: 'foto.PNG',
      dest,
    });

    const stray = fakeMtp({
      ...DEVICES,
      copy: () => ({ ok: true, path: 'C:\\Windows\\foto.PNG' }),
    });
    const [strayDrive] = await stray.mtp.listDevices();
    await expect(stray.mtp.stageEntry(`${strayDrive.root}DCIM\\foto.PNG`, dest)).rejects.toThrow(
      /outside the staging folder/,
    );
  });
});
