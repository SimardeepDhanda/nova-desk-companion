import { route } from '../core/intents';
import { clean, stripWake } from '../core/text';
import { createKws, createVad, OfflineRecognizer, type Kws, type OnlineStream, type Vad } from './vendor/sherpa-api';
import type { SherpaModule } from './vendor/sherpa-wasm';
import { hotwords, vocabFile, wakeKeywords, type Sensitivity } from './words';

export const RATE = 16000;
const TAIL = 4800;
const WINDOW = 512; // 32 ms, the size the voice detector works in
const MS = (WINDOW / RATE) * 1000;

/** How long a pause must be before Nova looks at what was said, and before she stops waiting. */
export const MAX_SECOND_CHANCE_S = 9;
const PEEK_MS = 260;
export const END_MS = 720;
export const END_FREE_TEXT_MS = 1000;
const NO_SPEECH_MS = 6000;
const MAX_UTTERANCE_MS = 14_000;
const PRE_ROLL = Math.round(1.7 * RATE);
const LEAD_IN = Math.round(0.45 * RATE);

export interface EngineConfig {
  wakePhrase: string;
  name: string;
  sensitivity: Sensitivity;
  vocabulary: string;
}

export type EngineEvent =
  | { type: 'wake' }
  | { type: 'speech' }
  | { type: 'heard'; text: string; final: boolean; sinceSpeechEndMs: number; decodeMs: number }
  | { type: 'nothing' };

type Mode = 'off' | 'wake' | 'listen';

/**
 * Wake word, voice detection and speech recognition over one audio stream.
 * Audio lives only in the buffers below and is overwritten or dropped as soon as it has been used.
 */
export class SpeechEngine {
  private kws: Kws;
  private kwsStream: OnlineStream;
  private vad: Vad;
  private asr: OfflineRecognizer;
  private mode: Mode = 'off';
  private gated = false;
  private carry = new Float32Array(0);
  private ring = new Float32Array(PRE_ROLL);
  private ringAt = 0;
  private ringFill = 0;
  private floor = 0.004;
  private awakeFor = 0;
  private utterance: Float32Array[] = [];
  private uttLen = 0;
  private speaking = false;
  private newSpeech = false;
  private silentMs = 0;
  private listenMs = 0;
  private fromWake = false;
  private last: { text: string; decodeMs: number; readyMs: number; told: boolean } | null = null;

  constructor(module: SherpaModule, files: Record<string, Uint8Array>, private cfg: EngineConfig, private emit: (e: EngineEvent) => void, private clock: () => number = () => performance.now()) {
    const fs = module.FS;
    const write = (n: string, d: Uint8Array | string) => fs.writeFile(`/${n}`, d);
    const drop = (...n: string[]) => n.forEach((x) => fs.unlink(`/${x}`));
    const feat = { samplingRate: RATE, featureDim: 80 };
    const put = (...names: string[]) => names.forEach((n) => {
      const d = files[n];
      if (!d) throw new Error(`Missing speech file ${n}`);
      write(n, d);
      delete files[n];
    });

    put('asr-encoder.onnx', 'asr-decoder.onnx', 'asr-joiner.onnx', 'asr-tokens.txt');
    write('bpe.vocab', vocabFile());
    write('hotwords.txt', hotwords(cfg.vocabulary, cfg.name));
    this.asr = new OfflineRecognizer({
      featConfig: feat,
      modelConfig: {
        transducer: { encoder: '/asr-encoder.onnx', decoder: '/asr-decoder.onnx', joiner: '/asr-joiner.onnx' },
        tokens: '/asr-tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelingUnit: 'bpe', bpeVocab: '/bpe.vocab',
      },
      decodingMethod: 'modified_beam_search', maxActivePaths: 4, hotwordsFile: '/hotwords.txt', hotwordsScore: 2,
    }, module);
    drop('asr-encoder.onnx', 'asr-decoder.onnx', 'asr-joiner.onnx');

    put('kws-encoder.onnx', 'kws-decoder.onnx', 'kws-joiner.onnx', 'kws-tokens.txt');
    this.kws = createKws(module, {
      featConfig: feat,
      modelConfig: {
        transducer: { encoder: '/kws-encoder.onnx', decoder: '/kws-decoder.onnx', joiner: '/kws-joiner.onnx' },
        tokens: '/kws-tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelType: '', modelingUnit: 'cjkchar', bpeVocab: '',
      },
      maxActivePaths: 4, numTrailingBlanks: 1, keywordsScore: 1, keywordsThreshold: 0.25, keywords: '/keywords.txt',
      ...this.writeKeywords(write),
    });
    drop('kws-encoder.onnx', 'kws-decoder.onnx', 'kws-joiner.onnx');
    this.kwsStream = this.kws.createStream();

    put('vad.onnx');
    this.vad = createVad(module, {
      sileroVad: { model: '/vad.onnx', threshold: 0.5, minSilenceDuration: 0.1, minSpeechDuration: 0.1, windowSize: WINDOW, maxSpeechDuration: 30 },
      tenVad: { model: '' }, fireRedVad: { model: '' }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0, bufferSizeInSeconds: 20,
    });
    drop('vad.onnx');
  }

