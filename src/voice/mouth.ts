import type { Settings } from '../core/settings';
import type { Mood } from '../core/types';
import type { Clip } from './clip';
import type { OwnVoice, Wanted } from './own';
import { speaker, unlockSpeaker } from './speaker';
import { delivery, ownVoice, pieces, type Delivery } from './style';

/** The iPhone's own voices, used when Nova's is not there. Never a network voice. */
export interface VoiceInfo { uri: string; name: string; lang: string }

const PREFERRED = ['ava', 'zoe', 'evan', 'nathan', 'samantha', 'nicky', 'joelle', 'allison', 'susan', 'karen', 'moira', 'tessa', 'daniel', 'serena', 'kate'];
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;

export function rankVoices<T extends { name: string; lang: string; localService: boolean; voiceURI: string }>(all: T[]): T[] {
  const score = (v: T) => {
    const n = v.name.toLowerCase();
    const p = PREFERRED.findIndex((x) => n.startsWith(x));
    return (/premium/i.test(v.name + v.voiceURI) ? 60 : /enhanced/i.test(v.name + v.voiceURI) ? 40 : 0) + (p >= 0 ? 30 - p : 0) + (/^en[-_](us|ca)/i.test(v.lang) ? 5 : 0) - (NOVELTY.test(n) ? 100 : 0);
  };
  return all.filter((v) => v.localService && /^en\b|^en[-_]/i.test(v.lang)).sort((a, b) => score(b) - score(a));
}

export interface MouthEvents {
  onStart(): void;
  /** The phone has really begun making sound, or the caption is up when there is no sound. */
  onAudible(): void;
  onSentence(text: string): void;
  onWord(length: number): void;
  onEnd(): void;
}

export interface SayOptions {
  /** What the caption shows, if that is more than is being said now. */
  caption?: string;
  mood?: Mood;
  /** When sound has to start, on the clock of `performance.now()`. If the words are not ready, she hums first. */
  by?: number;
}

interface Item { text: string; caption: string; how: Delivery; wanted: Wanted | null; by: number }

/** Said while the first words are still being made. They are prepared in advance. */
export const HESITATIONS = ['Hmm, let\'s see.', 'Ooh, okay.', 'Let\'s see.'];

/** Everything Nova says goes through here, one piece at a time. */
export class Mouth {
  private queue: Item[] = [];
  current: SpeechSynthesisUtterance | null = null;
  private source: AudioBufferSourceNode | null = null;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private voices: SpeechSynthesisVoice[] = [];
  private active = false;
  private generation = 0;
  private hummed = 0;
  /** Why the iPhone's voice last stood in for hers. */
  borrowed = '';
  voiceURI = '';
  rate = 1.05;
  silent = false;
  personality: Settings['personality'] = 'cheerful';

  constructor(private ev: MouthEvents, private own: Pick<OwnVoice, 'state' | 'line' | 'rehearse'> & Partial<Pick<OwnVoice, 'opening'>> | null = null, private synth: SpeechSynthesis | undefined = globalThis.speechSynthesis) {
    const load = () => { this.voices = rankVoices(this.synth?.getVoices() ?? []); };
    load();
    this.synth?.addEventListener?.('voiceschanged', load);
  }

  /** The iPhone's voices. */
  list(): VoiceInfo[] {
    if (!this.voices.length) this.voices = rankVoices(this.synth?.getVoices() ?? []);
    return this.voices.map((v) => ({ uri: v.voiceURI, name: v.name, lang: v.lang }));
  }

  /** True when the next line will be in Nova's own voice. */
  ownReady(): boolean {
    // While it loads, her lines wait for it. The caption is there at once.
    return !!ownVoice(this.voiceURI) && (this.own?.state === 'ready' || this.own?.state === 'loading');
  }

  speaking(): boolean {
    return this.active;
  }

