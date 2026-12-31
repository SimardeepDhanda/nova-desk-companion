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

export interface BrainStats { firstTokenMs: number; tokensPerSecond: number; tokens: number }

/** Runs a small language model on this device with llama.cpp compiled to WebAssembly. */
export class LocalBrain implements Brain {
  private llm: Wllama | null = null;
  private st: ReturnType<Brain['state']> = 'off';
  private running: Promise<void> = Promise.resolve();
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
      const [{ Wllama, LoggerWithoutDebug }, { default: main }, { default: compat }, blob] = await Promise.all([
        import('@wllama/wllama'),
        import('@wllama/wllama/esm/wasm/wllama.wasm?url'),
        import('@wllama/wllama-compat/wasm/wllama.wasm?url'),
        this.store.blob(id, MODEL_FILE[id]),
      ]);
      const abs = (u: string) => new URL(u, location.href).toString();
      const llm = new Wllama({ default: abs(main) }, { suppressNativeLog: true, logger: LoggerWithoutDebug });
      // Safari needs this build. Without this line the library would fetch it from a public CDN.
      llm.setCompat({ wasm: abs(compat) });
      this.llm = llm;
      await llm.loadModel([blob], { n_ctx: 1024, n_batch: 256, n_threads: 1, n_gpu_layers: gpu ? 99 : 0 });
      this.model = id;
      // Reading the fixed instructions now means a reply only has to read the question.
      await this.run([...prompt, { role: 'user', content: 'Hi' }], () => {}, new AbortController().signal, 1);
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
    this.model = null;
    this.to('off');
  }

  async generate(messages: ChatTurn[], onText: (piece: string) => void, signal: AbortSignal): Promise<void> {
    const before = this.running.catch(() => {});
    const mine = before.then(() => (signal.aborted ? undefined : this.run(messages, onText, signal, 90)));
    this.running = mine.then(() => {}, () => {});
    await mine;
  }

  private async run(messages: ChatTurn[], onText: (piece: string) => void, signal: AbortSignal, max: number): Promise<void> {
    if (!this.llm) throw new Error('No model is loaded');
    const [system, ...rest] = messages;
    const full = this.model === 'smol' ? [system!, ...EXAMPLES, ...rest] : messages;
    const t = performance.now();
    let first = 0;
    let n = 0;
    try {
      await this.llm.createChatCompletion({
        messages: full, stream: true, max_tokens: max, cache_prompt: true, abortSignal: signal,
        ...(this.model === 'lfm' ? { temperature: 0.3, top_k: 50 } : { temperature: 0.3, top_k: 40, top_p: 0.9 }),
        onData: (c) => {
          const d = c.choices[0]?.delta?.content;
          if (!d || signal.aborted) return;
          if (!first) first = performance.now();
          n++;
          onText(d);
        },
      });
    } catch (e) {
      if (!signal.aborted) throw e;
    } finally {
      if (first && n > 1) this.lastStats = { firstTokenMs: first - t, tokensPerSecond: (n - 1) / ((performance.now() - first) / 1000), tokens: n };
    }
  }
}