  private writeKeywords(write: (n: string, d: string) => void): object {
    write('keywords.txt', `${wakeKeywords(this.cfg.wakePhrase, this.cfg.sensitivity)}\n`);
    return {};
  }

  setMode(mode: Mode): void {
    if (mode === 'listen') return this.listen(false);
    if (mode === this.mode) return;
    this.mode = mode;
    this.clearUtterance();
    this.awakeFor = 0;
    this.kws.reset(this.kwsStream);
    if (mode === 'off') this.forgetAudio();
  }

  /** While Nova talks, the microphone is ignored so she can't wake or answer herself. */
  setGated(on: boolean): void {
    this.gated = on;
    if (on) {
      this.clearUtterance();
      this.forgetAudio();
      this.kws.reset(this.kwsStream);
      this.vad.reset();
    }
  }

  listen(fromWake: boolean): void {
    this.mode = 'listen';
    this.fromWake = fromWake;
    this.clearUtterance();
    this.vad.reset();
    if (fromWake) {
      this.push(this.readRing());
      // The wake phrase itself was speech, so a command in the same breath is caught.
      this.speaking = true;
      this.newSpeech = true;
    }
  }

  feed(samples: Float32Array): void {
    if (this.mode === 'off' || this.gated) return;
    let data = samples;
    if (this.carry.length) {
      data = new Float32Array(this.carry.length + samples.length);
      data.set(this.carry);
      data.set(samples, this.carry.length);
    }
    let i = 0;
    for (; i + WINDOW <= data.length; i += WINDOW) {
      const w = data.slice(i, i + WINDOW);
      if ((this.mode as Mode) === 'wake') this.wakeStep(w);
      else if ((this.mode as Mode) === 'listen') this.listenStep(w);
    }
    this.carry = data.slice(i);
  }

  /** Runs recognition on a whole clip. Used by the self-test. */
  transcribe(samples: Float32Array): { text: string; ms: number } {
    const t = this.clock();
    const s = this.asr.createStream();
    try {
      // A little silence after the last word stops the model from dropping it.
      const padded = new Float32Array(samples.length + TAIL);
      padded.set(samples);
      s.acceptWaveform(RATE, padded);
      this.asr.decode(s);
      return { text: this.asr.getResult(s).text.trim(), ms: this.clock() - t };
    } finally {
      s.free();
    }
  }

  private wakeStep(w: Float32Array): void {
    let sum = 0;
    for (const v of w) sum += v * v;
    const rms = Math.sqrt(sum / WINDOW);
    // Follows quiet quickly and noise slowly, so steady background sound stops counting as speech.
    this.floor = rms < this.floor ? this.floor * 0.9 + rms * 0.1 : Math.min(0.05, this.floor * 0.998 + rms * 0.002);
    const loud = rms > Math.max(0.0012, this.floor * 1.7);
    const wasAwake = this.awakeFor > 0;
    if (loud) this.awakeFor = 1300;
    else if (this.awakeFor > 0) this.awakeFor -= MS;
    if (this.awakeFor > 0) {
      // In a quiet room neither model below runs at all, which keeps the phone cool.
      if (!wasAwake) {
        const lead = this.readRing(Math.round(0.4 * RATE));
        this.kwsStream.acceptWaveform(RATE, lead);
        this.clearUtterance();
        this.vad.reset();
        this.push(lead);
      }
      this.kwsStream.acceptWaveform(RATE, w);
    }
    this.writeRing(w);
    while (this.kws.isReady(this.kwsStream)) {
      this.kws.decode(this.kwsStream);
      if (this.kws.getResult(this.kwsStream).keyword) {
        this.kws.reset(this.kwsStream);
        this.emit({ type: 'wake' });
        this.listen(true);
        return;
      }
    }
    if (this.awakeFor > 0 && this.cfg.sensitivity !== 'low' && this.secondChance(w)) return;
    if (wasAwake && this.awakeFor <= 0) {
      this.kws.reset(this.kwsStream);
      this.clearUtterance();
    }
  }

