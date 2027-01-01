import { requestJson, ServiceError, type Fetcher } from './http';
import { clean } from './text';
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
  recurring: boolean;
}

export interface TaskService {
  readonly demo: boolean;
  list(range: TaskRange, signal?: AbortSignal): Promise<Task[]>;
  add(text: string, signal?: AbortSignal): Promise<Task>;
  /** Every open task, to find the one that was named. */
  all(signal?: AbortSignal): Promise<Task[]>;
  finish(id: string, signal?: AbortSignal): Promise<void>;
  reopen(id: string, signal?: AbortSignal): Promise<void>;
  remove(id: string, signal?: AbortSignal): Promise<void>;
  change(id: string, to: { content?: string; due?: string }, signal?: AbortSignal): Promise<Task>;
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
  due?: { date: string; datetime?: string | null; string?: string; timezone?: string | null; is_recurring?: boolean } | null;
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
  return { id: String(t.id), content: plain(t.content), priority: t.priority ?? 1, day, time, dueText: t.due?.string ?? null, recurring: t.due?.is_recurring ?? false };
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
    return this.pages('/filter', { query: FILTERS[range] }, signal);
  }

  async all(signal?: AbortSignal): Promise<Task[]> {
    return this.pages('', {}, signal);
  }

  private async pages(path: string, query: Record<string, string>, signal?: AbortSignal): Promise<Task[]> {
    const out: Task[] = [];
    let cursor: string | null = null;
    // Four pages is 800 tasks, far more than a day should hold.
    for (let page = 0; page < 4; page++) {
      const q = new URLSearchParams({ ...query, limit: '200' });
      if (cursor) q.set('cursor', cursor);
      const r: { results: ApiTask[]; next_cursor: string | null } = await requestJson(this.fetcher, `${BASE}/tasks${path}?${q}`, { headers: this.headers() }, 6000, signal);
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

  /** Changes to one task, each sent once and never retried. */
  private write<T>(method: 'POST' | 'DELETE', id: string, end = '', body?: object, signal?: AbortSignal): Promise<T> {
    if (!/^[\w-]+$/.test(id)) throw new ServiceError('bad_request', 'Not a task');
    return requestJson<T>(this.fetcher, `${BASE}/tasks/${id}${end}`, {
      method, headers: this.headers(body ? { 'Content-Type': 'application/json' } : {}), ...(body ? { body: JSON.stringify(body) } : {}),
    }, 8000, signal);
  }
  async finish(id: string, signal?: AbortSignal): Promise<void> {
    await this.write('POST', id, '/close', undefined, signal);
  }
  async reopen(id: string, signal?: AbortSignal): Promise<void> {
    await this.write('POST', id, '/reopen', undefined, signal);
  }
  async remove(id: string, signal?: AbortSignal): Promise<void> {
    await this.write('DELETE', id, '', undefined, signal);
  }
  async change(id: string, to: { content?: string; due?: string }, signal?: AbortSignal): Promise<Task> {
    const r = await this.write<ApiTask | null>('POST', id, '', { ...(to.content ? { content: to.content.slice(0, 500) } : {}), ...(to.due ? { due_string: to.due.slice(0, 150) } : {}) }, signal);
    if (!r?.id) throw new ServiceError('server', 'Todoist did not confirm the change');
    return toTask(r);
  }
}

const SMALL = new Set(['a', 'an', 'the', 'my', 'to', 'of', 'for', 'and', 'on', 'at', 'in', 'with', 'is', 'that', 'this', 'one', 'task', 'thing', 'todo', 'due']);
const wordsOf = (s: string) => clean(s).split(' ').map((w) => w.replace(/'s$/, '')).filter((w) => w && !SMALL.has(w));

/** One slip for every four letters, because names are often misheard by a letter or two. */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const most = Math.floor(Math.min(a.length, b.length) / 4);
  if (!most || Math.abs(a.length - b.length) > Math.max(1, most)) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]! <= most;
}

/** The tasks that fit what was said, best first. `score` is 1 when every word was there. */
export function findTasks(tasks: Task[], said: string): { task: Task; score: number }[] {
  const q = wordsOf(said);
  if (!q.length) return [];
  return tasks.map((task) => {
    const w = wordsOf(task.content);
    const hit = q.filter((x) => w.some((y) => alike(x, y))).length;
    // Among equal matches, the task with the fewest other words is the closest.
    return { task, score: hit / q.length, rest: w.length - hit };
  }).filter((x) => x.score >= 0.6).sort((a, b) => b.score - a.score || a.rest - b.rest || (a.task.day ?? '9').localeCompare(b.task.day ?? '9'));
}

/** Sample tasks. Always labelled as sample data wherever they appear. */
export class DemoTasks implements TaskService {
  readonly demo = true;
  private tasks: Task[];
  constructor(private now: () => Date = () => new Date()) {
    const day = (n: number) => isoDay(new Date(this.now().getTime() + n * 86_400_000));
    const mk = (id: string, content: string, d: string, priority = 1, time: string | null = null): Task => ({ id, content, priority, day: d, time, dueText: null, recurring: false });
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
    const t: Task = { id: `d${this.tasks.length + 1}`, content: text.replace(/\s*\b(?:today|tomorrow)\b/i, ''), priority: 1, day: isoDay(new Date(this.now().getTime() + n * 86_400_000)), time: null, dueText: n ? 'tomorrow' : 'today', recurring: false };
    this.tasks.push(t);
    return t;
  }
  private gone = new Map<string, Task>();
  async all(): Promise<Task[]> {
    return [...this.tasks];
  }
  async finish(id: string): Promise<void> {
    const t = this.tasks.find((x) => x.id === id);
    if (t) this.gone.set(id, t);
    this.tasks = this.tasks.filter((x) => x.id !== id);
  }
  async reopen(id: string): Promise<void> {
    const t = this.gone.get(id);
    if (t) this.tasks.push(t);
    this.gone.delete(id);
  }
  async remove(id: string): Promise<void> {
    this.tasks = this.tasks.filter((x) => x.id !== id);
  }
  async change(id: string, to: { content?: string; due?: string }): Promise<Task> {
    const t = this.tasks.find((x) => x.id === id)!;
    if (to.content) t.content = to.content;
    if (to.due) t.day = isoDay(new Date(this.now().getTime() + (/tomorrow/i.test(to.due) ? 86_400_000 : 0)));
    return { ...t };
  }
}
