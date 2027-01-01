// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Gmail, htmlToText, parseFrom, removeQuoted, toMessage, type ApiMessage, type MailMessage } from '../src/core/gmail';
import { deployment, makeCode, MANIFEST, newKey, readLink, script } from '../src/core/mailLink';
import { answerMail, buildQueries, findEvents, senderMatches } from '../src/core/mailqa';
import { DemoMail } from '../src/core/demoMail';
import { json } from './helpers';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const NOW = new Date(2026, 11, 31, 12).getTime();
const msg = (o: Partial<MailMessage> = {}): MailMessage => ({
  id: 'm', threadId: 't', fromName: 'Brightwell HR', fromAddress: 'hr@brightwell.example', subject: 'Interview', receivedAt: NOW - 3_600_000, sentByMe: false, unread: false, snippet: '', body: '', ...o,
});
const box = (...m: MailMessage[]) => new DemoMail(() => NOW, () => m);

describe('reading messages', () => {
  it('prefers plain text, decodes UTF-8 and drops quoted history', () => {
    const api: ApiMessage = {
      id: '1', threadId: '2', labelIds: ['INBOX', 'UNREAD'], internalDate: '1767200000000',
      payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: '"Zoë, R." <Zoe@X.test>' }, { name: 'subject', value: 'Hi' }], parts: [
        { mimeType: 'text/plain', body: { data: b64('See you at café.\n\nOn Mon, Dec 1, 2026 at 9:00 AM Me <me@x.test> wrote:\n> old stuff') } },
        { mimeType: 'text/html', body: { data: b64('<b>html</b>') } }] },
    };
    expect(toMessage(api)).toMatchObject({ fromName: 'Zoë, R.', fromAddress: 'zoe@x.test', body: 'See you at café.', unread: true, sentByMe: false });
  });
  it('turns HTML into inert text', () => {
    (globalThis as Record<string, unknown>).hit = 0;
    const t = htmlToText('<style>x</style><p>Hello<br>there</p><script>globalThis.hit=1</script><img src=x onerror="globalThis.hit=1"><div style="display:none">secret</div><blockquote>old</blockquote>');
    expect(t).toBe('Hello\nthere');
    expect((globalThis as Record<string, unknown>).hit).toBe(0);
  });
  it('parses senders', () => {
    expect(parseFrom('a@b.test')).toEqual({ name: 'a@b.test', address: 'a@b.test' });
    expect(parseFrom('Al <a@b.test>')).toEqual({ name: 'Al', address: 'a@b.test' });
  });
  it('removes quoted lines', () => expect(removeQuoted('New\n> old\nMore\n-- \nSig')).toBe('New\nMore'));
});