  /**
   * The tiny wake model misses some voices. When a short stretch of speech ends without a match,
   * the full recogniser reads it once and looks for the exact wake phrase at the start.
   */
  private secondChance(w: Float32Array): boolean {
    this.push(w);
    // Long talk, such as a video playing nearby, is never a request. Only its length is kept.
    if (this.uttLen > MAX_SECOND_CHANCE_S * RATE) this.utterance = [];
    this.vad.acceptWaveform(w);
    while (!this.vad.isEmpty()) this.vad.pop();
    if (this.vad.isDetected()) {
      this.speaking = true;
      this.silentMs = 0;
      return false;
    }
    this.silentMs += MS;
    if (!this.speaking) {
      this.trim();
      return false;
    }
    if (this.silentMs < PEEK_MS) return false;
    const seconds = this.uttLen / RATE;
    this.speaking = false;
    if (seconds > 0.7 && seconds < MAX_SECOND_CHANCE_S) {
      const { text, ms } = this.transcribe(this.join());
      if (startsWithWake(clean(text), this.cfg.wakePhrase)) {
        this.kws.reset(this.kwsStream);
        this.emit({ type: 'wake' });
        this.mode = 'listen';
        this.fromWake = true;
        this.newSpeech = true;
        this.consider(text, ms);
        this.maybeFinish();
        return true;
      }
    }
    this.clearUtterance();
    return false;
  }

  private listenStep(w: Float32Array): void {
    this.listenMs += MS;
    this.push(w);
    this.vad.acceptWaveform(w);
    while (!this.vad.isEmpty()) this.vad.pop();
    if (this.vad.isDetected()) {
      if (!this.newSpeech) {
        this.newSpeech = true;
        this.emit({ type: 'speech' });
      } else if (this.last) this.emit({ type: 'speech' }); // They had only paused.
      this.speaking = true;
      this.silentMs = 0;
      this.last = null;
    } else {
      this.silentMs += MS;
    }
    if (!this.speaking) {
      if (!this.newSpeech) this.trim();
      if (this.last) return this.maybeFinish();
      if (this.listenMs > NO_SPEECH_MS) return this.stopWith({ type: 'nothing' });
      return;
    }
    if (this.uttLen > (MAX_UTTERANCE_MS / 1000) * RATE) {
      this.peek();
      const l = this.last as { text: string; decodeMs: number } | null;
      return this.stopWith(l ? { type: 'heard', text: l.text, final: true, sinceSpeechEndMs: 0, decodeMs: l.decodeMs } : { type: 'nothing' });
    }
    if (this.silentMs >= PEEK_MS) {
      this.speaking = false;
      this.peek();
      this.maybeFinish();
    }
  }

  /** Transcribes at the first short pause. Most commands are already complete by then. */
  private peek(): void {
    const { text, ms } = this.transcribe(this.join());
    this.consider(text, ms);
  }

  private consider(text: string, ms: number): void {
    const rest = this.fromWake ? afterWake(clean(text), this.cfg.wakePhrase) : stripWake(clean(text), this.cfg.wakePhrase).rest;
    if (rest.length < 2 || /^(?:hey|hay|he|a|uh|um|oh|the)$/.test(rest)) {
      // Only the wake phrase, a cough or a chair. Keep listening for the request.
      this.keepTail();
      this.newSpeech = false;
      this.last = null;
      this.listenMs = Math.min(this.listenMs, 1000);
      return;
    }
    this.last = { text: rest, decodeMs: ms, readyMs: this.silentMs + 100 + ms, told: false };
  }

