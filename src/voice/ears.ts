import type { EngineConfig } from './engine';
import type { FromWorker, ToWorker } from './voice.worker';
import { speechProgram } from './wasm';

export type MicState = 'off' | 'starting' | 'live' | 'blocked' | 'interrupted' | 'unavailable';

export interface EarsEvents {
  onWorker(m: FromWorker): void;
  onMic(s: MicState, detail?: string): void;
  /** Nova is talking, perhaps through the microphone's audio connection. */
  busy?(): boolean;
}

/** Owns the microphone and the speech worker. The microphone is only opened from a tap. */
export class Ears {
  private worker: Worker | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: MessagePort | null = null;
  private ready = false;
  private wanted: 'off' | 'wake' | 'listen' = 'off';
  mic: MicState = 'off';

  constructor(private base: string, private ev: EarsEvents) {}

  get engineReady(): boolean {
    return this.ready;
  }

  startEngine(config: EngineConfig): void {
    this.stopEngine();
    this.lostPort = false;
    const channel = new MessageChannel();
    this.sink = channel.port2;
    this.worker = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      if (e.data.type === 'ready') {
        this.ready = true;
        this.send({ type: 'mode', mode: this.wanted });
      }
      if (e.data.type === 'failed') this.ready = false;
      this.ev.onWorker(e.data);
    };
    this.worker.onerror = (e) => {
      this.ready = false;
      this.ev.onWorker({ type: 'failed', message: e.message || 'The speech engine stopped' });
    };
    const worker = this.worker;
    void speechProgram().then((program) => {
      if (this.worker === worker) worker.postMessage({ type: 'init', base: this.base, config, port: channel.port1, program } satisfies ToWorker, [channel.port1]);
    });
    this.connectSink();
  }

  stopEngine(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
  }

  /** The audio connection can only be handed over once, so a restarted engine needs a fresh node. */
  private connectSink(): void {
    if (!this.node || !this.sink) return;
    this.node.port.postMessage({ port: this.sink }, [this.sink]);
    this.sink = null;
  }

  /** The microphone's audio connection also plays sound, and runs for sure while it listens. */
  output(): AudioContext | null {
    return this.mic === 'live' ? this.ctx : null;
  }

  async openMic(): Promise<boolean> {
    if (this.mic === 'live' && this.ctx?.state === 'running') return true;
    this.closeMic();
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
      this.set('unavailable', 'This browser has no microphone support here');
      return false;
    }
    this.set('starting');
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    // The microphone was closed again while the phone was still opening it.
    const drop = (s: MediaStream) => { s.getTracks().forEach((t) => t.stop()); return false; };
    try {
      const resumed = ctx.resume();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (this.ctx !== ctx) return drop(stream);
      this.stream = stream;
      await resumed;
      await ctx.audioWorklet.addModule(new URL('mic-worklet.js', this.base).toString());
      if (this.ctx !== ctx) return drop(stream);
      const source = ctx.createMediaStreamSource(stream);
      this.node = new AudioWorkletNode(ctx, 'mic-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      source.connect(this.node);
      // Safari only runs nodes that lead to the speaker. This one outputs silence.
      this.node.connect(ctx.destination);
      this.rewire();
      this.connectSink();
      this.node.port.postMessage({ on: true });
      const track = stream.getAudioTracks()[0];
      const mine = (f: () => void) => () => { if (this.ctx === ctx) f(); };
      track?.addEventListener('ended', mine(() => this.interrupted('The microphone was turned off by the phone')));
      track?.addEventListener('mute', mine(() => this.interrupted('Another app is using the microphone')));
      track?.addEventListener('unmute', mine(() => { if (this.mic === 'interrupted' && !document.hidden) void this.resume(); }));
      ctx.addEventListener('statechange', () => {
        if (this.ctx !== ctx) return;
        if (ctx.state === 'running' && this.mic === 'interrupted' && track?.readyState === 'live' && !track.muted) this.set('live');
        else if (ctx.state !== 'running' && ctx.state !== 'closed') this.interrupted('Listening was paused by the phone');
      });
      this.set('live');
      return true;
    } catch (e) {
      if (this.ctx !== ctx) return false;
      const name = e instanceof DOMException ? e.name : '';
      // iOS 26 can lose the microphone until the app is closed, and reports it as if access were denied.
      const stuck = e instanceof DOMException && /AVAudioSession/i.test(e.message);
      this.closeMic();
      if (stuck) this.set('unavailable', 'The phone lost its microphone. Close Nova completely and open her again');
      else if (name === 'NotAllowedError' || name === 'SecurityError') this.set('blocked', 'Microphone access is off for this app');
      else this.set('unavailable', name === 'NotFoundError' ? 'No microphone was found' : 'The microphone could not start');
      return false;
    }
  }

  /** Tries to carry on after a call or another app. Returns false when a tap is needed. */
  async resume(): Promise<boolean> {
    const track = this.stream?.getAudioTracks()[0];
    if (!this.ctx || !track || track.readyState !== 'live') return false;
    try {
      await Promise.race([this.ctx.resume(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 1500))]);
    } catch {
      return false;
    }
    if ((this.ctx.state as string) === 'running' && !track.muted) {
      this.set('live');
      return true;
    }
    return false;
  }

  private interrupted(why: string): void {
    if (this.mic === 'live') this.set('interrupted', why);
  }

  closeMic(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.node && this.worker) {
      // The port went with the old node, so the engine has to be given a new one.
      this.node.port.postMessage({ on: false });
      this.lostPort = true;
    }
    this.node?.disconnect();
    this.node = null;
    const c = this.ctx;
    this.ctx = null;
    if (c && c.state !== 'closed') {
      // The microphone is already off. The connection closes once she has finished her sentence.
      const end = () => { if (this.ev.busy?.() && c.state === 'running') setTimeout(end, 400); else void c.close().catch(() => {}); };
      end();
    }
    if (this.mic !== 'off') this.set('off');
  }

  /** True when the microphone was closed after being wired up. */
  private lostPort = false;
  private rewire(): void {
    if (!this.lostPort || !this.worker) return;
    this.lostPort = false;
    const channel = new MessageChannel();
    this.sink = channel.port2;
    this.worker.postMessage({ type: 'port', port: channel.port1 } satisfies ToWorker, [channel.port1]);
  }

  mode(m: 'off' | 'wake' | 'listen'): void {
    this.wanted = m === 'listen' ? 'wake' : m;
    if (this.ready) this.send({ type: 'mode', mode: m });
  }

  gate(on: boolean): void {
    if (this.ready) this.send({ type: 'gate', on });
  }

  selfTest(samples: Float32Array): void {
    this.send({ type: 'selftest', samples });
  }

  private send(m: ToWorker): void {
    this.worker?.postMessage(m);
  }

  private set(s: MicState, detail?: string): void {
    this.mic = s;
    this.ev.onMic(s, detail);
  }
}
