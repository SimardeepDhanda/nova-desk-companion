import { requestJson, ServiceError, type Fetcher } from './http';
import { isoDay } from './time';
import type { TaskRange } from './types';

export interface Task {
  id: string;
  content: string;
  priority: number;
  /** YYYY-MM-DD, or null when it has no date. */
  day: string | null;
  /** Local time such as "3:00 PM", when the task has one. */
  time: string | null;
  dueText: string | null;
}

export interface TaskService {
  readonly demo: boolean;
  list(range: TaskRange, signal?: AbortSignal): Promise<Task[]>;
  add(text: string, signal?: AbortSignal): Promise<Task>;
}

const BASE = 'https://api.todoist.com/api/v1';

/** Todoist's own filter language. https://developer.todoist.com/api/v1/ */
export const FILTERS: Record<TaskRange, string> = {
  today: 'today',
  overdue: 'overdue',
  tomorrow: 'tomorrow',
  upcoming: '7 days & !overdue',
};

interface ApiTask {
  id: string;
  content: string;
  priority?: number;
  due?: { date: string; datetime?: string | null; string?: string; timezone?: string | null } | null;
}

export function toTask(t: ApiTask): Task {
  const raw = t.due?.datetime ?? t.due?.date ?? null;
  let day: string | null = null;
  let time: string | null = null;
  if (raw) {
    day = raw.slice(0, 10);
    if (raw.length > 10) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) {
        day = isoDay(d);
        time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
      }
    }
  }
  return { id: String(t.id), content: plain(t.content), priority: t.priority ?? 1, day, time, dueText: t.due?.string ?? null };
}

/** Todoist content is Markdown. Links and emphasis would be read out loud otherwise. */
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, '$1').trim();

export class Todoist implements TaskService {
  readonly demo = false;
  constructor(private token: () => string, private fetcher: Fetcher = (u, i) => fetch(u, i)) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const t = this.token();
    if (!t) throw new ServiceError('auth', 'Todoist is not connected');
    return { Authorization: `Bearer ${t}`, ...extra };
  }

  async list(range: TaskRange, signal?: AbortSignal): Promise<Task[]> {
    const out: Task[] = [];
    let cursor: string | null = null;
    // Four pages is 800 tasks, far more than a day should hold.
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ query: FILTERS[range], limit: '200' });
      if (cursor) q.set('cursor', cursor);
      const r: { results: ApiTask[]; next_cursor: string | null } = await requestJson(this.fetcher, `${BASE}/tasks/filter?${q}`, { headers: this.headers() }, 6000, signal);
      out.push(...r.results.map(toTask));
      cursor = r.next_cursor;
      if (!cursor) break;
    }
    return out.sort((a, b) => (a.day ?? '9').localeCompare(b.day ?? '9') || b.priority - a.priority);
  }

  /** Uses Quick Add, so dates such as "tomorrow at 3" are understood by Todoist itself. Sent once, never retried. */
  async add(text: string, signal?: AbortSignal): Promise<Task> {
    const t = text.trim().slice(0, 500);
    if (!t) throw new ServiceError('bad_request', 'Empty task');
    const r = await requestJson<ApiTask>(this.fetcher, `${BASE}/tasks/quick`, {
      method: 'POST', headers: this.headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ text: t }),
    }, 8000, signal);
    if (!r?.id) throw new ServiceError('server', 'Todoist did not confirm the task');
    return toTask(r);
  }
}

/** Sample tasks. Always labelled as sample data wherever they appear. */
export class DemoTasks implements TaskService {
  readonly demo = true;
  private tasks: Task[];
  constructor(private now: () => Date = () => new Date()) {
    const day = (n: number) => isoDay(new Date(this.now().getTime() + n * 86_400_000));
    const mk = (id: string, content: string, d: string, priority = 1, time: string | null = null): Task => ({ id, content, priority, day: d, time, dueText: null });
    this.tasks = [
      mk('d1', 'Renew library book', day(-2)),
      mk('d2', 'Send portfolio link to Priya', day(0), 4, '2:00 PM'),
      mk('d3', 'Water the plants', day(0)),
      mk('d4', 'Read chapter five', day(0)),
      mk('d5', 'Prep questions for Brightwell interview', day(1), 3),
      mk('d6', 'Call grandma', day(3)),
    ];
  }
  async list(range: TaskRange): Promise<Task[]> {
    const t = isoDay(this.now());
    const tm = isoDay(new Date(this.now().getTime() + 86_400_000));
    return this.tasks.filter((x) => x.day !== null && (range === 'today' ? x.day === t : range === 'overdue' ? x.day < t : range === 'tomorrow' ? x.day === tm : x.day >= t));
  }
  async add(text: string): Promise<Task> {
    const n = /\btomorrow\b/i.test(text) ? 1 : 0;
    const t: Task = { id: `d${this.tasks.length + 1}`, content: text.replace(/\s*\b(?:today|tomorrow)\b/i, ''), priority: 1, day: isoDay(new Date(this.now().getTime() + n * 86_400_000)), time: null, dueText: n ? 'tomorrow' : 'today' };
    this.tasks.push(t);
    return t;
  }
}
