import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore, SecretBox, inQuietHours, DEFAULTS } from '../src/core/settings';
import { TimerBox } from '../src/core/timers';
import { DemoTasks, Todoist, toTask } from '../src/core/todoist';
import { Weather, weatherReply } from '../src/core/weather';
import { speakDuration, clockFormat, speakTime } from '../src/core/time';
import { requestJson } from '../src/core/http';
import { beginUrl, finish, GMAIL_SCOPE, makePass, TokenHolder } from '../src/core/googleAuth';
import { MemoryStore, json } from './helpers';

const forecast = {
  current: { temperature_2m: -3.4, apparent_temperature: -9.8, weather_code: 73, wind_speed_10m: 20 },
  daily: { time: ['2026-12-31', '2027-01-01', '2027-01-02'], weather_code: [73, 3, 0], temperature_2m_max: [-1, 2, 4], temperature_2m_min: [-8, -5, -2], precipitation_probability_max: [80, 20, null] },
};

describe('settings', () => {
  it('keeps defaults for missing or wrongly typed values', () => {
    const s = new MemoryStore();
    s.setItem('nova.settings.v1', JSON.stringify({ name: 'Pip', voiceRate: 'fast', bogus: 1, latitude: 5 }));
    const v = new SettingsStore(s).get();
    expect(v.name).toBe('Pip');
    expect(v.voiceRate).toBe(DEFAULTS.voiceRate);
    expect(v.latitude).toBe(5);
    expect(v).not.toHaveProperty('bogus');
  });
  it('writes a token to disk only when asked', () => {
    const s = new MemoryStore();
    const b = new SecretBox('k', s);
    b.set(' abc ', false);
    expect(b.get()).toBe('abc');
    expect(s.data.size).toBe(0);
    b.set('abc', true);
    expect(s.getItem('k')).toBe('abc');
    b.clear();
    expect(s.data.size).toBe(0);
  });
  it('handles quiet hours across midnight', () => {
    const q = { quietEnabled: true, quietStart: '23:00', quietEnd: '07:00' };
    expect(inQuietHours(q, new Date(2026, 0, 1, 23, 30))).toBe(true);
    expect(inQuietHours(q, new Date(2026, 0, 1, 6, 59))).toBe(true);
    expect(inQuietHours(q, new Date(2026, 0, 1, 12, 0))).toBe(false);
  });
});

describe('time words', () => {
  it('speaks durations', () => {
    expect(speakDuration(1500)).toBe('25 minutes');
    expect(speakDuration(90)).toBe('1 minute and 30 seconds');
    expect(speakDuration(5400)).toBe('1 hour and 30 minutes');
    expect(speakDuration(0)).toBe('0 seconds');
    expect(clockFormat(3661)).toBe('1:01:01');
    expect(clockFormat(59.2)).toBe('1:00');
  });
  it('uses the chosen time zone', () => {
    expect(speakTime(new Date('2026-12-31T20:05:00Z'), 'America/Toronto')).toBe('3:05 PM');
  });
});

