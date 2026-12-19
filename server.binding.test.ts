// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { startServer, type TestServer } from '@/scripts/serverHarness';

/**
 * The local drive API exposes the whole filesystem (listings of any path).
 * It must only be reachable over loopback, never from the LAN.
 */
let server: TestServer;

const tryConnect = (host: string, port: number, timeoutMs = 1000): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });

const lanIPv4 = (): string | null => {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  return null;
};

/**
 * Local addresses a listening TCP socket for `port` is bound to, read from the
 * OS socket table. Connecting to this machine's own LAN address can be dropped
 * by the Windows firewall even when the server listens on 0.0.0.0, so a
 * successful or failed connect cannot prove the bind address. Returns null on
 * a platform whose table the helper does not know how to read.
 */
const listeningHostsFor = (port: number): string[] | null => {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
      const hosts: string[] = [];
      for (const line of out.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts[0] !== 'TCP' || parts.length < 4) continue;
        const local = parts[1];
        const foreign = parts[2];
        const at = local.lastIndexOf(':');
        if (at < 0 || Number(local.slice(at + 1)) !== port) continue;
        if (foreign !== '0.0.0.0:0' && foreign !== '[::]:0') continue;
        hosts.push(local.slice(0, at));
      }
      return hosts;
    }
    if (process.platform === 'linux') {
      const hosts: string[] = [];
      for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
        let text = '';
        try {
          text = readFileSync(file, 'utf8');
        } catch {
          continue;
        }
        for (const line of text.split('\n').slice(1)) {
          const cols = line.trim().split(/\s+/);
          if (cols.length < 4 || cols[3] !== '0A') continue;
          const [hexAddress, hexPort] = cols[1].split(':');
          if (parseInt(hexPort, 16) !== port) continue;
          if (hexAddress === '0100007F') hosts.push('127.0.0.1');
          else if (/^0+$/.test(hexAddress)) hosts.push('0.0.0.0');
          else hosts.push(hexAddress);
        }
      }
      return hosts;
    }
  } catch {
    return null;
  }
  return null;
};

beforeAll(async () => {
  // Explicitly off: a LAN variable exported in the shell must not turn this
  // suite's default-binding assertions green by accident.
  server = await startServer({ env: { OMNI_LAN: '' } });
}, 30000);

afterAll(async () => {
  await server.stop();
});

describe('local API binding', () => {
  it('is reachable on loopback', async () => {
    expect(await tryConnect('127.0.0.1', server.port)).toBe(true);
  });

  it('is NOT reachable from a non-loopback interface', async () => {
    const ip = lanIPv4();
    if (!ip) {
      // No external interface on this machine; nothing to assert.
      return;
    }
    expect(await tryConnect(ip, server.port)).toBe(false);
  });

  it('refuses an Origin that names a LAN address while OMNI_LAN is off', async () => {
    const ip = lanIPv4() ?? '192.168.1.50';
    const response = await fetch(server.url('/api/drives'), {
      headers: { Origin: `http://${ip}:${server.port}` },
    });
    expect(response.status).toBe(403);
  });

  it('binds only to loopback when OMNI_LAN is not set', () => {
    const hosts = listeningHostsFor(server.port);
    if (hosts === null) return;
    expect(hosts.length).toBeGreaterThan(0);
    expect(hosts.every((host) => host === '127.0.0.1' || host === '[::1]')).toBe(true);
  });
});
