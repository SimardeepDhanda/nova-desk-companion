import type { Wllama } from '@wllama/wllama';
import type { Brain, ChatTurn } from '../core/assistant';
import type { ModelStore } from '../core/models';
import type { CrashGuard } from './guard';

export type ModelId = 'lfm' | 'smol';
export const MODEL_FILE: Record<ModelId, string> = { lfm: 'lfm.gguf', smol: 'smol.gguf' };

/** The backup model is so small that it needs examples to hold Nova's tone. */
const EXAMPLES: ChatTurn[] = [
  { role: 'user', content: 'Why is the sky blue?' },
  { role: 'assistant', content: 'Sunlight bounces off tiny bits of air, and blue light bounces the most. So the sky glows blue!' },
  { role: 'user', content: 'I feel tired today.' },
  { role: 'assistant', content: 'Aw, that sounds rough. Maybe take a short break and drink some water?' },
];

/** How the next question always begins, read in advance along with whatever comes before it. */
const ASK = '<|im_start|>user\n';

/** Both models use this layout. */
export function layout(turns: ChatTurn[]): string {
  // Special tokens inside a question would let it pretend to be another speaker.
  return turns.map((t) => `<|im_start|>${t.role}\n${t.content.replace(/<\|[^>]*\|>/g, '')}<|im_end|>\n`).join('');
}

interface Saved { text: string; state: Uint8Array }

export interface BrainStats { firstTokenMs: number; readTokens: number; tokensPerSecond: number; tokens: number }

/** The library's own file storage is never used, and looking for it would fail on some older phones. */
const NO_STORE = {
  isSupported: () => true, read: async () => null, write: async () => {}, getSize: async () => -1, list: async () => [], delete: async () => {},
};

/** Runs a small language model on this device with llama.cpp compiled to WebAssembly. */
export class LocalBrain implements Brain {
  private llm: Wllama | null = null;
  private st: ReturnType<Brain['state']> = 'off';
  private running: Promise<void> = Promise.resolve();
  /** The model's memory right after the fixed instructions, so a reply only has to read the question. */
  private start: Saved | null = null;
  /** The same, with the last exchange included, for follow-up questions. */
  private recent: Saved | null = null;
  model: ModelId | null = null;
  loadMs = 0;
  lastStats: BrainStats | null = null;
  error = '';

  constructor(private store: ModelStore, private guard: CrashGuard, private onState: () => void) {}

  state(): ReturnType<Brain['state']> {
    return this.st;
  }

  setMissing(): void {
    this.to('missing');
  }

  private to(s: ReturnType<Brain['state']>): void {
    this.st = s;
    this.onState();
  }

  async load(id: ModelId, gpu: boolean, prompt: ChatTurn[]): Promise<void> {
    await this.unload();
    this.to('loading');
    this.guard.begin(`brain:${id}:${gpu ? 'gpu' : 'cpu'}`);
    const t = performance.now();
    try {
      const [{ CacheManager, Wllama, LoggerWithoutDebug }, { default: main }, { default: compat }, blob] = await Promise.all([
        import('@wllama/wllama'),
        import('@wllama/wllama/esm/wasm/wllama.wasm?url'),
        import('@wllama/wllama-compat/wasm/wllama.wasm?url'),
        this.store.blob(id, MODEL_FILE[id]),
      ]);
      const abs = (u: string) => new URL(u, location.href).toString();
      const llm = new Wllama({ default: abs(main) }, { suppressNativeLog: true, logger: LoggerWithoutDebug, cacheManager: new CacheManager([NO_STORE]) });
      // Safari needs this build. Without this line the library would fetch it from a public CDN.
      llm.setCompat({ wasm: abs(compat) });
      this.llm = llm;
      await llm.loadModel([blob], { n_ctx: 1024, n_batch: 256, n_threads: 1, n_gpu_layers: gpu ? 99 : 0 });
      this.model = id;
      // LFM2.5 can't rewind like other models, so without this it would reread the instructions every time.
      this.start = await this.read(layout(this.fixed(prompt)) + ASK);
      // One short answer in private, because the first run is the slowest.
      await this.run([...prompt, { role: 'user', content: 'Hi' }], () => {}, new AbortController().signal, 2);
      this.loadMs = performance.now() - t;
      this.lastStats = null;
      this.error = '';
      this.to('ready');
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      await this.llm?.exit().catch(() => {});
      this.llm = null;
      this.model = null;
      this.to('error');
      throw e;
    } finally {
      this.guard.end();
    }
  }

  async unload(): Promise<void> {
    await this.running.catch(() => {});
    await this.llm?.exit().catch(() => {});
    this.llm = null;
    this.start = null;
    this.recent = null;
    this.model = null;
    this.to('off');
  }

  private async read(text: string): Promise<Saved> {
    await this.llm!.createCompletion({ prompt: text, max_tokens: 1, stream: false });
    return { text, state: await this.llm!.saveSlotState() };
  }

  private async rewind(text: string): Promise<void> {
    const s = [this.recent, this.start].find((x) => x && text.startsWith(x.text));
    if (s) await this.llm!.restoreSlotState(s.state);
  }

  /** Rereads the finished exchange while Nova is still talking, so a follow-up question is quick too. */
  prepare(messages: ChatTurn[]): void {
    this.running = this.running.then(async () => {
      if (!this.llm || this.st !== 'ready') return;
      const i = messages.findIndex((m) => m.role !== 'system');
      const text = layout(this.fixed(messages.slice(0, i))) + layout(messages.slice(i)) + ASK;
      await this.rewind(text);
      this.recent = await this.read(text);
    }).catch(() => { this.recent = null; });
  }

  private fixed(system: ChatTurn[]): ChatTurn[] {
    return this.model === 'smol' ? [...system, ...EXAMPLES] : system;
  }

  async generate(messages: ChatTurn[], onText: (piece: string) => void, signal: AbortSignal): Promise<void> {
    const before = this.running.catch(() => {});
    const mine = before.then(() => (signal.aborted ? undefined : this.run(messages, onText, signal, 90)));
    this.running = mine.then(() => {}, () => {});
    await mine;
  }

  private async run(messages: ChatTurn[], onText: (piece: string) => void, signal: AbortSignal, max: number): Promise<void> {
    if (!this.llm) throw new Error('No model is loaded');
    const i = messages.findIndex((m) => m.role !== 'system');
    const text = `${layout(this.fixed(messages.slice(0, i)))}${layout(messages.slice(i))}<|im_start|>assistant\n`;
    const t = performance.now();
    let first = 0;
    let n = 0;
    let read = 0;
    try {
      await this.rewind(text);
      await this.llm.createCompletion({
        prompt: text, stream: true, max_tokens: max, abortSignal: signal,
        ...(this.model === 'lfm' ? { temperature: 0.3, top_k: 50 } : { temperature: 0.3, top_k: 40, top_p: 0.9 }),
        onData: (c) => {
          if (c.timings) read = c.timings.prompt_n;
          const d = c.choices[0]?.text;
          if (!d || signal.aborted) return;
          if (!first) first = performance.now();
          n++;
          onText(d);
        },
      });
    } catch (e) {
      if (!signal.aborted) throw e;
    } finally {
      if (first && n > 1) this.lastStats = { firstTokenMs: first - t, readTokens: read, tokensPerSecond: (n - 1) / ((performance.now() - first) / 1000), tokens: n };
    }
  }
}
