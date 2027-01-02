import { dateWords, route } from './intents';
import { answerMail, type MailQuestion } from './mailqa';
import type { MailService } from './gmail';
import { FILLERS, Lines, smallTalk, systemPrompt } from './persona';
import { ServiceError } from './http';
import type { Settings } from './settings';
import { capitalize, clean, joinList, takeOpening, takeSentences } from './text';
import { hourIn, isoDay, speakDate, speakDuration, speakTime } from './time';
import { BREAK_SECONDS, FOCUS_SECONDS, type Timer, type TimerBox } from './timers';
import { findTasks, type Task, type TaskService } from './todoist';
import type { Card, Intent, Mood, Reply, TaskAction, TaskRange } from './types';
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
/** How long the first sentence may take before its opening is said on its own. */
const WHOLE_MS = 600;
const PENDING_MS = 30_000;

/** A change to a task that has been asked for. `agreed` once the person has said yes to it. */
interface Edit { action: TaskAction; to: string; agreed: boolean }

type Pending =
  | { kind: 'task_text'; reminder: boolean }
  | { kind: 'confirm_task'; text: string; reminder: boolean }
  | { kind: 'timer_length' }
  | { kind: 'edit'; edit: Edit; task: Task }
  | { kind: 'which'; edit: Edit; tasks: Task[] }
  | { kind: 'edit_to'; edit: Edit; task: Task }
  | { kind: 'many'; tasks: Task[]; to: string }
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
  /** The tasks that were just talked about, for "it" and "the first one". */
  private shown: { tasks: Task[]; at: number } = { tasks: [], at: 0 };
  private lastEdit: { at: number; say: string; back: (sv: TaskService, signal: AbortSignal) => Promise<unknown> } | null = null;
  private topic: { type: 'list_tasks' | 'get_weather'; at: number } | null = null;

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
    this.topic = null;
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
      const picked = pending ? this.taskFollowUp(pending, intent, raw) : null;
      if (picked) {
        label = 'followup';
        this.dropDraft();
        armFiller('tasks');
        const r = typeof picked === 'function' ? await picked(ctl.signal) : picked;
        clearTimeout(fillerTimer);
        if (ctl.signal.aborted) return label;
        this.stage.card(r.card ?? null);
        say(r.say, false, false, r.mood);
        this.stage.end({ expectReply: r.expectReply ?? false, mood: r.mood ?? 'idle' });
        return label;
      }
      intent = this.sameTopic(intent, s.wakePhrase);
      const follow = pending ? this.followUp(pending, intent, raw, s.wakePhrase, fromVoice) : null;
      if (follow) {
        label = 'followup';
        intent = follow;
      } else {
        label = intent.type;
      }
      // "I finished my homework" is a task only if there is one like it. Otherwise it is just talk.
      let found: Reply | null = null;
      if (intent.type === 'edit_task' && !intent.sure) {
        armFiller('tasks');
        found = this.sv.tasks() ? await this.editTask(intent, ctl.signal) : null;
        clearTimeout(fillerTimer);
        if (ctl.signal.aborted) return label;
        if (!found) intent = { type: 'chat', text: intent.text };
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
      const reply = found ?? await this.answer(intent, fromVoice, confirmed, armFiller, ctl.signal);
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
      default:
        return null;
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
      case 'edit_task':
        if (!this.sv.tasks()) return { say: 'Todoist isn\'t connected yet. You can add your token in Settings.', mood: 'confused' };
        slow('tasks');
        return this.editTask(i, signal);
      case 'undo':
        return this.undo(slow, signal);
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
        if (i.what === 'all_tasks') return { say: 'I only change one task at a time, so nothing gets lost by mistake. Which one?' };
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
    this.shown = { tasks, at: this.now().getTime() };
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
    this.shown = { tasks: [task], at: now };
    const due = task.day ? ` for ${this.dayWord(task.day)}${task.time ? ` at ${task.time}` : ''}` : '';
    const where = sv.demo ? ' to the sample list' : '';
    const note = reminder ? ' It\'s a task with a date, not an alarm.' : '';
    return {
      say: `Added "${task.content}"${where}${due}.${reminder && task.day ? note : ''}`, mood: 'happy',
      card: { kind: 'tasks', title: 'Added', demo: sv.demo, source: sv.demo ? 'Sample tasks, not your Todoist' : 'Confirmed by Todoist', rows: [{ main: task.content, sub: task.day ? capitalize(`${this.dayWord(task.day)}${task.time ? `, ${task.time}` : ''}`) : 'No date' }] },
    };
  }

  /** "What about tomorrow?" right after the weather or the tasks is about the same thing. */
  private sameTopic(i: Intent, wake: string): Intent {
    const now = this.now().getTime();
    const t = this.topic;
    const day = i.type === 'chat' ? /^(?:and |so |ok(?:ay)? )*(?:what about |how about |and for |for )?(today|tomorrow|this week|next week|overdue)(?: then)?$/.exec(clean(i.text)) : null;
    if (day && t && now - t.at < 90_000) i = route(t.type === 'get_weather' ? `weather ${day[1]}` : `tasks ${day[1]}`, wake).intent;
    this.topic = i.type === 'get_weather' || i.type === 'list_tasks' ? { type: i.type, at: now } : null;
    return i;
  }

  /** Answers to "Delete this?", "Which one?" and "To when?". Anything else falls through to a fresh request. */
  private taskFollowUp(p: Pending, i: Intent, raw: string): Reply | ((signal: AbortSignal) => Promise<Reply>) | null {
    if (p.kind !== 'edit' && p.kind !== 'which' && p.kind !== 'edit_to' && p.kind !== 'many') return null;
    if (i.type === 'no' || i.type === 'stop') return { say: 'Okay, I left it alone.' };
    if (p.kind === 'edit') return i.type === 'yes' ? (signal) => this.apply(p.task, { ...p.edit, agreed: true }, signal) : null;
    const answer = clean(raw).replace(/^(?:um+|uh+|let's (?:say|do)|how about|maybe|make it|move (?:it|them) to|change it to)\s+/, '');
    if (p.kind === 'edit_to') return i.type === 'chat' || i.type === 'get_date' || i.type === 'edit_task' ? (signal) => this.apply(p.task, { ...p.edit, to: p.edit.action === 'move' ? dateWords(answer) : answer.replace(/^to\s+/, '') }, signal) : null;
    if (p.kind === 'many') {
      if (p.to) return i.type === 'yes' ? (signal) => this.moveMany(p.tasks, p.to, signal) : null;
      return i.type === 'chat' || i.type === 'edit_task' ? () => Promise.resolve(this.askMany(p.tasks, dateWords(answer))) : null;
    }
    if (p.edit.action === 'move' && /^(?:(?:all|both)(?: of (?:them|it))?|everything|them all|every one|all (?:my |the )?tasks)$/.test(answer)) return () => Promise.resolve(this.askMany(p.tasks, p.edit.to));
    const named = findTasks(p.tasks, answer).find((x) => x.score > 0.99); // "Call mom" may be a task, whatever else it sounds like.
    if (named) return (signal) => this.apply(named.task, p.edit, signal);
    if (i.type !== 'chat' && i.type !== 'edit_task') return null;
    const t = this.pointed(clean(raw), p.tasks) ?? findTasks(p.tasks, i.type === 'chat' ? i.text : i.name)[0]?.task;
    return t ? (signal) => this.apply(t, p.edit, signal) : null;
  }

  /** "It", "the second one", "the last one". */
  private pointed(said: string, tasks: Task[]): Task | undefined {
    const n = /^(?:the )?(?:(first|1st|1|one)|(second|2nd|2|two)|(third|3rd|3|three)|(fourth|4th|4|four)|(fifth|5th|5|five)|(last))(?: one| task)?$/.exec(said);
    if (n) return n[6] ? tasks.at(-1) : tasks[n.slice(1, 6).findIndex(Boolean)];
    return tasks.length === 1 && /^(?:|it|that|this|that one|this one|that task|this task)$/.test(said) ? tasks[0] : undefined;
  }

  private async editTask(i: Extract<Intent, { type: 'edit_task' }>, signal: AbortSignal): Promise<Reply | null> {
    const sv = this.sv.tasks()!;
    const edit: Edit = { action: i.action, to: i.to, agreed: false };
    const recent = this.now().getTime() - this.shown.at < 3 * 60_000 ? this.shown.tasks : [];
    if (i.scope) {
      const tasks = i.scope === 'shown' ? (recent.length ? recent : await sv.list('today', signal)) : await sv.list(i.scope, signal);
      if (i.all && tasks.length > 1) return this.askMany(tasks, i.to);
      if (tasks.length !== 1) return this.pickOne(tasks.length ? tasks : await sv.all(signal), edit);
      return this.apply(tasks[0]!, edit, signal);
    }
    if (!i.name && recent.length !== 1) return this.pickOne(recent.length ? recent : await sv.all(signal), edit);
    const pointed = this.pointed(i.name, recent);
    if (pointed) return this.apply(pointed, edit, signal);
    if (/^(?:|it|that|this|that one|this one)$/.test(i.name)) {
      if (!i.sure) return null;
      if (recent.length > 1) return { ...this.ask({ kind: 'which', edit, tasks: recent }, 'Which one?'), card: this.pickCard(recent) };
      return { say: 'Which task? Tell me its name, like "finish the laundry task".', mood: 'confused' };
    }
    this.stage.mood('organizing');
    const all = await sv.all(signal);
    const found = findTasks(all, i.name);
    if (!found.length) return i.sure ? { say: `I couldn't find a task like "${i.name}".`, mood: 'confused' } : null;
    const best = found.filter((x) => x.score === found[0]!.score);
    // The same words in several tasks: a full match, or one she has just read out, wins.
    const exact = best.filter((x) => clean(x.task.content) === clean(i.name));
    const near = best.filter((x) => recent.some((r) => r.id === x.task.id));
    const pick = exact.length === 1 ? exact[0]! : near.length === 1 ? near[0]! : best.length === 1 ? best[0]! : null;
    if (!pick) {
      const few = best.slice(0, 4).map((x) => x.task);
      return { ...this.ask({ kind: 'which', edit, tasks: few }, `Which one: ${few.slice(0, 3).map((t) => t.content).join(', or ')}?`), card: this.pickCard(few) };
    }
    // Only part of the name fitted, so check before touching anything.
    if (pick.score < 0.99) return this.ask({ kind: 'edit', edit, task: pick.task }, `Do you mean "${pick.task.content}"?`);
    return this.apply(pick.task, edit, signal);
  }

  /** No task was named, so show them and let the person choose. */
  private pickOne(tasks: Task[], edit: Edit): Reply {
    if (!tasks.length) return { say: 'You have no open tasks.', mood: 'happy' };
    const verb = { move: 'move', done: 'finish', delete: 'delete', rename: 'rename' }[edit.action];
    return { ...this.ask({ kind: 'which', edit, tasks }, `Sure, which task should I ${verb}?${edit.action === 'move' && tasks.length > 1 && tasks.length <= 20 ? ' You can say all of them.' : ''}`), card: this.pickCard(tasks) };
  }

  private askMany(all: Task[], to: string): Reply {
    // Moving a repeating task would stop it from repeating, so those are left alone.
    const tasks = all.filter((t) => !t.recurring).slice(0, 20);
    if (!tasks.length) return { say: 'Those tasks all repeat, so I left them where they are.', mood: 'confused' };
    if (!to) return this.ask({ kind: 'many', tasks, to }, `When should ${tasks.length === 1 ? `"${tasks[0]!.content}"` : `those ${tasks.length} tasks`} be?`);
    const where = to.startsWith('+') ? 'later' : `to ${to}`;
    return { ...this.ask({ kind: 'many', tasks, to }, `Move ${tasks.length === 1 ? `"${tasks[0]!.content}"` : `all ${tasks.length} tasks`} ${where}?`), card: { ...this.pickCard(tasks), title: 'To move' } };
  }

  private async moveMany(tasks: Task[], to: string, signal: AbortSignal): Promise<Reply> {
    const moved: Task[] = [];
    for (const t of tasks) {
      const r = await this.apply(t, { action: 'move', to, agreed: true }, signal);
      if (r.mood !== 'happy') return moved.length ? { say: `I moved ${moved.length} of ${tasks.length}, then something went wrong. Check Todoist for the rest.`, mood: 'error' } : r;
      moved.push(...this.shown.tasks);
    }
    this.lastEdit = null;
    this.shown = { tasks: moved, at: this.now().getTime() };
    if (moved.length === 1) return { say: `Moved "${moved[0]!.content}"${moved[0]!.day ? ` to ${this.dayWord(moved[0]!.day)}` : ''}.`, mood: 'happy' };
    return { say: `Done! I moved all ${moved.length} tasks${moved[0]?.day && moved.every((t) => t.day === moved[0]!.day) ? ` to ${this.dayWord(moved[0]!.day)}` : ''}.`, mood: 'happy', card: { ...this.taskCard('upcoming', moved, this.sv.tasks()?.demo ?? false), title: 'Moved' } };
  }

  /** "+2 day" counts from the date the task has now, or from today if that has passed. */
  private later(task: Task, by: string): string {
    const m = /^\+(\d+) (day|week|month)$/.exec(by);
    if (!m) return by;
    const today = isoDay(this.now(), this.sv.settings().timeZone || undefined);
    const d = new Date(`${task.day && task.day > today ? task.day : today}T12:00`);
    if (m[2] === 'month') d.setMonth(d.getMonth() + Number(m[1]));
    else d.setDate(d.getDate() + Number(m[1]) * (m[2] === 'week' ? 7 : 1));
    return isoDay(d);
  }

  private pickCard(tasks: Task[]): Card {
    return { ...this.taskCard('upcoming', tasks, this.sv.tasks()?.demo ?? false), title: 'Which one?' };
  }

  /** Carries out one change. Deleting, and moving a repeating task, can't be taken back, so those always ask first. */
  private async apply(task: Task, edit: Edit, signal: AbortSignal): Promise<Reply> {
    const sv = this.sv.tasks();
    if (!sv) return { say: 'Todoist isn\'t connected yet. You can add your token in Settings.', mood: 'confused' };
    const name = `"${task.content}"`;
    if ((edit.action === 'move' || edit.action === 'rename') && !edit.to) return this.ask({ kind: 'edit_to', edit, task }, edit.action === 'move' ? `When should ${name} be?` : `What should ${name} be called?`);
    if (!edit.agreed && edit.action === 'delete') return this.ask({ kind: 'edit', edit, task }, `Delete ${name} for good?`);
    if (!edit.agreed && edit.action === 'move' && task.recurring) return this.ask({ kind: 'edit', edit, task }, `${name} repeats, and moving it will stop that. Move it anyway?`);
    this.stage.mood(edit.action === 'done' || edit.action === 'delete' ? 'organizing' : 'writing');
    const at = this.now().getTime();
    const card = (title: string, t: Task): Card => ({ kind: 'tasks', title, demo: sv.demo, source: sv.demo ? 'Sample tasks, not your Todoist' : 'Confirmed by Todoist', rows: [{ main: t.content, ...(title === 'Deleted' || title === 'Done' ? {} : { sub: t.day ? capitalize(`${this.dayWord(t.day)}${t.time ? `, ${t.time}` : ''}`) : 'No date' }) }] });
    const sample = sv.demo ? ' in the sample list' : '';
    this.lastEdit = null;
    try {
      switch (edit.action) {
        case 'done':
          await sv.finish(task.id, signal);
          this.shown = { tasks: [task], at };
          if (!task.recurring) this.lastEdit = { at, say: `Okay, ${name} is back on your list.`, back: (s, g) => s.reopen(task.id, g) };
          return { say: `${this.lines.pick('done', ['Done!', 'Nice work!', 'Yay!'])} ${name} is ticked off${sample}.${task.recurring ? ' It will come back next time.' : ''}`, mood: 'happy', card: card('Done', task) };
        case 'delete':
          await sv.remove(task.id, signal);
          this.shown = { tasks: [], at: 0 };
          return { say: `Okay, ${name} is gone${sample}.`, mood: 'idle', card: card('Deleted', task) };
        case 'move': {
          // "Move it to Friday" keeps the time it already had.
          const timed = /\d\s*(?:am|pm|:)|\bat \d|\b(?:noon|midnight|morning|afternoon|evening|tonight)\b|no (?:due )?date/i.test(edit.to);
          const to = this.later(task, edit.to);
          const clock = /^(?:at )?(?:\d{1,2}(?::\d\d)? ?(?:am|pm)|\d{1,2}:\d\d|noon|midnight)$/i.test(to);
          // A time on its own keeps the day, and a day on its own keeps the time.
          const due = /\bno (?:due )?date\b/.test(to) ? 'no date' : clock && task.day ? `${task.day} at ${to.replace(/^at /, '')}` : task.time && !timed ? `${to} at ${task.time}` : to;
          const t = await sv.change(task.id, { due }, signal);
          this.shown = { tasks: [t], at };
          if (!task.recurring) this.lastEdit = { at, say: `Okay, ${name} is back where it was.`, back: (s, g) => s.change(task.id, { due: task.day ? `${task.day}${task.time ? ` at ${task.time}` : ''}` : 'no date' }, g) };
          return { say: t.day ? `Moved "${t.content}" to ${this.dayWord(t.day)}${t.time ? ` at ${t.time}` : ''}${sample}.` : `"${t.content}" has no date now${sample}.`, mood: 'happy', card: card('Moved', t) };
        }
        case 'rename': {
          const t = await sv.change(task.id, { content: capitalize(edit.to) }, signal);
          this.shown = { tasks: [t], at };
          this.lastEdit = { at, say: `Okay, it's called ${name} again.`, back: (s, g) => s.change(task.id, { content: task.content }, g) };
          return { say: `Okay, it's called "${t.content}" now${sample}.`, mood: 'happy', card: card('Renamed', t) };
        }
      }
    } catch (e) {
      if (e instanceof ServiceError && (e.kind === 'timeout' || e.kind === 'offline' || e.kind === 'server')) return { say: 'I couldn\'t confirm that it saved. Check Todoist before you try again.', mood: 'error' };
      if (e instanceof ServiceError && e.kind === 'bad_request') return { say: edit.action === 'move' ? `Todoist didn't understand "${edit.to}" as a date.` : 'Todoist wouldn\'t accept that change.', mood: 'confused' };
      throw e;
    }
  }

  private async undo(slow: (k: keyof typeof FILLERS) => void, signal: AbortSignal): Promise<Reply> {
    const sv = this.sv.tasks();
    const l = this.lastEdit;
    if (!sv || !l || this.now().getTime() - l.at > 10 * 60_000) return { say: 'There\'s nothing I can undo.', mood: 'confused' };
    slow('tasks');
    this.lastEdit = null;
    await l.back(sv, signal);
    return { say: l.say, mood: 'happy' };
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
    if (!sv) return { say: 'Gmail isn\'t connected yet. Settings shows how, and you only do it once.', mood: 'confused' };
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
    const began = performance.now();
    const stop = () => d.ctl.abort();
    ctl.signal.addEventListener('abort', stop, { once: true });
    const giveUp = setTimeout(stop, CHAT_GIVE_UP_MS);
    const nudge = setTimeout(() => d.onText?.(), WHOLE_MS); // In case the model pauses halfway.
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
      // A whole sentence sounds more natural than one that stops for breath, so a quick model gets time to finish it.
      if (performance.now() - began < WHOLE_MS) return;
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
      clearTimeout(nudge);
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
