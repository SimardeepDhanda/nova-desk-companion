import wasmUrl from './vendor/sherpa.wasm?url';
import SherpaOnnx, { type SherpaModule } from './vendor/sherpa-wasm.js';

let compiled: Promise<WebAssembly.Module | null> | null = null;

/** Hearing and speaking run the same program in two workers. Compiling it once here saves the phone a second copy. */
export function speechProgram(): Promise<WebAssembly.Module | null> {
  compiled ??= fetch(wasmUrl).then(async (r) => (r.ok ? WebAssembly.compile(await r.arrayBuffer()) : null)).catch(() => null).then((m) => {
    if (!m) compiled = null; // Try again next time. Until then, the workers load it themselves.
    return m;
  });
  return compiled;
}

/** Called inside a worker. */
export async function startProgram(program: WebAssembly.Module | null): Promise<SherpaModule> {
  const quiet = { print: () => {}, printErr: () => {} };
  if (program) {
    return SherpaOnnx({ ...quiet, instantiateWasm: (imports, done) => {
      void WebAssembly.instantiate(program, imports).then((i) => done(i, program));
      return {};
    } });
  }
  const r = await fetch(wasmUrl);
  if (!r.ok) throw new Error('Speech engine could not load');
  return SherpaOnnx({ ...quiet, wasmBinary: await r.arrayBuffer() });
}
