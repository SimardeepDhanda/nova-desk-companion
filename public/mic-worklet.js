// Turns microphone audio into 16 kHz mono and hands it to the speech worker, 100 ms at a time.
// Nothing is stored or sent anywhere else.
class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    // Low-pass filter so that sound above 8 kHz doesn't fold back into speech.
    const taps = this.step > 1.01 ? 31 : 1;
    const fc = Math.min(0.5, 7200 / sampleRate);
    this.h = new Float32Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const n = i - (taps - 1) / 2;
      const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
      const w = taps === 1 ? 1 : 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1));
      this.h[i] = sinc * w;
      sum += this.h[i];
    }
    for (let i = 0; i < taps; i++) this.h[i] /= sum;
    this.buf = new Float32Array(0);
    this.pos = 0;
    this.out = new Float32Array(1600);
    this.n = 0;
    this.on = false;
    this.port.onmessage = (e) => {
      if (e.data.port) this.sink = e.data.port;
      if ('on' in e.data) {
        this.on = e.data.on;
        this.buf = new Float32Array(0);
        this.pos = 0;
        this.n = 0;
      }
    };
  }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x || !this.on || !this.sink) return true;
    const b = new Float32Array(this.buf.length + x.length);
    b.set(this.buf);
    b.set(x, this.buf.length);
    const taps = this.h.length;
    while (Math.floor(this.pos) + taps + 1 <= b.length) {
      const i = Math.floor(this.pos);
      const f = this.pos - i;
      let a = 0;
      let c = 0;
      for (let k = 0; k < taps; k++) {
        a += b[i + k] * this.h[k];
        c += b[i + k + 1] * this.h[k];
      }
      this.out[this.n++] = a + (c - a) * f;
      this.pos += this.step;
      if (this.n === this.out.length) {
        const full = this.out;
        this.sink.postMessage(full, [full.buffer]);
        this.out = new Float32Array(1600);
        this.n = 0;
      }
    }
    const used = Math.floor(this.pos);
    this.buf = b.slice(used);
    this.pos -= used;
    return true;
  }
}
registerProcessor('mic-tap', MicTap);
