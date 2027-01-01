/**
 * Lasting, read-only Gmail without a server of ours.
 *
 * Google gives a browser app one hour at a time. A script that lives in the owner's own Google account has no such
 * limit, so the owner makes a small one, once. It may only read (the manifest asks Google for nothing else), and it only
 * answers someone who knows its long random key. The address and the key together are the "link" kept on the phone.
 */
export interface MailLink { url: string; key: string }

const PREFIX = 'nova-mail:';

export function newKey(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(30)))).replace(/[+/=]/g, (c) => (c === '+' ? '-' : c === '/' ? '_' : ''));
}

/** The part of a web app address that matters. Work and school accounts have a longer address. */
export function deployment(address: string): string | null {
  return /^https:\/\/script\.google\.com\/(?:a\/(?:macros\/)?[\w.-]+\/|macros\/)(?:macros\/)?s\/([\w-]{20,120})\/exec\/?(?:\?.*)?$/.exec(address.trim())?.[1] ?? null;
}

export function makeCode(id: string, key: string): string {
  return `${PREFIX}${id}:${key}`;
}

export function readLink(code: string): MailLink | null {
  const m = /^nova-mail:([\w-]{20,120}):([\w-]{30,80})$/.exec(code.trim());
  return m ? { url: `https://script.google.com/macros/s/${m[1]}/exec`, key: m[2]! } : null;
}

/** appsscript.json. `gmail.readonly` is the only permission, so Google itself refuses anything else. */
export const MANIFEST = `${JSON.stringify({
  timeZone: 'Etc/UTC',
  dependencies: { enabledAdvancedServices: [{ userSymbol: 'Gmail', serviceId: 'gmail', version: 'v1' }] },
  oauthScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
  webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' },
  exceptionLogging: 'NONE',
  runtimeVersion: 'V8',
}, null, 2)}\n`;

/** Code.gs */
export const script = (key: string) => `// Lets Nova read your Gmail. It cannot send, delete or change anything.
// Keep this key private. To cut Nova off: Deploy > Manage deployments > Archive.
const KEY = '${key}';

function doPost(e) {
  let out;
  try {
    const q = JSON.parse(e.postData.contents);
    out = q.key === KEY ? { ok: answer(q) } : { error: 'key' };
  } catch (x) {
    out = { error: 'failed' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function answer(q) {
  if (q.ask === 'hello') return Gmail.Users.Messages.list('me', { maxResults: 1 }) ? 'hello' : '';
  if (q.ask === 'search') {
    const found = Gmail.Users.Messages.list('me', { q: String(q.query).slice(0, 500), maxResults: Math.min(10, Number(q.max) || 5) });
    return (found.messages || []).map((m) => tidy(Gmail.Users.Messages.get('me', m.id, { format: 'full' })));
  }
  if (q.ask === 'thread') return (Gmail.Users.Threads.get('me', String(q.id), { format: 'full' }).messages || []).slice(-10).map(tidy);
  throw new Error('Not something Nova asks');
}

function tidy(m) {
  const copy = JSON.parse(JSON.stringify(m));
  const walk = (p) => {
    if (!p) return;
    if (p.body && p.body.data) {
      if (p.filename || !/^text\\//.test(p.mimeType || '')) delete p.body.data;
      else if (typeof p.body.data !== 'string') p.body.data = Utilities.base64EncodeWebSafe(p.body.data);
    }
    (p.parts || []).forEach(walk);
  };
  walk(copy.payload);
  return copy;
}
`;
