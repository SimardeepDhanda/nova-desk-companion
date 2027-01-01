export type FailKind = 'offline' | 'timeout' | 'auth' | 'rate' | 'bad_request' | 'server';

export class ServiceError extends Error {
  constructor(public kind: FailKind, message: string, public status = 0) {
    super(message);
    this.name = 'ServiceError';
  }
}

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/** One request with a time limit and typed failures. Never retries, so a write can't be doubled. */
export async function requestJson<T>(fetcher: Fetcher, url: string, init: RequestInit = {}, timeoutMs = 6000, signal?: AbortSignal): Promise<T> {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  const cancel = () => ctl.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (signal?.aborted) ctl.abort();
    const res = await fetcher(url, { ...init, signal: ctl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!res.ok) {
      if (res.status === 401) throw new ServiceError('auth', 'Sign-in was refused', 401);
      if (res.status === 403) {
        const body = await res.text().catch(() => '');
        const rate = /rateLimitExceeded|userRateLimitExceeded|quota/i.test(body);
        throw new ServiceError(rate ? 'rate' : 'auth', rate ? 'Too many requests' : 'Access was refused', 403);
      }
      if (res.status === 429) throw new ServiceError('rate', 'Too many requests', 429);
      if (res.status >= 500) throw new ServiceError('server', `Service error ${res.status}`, res.status);
      throw new ServiceError('bad_request', `Request refused (${res.status})`, res.status);
    }
    const body = await res.text(); // Finishing and deleting answer with nothing at all.
    return (body ? JSON.parse(body) : null) as T;
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    if (signal?.aborted) throw e;
    if (timedOut) throw new ServiceError('timeout', 'The service took too long');
    throw new ServiceError('offline', 'Could not reach the service');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
