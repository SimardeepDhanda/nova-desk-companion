export interface SherpaModule {
  FS: { writeFile(path: string, data: Uint8Array | string): void; unlink(path: string): void };
  HEAPU8: Uint8Array;
}
declare function SherpaOnnx(opts: { wasmBinary?: ArrayBuffer; instantiateWasm?: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => object; print?: (s: string) => void; printErr?: (s: string) => void }): Promise<SherpaModule>;
export default SherpaOnnx;
