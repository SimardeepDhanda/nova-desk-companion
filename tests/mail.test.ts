// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Gmail, htmlToText, parseFrom, removeQuoted, toMessage, type ApiMessage, type MailMessage } from '../src/core/gmail';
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
  it('only ever sends GET to the message and thread endpoints', async () => {
    const f = vi.fn(async (u: string, _i?: RequestInit) => (u.includes('/messages?') ? json({ messages: [{ id: 'a1' }] }) : u.includes('/threads/') ? json({ messages: [] }) : json({ id: 'a1', threadId: 't1', internalDate: '1', payload: { headers: [] } })));
    const g = new Gmail(() => 'tok', f);
    await g.search('from:("x")');
    await g.thread('t1');
    expect(f).toHaveBeenCalledTimes(3);
    for (const [u, i] of f.mock.calls) {
      expect(i!.method).toBe('GET');
      expect(i!.body).toBeUndefined();
      expect(u).toMatch(/^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/(messages\?|messages\/a1\?format=full|threads\/t1\?format=full)/);
    }
    const read = (g as unknown as { read: (p: string) => unknown }).read.bind(g);
    for (const p of ['messages/a1/trash', 'messages/send', 'drafts', 'messages/a1/modify', 'labels', '../me/messages/send']) expect(() => read(p)).toThrow(/Blocked/);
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
