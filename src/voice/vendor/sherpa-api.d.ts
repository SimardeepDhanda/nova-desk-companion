import type { SherpaModule } from './sherpa-wasm';
export interface OnlineStream { acceptWaveform(rate: number, s: Float32Array): void; free(): void }
export interface OfflineStream { acceptWaveform(rate: number, s: Float32Array): void; free(): void }
export interface Kws {
  createStream(): OnlineStream; isReady(s: OnlineStream): boolean; decode(s: OnlineStream): void; reset(s: OnlineStream): void;
  getResult(s: OnlineStream): { keyword: string }; free(): void;
}
export interface Vad { acceptWaveform(s: Float32Array): void; isDetected(): boolean; isEmpty(): boolean; pop(): void; reset(): void; free(): void }
export declare class OfflineRecognizer {
  constructor(config: unknown, module: SherpaModule);
  createStream(): OfflineStream; decode(s: OfflineStream): void; getResult(s: OfflineStream): { text: string }; free(): void;
}
export declare function createVad(module: SherpaModule, config: unknown): Vad;
export declare function createKws(module: SherpaModule, config: unknown): Kws;
export declare class OfflineTts {
  constructor(config: unknown, module: SherpaModule);
  readonly sampleRate: number;
  generateWithConfig(text: string, config: { sid: number; speed: number; silenceScale?: number; phonemeCodepoints?: number[][] }): { samples: Float32Array<ArrayBuffer>; sampleRate: number };
  free(): void;
}