describe('timers', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('fires once and survives being closed', () => {
    const store = new MemoryStore();
    const fired: number[] = [];
    const a = new TimerBox(() => fired.push(-1), store);
    a.start(60, 'tea');
    vi.advanceTimersByTime(30_000);
    const b = new TimerBox((_t, late) => fired.push(late), store);
    expect(Math.round(b.remaining(b.next()!))).toBe(30);
    a.clear();
    store.setItem('nova.timers.v1', JSON.stringify([{ id: 'x', label: 'tea', seconds: 60, endsAt: Date.now() - 120_000 }]));
    const c = new TimerBox((_t, late) => fired.push(late), store);
    c.check();
    c.check();
    expect(fired).toEqual([120]);
  });
  it('rings at the right moment', () => {
    const done = vi.fn();
    const b = new TimerBox(done, new MemoryStore());
    b.start(150, '');
    vi.advanceTimersByTime(149_000);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_100);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('http', () => {
  it('sorts failures into kinds and never retries', async () => {
    const f = vi.fn(async () => json({}, 429));
    await expect(requestJson(f, 'https://x.test')).rejects.toMatchObject({ kind: 'rate' });
    expect(f).toHaveBeenCalledTimes(1);
    await expect(requestJson(async () => json({}, 401), 'https://x.test')).rejects.toMatchObject({ kind: 'auth' });
    await expect(requestJson(async () => json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, 403), 'https://x.test')).rejects.toMatchObject({ kind: 'rate' });
    await expect(requestJson(async () => { throw new TypeError('Load failed'); }, 'https://x.test')).rejects.toMatchObject({ kind: 'offline' });
    const hang = (_: string, i?: RequestInit) => new Promise<Response>((_r, no) => i!.signal!.addEventListener('abort', () => no(new DOMException('a', 'AbortError'))));
    await expect(requestJson(hang, 'https://x.test', {}, 10)).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('weather', () => {
  const at = Date.UTC(2026, 11, 31, 17);
  it('caches for fifteen minutes and shares one request', async () => {
    let now = at;
    const f = vi.fn(async (_u: string) => json(forecast));
    const w = new Weather(f, new MemoryStore(), () => now);
    await Promise.all([w.get(43.7, -79.4, 'celsius'), w.get(43.7, -79.4, 'celsius')]);
    now += 14 * 60_000;
    await w.get(43.7, -79.4, 'celsius');
    expect(f).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    await w.get(43.7, -79.4, 'celsius');
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[0]![0]).toContain('https://api.open-meteo.com/v1/forecast?');
  });
  it('answers now, tomorrow and rain', async () => {
    const d = await new Weather(async () => json(forecast), new MemoryStore(), () => at).get(1, 1, 'celsius');
    const q = (when: 'now' | 'today' | 'tomorrow', aspect: 'general' | 'rain' | 'clothes' = 'general') => weatherReply(d, { type: 'get_weather', when, aspect }, 'Toronto, Ontario', true, at, '2026-12-31').say;
    expect(q('now')).toBe("It's -3 degrees in Toronto with snow. It feels like -10.");
    expect(q('tomorrow')).toBe("It'll be cloudy tomorrow, with a high of 2 and a low of -5.");
    expect(q('today', 'rain')).toContain('80 percent chance of snow');
    expect(q('now', 'clothes')).toContain('warm coat');
  });
  it('never passes old data off as current', async () => {
    const d = await new Weather(async () => json(forecast), new MemoryStore(), () => at).get(1, 1, 'celsius');
    const i = { type: 'get_weather', when: 'now', aspect: 'general' } as const;
    expect(weatherReply(d, i, 'Toronto', false, at + 3 * 3_600_000, '2026-12-31').say).toContain('from 3 hours ago');
    expect(weatherReply(d, i, 'Toronto', false, at + 9 * 86_400_000, '2027-01-09').say).toContain('too old to trust');
  });
});

describe('Todoist', () => {
  it('uses the v1 filter endpoint and follows pages', async () => {
    const urls: string[] = [];
    const t = new Todoist(() => 'tok', async (u, i) => {
      urls.push(u);
      expect((i!.headers as Record<string, string>).Authorization).toBe('Bearer tok');
      return urls.length === 1
        ? json({ results: [{ id: '1', content: '**Pay** [rent](https://x.test)', priority: 1, due: { date: '2026-12-31', string: 'today' } }], next_cursor: 'c2' })
        : json({ results: [{ id: '2', content: 'Call', priority: 4, due: { date: '2026-12-31T15:00:00' } }], next_cursor: null });
    });
    const r = await t.list('today');
    expect(urls[0]).toBe('https://api.todoist.com/api/v1/tasks/filter?query=today&limit=200');
    expect(urls[1]).toContain('cursor=c2');
    expect(r.map((x) => x.content)).toEqual(['Call', 'Pay rent']);
    expect(r[0]!.time).toBe('3:00 PM');
  });
  it('adds with one Quick Add call and needs a confirmed id', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ id: '9', content: 'Call the recruiter', due: { date: '2027-01-01', string: 'tomorrow' } }));
    expect(await new Todoist(() => 'tok', f).add('Call the recruiter tomorrow')).toMatchObject({ id: '9', day: '2027-01-01' });
    expect(f.mock.calls[0]![0]).toBe('https://api.todoist.com/api/v1/tasks/quick');
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ text: 'Call the recruiter tomorrow' });
    await expect(new Todoist(() => 'tok', async () => json({})).add('x')).rejects.toMatchObject({ kind: 'server' });
    const g = vi.fn(async () => json({}, 500));
    await expect(new Todoist(() => 'tok', g).add('x')).rejects.toMatchObject({ kind: 'server' });
    expect(g).toHaveBeenCalledTimes(1);
  });
  it('does not call out without a token', async () => {
    const f = vi.fn();
    await expect(new Todoist(() => '', f).list('today')).rejects.toMatchObject({ kind: 'auth' });
    expect(f).not.toHaveBeenCalled();
  });
  it('labels samples as samples', async () => {
    expect(new DemoTasks().demo).toBe(true);
    expect((await new DemoTasks().list('overdue')).length).toBe(1);
  });
  it('accepts a task with no date', () => expect(toTask({ id: '1', content: 'a', due: null })).toMatchObject({ day: null, time: null }));
});

describe('Google sign-in', () => {
  const frag = (state: string, scope = GMAIL_SCOPE) => `#access_token=ya29.x&token_type=Bearer&expires_in=3599&state=${state}&scope=${encodeURIComponent(scope)}`;
  const setup = () => {
    const store = new MemoryStore();
    const url = new URL(beginUrl('id.apps.googleusercontent.com', 'https://me.github.io/nova/', store));
    return { store, url, state: url.searchParams.get('state')! };
  };
  it('asks for read-only access and nothing else', () => {
    const { url } = setup();
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect(url.searchParams.get('redirect_uri')).toBe('https://me.github.io/nova/auth.html');
    expect(url.toString()).not.toMatch(/secret|gmail\.(?:modify|send|compose)|mail\.google\.com/);
  });
  it('accepts only its own sign-in, once', () => {
    const { store, state } = setup();
    expect(finish(frag('wrong'), store)).toEqual({ ok: false, reason: 'state' });
    expect(finish(frag(state), store)).toMatchObject({ ok: true, token: { value: 'ya29.x' } });
    expect(finish(frag(state), store)).toEqual({ ok: false, reason: 'state' });
  });
  it('accepts a copied pass, but not a stale one', () => {
    const a = setup();
    expect(finish(makePass(frag(a.state)), a.store).ok).toBe(true);
    const b = setup();
    expect(finish(makePass(frag(b.state), Date.now() - 2 * 3_600_000), b.store)).toEqual({ ok: false, reason: 'expired' });
    expect(finish('hello', b.store)).toEqual({ ok: false, reason: 'format' });
  });
  it('refuses when the Gmail box was left unticked', () => {
    const { store, state } = setup();
    expect(finish(frag(state, 'openid'), store)).toEqual({ ok: false, reason: 'scope' });
  });
  it('stops using a token when it runs out', () => {
    const h = new TokenHolder();
    h.set({ value: 'x', expiresAt: Date.now() + 1000 });
    expect(h.get()).toBe('x');
    h.set({ value: 'x', expiresAt: Date.now() - 1 });
    expect(h.get()).toBeNull();
    expect(h.expired()).toBe(true);
  });
});
