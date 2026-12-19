/**
 * fetchWithRetry — wraps fetch with a timeout and exponential-backoff retries.
 * Used for all real network calls (local drive API) so transient failures
 * don't silently leave the UI without data.
 */

/**
 * The embedded server requires a per-launch session token on every mutating
 * request and on the GETs that describe the disk. The Electron main process
 * generates it and preload.cjs exposes it on the bridge, so attaching it here
 * covers every renderer call: no caller has to remember to send it and none can
 * forget. Outside Electron the bridge is absent (dev web / tests) and the server
 * runs without a token, so no header is added.
 */
export function sessionTokenHeader(): Record<string, string> {
  const bridge = typeof window !== 'undefined' ? window.electronAPI : undefined;
  const token = bridge?.apiToken;
  return token ? { 'x-omni-token': String(token) } : {};
}

let lanReloadRequested = false;

export async function fetchWithRetry(
  url: string,
  options?: RequestInit & { timeoutMs?: number; retries?: number },
): Promise<Response> {
  // `signal` is the caller's, not the timeout's: a component that unmounts must
  // be able to abandon a retrying poll, and that abandonment must be final
  // rather than a third attempt fired at a signal nobody is listening to.
  const { timeoutMs = 10000, retries = 2, signal, ...fetchOptions } = options || {};
  let lastError: Error | null = null;

  const headers = {
    ...sessionTokenHeader(),
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    // The caller may have cancelled while the previous attempt was backing off.
    if (signal?.aborted) throw lastError || abortError();

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    // Zero means "no total timeout": used by a request whose duration is the
    // work itself, such as a server writing a multi-gigabyte file to disk.
    const timeoutId = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        headers,
        signal: controller.signal,
      });
      if (response.ok) return response;
      // LAN pairing expired or was never done: reload so the server can show
      // its pairing form. One reload per page load; the form itself makes no
      // API calls, so a wrong code cannot loop here.
      if (
        response.status === 401 &&
        response.headers.get('x-omni-lan-auth') === 'required' &&
        typeof window !== 'undefined' &&
        !lanReloadRequested
      ) {
        lanReloadRequested = true;
        try {
          window.location.reload();
        } catch {
          // A test environment without navigation: just surface the 401.
        }
      }
      // Retry on server errors (5xx)
      if (response.status >= 500 && attempt < retries) {
        lastError = new Error(`HTTP ${response.status}`);
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
      return response;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      lastError = error;
      // Cancelled by the caller: report it now instead of retrying work that
      // was abandoned, and let the caller decide that it is not a failure.
      if (signal?.aborted) throw error;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  throw lastError || new Error('Fetch failed');
}

/** The error a cancelled read rejects with, so callers can tell it apart. */
function abortError(): Error {
  const error = new Error('The request was cancelled');
  error.name = 'AbortError';
  return error;
}
