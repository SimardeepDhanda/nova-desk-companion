import type { Clip } from './clip';
import type { FromVoice, ToVoice } from './tts.worker';
import { VOICES, type NovaVoice } from './style';
import { speechProgram } from './wasm';

export type OwnState = 'off' | 'missing' | 'loading' | 'ready' | 'slow' | 'error';
export interface Wanted { clip: Promise<Clip | null>; cancel(): void }

const GIVE_UP_MS = 12_000;
const KEEP = 36;
const KEEP_SECONDS = 3.2;
/** Slower than this and she could not keep up with her own sentences. */
const TOO_SLOW = 1.5;

/** Nova's own voice, made on this phone in its own worker. Short lines are kept, so common ones play at once. */
export class OwnVoice {
  state: OwnState = 'off';
  error = '';
  info: { initMs: number; heapMB: number; testMs: number; testAudioMs: number } | null = null;
  private worker: Worker | null = null;
  private next = 1;
  private asked = new Map<number, (c: Clip | null) => void>();
  private kept = new Map<string, Promise<Clip | null>>();

  constructor(private base: string, private changed: () => void, private make: () => Worker = () => new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module' })) {}

  voice: NovaVoice = VOICES[0];

  start(voice: NovaVoice = VOICES[0]): void {
    this.stop('loading');
    this.voice = voice;
    const w = this.make();
    this.worker = w;
    w.onmessage = (e: MessageEvent<FromVoice>) => { if (this.worker === w) this.hear(e.data); };
    w.onerror = (e) => { if (this.worker === w) this.fail(e.message || 'The voice stopped'); };
    void speechProgram().then((program) => { if (this.worker === w) this.send({ type: 'init', base: this.base, voice, program }); });
  }

  stop(state: OwnState = 'off'): void {
    this.worker?.terminate();
    this.worker = null;
    this.info = null;
    this.kept.clear();
    for (const done of this.asked.values()) done(null);
    this.asked.clear();
    this.set(state);
  }

  private fail(why: string): void {
    this.stop('error');
    this.error = why;
    this.changed();
  }

  private set(s: OwnState): void {
    if (this.state === s) return;
    this.state = s;
    this.changed();
  }

  private hear(m: FromVoice): void {
    if (m.type === 'failed') return this.fail(m.message);
    if (m.type === 'ready') {
      this.info = m;
      return this.set(m.testAudioMs > 0 && m.testMs > m.testAudioMs * TOO_SLOW ? 'slow' : 'ready');
    }
    this.asked.get(m.id)?.(m.clip);
    this.asked.delete(m.id);
  }

  private send(m: ToVoice): void {
    this.worker?.postMessage(m);
  }

  /** `later` lines are only made when nothing else is waiting. */
  line(text: string, voice: NovaVoice, speed: number, later = false): Wanted {
    const pace = Math.round(speed * 50) / 50;
    const key = `${voice.id} ${pace} ${text}`;
    const old = this.kept.get(key);
    if (old) {
      this.kept.delete(key);
      this.kept.set(key, old);
      return { clip: old, cancel: () => {} };
    }
    if (!this.worker) return { clip: Promise.resolve(null), cancel: () => {} };
    const id = this.next++;
    let finish: (c: Clip | null) => void = () => {};
    const clip = new Promise<Clip | null>((r) => { finish = r; });
    this.asked.set(id, finish);
    if (!later) setTimeout(() => { if (this.asked.delete(id)) finish(null); }, GIVE_UP_MS);
    this.send({ type: 'line', line: { id, text, speed: pace, later } });
    if (later || text.length < 45) {
      this.kept.set(key, clip);
      void clip.then((c) => { if (this.kept.get(key) === clip && (!c || c.samples.length / c.rate > KEEP_SECONDS)) this.kept.delete(key); });
      while (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value!);
    }
    return { clip, cancel: () => {
      if (!this.asked.delete(id)) return;
      this.kept.delete(key);
      this.send({ type: 'drop', ids: [id] });
      finish(null);
    } };
  }

  /** How many letters her first piece may have. A cut in the middle of a sentence is heard, so a quick phone makes none. */
  opening(): number {
    const pace = this.info ? this.info.testMs / this.info.testAudioMs : 1;
    return pace < 0.2 ? 90 : pace < 0.35 ? 64 : pace < 0.6 ? 48 : 30;
  }

  /** Resolves when nothing is being made, such as the lines she prepares after opening. */
  async idle(ms = 60_000): Promise<void> {
    for (const end = performance.now() + ms; this.asked.size && performance.now() < end;) await new Promise((r) => setTimeout(r, 100));
  }

  /** Makes lines ahead of time that have to come quickly. */
  rehearse(lines: { text: string; voice: NovaVoice; speed: number }[]): void {
    if (this.state === 'ready') for (const l of lines) this.line(l.text, l.voice, l.speed, true);
  }
}
