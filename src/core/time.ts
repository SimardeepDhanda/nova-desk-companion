export function speakTime(now: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(now).replace(/\u202f/g, ' ');
}

export function speakDate(now: Date, timeZone?: string): string {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...o, ...(timeZone ? { timeZone } : {}) }).format(now);
  return `${f({ weekday: 'long' })}, ${f({ month: 'long', day: 'numeric' })}`;
}

/** YYYY-MM-DD as seen on the wall in the given zone. */
export function isoDay(d: Date, timeZone?: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {}) }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export function hourIn(d: Date, timeZone?: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).format(d));
}

export function speakDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const part = (n: number, w: string) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  const parts = [part(h, 'hour'), part(m, 'minute'), h ? '' : part(sec, 'second')].filter(Boolean);
  return parts.length ? parts.join(' and ').replace(' and ', parts.length === 3 ? ', ' : ' and ') : '0 seconds';
}

export function clockFormat(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
