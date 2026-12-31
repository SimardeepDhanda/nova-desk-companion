import { gmailLink, type MailMessage, type MailService } from './gmail';
import type { Card, MailKind, Reply } from './types';
import { capitalize } from './text';

/**
 * Answers questions about email by searching and quoting, never by asking the language model.
 * A small model can invent a plausible interview time; this can't. It also means that nothing
 * written inside an email can steer Nova: the text is only ever matched and displayed.
 */
export interface MailQuestion {
  kind: MailKind;
  who: string;
  topic: string;
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DAYS = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const DATE_RE = new RegExp(
  `(?:\\b(?:${DAYS}),?\\s+)?(?:\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTHS})\\b\\.?(?:,?\\s+\\d{4})?|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b)|\\b(?:(?:this|next)\\s+)?(?:${DAYS})\\b|\\b(?:tomorrow|today)\\b`,
  'gi',
);
const ZONE = '(?:\\s*\\(?\\s*(?:[ECMPA][SD]?T|GMT(?:[+-]\\d{1,2})?|UTC(?:[+-]\\d{1,2})?|(?:eastern|central|mountain|pacific|atlantic)(?:\\s+(?:standard|daylight))?(?:\\s+time)?|toronto time)\\b\\)?)?';
const CLOCK = '(?:\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\b\\.?|\\b(?:[01]?\\d|2[0-3]):[0-5]\\d\\b|\\bnoon\\b)';
const TIME_RE = new RegExp(`${CLOCK}(?:\\s*(?:-|\\u2013|\\u2014|to|until)\\s*${CLOCK})?${ZONE}`, 'gi');

const CONFIRMED = /\b(?:confirm(?:ed|ing|s)?|(?:is|has been|are) (?:scheduled|booked|set)|you(?:'re| are) (?:booked|scheduled|all set)|looking forward to (?:speaking|meeting|seeing)|see you (?:on|at)|rescheduled (?:to|for)|calendar invit)/i;
const PROPOSED = /\b(?:would|does|do) .{0,60}\bwork\b|\b(?:are you (?:available|free)|available (?:at|on)|availability|let (?:me|us) know (?:if|which|what)|which (?:time|slot|of)|propos|options?:|either|could you do|how about|prefer)\b/i;
const CANCELLED = /\b(?:cancel(?:l?ed|ling)?|no longer|postponed|unable to (?:make|proceed))\b/i;

export interface EventFind {
  date: string | null;
  time: string | null;
  status: 'confirmed' | 'proposed' | 'unclear' | 'cancelled';
  quote: string;
  message: MailMessage;
}

function sentences(body: string): string[] {
  return body.split(/\n+|(?<=[.!?])\s+(?=[A-Z"])/).map((s) => s.trim()).filter(Boolean);
}

const uniq = (a: string[]) => a.filter((x, i) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
const matches = (re: RegExp, s: string) => uniq([...s.matchAll(re)].map((m) => m[0].replace(/\s+/g, ' ').replace(/[,.\s]+$/, (e) => (/[ap]\.m\.$/i.test(m[0]) ? '.' : e.replace(/[,.\s]+/, ''))).trim()));

/** Pulls out the date and time an email gives for an event, with the words around it. */
export function findEvents(m: MailMessage, topic: string): EventFind[] {
  const ss = [m.subject, ...sentences(m.body)];
  const topicRe = new RegExp(`\\b${topic || 'interview|meeting|appointment|call'}`, 'i');
  const about = topicRe.test(m.subject) || topicRe.test(m.body);
  if (!about) return [];
  const timed = ss.map((s, i) => ({ i, s, dates: matches(DATE_RE, s), times: matches(TIME_RE, s) })).filter((x) => x.dates.length || x.times.length);
  // A time on its own ("office hours 9 to 5") needs a date beside it or the topic in the same sentence.
  const joined: { date: string | null; time: string | null; s: string; many: boolean; i: number }[] = [];
  for (const x of timed) {
    if (x.times.length) {
      const near = timed.filter((y) => Math.abs(y.i - x.i) <= 2 && y.dates.length).sort((a, b) => Math.abs(a.i - x.i) - Math.abs(b.i - x.i))[0];
      if (!x.dates.length && !near && !topicRe.test(x.s)) continue;
      const pairs = Math.max(x.times.length, x.dates.length);
      for (let k = 0; k < x.times.length; k++) {
        const date = x.dates.length ? (x.dates[Math.min(k, x.dates.length - 1)] ?? null) : (near?.dates[0] ?? null);
        joined.push({ date, time: x.times[k]!, s: x.dates.length || !near ? x.s : [near.s, x.s].sort((a) => (a === near.s ? near.i - x.i : x.i - near.i)).join(' '), many: pairs > 1, i: x.i });
      }
    }
  }
  if (!joined.length) {
    const d = timed.find((x) => x.dates.length && topicRe.test(x.s) && x.i > 0) ?? timed.find((x) => x.dates.length && topicRe.test(x.s));
    if (d) joined.push({ date: d.dates[0]!, time: null, s: d.s, many: d.dates.length > 1, i: d.i });
  }
  const whole = `${m.subject}\n${m.body}`;
  const seen = new Set<string>();
  const out: EventFind[] = [];
  for (const j of joined) {
    const key = `${j.date?.toLowerCase()}|${j.time?.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const context = [ss[j.i - 1], j.s, ss[j.i + 1]].filter(Boolean).join(' ');
    const status: EventFind['status'] = CANCELLED.test(context) ? 'cancelled'
      : j.many || PROPOSED.test(context) ? 'proposed'
      : CONFIRMED.test(context) || CONFIRMED.test(whole) ? 'confirmed'
      : 'unclear';
    out.push({ date: j.date, time: j.time, status, quote: j.s.slice(0, 220), message: m });
  }
  return out;
}

const GENERIC = new Set(['recruiter', 'professor', 'prof', 'manager', 'boss', 'landlord', 'company', 'team', 'hr', 'teacher', 'doctor', 'interviewer']);

/** Quotes keep each word a plain search term, so nothing said out loud can become a Gmail operator. */
const term = (w: string) => `"${w.replace(/["\\]/g, '')}"`;

export function buildQueries(q: MailQuestion): string[] {
  const words = q.who.split(' ').filter(Boolean);
  const strong = words.filter((w) => !GENERIC.has(w));
  const base = '-in:sent -in:drafts -in:spam -in:trash';
  const recent = 'newer_than:180d';
  if (q.kind === 'event_time') {
    const t = term(q.topic || 'interview');
    const who = (strong.length ? strong : words).map(term).join(' ');
    return uniq([`${who} ${t} ${base} ${recent}`.trim(), `${t} ${base} ${recent}`]).slice(0, who ? 1 : 2);
  }
  const unread = q.kind === 'unread' ? 'is:unread ' : '';
  if (q.kind === 'search') {
    return [`${words.length ? `from:(${words.map(term).join(' ')}) ` : ''}${q.topic.split(' ').filter(Boolean).map(term).join(' ')} ${base} ${recent}`.trim()];
  }
  if (!words.length) return [`${unread}in:inbox ${base}`.trim()];
  const out = [`${unread}from:(${words.map(term).join(' ')}) ${base} ${recent}`];
  if (strong.length && strong.length < words.length) out.push(`${unread}from:(${strong.map(term).join(' ')}) ${base} ${recent}`);
  if (!strong.length) out.push(`${unread}${words.map(term).join(' ')} ${base} ${recent}`);
  return out;
}

export function senderMatches(m: MailMessage, who: string): boolean {
  const words = who.toLowerCase().split(' ').filter((w) => w && !GENERIC.has(w));
  if (!words.length) return true;
  const hay = `${m.fromName} ${m.fromAddress}`.toLowerCase();
  const tokens = hay.split(/[^\p{L}\p{N}]+/u);
  const squashed = hay.replace(/[^\p{L}\p{N}@]+/gu, '');
  return words.every((w) => tokens.includes(w) || (w.length >= 5 && squashed.includes(w)));
}

export function when(ts: number, now: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
  const dayDiff = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dayDiff === 0) return `today at ${time}`;
  if (dayDiff === 1) return `yesterday at ${time}`;
  if (dayDiff < 7) return `${d.toLocaleDateString('en-US', { weekday: 'long' })} at ${time}`;
  return `on ${d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`;
}

const speakName = (m: MailMessage) => m.fromName.replace(/\s*[(|].*$/, '').replace(/@.*/, '').slice(0, 40);
const speakable = (s: string, n = 140) => {
  const t = s.replace(/https?:\/\/\S+/g, 'a link').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40))}...`;
};

function card(title: string, rows: { m: MailMessage; sub: string }[], demo: boolean, now: number): Card {
  return {
    kind: 'mail', title, demo, source: demo ? 'Sample emails, not your inbox' : 'Your Gmail, read-only',
    rows: rows.map(({ m, sub }) => ({
      main: `${m.fromName}: ${m.subject}`, sub: `${capitalize(when(m.receivedAt, now))}. ${sub}`,
      ...(demo ? {} : { href: gmailLink(m.threadId) }),
    })),
  };
}

export async function answerMail(mail: MailService, q: MailQuestion, now = Date.now(), signal?: AbortSignal): Promise<Reply> {
  const who = q.who;
  const whoSay = who ? who.split(' ').map((w) => (GENERIC.has(w) ? w : capitalize(w))).join(' ') : '';
  let found: MailMessage[] = [];
  let loose = false;
  const queries = buildQueries(q);
  for (let i = 0; i < queries.length && !found.length; i++) {
    found = (await mail.search(queries[i]!, 5, signal)).filter((m) => !m.sentByMe);
    if (q.kind !== 'event_time' && q.kind !== 'search' && who) found = found.filter((m) => senderMatches(m, who));
    loose = i > 0 || who.split(' ').some((w) => GENERIC.has(w));
  }
  const demo = mail.demo;
  const pre = demo ? 'In the sample emails, ' : '';
  const lead = (s: string) => (pre ? pre + s : capitalize(s));

  if (!found.length) {
    const what = q.kind === 'event_time' ? `an email about ${/^[aeiou]/i.test(q.topic) ? 'an' : 'a'} ${q.topic || 'interview'}${whoSay ? ` with ${whoSay}` : ''}`
      : q.kind === 'unread' ? `any unread emails${whoSay ? ` from ${whoSay}` : ''}`
      : q.kind === 'search' ? 'a matching email'
      : whoSay ? `anything from ${whoSay}` : 'any emails';
    return { say: lead(`I searched the last six months and didn't find ${what}.`), mood: 'confused' };
  }
  const top = found[0]!;

  if (q.kind === 'event_time') {
    const events = found.flatMap((m) => findEvents(m, q.topic));
    const title = `${capitalize(q.topic || 'event')} details`;
    if (!events.length) {
      return { say: lead(`I found an email from ${speakName(top)} about it, but I can't see a clear date or time. It's on screen.`), mood: 'confused', card: card(title, found.slice(0, 2).map((m) => ({ m, sub: speakable(m.body || m.snippet, 200) })), demo, now) };
    }
    // The newest email wins, because plans change.
    const newest = events.filter((e) => e.message.id === events[0]!.message.id);
    const rows = card(title, newest.slice(0, 3).map((e) => ({ m: e.message, sub: `“${e.quote}”` })), demo, now);
    const senders = uniq(events.map((e) => e.message.fromAddress.split('@')[1] ?? ''));
    if (!who && senders.length > 1) {
      return { say: lead(`I see more than one ${q.topic || 'event'}. Which company do you mean?`), mood: 'confused', expectReply: true, card: card(title, uniq(events.map((e) => e.message.id)).slice(0, 3).map((id) => { const e = events.find((x) => x.message.id === id)!; return { m: e.message, sub: `“${e.quote}”` }; }), demo, now) };
    }
    const e = newest.find((x) => x.status === 'confirmed') ?? newest[0]!;
    const sent = `The email came ${when(e.message.receivedAt, now)}.`;
    const relative = e.date && /^(?:today|tomorrow|(?:this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/i.test(e.date);
    const at = [e.date ? (relative ? `"${e.date}"` : e.date) : null, e.time ? `at ${e.time}` : null].filter(Boolean).join(' ');
    if (e.status === 'cancelled') return { say: lead(`${speakName(e.message)} wrote that something was cancelled or moved. Please check the email on screen.`), mood: 'confused', card: rows };
    if (e.status === 'proposed') {
      return { say: lead(newest.length > 1 ? `${speakName(e.message)} suggested ${newest.length} times, and it doesn't look confirmed. The first is ${at}.` : `${speakName(e.message)} suggested ${at}, but it doesn't look confirmed yet.`), mood: 'speaking', card: rows };
    }
    const tail = relative ? ` ${sent}` : e.status === 'unclear' ? " I'm not certain it's confirmed." : '';
    const missing = !e.time ? " It doesn't give a time." : !e.date ? " It doesn't give a date." : '';
    return { say: lead(`your ${q.topic || 'event'} is ${at}, according to ${speakName(e.message)}.${missing}${tail}`), mood: 'happy', card: rows };
  }

  if (q.kind === 'reply_check') {
    const thread = await mail.thread(top.threadId, signal);
    const mine = thread.some((m) => m.sentByMe && m.receivedAt < top.receivedAt);
    const c = card(`From ${whoSay || speakName(top)}`, found.slice(0, 3).map((m) => ({ m, sub: speakable(m.body || m.snippet, 180) })), demo, now);
    const sure = loose ? ' Check that this is the right person.' : '';
    return mine
      ? { say: lead(`yes. ${speakName(top)} replied ${when(top.receivedAt, now)}.${sure}`), mood: 'happy', card: c }
      : { say: lead(`there's an email from ${speakName(top)}, sent ${when(top.receivedAt, now)}, but it isn't a reply to one of yours.${sure}`), mood: 'speaking', card: c };
  }

  if (q.kind === 'unread') {
    const n = found.length;
    return {
      say: lead(`you have ${n >= 5 ? 'at least five' : n} unread email${n === 1 ? '' : 's'}${whoSay ? ` from ${whoSay}` : ''}. The latest is from ${speakName(top)}, about ${speakable(top.subject, 80)}.`),
      card: card(`Unread${whoSay ? ` from ${whoSay}` : ''}`, found.map((m) => ({ m, sub: speakable(m.snippet, 140) })), demo, now), mood: 'speaking',
    };
  }

  const first = sentences(top.body).filter((s) => s.length > 15 && !/^(?:hi|hello|hey|dear)\b/i.test(s))[0] ?? top.snippet;
  return {
    say: lead(`${speakName(top)} wrote ${when(top.receivedAt, now)}, about ${speakable(top.subject, 80)}. It says: ${speakable(first)}`),
    card: card(q.kind === 'search' ? 'Matching emails' : 'Latest email', (q.kind === 'search' ? found.slice(0, 3) : [top]).map((m) => ({ m, sub: speakable(m.body || m.snippet, 260) })), demo, now), mood: 'speaking',
  };
}
