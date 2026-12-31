/** Nova's voice: only voices that live on this device, never a network voice. */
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

export class Mouth {
  private queue: { text: string; caption: string }[] = [];
  current: SpeechSynthesisUtterance | null = null;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private voices: SpeechSynthesisVoice[] = [];
  private active = false;
  private generation = 0;
  voiceURI = '';
  rate = 1.05;
  silent = false;

  constructor(private ev: MouthEvents, private synth: SpeechSynthesis | undefined = globalThis.speechSynthesis) {
    const load = () => { this.voices = rankVoices(this.synth?.getVoices() ?? []); };
    load();
    this.synth?.addEventListener?.('voiceschanged', load);
  }

  list(): VoiceInfo[] {
    if (!this.voices.length) this.voices = rankVoices(this.synth?.getVoices() ?? []);
    return this.voices.map((v) => ({ uri: v.voiceURI, name: v.name, lang: v.lang }));
  }

  available(): boolean {
    return this.list().length > 0;
  }

  speaking(): boolean {
    return this.active;
  }

  /** iPhones only allow speech after the first tap. Call this from that tap. */
  unlock(): void {
    if (!this.synth) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  /** The caption can hold more than the voice says, such as a whole sentence whose start was already spoken. */
  say(text: string, caption = text): void {
    this.queue.push({ text, caption });
    if (!this.active) {
      this.active = true;
      this.ev.onStart();
      this.next();
    }
  }

  stop(): void {
    this.generation++;
    this.queue = [];
    clearTimeout(this.watchdog);
    this.current = null;
    this.synth?.cancel();
    if (this.active) {
      this.active = false;
      this.ev.onEnd();
    }
  }

  private next(): void {
    clearTimeout(this.watchdog);
    const next = this.queue.shift();
    if (!next) {
      this.current = null;
      this.active = false;
      this.ev.onEnd();
      return;
    }
    const { text } = next;
    this.ev.onSentence(next.caption);
    const mine = ++this.generation;
    const go = () => { if (mine === this.generation) this.next(); };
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
    u.rate = this.rate;
    u.pitch = 1.15;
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