  /** iPhones only allow speech after the first tap. Call this from that tap. */
  unlock(): void {
    unlockSpeaker();
    if (!this.synth) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  private ask(text: string, how: Delivery, later = false): Wanted | null {
    const v = ownVoice(this.voiceURI);
    if (!v || !this.own || this.silent || !this.ownReady()) return null;
    // Playing it higher also makes it shorter, so the words are made that much slower.
    const speed = (v.speed * how.speed * this.rate) / (v.pitch * how.pitch);
    // A piece that goes on must not sound like the end of a sentence.
    return this.own.line(/[.,!?;:]["')\]]*$/.test(text) ? text : `${text},`, v, speed, later);
  }

  /** Prepares lines that may be needed in a hurry. */
  rehearse(lines: readonly string[]): void {
    for (const t of [...HESITATIONS, ...lines]) this.ask(t, delivery(t, undefined, this.personality), true);
  }

  /** How long the opening of this reply takes to make, at the pace she really speaks. */
  async timeOpening(text: string): Promise<number | null> {
    const first = pieces(text, this.own?.opening?.())[0]!;
    const t = performance.now();
    const clip = await this.ask(first, delivery(first, undefined, this.personality))?.clip;
    return clip ? performance.now() - t : null;
  }

  say(text: string, { caption = text, mood, by = Infinity }: SayOptions = {}): void {
    const parts = this.ownReady() && !this.silent ? pieces(text, this.own?.opening?.()) : [text];
    parts.forEach((t, i) => {
      const how = delivery(t, mood, this.personality);
      this.queue.push({ text: t, caption, how, wanted: this.ask(t, how), by: i ? Infinity : by });
    });
    if (!this.active && this.queue.length) {
      this.active = true;
      this.ev.onStart();
      void this.next();
    }
  }

  stop(): void {
    this.generation++;
    for (const q of this.queue) q.wanted?.cancel();
    this.queue = [];
    clearTimeout(this.watchdog);
    this.current = null;
    this.synth?.cancel();
    this.silence();
    if (this.active) {
      this.active = false;
      this.ev.onEnd();
    }
  }

  private silence(): void {
    const s = this.source;
    this.source = null;
    if (!s) return;
    s.onended = null;
    try { s.stop(); } catch { /* It had already finished. */ }
    s.disconnect();
  }

  private async next(): Promise<void> {
    clearTimeout(this.watchdog);
    const item = this.queue.shift();
    if (!item) {
      this.current = null;
      this.active = false;
      this.ev.onEnd();
      return;
    }
    const mine = ++this.generation;
    this.ev.onSentence(item.caption);
    if (!item.wanted || this.silent) return this.phone(item, mine);
    let clip: Clip | null | undefined;
    const ready = item.wanted.clip.then((c) => { clip = c; });
    if (item.by < Infinity) {
      await Promise.race([ready, new Promise((r) => setTimeout(r, Math.max(0, item.by - performance.now())))]);
      if (mine !== this.generation) return item.wanted.cancel();
      if (clip === undefined) await this.hum(mine);
    }
    await ready;
    if (mine !== this.generation) return;
    const out = clip ? await speaker() : null;
    if (mine !== this.generation) return;
    if (!clip || !out) {
      this.borrowed = clip ? 'the phone did not allow sound' : 'the words were not ready in time';
      return this.phone(item, mine);
    }
    this.play(out, clip, item.how, mine, /[.!?]["')\]]*$/.test(item.text), () => void this.next());
  }

  /** A short sound of thinking, if one is ready, so that nobody waits in silence. */
  private async hum(mine: number): Promise<void> {
    const text = HESITATIONS[this.hummed++ % HESITATIONS.length]!;
    const how = delivery(text, undefined, this.personality);
    const wanted = this.ask(text, how, true);
    let clip: Clip | null = null;
    // Only a prepared one will do. Making it now would hold up the answer.
    await Promise.race([wanted?.clip.then((c) => { clip = c; }), new Promise((r) => setTimeout(r, 20))]);
    if (!clip) wanted?.cancel();
    const out = clip ? await speaker() : null;
    if (!clip || !out || mine !== this.generation) return;
    await new Promise<void>((done) => this.play(out, clip!, how, mine, true, done));
  }

  private play(out: AudioContext, clip: Clip, how: Delivery, mine: number, ends: boolean, then: () => void): void {
    const pitch = (ownVoice(this.voiceURI)?.pitch ?? 1) * how.pitch * how.wobble;
    const buffer = out.createBuffer(1, clip.samples.length, clip.rate);
    buffer.copyToChannel(clip.samples, 0);
    const s = out.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = pitch;
    s.connect(out.destination);
    const seconds = clip.samples.length / clip.rate / pitch;
    let finished = false;
    const go = () => {
      if (finished || mine !== this.generation) return;
      finished = true;
      clearTimeout(this.watchdog);
      this.source = null;
      then();
    };
    // The breath between two pieces.
    s.onended = () => setTimeout(go, how.pause * 1000 * (this.queue.length ? (ends ? 1 : 0.25) : 0.3));
    this.silence();
    this.source = s;
    s.start();
    this.ev.onAudible();
    for (const b of clip.beats) setTimeout(() => { if (mine === this.generation && this.source === s) this.ev.onWord(1 + Math.round(b.size * 6)); }, (b.at / pitch) * 1000);
    // A phone call or a lost connection can stop the sound without a word.
    this.watchdog = setTimeout(go, seconds * 1000 + 1500);
  }

  /** The iPhone's voice, or captions alone. */
  private phone(item: Item, mine: number): void {
    const { text } = item;
    const go = () => { if (mine === this.generation) void this.next(); };
    const words = text.split(/\s+/).length;
    const readingMs = 700 + (words * 330) / this.rate;
    const voice = this.voices.find((v) => v.voiceURI === this.voiceURI) ?? this.voices[0];
    if (this.silent || !this.synth || !voice) {
      // Captions only. Keep the mouth moving for about as long as it takes to read.
      this.ev.onAudible();
      this.fakeWords(words, readingMs, mine);
      this.watchdog = setTimeout(go, readingMs);
      return;
    }
    const u = new SpeechSynthesisUtterance(text.replace(/(^|\s)-(?=\d)/g, '$1minus '));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = this.rate * (1 + (item.how.speed - 1) * 0.6);
    u.pitch = 1.15 * item.how.pitch * item.how.wobble;
    let heardWord = false;
    u.onstart = () => {
      if (mine === this.generation) this.ev.onAudible();
      setTimeout(() => { if (!heardWord && mine === this.generation) this.fakeWords(words, readingMs - 300, mine); }, 350);
    };
    u.onboundary = (e) => {
      if (e.name && e.name !== 'word') return;
      heardWord = true;
      this.ev.onWord(e.charLength || 4);
    };
    u.onend = go;
    u.onerror = go;
    this.current = u; // Safari can drop an utterance that nothing refers to, and then never says it ended.
    this.synth.speak(u);
    // Some iOS versions forget to report the end, which would leave Nova deaf.
    this.watchdog = setTimeout(go, readingMs * 2 + 4000);
  }

  private fakeWords(words: number, ms: number, mine: number): void {
    for (let i = 0; i < words; i++) setTimeout(() => { if (mine === this.generation) this.ev.onWord(4); }, (ms / words) * i);
  }
}
