/**
 * Google sign-in without a server.
 *
 * Google's pop-up library is unreliable inside an iPhone Home Screen app, so this uses the
 * documented full-page flow for browser apps. iOS may finish that page in a separate Safari
 * sheet that has its own storage. In that case the sheet shows a one-time pass to copy, and
 * the app accepts it only if it carries the random value the app itself created.
 *
 * Google gives browser apps a token for about an hour and no way to renew it silently.
 */
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const STATE_KEY = 'nova.google.state';
const PASS_PREFIX = 'nova-pass:';

export interface GoogleToken {
  value: string;
  expiresAt: number;
}

export type AuthResult = { ok: true; token: GoogleToken } | { ok: false; reason: 'state' | 'scope' | 'denied' | 'format' | 'expired' };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function redirectUri(base: string): string {
  return new URL('auth.html', base).toString();
}

export function beginUrl(clientId: string, base: string, store: Store): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const state = btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, (c) => (c === '+' ? '-' : c === '/' ? '_' : ''));
  store.setItem(STATE_KEY, state);
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri(base), response_type: 'token', scope: GMAIL_SCOPE, state, include_granted_scopes: 'false',
  })}`;
}

/** Reads what Google put after the #, or a pass copied from the Safari sheet. */
export function finish(input: string, store: Store, now = Date.now()): AuthResult {
  let body = input.trim();
  let issuedAt = now;
  if (body.startsWith(PASS_PREFIX)) {
    const m = /^nova-pass:(\d+):(.+)$/s.exec(body);
    if (!m) return { ok: false, reason: 'format' };
    issuedAt = Number(m[1]);
    body = m[2]!;
  }
  const p = new URLSearchParams(body.replace(/^#/, ''));
  if (p.get('error')) return { ok: false, reason: 'denied' };
  const value = p.get('access_token');
  const state = p.get('state');
  if (!value || !state) return { ok: false, reason: 'format' };
  const expected = store.getItem(STATE_KEY);
  if (!expected || expected !== state) return { ok: false, reason: 'state' };
  if (!(p.get('scope') ?? '').split(' ').includes(GMAIL_SCOPE)) return { ok: false, reason: 'scope' };
  const expiresAt = issuedAt + (Number(p.get('expires_in')) || 3600) * 1000 - 60_000;
  if (issuedAt > now + 60_000 || expiresAt <= now) return { ok: false, reason: 'expired' };
  store.removeItem(STATE_KEY);
  return { ok: true, token: { value, expiresAt } };
}

export function hasPendingState(fragment: string, store: Store): boolean {
  const s = new URLSearchParams(fragment.replace(/^#/, '')).get('state');
  return !!s && store.getItem(STATE_KEY) === s;
}

export function makePass(fragment: string, now = Date.now()): string {
  return `${PASS_PREFIX}${now}:${fragment.replace(/^#/, '')}`;
}

/** Memory only. Closing the app forgets it. */
export class TokenHolder {
  private token: GoogleToken | null = null;
  set(t: GoogleToken | null): void {
    this.token = t;
  }
  get(): string | null {
    if (!this.token) return null;
    if (Date.now() >= this.token.expiresAt) return null;
    return this.token.value;
  }
  minutesLeft(): number {
    return this.token ? Math.max(0, Math.round((this.token.expiresAt - Date.now()) / 60_000)) : 0;
  }
  expired(): boolean {
    return this.token !== null && Date.now() >= this.token.expiresAt;
  }
}