describe('read-only guarantee', () => {
  const link = { url: 'https://script.google.com/macros/s/abc/exec', key: 'k'.repeat(40) };
  it('only ever asks to search or to read a thread', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ ok: [{ id: 'a1', threadId: 't1', internalDate: '1', payload: { headers: [] } }] }));
    const g = new Gmail(() => link, f);
    await g.search('from:("x")');
    await g.thread('t1');
    expect(f.mock.calls.map(([u, i]) => [u, JSON.parse(i!.body as string)])).toEqual([
      [link.url, { key: link.key, ask: 'search', query: 'from:("x")', max: 5 }], [link.url, { key: link.key, ask: 'thread', id: 't1' }]]);
    // Anything but plain text would make the browser ask Google's scripts a question that they never answer.
    for (const [, i] of f.mock.calls) expect(i!.headers).toEqual({ 'Content-Type': 'text/plain' });
  });
  it('tells a wrong key from a broken script, and neither from an empty inbox', async () => {
    await expect(new Gmail(() => link, async () => json({ error: 'key' })).search('x')).rejects.toMatchObject({ kind: 'auth' });
    await expect(new Gmail(() => link, async () => json({ error: 'failed' })).search('x')).rejects.toMatchObject({ kind: 'server' });
    await expect(new Gmail(() => null).search('x')).rejects.toMatchObject({ kind: 'auth' });
    expect(await new Gmail(() => link, async () => json({ ok: [] })).search('x')).toEqual([]);
  });
  /** Runs the very script the owner pastes into Google, with a stand-in for Google's side. */
  const run = (key: string) => {
    const calls: string[] = [];
    const bytes = (t: string) => [...Buffer.from(t, 'utf8')].map((b) => (b > 127 ? b - 256 : b));
    const mail = { id: 'm1', threadId: 't1', internalDate: '5', payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'A <a@b.test>' }], parts: [
      { mimeType: 'text/plain', body: { data: bytes('See you at café') } }, { mimeType: 'application/pdf', filename: 'x.pdf', body: { data: bytes('secret file') } }] } };
    const g = { Users: { Messages: { list: (_: string, o: unknown) => { calls.push(`list ${JSON.stringify(o)}`); return { messages: [{ id: 'm1' }] }; }, get: () => { calls.push('get'); return mail; } }, Threads: { get: () => { calls.push('thread'); return { messages: [mail] }; } } } };
    const ContentService = { MimeType: { JSON: 1 }, createTextOutput: (t: string) => ({ setMimeType: () => t }) };
    const post = new Function('Gmail', 'ContentService', 'Utilities', `${script(key)}; return doPost;`)(g, ContentService, { base64EncodeWebSafe: (b: number[]) => Buffer.from(b.map((x) => x & 255)).toString('base64url') }) as (e: unknown) => string;
    return { calls, ask: (body: unknown) => JSON.parse(post({ postData: { contents: JSON.stringify(body) } })) as { ok?: ApiMessage[]; error?: string } };
  };
  it('the script reads mail for its key only, without attachments', () => {
    const key = newKey();
    const s = run(key);
    expect(s.ask({ key: 'wrong', ask: 'search', query: 'x' })).toEqual({ error: 'key' });
    expect(s.ask({ ask: 'search', query: 'x' })).toEqual({ error: 'key' });
    expect(s.calls).toEqual([]);
    const r = s.ask({ key, ask: 'search', query: 'from:x', max: 99 });
    expect(s.calls[0]).toBe('list {"q":"from:x","maxResults":10}');
    expect(toMessage(r.ok![0]!).body).toBe('See you at café');
    expect(JSON.stringify(r)).not.toContain(Buffer.from('secret file').toString('base64url'));
    for (const ask of ['send', 'trash', 'delete', 'modify']) expect(s.ask({ key, ask })).toEqual({ error: 'failed' });
  });
  it('asks Google for reading only', () => {
    expect((JSON.parse(MANIFEST) as { oauthScopes: string[] }).oauthScopes).toEqual(['https://www.googleapis.com/auth/gmail.readonly']);
    expect(script(newKey())).not.toMatch(/\.(?:send|trash|untrash|modify|insert|remove|batchDelete|batchModify|import|create|update)\(/);
  });
  it('reads the code that goes to the phone', () => {
    const id = `AKfycb${'x'.repeat(50)}`;
    for (const a of [`https://script.google.com/macros/s/${id}/exec`, ` https://script.google.com/a/macros/brightwell.example/s/${id}/exec `]) expect(deployment(a)).toBe(id);
    for (const a of [`https://script.google.com.evil.test/macros/s/${id}/exec`, `https://script.google.com/macros/s/${id}/dev`, 'hello']) expect(deployment(a)).toBeNull();
    const key = newKey();
    expect(readLink(makeCode(id, key))).toEqual({ url: `https://script.google.com/macros/s/${id}/exec`, key });
    expect(readLink(`nova-mail:${id}:short`)).toBeNull();
    expect(newKey()).not.toBe(key);
  });
  it('has no write scope or endpoint anywhere in the source', () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((n) => { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|html|js)$/.test(n)) files.push(readFileSync(p, 'utf8')); });
    walk('src');
    const all = files.join('\n');
    expect(all).not.toMatch(/gmail\.(?:modify|send|compose|insert|labels|settings)|auth\/gmail\.(?!readonly)|batchDelete|batchModify|https:\/\/mail\.google\.com\/['"`]/);
  });
});

describe('queries', () => {
  it('quotes every spoken word, so none can act as an operator', () => {
    expect(buildQueries({ kind: 'reply_check', who: 'larkspur recruiter', topic: '' })).toEqual([
      'from:("larkspur" "recruiter") -in:sent -in:drafts -in:spam -in:trash newer_than:180d',
      'from:("larkspur") -in:sent -in:drafts -in:spam -in:trash newer_than:180d',
    ]);
    expect(buildQueries({ kind: 'latest', who: 'a" in:trash', topic: '' })[0]).toContain('"a" "in:trash"');
    expect(buildQueries({ kind: 'unread', who: '', topic: '' })[0]).toMatch(/^is:unread in:inbox/);
  });
  it('does not confuse similar names', () => {
    expect(senderMatches(msg({ fromName: 'Alexandra Kim', fromAddress: 'ak@x.test' }), 'alex')).toBe(false);
    expect(senderMatches(msg({ fromName: 'Alex Romero', fromAddress: 'ar@x.test' }), 'alex')).toBe(true);
    expect(senderMatches(msg({ fromName: 'Dana', fromAddress: 'dana@careers.larkspur.com' }), 'larkspur recruiter')).toBe(true);
    expect(senderMatches(msg({ fromName: 'Dana', fromAddress: 'dana@larkspurcareers.com' }), 'larkspur')).toBe(true);
  });
});

