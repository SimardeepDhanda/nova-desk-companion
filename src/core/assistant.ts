import { route } from './intents';
import { answerMail, type MailQuestion } from './mailqa';
import type { MailService } from './gmail';
import { FILLERS, Lines, smallTalk, systemPrompt } from './persona';
import { ServiceError } from './http';
import type { Settings } from './settings';
import { capitalize, clean, joinList, takeOpening, takeSentences } from './text';
import { hourIn, isoDay, speakDate, speakDuration, speakTime } from './time';
import { BREAK_SECONDS, FOCUS_SECONDS, type Timer, type TimerBox } from './timers';
import type { Task, TaskService } from './todoist';
import type { Card, Intent, Mood, Reply, TaskRange } from './types';
import { weatherReply, type Weather } from './weather';

export interface ChatTurn { role: 'system' | 'user' | 'assistant'; content: string }

export interface Brain {
  state(): 'off' | 'missing' | 'loading' | 'ready' | 'error';
  generate(messages: ChatTurn[], onText: (piece: string) => void, signal: AbortSignal): Promise<void>;
  /** Optional: gets ready for a follow-up while nothing else is happening. */
  prepare?(messages: ChatTurn[]): void;
}

export interface Stage {
  /** Speak and caption one sentence, or with `joins` the rest of one that has begun. The first call of a request is what the 3 second goal measures. */
  say(text: string, opts: { first: boolean; filler: boolean; joins?: boolean; mood?: Mood }): void;
  card(card: Card | null): void;
  mood(mood: Mood): void;
  /** The whole answer has been handed over. */
  end(opts: { expectReply: boolean; mood: Mood }): void;
  hush(): void;
  sleep(): void;
  wake(): void;
  mute(): void;
}

export interface Services {
  settings: () => Readonly<Settings>;
  weather: Weather;
  timers: TimerBox;
  tasks: () => TaskService | null;
  mail: () => MailService | null;
  mailExpired: () => boolean;
  brain: Brain;
  now?: () => Date;
  random?: () => number;
}

/**
 * Counted from the moment the person stops talking. If the real answer isn't ready by then,
 * Nova says something short. It leaves room under 3 seconds for the voice to start.
 */
export const FILLER_MS = 2100;
/** Give up on the language model if it still has no sentence by now. */
export const CHAT_GIVE_UP_MS = 9000;
const MAX_CHAT_SENTENCES = 3;
const PENDING_MS = 30_000;

type Pending =
  | { kind: 'task_text'; reminder: boolean }
  | { kind: 'confirm_task'; text: string; reminder: boolean }
  | { kind: 'timer_length' }
  | { kind: 'mail'; q: MailQuestion };

/** An answer the model has begun before it is certain that the person has finished talking. */
interface Draft { key: string; text: string; onText: (() => void) | null; done: Promise<void>; ctl: AbortController }

class Superseded extends Error {}

export class Assistant {
  private lines: Lines;
  private now: () => Date;
  private random: () => number;
  private current: AbortController | null = null;
  private pending: { what: Pending; until: number } | null = null;
  private history: ChatTurn[] = [];
  private draft: Draft | null = null;
  private lastAdded: { text: string; at: number } | null = null;

  constructor(private sv: Services, private stage: Stage) {
    this.now = sv.now ?? (() => new Date());
    this.random = sv.random ?? Math.random;
    this.lines = new Lines(this.random);
  }

  busy(): boolean {
    return this.current !== null;
  }

  awaitingReply(): boolean {
    return this.pending !== null && this.now().getTime() < this.pending.until;
  }

  cancel(): void {
    this.dropDraft();
    this.current?.abort();
    this.current = null;
  }

  forget(): void {
    this.dropDraft();
    this.history = [];
    this.pending = null;
  }

  /**
   * Starts working on a question at the first short pause. Nothing is said until `handle` confirms the
   * same words. If the person carries on talking, the draft is thrown away.
   */
  guess(raw: string): void {
    const s = this.sv.settings();
    const i = route(raw, s.wakePhrase, true).intent;
    if (i.type !== 'chat' || this.busy() || this.awaitingReply() || this.sv.brain.state() !== 'ready') return this.dropDraft();
    if (this.draft?.key !== i.text) this.startDraft(i.text);
  }

  dropDraft(): void {
    this.draft?.ctl.abort();
    this.draft = null;
  }

