export interface Timer {
  id: string;
  label: string;
  /** Wall-clock end, so a timer is still right after the app was closed or suspended. */
  endsAt: number;
  seconds: number;
  phase?: 'focus' | 'break';
}

const KEY = 'nova.timers.v1';
export const FOCUS_SECONDS = 25 * 60;
export const BREAK_SECONDS = 5 * 60;

export class TimerBox {
  private list: Timer[] = [];
  private handle: ReturnType<typeof setTimeout> | undefined;
  private n = 0;

  constructor(
    private onDone: (t: Timer, lateBySeconds: number) => void,
    private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
    private now: () => number = Date.now,
  ) {
    try {
      const raw = JSON.parse(storage.getItem(KEY) ?? '[]') as Timer[];
      if (Array.isArray(raw)) this.list = raw.filter((t) => typeof t?.endsAt === 'number' && typeof t.seconds === 'number' && typeof t.label === 'string');
    } catch {
      this.list = [];
    }
  }

  start(seconds: number, label = '', phase?: Timer['phase']): Timer {
    const t: Timer = { id: `${this.now()}-${this.n++}`, label, seconds, endsAt: this.now() + seconds * 1000, ...(phase ? { phase } : {}) };
    this.list.push(t);
    this.save();
    return t;
  }

  /** The timer that finishes first. */
  next(): Timer | null {
    return this.list.reduce<Timer | null>((a, b) => (!a || b.endsAt < a.endsAt ? b : a), null);
  }

  all(): readonly Timer[] {
    return this.list;
  }

  remaining(t: Timer): number {
    return Math.max(0, (t.endsAt - this.now()) / 1000);
  }

  clear(): Timer[] {
    const gone = this.list;
    this.list = [];
    this.save();
    return gone;
  }

  /** Fires everything that is due. Safe to call at any time, such as when the app comes back. */
  check(): void {
    const now = this.now();
    const due = this.list.filter((t) => t.endsAt <= now);
    if (due.length) {
      this.list = this.list.filter((t) => t.endsAt > now);
      this.save();
      for (const t of due) this.onDone(t, (now - t.endsAt) / 1000);
    }
    this.schedule();
  }

  private save(): void {
    try {
      this.storage.setItem(KEY, JSON.stringify(this.list));
    } catch {
      // The timer still runs for as long as the app stays open.
    }
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.handle);
    const n = this.next();
    if (n) this.handle = setTimeout(() => this.check(), Math.min(Math.max(0, n.endsAt - this.now()) + 20, 60_000));
  }
}
