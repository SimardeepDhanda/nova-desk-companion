import { requestJson, ServiceError, type Fetcher } from './http';

/**
 * Read-only Gmail. This file is the only place in the app that talks to Gmail, `read` is the only
 * function that does so, and `read` can only make GET requests to three endpoints.
 */
const ROOT = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const ALLOWED = /^(?:messages\?[^/]*|messages\/[\w-]+\?format=full|threads\/[\w-]+\?format=full)$/;

export interface MailMessage {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAt: number;
  sentByMe: boolean;
  unread: boolean;
  snippet: string;
  /** Plain text with quoted history removed. Untrusted: shown and searched, never obeyed. */
  body: string;
}

export interface MailService {
  readonly demo: boolean;
  search(query: string, max?: number, signal?: AbortSignal): Promise<MailMessage[]>;
  thread(id: string, signal?: AbortSignal): Promise<MailMessage[]>;
}

interface Part {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number };
  parts?: Part[];
}
export interface ApiMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: Part;
}

export function decodeBase64Url(data: string): string {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Turns HTML into text with an inert document: no scripts run and no images load. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,head,title,template,noscript,blockquote,.gmail_quote').forEach((n) => n.remove());
  doc.querySelectorAll('[hidden],[style*="display:none" i],[style*="display: none" i]').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('p,div,tr,li,h1,h2,h3,h4,table').forEach((n) => n.append('\n'));
  doc.querySelectorAll('td,th').forEach((n) => n.append(' '));
  return tidy(doc.body?.textContent ?? '');
}

// eslint-disable-next-line no-misleading-character-class -- these are single invisible characters
const tidy = (s: string) => s.replace(/\r/g, '').replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f]/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function removeQuoted(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const two = `${l} ${lines[i + 1] ?? ''}`;
    if (/^\s*On .{6,200}wrote:\s*$/.test(l) || (/^\s*On .{6,}/.test(l) && /wrote:\s*$/.test(two))) break;
    if (/^-{2,}\s*(?:Original|Forwarded) message/i.test(l)) break;
    if (/^From: .+/.test(l) && /^(?:Sent|Date|To): /.test(lines[i + 1] ?? '')) break;
    if (/^\s*>/.test(l)) continue;
    if (/^--\s*$/.test(l)) break;
    out.push(l);
  }
  return tidy(out.join('\n'));
}

function findBody(p: Part | undefined, type: string): string | null {
  if (!p) return null;
  if (p.mimeType === type && !p.filename && p.body?.data) return decodeBase64Url(p.body.data);
  for (const c of p.parts ?? []) {
    const r = findBody(c, type);
    if (r) return r;
  }
  return null;
}

export function parseFrom(v: string): { name: string; address: string } {
  const m = /^\s*(?:"?((?:[^"<\\]|\\.)*)"?\s*)?<([^>]+)>\s*$/.exec(v);
  const address = (m ? m[2]! : v).trim().toLowerCase();
  const name = (m?.[1] ?? '').replace(/\\(.)/g, '$1').trim();
  return { name: name || address, address };
}

export function toMessage(m: ApiMessage): MailMessage {
  const h = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? '';
  const from = parseFrom(h('from'));
  const text = findBody(m.payload, 'text/plain');
  const html = text?.trim() ? null : findBody(m.payload, 'text/html');
  const body = removeQuoted(text?.trim() ? tidy(text) : html ? htmlToText(html) : (m.snippet ?? ''));
  const labels = m.labelIds ?? [];
  return {
    id: m.id, threadId: m.threadId, fromName: from.name, fromAddress: from.address, subject: h('subject') || '(no subject)',
    receivedAt: Number(m.internalDate ?? 0), sentByMe: labels.includes('SENT'), unread: labels.includes('UNREAD'),
    snippet: tidy(m.snippet ?? ''), body: body.slice(0, 20_000),
  };
}

export class Gmail implements MailService {
  readonly demo = false;
  constructor(private token: () => string | null, private fetcher: Fetcher = (u, i) => fetch(u, i)) {}

  private read<T>(path: string, signal?: AbortSignal): Promise<T> {
    if (!ALLOWED.test(path)) throw new Error('Blocked: not a read-only Gmail request');
    const t = this.token();
    if (!t) return Promise.reject(new ServiceError('auth', 'Gmail is not connected'));
    return requestJson<T>(this.fetcher, ROOT + path, { method: 'GET', headers: { Authorization: `Bearer ${t}` } }, 7000, signal);
  }

  async search(query: string, max = 5, signal?: AbortSignal): Promise<MailMessage[]> {
    const q = new URLSearchParams({ q: query, maxResults: String(max) });
    const r = await this.read<{ messages?: { id: string }[] }>(`messages?${q}`, signal);
    const full = await Promise.all((r.messages ?? []).slice(0, max).map((m) => this.read<ApiMessage>(`messages/${m.id}?format=full`, signal)));
    return full.map(toMessage).sort((a, b) => b.receivedAt - a.receivedAt);
  }

  async thread(id: string, signal?: AbortSignal): Promise<MailMessage[]> {
    const r = await this.read<{ messages?: ApiMessage[] }>(`threads/${id}?format=full`, signal);
    return (r.messages ?? []).map(toMessage).sort((a, b) => a.receivedAt - b.receivedAt);
  }
}

export function gmailLink(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;
}