  private maybeFinish(): void {
    const l = this.last;
    if (!l) return;
    const { intent, complete } = route(l.text, this.cfg.wakePhrase);
    const wait = complete ? 0 : intent.type === 'add_task' || (intent.type === 'chat' && l.text.split(' ').length <= 2) ? END_FREE_TEXT_MS : END_MS;
    const waited = this.silentMs + 100; // the detector itself holds on for 100 ms
    // The pause and the transcription overlap, so the person waits for whichever takes longer.
    const since = Math.max(waited, l.readyMs);
    if (waited >= wait) return this.stopWith({ type: 'heard', text: l.text, final: true, sinceSpeechEndMs: since, decodeMs: l.decodeMs });
    if (!l.told) {
      l.told = true;
      this.emit({ type: 'heard', text: l.text, final: false, sinceSpeechEndMs: since, decodeMs: l.decodeMs });
    }
  }

  private stopWith(e: EngineEvent): void {
    this.clearUtterance();
    this.forgetAudio();
    this.mode = 'wake';
    this.kws.reset(this.kwsStream);
    this.emit(e);
  }

  private push(w: Float32Array): void {
    this.utterance.push(w);
    this.uttLen += w.length;
  }

  /** Before speech starts, only a short lead-in is kept. */
  private trim(): void {
    while (this.utterance.length > 1 && this.uttLen - this.utterance[0]!.length >= LEAD_IN) this.uttLen -= this.utterance.shift()!.length;
  }

  private keepTail(): void {
    const all = this.join();
    this.utterance = [all.slice(-LEAD_IN)];
    this.uttLen = this.utterance[0]!.length;
    this.fromWake = false;
  }

  private join(): Float32Array {
    const out = new Float32Array(this.uttLen);
    let o = 0;
    for (const u of this.utterance) {
      out.set(u, o);
      o += u.length;
    }
    return out;
  }

  private clearUtterance(): void {
    this.utterance = [];
    this.uttLen = 0;
    this.speaking = false;
    this.newSpeech = false;
    this.silentMs = 0;
    this.listenMs = 0;
    this.last = null;
  }

  private writeRing(w: Float32Array): void {
    for (const v of w) {
      this.ring[this.ringAt] = v;
      this.ringAt = (this.ringAt + 1) % PRE_ROLL;
    }
    this.ringFill = Math.min(PRE_ROLL, this.ringFill + w.length);
  }

  private readRing(n = PRE_ROLL): Float32Array {
    const k = Math.min(n, this.ringFill);
    const out = new Float32Array(k);
    for (let i = 0; i < k; i++) out[i] = this.ring[(this.ringAt - k + i + PRE_ROLL) % PRE_ROLL]!;
    return out;
  }

  private forgetAudio(): void {
    this.ring.fill(0);
    this.ringFill = 0;
    this.carry = new Float32Array(0);
  }
}

const GREETING = /^(?:hey|hi|hello|ok|okay|yo)\s+/;

export function startsWithWake(text: string, wakePhrase: string): boolean {
  const name = clean(wakePhrase).replace(GREETING, '');
  const names = name === 'nova' ? 'nova|novah|noba|hanova' : name.replace(/[^\p{L}\p{N} ]/gu, '');
  // Near spellings that the recogniser writes for some voices. They only count right after "hey".
  if (name === 'nova' && /^(?:hey|hay) (?:nola|nover|novo|nava|no va|know va)\b/.test(text)) return true;
  return new RegExp(`^(?:\\S{1,4} ){0,1}(?:hey|hay|hi|he|hello|ok|okay)? ?(?:${names})\\b`).test(text);
}

/**
 * What was asked, given that the clip is known to open with the wake phrase.
 * If the phrase was misheard ("hango did I hear back"), the opening words are dropped
 * whenever that reveals a command.
 */
export function afterWake(text: string, wakePhrase: string): string {
  const s = stripWake(text, wakePhrase, true);
  if (s.heard) return s.rest;
  const words = s.rest.split(' ');
  for (let n = 0; n <= Math.min(3, words.length - 1); n++) {
    const rest = words.slice(n).join(' ');
    const t = route(rest, wakePhrase).intent.type;
    if (t !== 'chat' && t !== 'smalltalk') return rest;
  }
  return words.length <= 3 ? '' : words.slice(words[0] === 'hey' || words[0] === 'he' ? 2 : 1).join(' ');
}
