import type { App } from './app';
import type { ChatTurn } from '../core/assistant';
import { systemPrompt } from '../core/persona';
import { ownVoice } from '../voice/style';
import { takeOpening, takeSentences } from '../core/text';
import { h } from './dom';

/** The moment this version was made, which is easier to compare than a number. */
export const version = () => new Date(__BUILT__).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export interface Row { name: string; value: string; ok?: boolean }

export async function capabilities(app: App): Promise<Row[]> {
  const rows: Row[] = [];
  const add = (name: string, value: string, ok?: boolean) => rows.push({ name, value, ...(ok === undefined ? {} : { ok }) });
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  add('Nova version', version());
  add('Opened from the Home Screen', standalone ? 'Yes' : 'No', standalone);
  add('Secure connection', isSecureContext ? 'Yes' : 'No', isSecureContext);
  add('Microphone', { live: 'On', off: 'Off', starting: 'Starting', blocked: 'Blocked', interrupted: 'Paused by the phone', unavailable: 'Not available' }[app.ears.mic], app.ears.mic === 'live');
  add('Hearing engine', app.speechInfo ? `Ready in ${(app.speechInfo.initMs / 1000).toFixed(1)} s, ${app.speechInfo.heapMB} MB` : app.speechError || 'Not loaded', !!app.speechInfo);
  const names = { lfm: 'LFM2.5 230M', smol: 'SmolLM2 135M' };
  add('Thinking model', app.brain.state() === 'ready' ? `${names[app.brain.model!]}, ready in ${(app.brain.loadMs / 1000).toFixed(1)} s` : app.brain.error || app.brain.state(), app.brain.state() === 'ready');
  const v = app.voice.info;
  const own = ownVoice(app.settings.get().voiceURI);
  const phone = app.mouth.list().find((x) => x.uri === app.mouth.voiceURI) ?? app.mouth.list()[0];
  const why = { off: 'turned off', missing: 'not downloaded', loading: 'still loading', ready: '', slow: 'too slow on this phone', error: app.voice.error }[app.voice.state];
  if (own) add('Nova\'s own voice', v ? `${own.name}, ready in ${(v.initMs / 1000).toFixed(1)} s, ${v.heapMB} MB${why ? `, but ${why}` : ''}` : why, app.voice.state === 'ready');
  if (own && app.mouth.borrowed) add('Last time the iPhone\'s voice stood in', app.mouth.borrowed, false);
  if (!own || app.voice.state !== 'ready') add('iPhone voice', phone ? phone.name : 'None found, captions only', !!phone);
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  add('Graphics processor (WebGPU)', adapter ? `Yes${adapter.features.has('shader-f16') ? ', with 16-bit support' : ''}` : 'No, using the main processor');
  add('Keep screen awake', app.screenHeld() ? 'Working' : 'wakeLock' in navigator ? 'Not active' : 'Not supported', app.screenHeld());
  add('Works offline', navigator.serviceWorker?.controller ? 'Yes' : 'After the next start', !!navigator.serviceWorker?.controller);
  const e = await navigator.storage?.estimate?.().catch(() => null);
  if (e) add('Storage', `${((e.usage ?? 0) / 1e6).toFixed(0)} MB used of about ${((e.quota ?? 0) / 1e9).toFixed(0)} GB allowed`);
  add('Storage protected from clean-up', (await navigator.storage?.persisted?.().catch(() => false)) ? 'Yes' : 'Not yet');
  add('Screen', `${innerWidth} × ${innerHeight} at ${devicePixelRatio}x`);
  add('System', /OS (\d+[_\d]*) like Mac/.exec(navigator.userAgent)?.[1]?.replace(/_/g, '.') ?? navigator.platform);
  return rows;
}

const QUESTIONS = ['Why do cats purr?', 'What makes the sea salty?', 'How do I stay focused while studying?'];

export interface BrainTest { firstTokenMs: number; firstSentenceMs: number; tokensPerSecond: number }

async function askOnce(app: App, q: string): Promise<BrainTest> {
  const m: ChatTurn[] = [{ role: 'system', content: systemPrompt(app.settings.get()) }, { role: 'user', content: q }];
  const t = performance.now();
  let text = '';
  let sentence = 0;
  await app.brain.generate(m, (p) => {
    text += p;
    if (!sentence && (takeSentences(`${text} `).done.length || takeOpening(text))) sentence = performance.now() - t;
  }, new AbortController().signal);
  return { firstTokenMs: app.brain.lastStats?.firstTokenMs ?? 0, firstSentenceMs: sentence || performance.now() - t, tokensPerSecond: app.brain.lastStats?.tokensPerSecond ?? 0 };
}

const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;

