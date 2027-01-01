/// <reference lib="webworker" />
import { ModelStore } from '../core/models';
import { sounds, wordList, type Lookup } from './pronounce';
import { OfflineTts } from './vendor/sherpa-api';
import { polish, type Clip } from './clip';
import { robot } from './robot';
import { VOICES, type NovaVoice } from './style';
import { problem, startProgram } from './wasm';

export interface Line { id: number; text: string; voice: NovaVoice; speed: number; later: boolean }
export type ToVoice =
  | { type: 'init'; base: string; program: WebAssembly.Module | null }
  | { type: 'line'; line: Line }
  /** Forget every line that nobody is waiting for any more. */
  | { type: 'drop'; ids: number[] };
export type FromVoice =
  | { type: 'ready'; initMs: number; heapMB: number; testMs: number; testAudioMs: number }
  | { type: 'failed'; message: string }
  | { type: 'clip'; id: number; clip: Clip | null; ms: number };

const post = (m: FromVoice, move: Transferable[] = []) => postMessage(m, move);
const WARM_UP = 'Hmm, let me think about that.';
let tts: OfflineTts | null = null;
let find: Lookup = () => null;
let waiting: Line[] = [];
let scheduled = false;

function make(text: string, voice: NovaVoice, speed: number): Clip | null {
  const s = sounds(text, find);
  if (!tts || !/\p{L}/u.test(s)) return null;
  const r = tts.generateWithConfig(text, { sid: voice.speaker, speed, silenceScale: 1, phonemeCodepoints: [Array.from(s, (c) => c.codePointAt(0)!)] });
  return r.samples.length ? polish(voice.robot ? robot(r.samples, r.sampleRate, voice.robot, voice.pitch) : r.samples, r.sampleRate) : null;
}

/** One line at a time, with a break between them so that newer messages get through. */
function work(): void {
  scheduled = false;
  const at = waiting.findIndex((l) => !l.later);
  const line = waiting.splice(at < 0 ? 0 : at, 1)[0];
  if (!line) return;
  const t = performance.now();
  let clip: Clip | null = null;
  try {
    clip = make(line.text, line.voice, line.speed);
  } catch (e) {
    post({ type: 'failed', message: problem(e) });
  }
  post({ type: 'clip', id: line.id, clip, ms: performance.now() - t }, clip ? [clip.samples.buffer] : []);
  schedule();
}
function schedule(): void {
  if (scheduled || !waiting.length || !tts) return;
  scheduled = true;
  setTimeout(work, 0);
}

async function init(base: string, program: WebAssembly.Module | null): Promise<void> {
  const t = performance.now();
  const store = new ModelStore(base);
  if (!(await store.group('voice'))) throw new Error('Voice files are missing');
  const module = await startProgram(program);
  const put = async (name: string) => module.FS.writeFile(`/${name}`, new Uint8Array(await (await store.blob('voice', name)).arrayBuffer()));
  for (const n of ['voice.onnx', 'voice-speakers.bin', 'voice-tokens.txt']) await put(n);
  // Without its memory pool the engine is as fast and needs about 30 MB less.
  module.FS.writeFile('/options', 'EnableCpuMemArena=0\nEnableMemPattern=0\n');
  tts = new OfflineTts({ offlineTtsModelConfig: { offlineTtsKittenModelConfig: { model: '/voice.onnx', voices: '/voice-speakers.bin', tokens: '/voice-tokens.txt' }, numThreads: 1, provider: 'cpu:/options' } }, module);
  for (const n of ['voice.onnx', 'voice-speakers.bin', 'voice-tokens.txt']) module.FS.unlink(`/${n}`);
  find = wordList(new Uint8Array(await (await store.blob('voice', 'voice-words.txt')).arrayBuffer()));
  make('Hello.', VOICES[0], 1); // The first run is slow while the engine warms up.
  const initMs = performance.now() - t;
  // One slow moment while the app is starting must not cost her her voice, so a slow result is tried again.
  let testMs = Infinity;
  let testAudioMs = 0;
  for (let i = 0; i < 3 && testMs > testAudioMs * 0.7; i++) {
    const t2 = performance.now();
    const clip = make(WARM_UP, VOICES[0], 1);
    testMs = Math.min(testMs, performance.now() - t2);
    testAudioMs = clip ? (clip.samples.length / clip.rate) * 1000 : 0;
  }
  post({ type: 'ready', initMs, heapMB: Math.round(module.HEAPU8.length / 1e6), testMs, testAudioMs });
  schedule();
}

onmessage = (e: MessageEvent<ToVoice>) => {
  const m = e.data;
  if (m.type === 'init') init(m.base, m.program).catch((err: unknown) => post({ type: 'failed', message: problem(err) }));
  else if (m.type === 'drop') waiting = waiting.filter((l) => !m.ids.includes(l.id));
  else {
    waiting.push(m.line);
    schedule();
  }
};
