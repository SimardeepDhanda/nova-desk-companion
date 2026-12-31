/// <reference lib="webworker" />
import { ModelStore } from '../core/models';
import { SpeechEngine, type EngineConfig, type EngineEvent } from './engine';
import SherpaOnnx from './vendor/sherpa-wasm.js';
import wasmUrl from './vendor/sherpa.wasm?url';

export type ToWorker =
  | { type: 'init'; base: string; config: EngineConfig; port: MessagePort }
  | { type: 'port'; port: MessagePort }
  | { type: 'mode'; mode: 'off' | 'wake' | 'listen' }
  | { type: 'gate'; on: boolean }
  | { type: 'selftest'; samples: Float32Array };
export type FromWorker =
  | EngineEvent
  | { type: 'ready'; initMs: number; heapMB: number }
  | { type: 'failed'; message: string }
  | { type: 'level'; value: number }
  | { type: 'selftest'; text: string; ms: number; audioMs: number };

const post = (m: FromWorker) => postMessage(m);
let engine: SpeechEngine | null = null;
let levelTick = 0;

function attach(port: MessagePort): void {
  port.onmessage = (e: MessageEvent<Float32Array>) => {
    engine?.feed(e.data);
    if (++levelTick % 2 === 0) {
      let peak = 0;
      for (const v of e.data) peak = Math.max(peak, Math.abs(v));
      post({ type: 'level', value: peak });
    }
  };
}

async function init(m: Extract<ToWorker, { type: 'init' }>): Promise<void> {
  const t = performance.now();
  const store = new ModelStore(m.base);
  const g = await store.group('speech');
  if (!g) throw new Error('Speech files are missing');
  const [wasm, ...entries] = await Promise.all([
    fetch(wasmUrl).then((r) => { if (!r.ok) throw new Error('Speech engine could not load'); return r.arrayBuffer(); }),
    ...g.files.map(async (f) => [f.name, new Uint8Array(await (await store.blob('speech', f.name)).arrayBuffer())] as const),
  ]);
  const problems: string[] = [];
  const module = await SherpaOnnx({ wasmBinary: wasm, print: () => {}, printErr: (s) => problems.push(s) });
  engine = new SpeechEngine(module, Object.fromEntries(entries), m.config, post);
  // The first run is slow while the engine warms up, so do it before anyone is waiting.
  engine.transcribe(new Float32Array(16000));
  attach(m.port);
  post({ type: 'ready', initMs: performance.now() - t, heapMB: Math.round(module.HEAPU8.length / 1e6) });
}

onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init':
        init(m).catch((err: unknown) => post({ type: 'failed', message: err instanceof Error ? err.message : String(err) }));
        break;
      case 'port': attach(m.port); break;
      case 'mode': engine?.setMode(m.mode); break;
      case 'gate': engine?.setGated(m.on); break;
      case 'selftest':
        if (engine) {
          const r = engine.transcribe(m.samples);
          post({ type: 'selftest', ...r, audioMs: (m.samples.length / 16000) * 1000 });
        }
        break;
    }
  } catch (err) {
    post({ type: 'failed', message: err instanceof Error ? err.message : String(err) });
  }
};