export async function testBrain(app: App): Promise<BrainTest | null> {
  if (app.brain.state() !== 'ready') return null;
  const r: BrainTest[] = [];
  for (const q of QUESTIONS) r.push(await askOnce(app, q));
  return { firstTokenMs: mid(r.map((x) => x.firstTokenMs)), firstSentenceMs: mid(r.map((x) => x.firstSentenceMs)), tokensPerSecond: mid(r.map((x) => x.tokensPerSecond)) };
}

export async function testHearing(app: App): Promise<{ ms: number; audioMs: number; text: string } | null> {
  if (!app.ears.engineReady) return null;
  const buf = await (await fetch(new URL('test-clip.wav', app.base))).arrayBuffer();
  const pcm = new Int16Array(buf, 44);
  const samples = Float32Array.from(pcm, (v) => v / 32768);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 20_000);
    app.onSelfTest = (r) => {
      clearTimeout(timer);
      app.onSelfTest = null;
      resolve(r);
    };
    app.ears.selfTest(samples);
  });
}

/** How long the opening of a reply takes to make in Nova's own voice. Each text is new, so nothing comes from memory. */
export async function testVoice(app: App): Promise<number | null> {
  if (app.voice.state !== 'ready') return null;
  await app.voice.idle();
  const times: number[] = [];
  for (const q of ['cats', 'boats', 'planes', 'birds', 'clouds']) {
    const ms = await app.mouth.timeOpening(`The ${q} in round ${++lines} go up and down because of the wind that blows all day.`);
    if (ms === null) return null;
    times.push(ms);
  }
  return mid(times);
}
let lines = 0;

export function testFrames(ms = 2000): Promise<number> {
  return new Promise((resolve) => {
    let n = 0;
    const t = performance.now();
    const f = (now: number) => {
      n++;
      if (now - t < ms) requestAnimationFrame(f);
      else resolve(Math.round((n * 1000) / (now - t)));
    };
    requestAnimationFrame(f);
  });
}

export function table(rows: Row[]): HTMLElement {
  return h('table', {}, h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.name), h('td', { class: r.ok === undefined ? '' : r.ok ? 'good' : 'bad' }, r.value)))));
}

/** Everything a speed problem needs, with nothing that was said or read. */
export function reportText(rows: Row[], app: App): string {
  const replies = app.latencies.map((l) => `${l.what}${l.voice ? ' (voice)' : ''}: ${l.ms} ms${l.filler ? ', filler first' : ''}`);
  return ['Nova speed report', ...rows.map((r) => `${r.name}: ${r.value}`), '', 'Recent replies, from end of speech to first sound', ...(replies.length ? replies : ['none yet'])].join('\n');
}

export async function fullTest(app: App, say: (s: string) => void): Promise<Row[]> {
  const rows: Row[] = [];
  say('Checking this device');
  rows.push(...(await capabilities(app)));
  say('Testing hearing');
  const hear = await testHearing(app);
  rows.push(hear ? { name: `Understanding a ${(hear.audioMs / 1000).toFixed(1)} second request`, value: `${(hear.ms / 1000).toFixed(2)} s`, ok: hear.ms < 1000 } : { name: 'Understanding speech', value: 'Not tested, hearing is not loaded', ok: false });
  say('Testing thinking');
  const b = await testBrain(app);
  if (b) {
    rows.push({ name: 'Thinking: first word', value: `${(b.firstTokenMs / 1000).toFixed(2)} s` });
    rows.push({ name: 'Thinking: first words ready to say', value: `${(b.firstSentenceMs / 1000).toFixed(2)} s` });
    rows.push({ name: 'Thinking: speed', value: `${b.tokensPerSecond.toFixed(1)} word pieces a second`, ok: b.tokensPerSecond >= 6 });
  }
  say('Testing her voice');
  const own = await testVoice(app);
  if (own !== null) rows.push({ name: 'Her voice: first words of a reply made in', value: `${(own / 1000).toFixed(2)} s`, ok: own < 1300 });
  say('Testing animation');
  const fps = await testFrames();
  rows.push({ name: 'Animation', value: `${fps} frames a second`, ok: fps >= 30 });
  if (hear) {
    // Pause detection, recognition, then her voice. The phone's own needs about 0.2 s to start.
    const talk = own ?? 200;
    const cmd = 360 + hear.ms + talk;
    rows.push({ name: 'Estimated reply to a command', value: `${(cmd / 1000).toFixed(1)} s`, ok: cmd < 3000 });
    if (b) {
      // Thinking starts at the first short pause, while Nova makes sure that you have finished.
      const chat = Math.max(720, 360 + hear.ms + b.firstSentenceMs) + talk;
      rows.push({ name: 'Estimated reply in conversation', value: `${(chat / 1000).toFixed(1)} s${chat > 2350 ? ', with a short "hmm" or "let me think" before it' : ''}`, ok: chat < 3000 || own !== null });
    }
  }
  return rows;
}