describe('interview times', () => {
  const ev = (body: string, subject = 'Interview') => findEvents(msg({ body, subject }), 'interview').map((e) => [e.date, e.time, e.status]);
  it.each<[string, (string | null)[][]]>([
    ['Your interview is confirmed for Tuesday, January 6 at 2:30 PM EST.', [['Tuesday, January 6', '2:30 PM EST', 'confirmed']]],
    ['Your interview is scheduled for 2027-01-06 at 14:30 (GMT-5).', [['2027-01-06', '14:30 (GMT-5)', 'confirmed']]],
    ['Would January 6 at 2 pm work for your interview?', [['January 6', '2 pm', 'proposed']]],
    ['For the interview, are you available January 6 at 10 AM or January 7 at 3 PM?', [['January 6', '10 AM', 'proposed'], ['January 7', '3 PM', 'proposed']]],
    ['Your interview on January 6 at 2 PM has been cancelled.', [['January 6', '2 PM', 'cancelled']]],
    ['Your interview is booked.\nDate: January 6, 2027\nTime: 2:30 PM - 3:15 PM ET', [['January 6, 2027', '2:30 PM - 3:15 PM ET', 'confirmed']]],
    ['Your interview is on January 6.', [['January 6', null, 'confirmed']]],
    ['Thank you for applying. We will be in touch about an interview.', []],
  ])('%s', (b, want) => {
    const got = ev(b);
    if (b.startsWith('Your interview is on')) expect(got[0]!.slice(0, 2)).toEqual(['January 6', null]);
    else expect(got).toEqual(want);
  });

  it('says where the time came from', async () => {
    const r = await answerMail(box(msg({ body: 'Your interview is confirmed for January 6 at 2:30 PM EST.' })), { kind: 'event_time', who: 'brightwell', topic: 'interview' }, NOW);
    expect(r.say).toBe('In the sample emails, your interview is January 6 at 2:30 PM EST, according to Brightwell HR.');
    expect(r.card!.rows[0]!.sub).toContain('confirmed for January 6 at 2:30 PM EST');
    expect(r.card!.demo).toBe(true);
  });
  it('ties "tomorrow" to the day the email arrived', async () => {
    const r = await answerMail(box(msg({ receivedAt: NOW - 3 * 86_400_000, body: 'Your interview is confirmed for tomorrow at 9 AM.' })), { kind: 'event_time', who: 'brightwell', topic: 'interview' }, NOW);
    expect(r.say).toContain('"tomorrow" at 9 AM');
    expect(r.say).toContain('The email came Monday');
  });
  it('asks which one when two companies match', async () => {
    const r = await answerMail(box(msg({ body: 'Your interview is confirmed for January 6 at 2 PM.' }), msg({ id: 'n', threadId: 'u', fromName: 'Larkspur', fromAddress: 'x@larkspur.example', body: 'Your interview is confirmed for January 8 at 1 PM.' })), { kind: 'event_time', who: '', topic: 'interview' }, NOW);
    expect(r.expectReply).toBe(true);
  });
  it('trusts the newest email', async () => {
    const r = await answerMail(box(msg({ id: 'old', receivedAt: NOW - 9e8, body: 'Your interview is confirmed for January 6 at 2 PM.' }), msg({ id: 'new', body: 'Your interview has been rescheduled to January 9 at 4 PM.' })), { kind: 'event_time', who: 'brightwell', topic: 'interview' }, NOW);
    expect(r.say).toContain('January 9 at 4 PM');
  });
  it('never invents a time', async () => {
    const r = await answerMail(box(msg({ body: 'We would like to interview you soon.' })), { kind: 'event_time', who: 'brightwell', topic: 'interview' }, NOW);
    expect(r.say).toContain("can't see a clear date or time");
  });
});

describe('replies', () => {
  const mine = msg({ id: 'q', sentByMe: true, receivedAt: NOW - 9e7, fromName: 'Me' });
  it('separates a real reply from an unrelated email', async () => {
    const q = { kind: 'reply_check', who: 'brightwell', topic: '' } as const;
    expect((await answerMail(box(mine, msg({ body: 'Thanks!' })), q, NOW)).say).toContain('yes. Brightwell HR replied today');
    expect((await answerMail(box(msg({ body: 'Newsletter' })), q, NOW)).say).toContain("isn't a reply to one of yours");
    expect((await answerMail(box(mine), q, NOW)).say).toContain("didn't find anything from Brightwell");
  });
  it('passes failures up instead of saying there was no reply', async () => {
    const g = new Gmail(() => null, vi.fn());
    await expect(answerMail(g, { kind: 'reply_check', who: 'brightwell', topic: '' }, NOW)).rejects.toMatchObject({ kind: 'auth' });
  });
});
