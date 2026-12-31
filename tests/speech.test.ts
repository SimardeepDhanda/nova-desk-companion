import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { route } from '../src/core/intents';
import { SpeechEngine, type EngineEvent } from '../src/voice/engine';
import SherpaOnnx from '../src/voice/vendor/sherpa-wasm.js';

// The real speech engine on synthetic voices. Run `npm run models` first, otherwise this is skipped.
const manifest = 'public/models/manifest.json';
const pcm = (f: string) => {
  const b = readFileSync(`tests/audio/${f}`).subarray(44);
  return Float32Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(i * 2) / 32768);
};
const quiet = new Float32Array(24_000).map((_, i) => Math.sin(i * 12.9898) * 0.002);

describe.skipIf(!existsSync(manifest))('speech engine', () => {
  let engine: SpeechEngine;
  let events: EngineEvent[] = [];
  beforeAll(async () => {
    const files: Record<string, Uint8Array> = {};
    const m = JSON.parse(readFileSync(manifest, 'utf8')) as { groups: { speech: { files: { name: string; parts: { path: string }[] }[] } } };
    for (const f of m.groups.speech.files) files[f.name] = new Uint8Array(Buffer.concat(f.parts.map((p) => readFileSync(`public/models/${p.path}`))));
    const wasm = readFileSync('src/voice/vendor/sherpa.wasm');
    const mod = await SherpaOnnx({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) as ArrayBuffer, print: () => {}, printErr: () => {} });
    engine = new SpeechEngine(mod, files, { wakePhrase: 'Hey Nova', name: 'Nova', sensitivity: 'normal', vocabulary: 'Larkspur\nBrightwell' }, (e) => events.push(e));
  }, 60_000);

  const hear = (file: string, tapped = false) => {
    events = [];
    engine.setMode('off');
    engine.setMode('wake');
    if (tapped) engine.listen(false);
    for (const x of [pcm(file), quiet]) for (let i = 0; i < x.length; i += 1600) engine.feed(x.slice(i, i + 1600));
    const h = events.find((e): e is Extract<EngineEvent, { type: 'heard' }> => e.type === 'heard' && e.final);
    return { woke: events.some((e) => e.type === 'wake'), intent: h ? route(h.text).intent : null };
  };

  it.each([
    ['hey-nova-time.wav', 'get_time'], ['hey-nova-weather.wav', 'get_weather'], ['hey-nova-interview.wav', 'mail'], ['hey-nova-fact.wav', 'smalltalk'],
  ])('hears the wake phrase and the request in %s', (f, type) => {
    const r = hear(f);
    expect(r.woke).toBe(true);
    expect(r.intent?.type).toBe(type);
  }, 20_000);
  it('wakes on the phrase alone', () => expect(hear('hey-nova.wav').woke).toBe(true), 20_000);
  it('ignores a similar sentence', () => expect(hear('near-miss.wav').woke).toBe(false), 20_000);
  it('hears a request after a tap, with no wake phrase', () => expect(hear('timer.wav', true).intent).toMatchObject({ type: 'start_timer', seconds: 1500 }), 20_000);
});