  private startDraft(text: string): Draft {
    this.dropDraft();
    const d: Draft = { key: text, text: '', onText: null, done: Promise.resolve(), ctl: new AbortController() };
    d.done = this.sv.brain.generate(
      [{ role: 'system', content: systemPrompt(this.sv.settings()) }, ...this.history, { role: 'user', content: capitalize(text) }],
      (piece) => {
        if (d.ctl.signal.aborted) return;
        d.text += piece;
        d.onText?.();
      },
      d.ctl.signal,
    );
    d.done.catch(() => {}); // Reported by whoever ends up using the draft.
    this.draft = d;
    return d;
  }

  /** Runs one request from start to finish. A newer request cancels an older one. */
  async handle(raw: string, fromVoice: boolean, alreadyWaitedMs = 0): Promise<Intent['type'] | 'followup'> {
    this.current?.abort();
    const ctl = new AbortController();
    this.current = ctl;
    const s = this.sv.settings();
    let spoke = false;
    let fillerTimer: ReturnType<typeof setTimeout> | undefined;
    const say = (text: string, filler = false, joins = false, mood?: Mood) => {
      if (ctl.signal.aborted) throw new Superseded();
      this.stage.say(text, { first: !spoke, filler, joins, ...(mood ? { mood } : {}) });
      spoke = true;
    };
    const armFiller = (kind: keyof typeof FILLERS) => {
      fillerTimer = setTimeout(() => {
        if (!spoke && !ctl.signal.aborted) say(this.lines.pick(`filler-${kind}`, FILLERS[kind]), true);
      }, Math.max(250, FILLER_MS - alreadyWaitedMs));
    };
    let label: Intent['type'] | 'followup' = 'chat';
    let usesDraft = false;
    try {
      const pending = this.takePending();
      let intent = route(raw, s.wakePhrase, fromVoice).intent;
      const follow = pending ? this.followUp(pending, intent, raw, s.wakePhrase, fromVoice) : null;
      if (follow) {
        label = 'followup';
        intent = follow;
      } else {
        label = intent.type;
      }
      if (intent.type === 'chat') {
        usesDraft = true;
        armFiller('chat');
        this.stage.mood('thinking');
        await this.chat(intent.text, say, ctl);
        clearTimeout(fillerTimer);
        if (!ctl.signal.aborted) this.stage.end({ expectReply: false, mood: 'idle' });
        return label;
      }
      this.dropDraft();
      const confirmed = follow?.type === 'add_task' && pending?.kind === 'confirm_task';
      const reply = await this.answer(intent, fromVoice, confirmed, armFiller, ctl.signal);
      clearTimeout(fillerTimer);
      if (ctl.signal.aborted) return label;
      if (reply) {
        this.stage.card(reply.card ?? null);
        if (reply.say) say(reply.say, false, false, reply.mood);
        this.stage.end({ expectReply: reply.expectReply ?? false, mood: reply.mood ?? 'idle' });
      }
    } catch (e) {
      clearTimeout(fillerTimer);
      if (ctl.signal.aborted || e instanceof Superseded) return label;
      const r = this.explain(e);
      this.stage.card(null);
      this.stage.say(r.say, { first: !spoke, filler: false, mood: r.mood ?? 'error' });
      this.stage.end({ expectReply: false, mood: r.mood ?? 'error' });
    } finally {
      clearTimeout(fillerTimer);
      if (this.current === ctl) {
        this.current = null;
        if (usesDraft) this.draft = null;
      }
    }
    return label;
  }

  private takePending(): Pending | null {
    const p = this.pending;
    this.pending = null;
    return p && this.now().getTime() < p.until ? p.what : null;
  }

  private ask(what: Pending, say: string): Reply {
    this.pending = { what, until: this.now().getTime() + PENDING_MS };
    return { say, expectReply: true, mood: 'confused' };
  }

  /** Reads an answer to a question Nova just asked. A clear new command always wins. */
  private followUp(p: Pending, i: Intent, raw: string, wake: string, voice: boolean): Intent | null {
    const free = i.type === 'chat' ? i.text : null;
    switch (p.kind) {
      case 'confirm_task':
        return i.type === 'yes' ? { type: 'add_task', text: p.text, reminder: p.reminder } : null;
      case 'task_text':
        return free ? { type: 'add_task', text: free, reminder: p.reminder } : null;
      case 'timer_length': {
        const r = route(`start a ${clean(raw).replace(/^for\s+/, '')} timer`, wake, voice).intent;
        return r.type === 'start_timer' ? r : null;
      }
      case 'mail':
        return free ? { type: 'mail', ...p.q, who: clean(free).replace(/^(?:from|the one (?:from|with)|with|at)\s+/, '') } : null;
    }
  }

