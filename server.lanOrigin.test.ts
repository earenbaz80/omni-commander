// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { startServer, type TestServer } from '@/scripts/serverHarness';

/**
 * LAN mode opens the API to the network, so two gates have to hold together:
 * the origin gate (only the page served by this listener, or a loopback dev
 * origin, may speak to it) and the pairing guard (a device on the Wi-Fi must
 * know the code before any listing or write). The tests send a non-loopback
 * Host header over the loopback socket, which is what a phone's request looks
 * like to the server, so both rules can be exercised without a second machine.
 */
let server: TestServer;
const TOKEN = 'ABCDE-FGHIJ';

beforeAll(async () => {
  server = await startServer({
    env: { OMNI_LAN: '1', OMNI_LAN_TOKEN: TOKEN, OMNI_SESSION_TOKEN: '' },
  });
}, 40000);

afterAll(async () => {
  await server.stop();
});

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const request = (
  path: string,
  { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {},
  target: TestServer = server,
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: target.port, method, path, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

const lanHost = (target: TestServer = server) => `192.168.1.50:${target.port}`;
const lanOrigin = (target: TestServer = server) => `http://192.168.1.50:${target.port}`;
const pairHeaders = (target: TestServer = server) => ({
  host: lanHost(target),
  origin: lanOrigin(target),
  'content-type': 'application/json',
});

describe('LAN origin gate and pairing', () => {
  it('lets a paired same-origin LAN page read the disk', async () => {
    const response = await request('/api/drives', {
      headers: { host: lanHost(), origin: lanOrigin(), 'x-omni-token': TOKEN },
    });
    expect(response.status).toBe(200);
  });

  it('refuses the same LAN page when it carries no pairing code', async () => {
    const response = await request('/api/drives', {
      headers: { host: lanHost(), origin: lanOrigin() },
    });
    expect(response.status).toBe(401);
    expect(response.headers['x-omni-lan-auth']).toBe('required');
    expect(JSON.parse(response.body).code).toBe('LAN_AUTH_REQUIRED');
  });

  it('refuses a LAN write without pairing before it reaches the handler', async () => {
    const response = await request('/api/fs/mkdir', {
      method: 'POST',
      headers: pairHeaders(),
      body: JSON.stringify({ path: 'C:\\__lan_auth_must_not_create__' }),
    });
    expect(response.status).toBe(401);
    expect(JSON.parse(response.body).code).toBe('LAN_AUTH_REQUIRED');
  });

  it('refuses a foreign origin even when it knows the pairing code', async () => {
    const response = await request('/api/drives', {
      headers: { host: lanHost(), origin: 'https://evil.example', 'x-omni-token': TOKEN },
    });
    expect(response.status).toBe(403);
  });

  it('refuses another port on the same LAN host even with the code', async () => {
    const response = await request('/api/drives', {
      headers: {
        host: lanHost(),
        origin: `http://192.168.1.50:${server.port + 1}`,
        'x-omni-token': TOKEN,
      },
    });
    expect(response.status).toBe(403);
  });

  it('refuses an origin that names a different host than the request', async () => {
    const response = await request('/api/drives', {
      headers: {
        host: `192.168.1.99:${server.port}`,
        origin: lanOrigin(),
        'x-omni-token': TOKEN,
      },
    });
    expect(response.status).toBe(403);
  });

  it('refuses an opaque origin until it carries the pairing code', async () => {
    // Without OMNI_SESSION_TOKEN the opaque-origin check has no per-launch
    // secret to test, so the LAN pairing guard is what turns it away.
    const headers = { host: lanHost(), origin: 'null' };
    expect((await request('/api/drives', { headers })).status).toBe(401);
    expect((await request('/api/drives', { headers: { ...headers, 'x-omni-token': TOKEN } })).status).toBe(200);
  });

  it('exchanges a same-origin pairing request for a cookie that opens the API', async () => {
    const pair = await request('/api/lan/pair', {
      method: 'POST',
      headers: pairHeaders(),
      body: JSON.stringify({ code: TOKEN }),
    });
    expect(pair.status).toBe(200);
    const setCookie = String(pair.headers['set-cookie'] || '');
    expect(setCookie).toContain(`omni-lan=${TOKEN.replace(/[^a-z0-9]/gi, '').toLowerCase()}`);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=2592000');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = setCookie.split(';')[0];

    const drives = await request('/api/drives', {
      headers: { host: lanHost(), origin: lanOrigin(), cookie },
    });
    expect(drives.status).toBe(200);
  });

  it('refuses a cross-origin pairing request even with the right code', async () => {
    const response = await request('/api/lan/pair', {
      method: 'POST',
      headers: {
        host: lanHost(),
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code: TOKEN }),
    });
    expect(response.status).toBe(403);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('refuses a pairing request with a wrong code', async () => {
    const response = await request('/api/lan/pair', {
      method: 'POST',
      headers: pairHeaders(),
      body: JSON.stringify({ code: 'WRONG-CODE' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('keeps the local loopback caller working without pairing or origin', async () => {
    const response = await request('/api/drives', {
      headers: { host: `127.0.0.1:${server.port}` },
    });
    expect(response.status).toBe(200);
  });

  it('keeps the local Vite dev origin working without pairing', async () => {
    const response = await request('/api/drives', {
      headers: {
        host: `127.0.0.1:${server.port}`,
        origin: 'http://localhost:3000',
      },
    });
    expect(response.status).toBe(200);
  });
});

describe('LAN pairing rate limit', () => {
  let throttled: TestServer;

  beforeAll(async () => {
    throttled = await startServer({
      env: { OMNI_LAN: '1', OMNI_LAN_TOKEN: TOKEN, OMNI_SESSION_TOKEN: '' },
    });
  }, 40000);

  afterAll(async () => {
    await throttled.stop();
  });

  const pairWith = (code: string) =>
    request(
      '/api/lan/pair',
      { method: 'POST', headers: pairHeaders(throttled), body: JSON.stringify({ code }) },
      throttled,
    );

  it('throttles after five wrong codes and blocks even the right one for a minute', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const wrong = await pairWith(`WRONG-${attempt}`);
      expect(wrong.status).toBe(401);
      expect(wrong.headers['set-cookie']).toBeUndefined();
    }

    const blocked = await pairWith(TOKEN);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['set-cookie']).toBeUndefined();

    const stillBlocked = await pairWith(`WRONG-6`);
    expect(stillBlocked.status).toBe(429);
  });
});