  private async answer(i: Exclude<Intent, { type: 'chat' }>, voice: boolean, confirmed: boolean, slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply | null> {
    const s = this.sv.settings();
    const now = this.now();
    const zone = s.timeZone || undefined;
    switch (i.type) {
      case 'get_time':
        return { say: this.lines.pick('time', [`It's ${speakTime(now, zone)}.`, `${speakTime(now, zone)}, right now.`]) };
      case 'get_date':
        return { say: `It's ${speakDate(now, zone)}.` };
      case 'calc':
        return { say: `${capitalize(i.expression.replace(/\*/g, 'times').replace(/\//g, 'divided by').replace(/-/g, 'minus').replace(/\+/g, 'plus'))} is ${i.value}.`, mood: 'happy' };
      case 'convert':
        return { say: `${i.value} ${i.from} is about ${i.result} ${i.to}.` };
      case 'start_timer': {
        this.sv.timers.start(i.seconds, i.label);
        const d = speakDuration(i.seconds);
        return { say: i.label ? `Okay, ${d} for ${i.label}.` : this.lines.pick('timer', [`${capitalize(d)}, starting now!`, `Okay, ${d}. Go!`, `${capitalize(d)}. I'm counting!`]), mood: 'happy' };
      }
      case 'start_pomodoro':
        this.sv.timers.start(FOCUS_SECONDS, 'focus', 'focus');
        return { say: 'Focus time. 25 minutes, then a 5 minute break.', mood: 'happy' };
      case 'stop_timer': {
        const gone = this.sv.timers.clear();
        return { say: gone.length ? (gone.length === 1 ? 'Okay, timer stopped.' : `Stopped ${gone.length} timers.`) : 'There\'s no timer running.' };
      }
      case 'timer_status': {
        const n = this.sv.timers.next();
        if (!n) return { say: 'There\'s no timer running.' };
        return { say: `${capitalize(speakDuration(this.sv.timers.remaining(n)))} left${n.label ? ` for ${n.label}` : ''}.` };
      }
      case 'get_weather':
        return this.weather(i, slow);
      case 'list_tasks':
        return this.listTasks(i.range, slow, signal);
      case 'add_task':
        return this.addTask(i.text, i.reminder, voice, confirmed, slow, signal);
      case 'mail':
        return this.mail({ kind: i.kind, who: i.who, topic: i.topic }, slow, signal);
      case 'brief':
        return this.brief(slow, signal);
      case 'clarify':
        if (i.about === 'task_text') return this.ask({ kind: 'task_text', reminder: false }, 'What should I add?');
        if (i.about === 'timer_length') return this.ask({ kind: 'timer_length' }, 'For how long?');
        return this.ask({ kind: 'mail', q: { kind: 'reply_check', who: '', topic: '' } }, 'Who should I look for?');
      case 'unsupported':
        if (i.what === 'mail_write') return { say: 'I can only read your email. I can\'t send, delete or change anything.' };
        if (i.what === 'task_write') return { say: 'I can read tasks and add new ones, but I can\'t change or finish them yet.' };
        return { say: 'I can\'t do that one yet.', mood: 'confused' };
      case 'smalltalk':
        if (i.key === 'morning') return this.brief(slow, signal);
        if (i.key === 'dance') return { say: smallTalk('dance', s, this.lines, this.random), mood: 'dancing' };
        return { say: smallTalk(i.key, s, this.lines, this.random, i.topic), mood: ['joke', 'love', 'compliment', 'motivate', 'coin', 'dice', 'thanks'].includes(i.key) ? 'happy' : 'idle' };
      case 'yes':
        return { say: 'Okay!' };
      case 'no':
        return { say: 'Okay, never mind.' };
      case 'stop':
        this.stage.card(null);
        this.stage.hush();
        this.stage.end({ expectReply: false, mood: 'idle' });
        return null;
      case 'sleep':
        this.stage.card(null);
        this.stage.sleep();
        return null;
      case 'wake':
        this.stage.wake();
        return { say: 'I\'m up!' };
      case 'mute':
        this.stage.mute();
        return null;
    }
  }

  private async weather(i: Extract<Intent, { type: 'get_weather' }>, slow: (k: keyof typeof FILLERS) => void): Promise<Reply> {
    const s = this.sv.settings();
    if (s.latitude === null || s.longitude === null) return { say: 'Tell me your city first. You can set it in Settings.', mood: 'confused' };
    slow('weather');
    const now = this.now();
    const today = isoDay(now, s.timeZone || undefined);
    try {
      const d = await this.sv.weather.get(s.latitude, s.longitude, s.units);
      return weatherReply(d, i, s.cityLabel, true, now.getTime(), today);
    } catch (e) {
      const old = this.sv.weather.peek(s.latitude, s.longitude, s.units);
      if (!old) throw e;
      return weatherReply(old, i, s.cityLabel, false, now.getTime(), today);
    }
  }

  private taskCard(range: TaskRange, tasks: Task[], demo: boolean): Card {
    const title = { today: 'Today', overdue: 'Overdue', tomorrow: 'Tomorrow', upcoming: 'Next 7 days' }[range];
    return {
      kind: 'tasks', title, demo, source: demo ? 'Sample tasks, not your Todoist' : 'Todoist, just now',
      rows: tasks.slice(0, 8).map((t) => ({ main: t.content, ...(range === 'today' && !t.time ? {} : { sub: [range === 'today' || range === 'tomorrow' || !t.day ? '' : new Date(`${t.day}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }), t.time ?? ''].filter(Boolean).join(', ') }) })),
    };
  }

  private async listTasks(range: TaskRange, slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply> {
    const sv = this.sv.tasks();
    if (!sv) return { say: 'Todoist isn\'t connected yet. You can add your token in Settings.', mood: 'confused' };
    slow('tasks');
    this.stage.mood('organizing');
    const tasks = await sv.list(range, signal);
    const pre = sv.demo ? 'In the sample list, ' : '';
    const when = { today: 'for today', overdue: 'overdue', tomorrow: 'for tomorrow', upcoming: 'in the next week' }[range];
    if (!tasks.length) return { say: capitalize(`${pre}${range === 'overdue' ? 'nothing is overdue. Nice!' : `there's nothing ${when}.`}`), mood: 'happy', card: this.taskCard(range, tasks, sv.demo) };
    const named = tasks.slice(0, 3).map((t) => (t.time ? `${t.content} at ${t.time}` : t.content));
    const n = tasks.length;
    const more = n > 3 ? `, and ${n - 3} more` : '';
    const list = more ? named.join(', ') : joinList(named);
    return { say: capitalize(`${pre}you have ${n} task${n === 1 ? '' : 's'} ${when}: ${list}${more}.`), mood: 'speaking', card: this.taskCard(range, tasks, sv.demo) };
  }

  private async addTask(text: string, reminder: boolean, voice: boolean, confirmed: boolean, slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply> {
    const sv = this.sv.tasks();
    if (!sv) return { say: 'Todoist isn\'t connected yet. You can add your token in Settings.', mood: 'confused' };
    const t = capitalize(text.trim());
    const now = this.now().getTime();
    const dup = this.lastAdded && this.lastAdded.text === t.toLowerCase() && now - this.lastAdded.at < 5 * 60_000;
    if (dup && !confirmed) return this.ask({ kind: 'confirm_task', text, reminder }, `I just sent "${t}". Add it again?`);
    if (voice && !confirmed && this.sv.settings().confirmVoiceTasks) return this.ask({ kind: 'confirm_task', text, reminder }, `Add "${t}"?`);
    slow('add');
    this.stage.mood('writing');
    // Remembered before sending, so an unclear failure still asks before a second copy is made.
    this.lastAdded = { text: t.toLowerCase(), at: now };
    let task: Task;
    try {
      task = await sv.add(t, signal);
    } catch (e) {
      if (e instanceof ServiceError && (e.kind === 'timeout' || e.kind === 'offline' || e.kind === 'server')) {
        return { say: 'I couldn\'t confirm that it saved. Check Todoist before you try again.', mood: 'error' };
      }
      this.lastAdded = null;
      throw e;
    }
    const due = task.day ? ` for ${this.dayWord(task.day)}${task.time ? ` at ${task.time}` : ''}` : '';
    const where = sv.demo ? ' to the sample list' : '';
    const note = reminder ? ' It\'s a task with a date, not an alarm.' : '';
    return {
      say: `Added "${task.content}"${where}${due}.${reminder && task.day ? note : ''}`, mood: 'happy',
      card: { kind: 'tasks', title: 'Added', demo: sv.demo, source: sv.demo ? 'Sample tasks, not your Todoist' : 'Confirmed by Todoist', rows: [{ main: task.content, sub: task.day ? capitalize(`${this.dayWord(task.day)}${task.time ? `, ${task.time}` : ''}`) : 'No date' }] },
    };
  }

  private dayWord(day: string): string {
    const now = this.now();
    const zone = this.sv.settings().timeZone || undefined;
    if (day === isoDay(now, zone)) return 'today';
    if (day === isoDay(new Date(now.getTime() + 86_400_000), zone)) return 'tomorrow';
    return new Date(`${day}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }

  private async mail(q: MailQuestion, slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply> {
    const sv = this.sv.mail();
    if (!sv) {
      return this.sv.mailExpired()
        ? { say: 'My Gmail pass ran out. Tap Connect Gmail in Settings and ask me again.', mood: 'error' }
        : { say: 'Gmail isn\'t connected yet. You can sign in from Settings.', mood: 'confused' };
    }
    slow('mail');
    this.stage.mood('reading');
    const who = resolveAlias(q.who, this.sv.settings().vocabulary);
    const r = await answerMail(sv, { ...q, who }, this.now().getTime(), signal);
    if (r.expectReply) this.pending = { what: { kind: 'mail', q }, until: this.now().getTime() + PENDING_MS };
    if (r.mood === 'confused' && /^(?:my )?(?:professor|prof|boss|manager|landlord|teacher|doctor)$/.test(who) && !r.card) {
      return { say: `I don't know who your ${who} is. Add a line like "${who} = their name" in Settings, under names.`, mood: 'confused' };
    }
    return r;
  }

  private async brief(slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply> {
    const s = this.sv.settings();
    const now = this.now();
    const h = hourIn(now, s.timeZone || undefined);
    slow('tasks');
    const [w, t] = await Promise.all([
      s.latitude === null || s.longitude === null ? null : this.sv.weather.get(s.latitude, s.longitude, s.units).catch(() => null),
      this.sv.tasks()?.list('today', signal).catch(() => null) ?? null,
    ]);
    const parts = [`${h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}! It's ${speakDate(now, s.timeZone || undefined)}.`];
    if (w) parts.push(`It's ${w.temp} degrees, up to ${(w.days.find((d) => d.date === isoDay(now, s.timeZone || undefined)) ?? w.days[0])?.max ?? w.temp} today.`);
    const demo = this.sv.tasks()?.demo ?? false;
    if (t) parts.push(`${demo ? 'The sample list has' : 'You have'} ${t.length || 'no'} task${t.length === 1 ? '' : 's'}${t[0] ? `, starting with ${t[0].content}` : ''}.`);
    return { say: parts.join(' '), mood: 'happy', ...(t?.length ? { card: this.taskCard('today', t, demo) } : {}) };
  }

  private async chat(text: string, say: (t: string, filler?: boolean, joins?: boolean) => void, ctl: AbortController): Promise<void> {
    const st = this.sv.brain.state();
    if (st !== 'ready') {
      say(st === 'loading' ? 'My thinking part is still warming up. Ask me again in a moment.'
        : st === 'off' ? 'Chatting is switched off, but I can still do time, weather, timers, tasks and email.'
        : st === 'missing' ? 'I need to download my thinking part first. It\'s in Settings.'
        : 'My thinking part isn\'t working right now. I can still do time, weather, timers, tasks and email.');
      return;
    }
    const d = this.draft?.key === text && !this.draft.ctl.signal.aborted ? this.draft : this.startDraft(text);
    const slow = d.ctl.signal;
    const stop = () => d.ctl.abort();
    ctl.signal.addEventListener('abort', stop, { once: true });
    const giveUp = setTimeout(stop, CHAT_GIVE_UP_MS);
    let used = 0; // How much of the draft has been dealt with.
    let opening = ''; // The start of a sentence that has already been spoken.
    const said: string[] = [];
    const speak = (raw: string) => {
      const t = forSpeech(raw);
      if (!t || said.length >= MAX_CHAT_SENTENCES) return;
      // Very small models can get stuck repeating themselves.
      if (!opening && said.some((x) => similar(x, t))) return stop();
      const rest = opening ? forSpeech(raw.slice(opening.length)) : t;
      if (rest) say(rest, false, opening !== '');
      opening = '';
      clearTimeout(giveUp);
      said.push(t);
      if (said.length >= MAX_CHAT_SENTENCES) stop();
    };
    const take = () => {
      if (slow.aborted || ctl.signal.aborted) return;
      const { done, rest } = takeSentences(d.text.slice(used));
      used = d.text.length - rest.length;
      for (const x of done) if (!slow.aborted) speak(x);
      if (said.length || opening || slow.aborted) return;
      const head = takeOpening(rest);
      const t = head && forSpeech(head);
      if (!head || !t) return;
      say(t);
      opening = head.trimStart();
      used += head.length - opening.length; // The time limit stays on until a sentence is complete.
    };
    let failure: unknown = null;
    try {
      d.onText = () => {
        try {
          take();
        } catch {
          stop(); // A newer request took over.
        }
      };
      take();
      await d.done;
    } catch (e) {
      failure = e;
    } finally {
      d.onText = null;
      clearTimeout(giveUp);
      ctl.signal.removeEventListener('abort', stop);
    }
    if (ctl.signal.aborted) return;
    const s = this.sv.settings();
    const buffer = d.text.slice(used);
    // A last sentence with no full stop is kept only when the model really finished.
    if (!slow.aborted && !failure && buffer.trim() && (/[.!?]["')\]]?$/.test(buffer.trim()) || !said.length)) speak(buffer.trimStart());
    if (opening) said.push(forSpeech(opening));
    if (!said.length) {
      say(slow.aborted ? 'I\'m thinking too slowly on that one. Try a shorter question?' : 'I lost my train of thought. Could you ask me again?');
      return;
    }
    // One earlier exchange is enough for "why?" and keeps replies quick.
    this.history = [{ role: 'user', content: capitalize(text) }, { role: 'assistant', content: said.join(' ') }];
    this.sv.brain.prepare?.([{ role: 'system', content: systemPrompt(s) }, ...this.history]);
  }

  private explain(e: unknown): Reply {
    if (e instanceof ServiceError) {
      switch (e.kind) {
        case 'auth': return { say: 'That account didn\'t let me in. Please reconnect it in Settings.', mood: 'error' };
        case 'rate': return { say: 'I\'ve asked too many times just now. Give it a minute.', mood: 'error' };
        case 'timeout': return { say: 'That\'s taking too long to answer. Try again in a bit.', mood: 'error' };
        case 'offline': return { say: 'I can\'t reach the internet for that right now.', mood: 'error' };
        case 'bad_request': return { say: 'That service didn\'t accept my request.', mood: 'error' };
        case 'server': return { say: 'That service is having trouble right now.', mood: 'error' };
      }
    }
    return { say: 'Something went wrong on my side. Please try again.', mood: 'error' };
  }
}

/** Lines such as "professor = Helen Osei" in the names setting. */
export function resolveAlias(who: string, vocabulary: string): string {
  let out = who;
  for (const line of vocabulary.split('\n')) {
    const [a, b] = line.split('=').map((x) => clean(x ?? ''));
    if (a && b) out = out.replace(new RegExp(`\\b${a.replace(/^my /, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), b);
  }
  return out;
}

export function forSpeech(s: string): string {
  return s
    .replace(/<\|?[^>]*\|?>/g, '')
    .replace(/[*_#`~]+/g, '')
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, '')
    .replace(/\p{Extended_Pictographic}|\ufe0f|\u200d/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?])/g, '$1')
    .trim();
}

function similar(a: string, b: string): boolean {
  const set = (x: string) => new Set(clean(x).split(' '));
  const x = set(a);
  const y = set(b);
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.max(1, Math.min(x.size, y.size)) > 0.8 && Math.min(x.size, y.size) >= 3;
}

export function timerDone(t: Timer, late: number, timers: TimerBox): string {
  const lateNote = late > 90 ? ` It finished ${speakDuration(late < 3600 ? Math.round(late / 60) * 60 : late)} ago, while I was asleep.` : '';
  if (t.phase === 'focus') {
    if (late < BREAK_SECONDS) timers.start(BREAK_SECONDS - Math.round(late), 'break', 'break');
    return `Focus done! Take a five minute break.${lateNote}`;
  }
  if (t.phase === 'break') return `Break's over. Say "start a pomodoro" for another round.${lateNote}`;
  return t.label ? `Time's up for ${t.label}!${lateNote}` : `Time's up!${lateNote}`;
}
