/** A spoken line, ready to play. `beats` are the moments where the mouth opens, and how widely. */
export interface Clip { samples: Float32Array<ArrayBuffer>; rate: number; beats: { at: number; size: number }[] }

const LOUD = 0.15;

/** What iPhones play at. A clip already at this rate is played untouched. */
export const PLAY_RATE = 48_000;

/**
 * Changes the sample rate without adding anything that was not there. Browsers do this roughly, by drawing straight
 * lines between the samples, and that is heard as a faint hiss around every word.
 */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const d = gcd(from, to);
  const up = to / d;
  const down = from / d;
  const half = 24;
  const cut = 0.94 * Math.min(1, to / from);
  // One short filter for each place a new sample can fall between two old ones.
  const bank = Array.from({ length: up }, (_, p) => {
    const f = new Float32Array(2 * half);
    let sum = 0;
    for (let i = 0; i < f.length; i++) {
      const t = i - half + 1 - p / up;
      const w = Math.cos((Math.PI * t) / (2 * (half + 1))) ** 2;
      f[i] = (t ? Math.sin(Math.PI * cut * t) / (Math.PI * t) : cut) * w;
      sum += f[i]!;
    }
    return f.map((v) => v / sum);
  });
  const out = new Float32Array(Math.floor((x.length * up) / down));
  for (let n = 0; n < out.length; n++) {
    const at = n * down;
    const i = Math.floor(at / up);
    const f = bank[at % up]!;
    let v = 0;
    for (let k = 0; k < f.length; k++) v += f[k]! * (x[i - half + 1 + k] ?? 0);
    out[n] = v;
  }
  return out;
}

/** Trims the silence, evens out the loudness so quiet lines carry across a desk, and finds the syllables. */
export function polish(raw: Float32Array, rate: number): Clip {
  let peak = 0;
  for (const v of raw) peak = Math.max(peak, Math.abs(v));
  const edge = Math.max(0.006, peak * 0.02);
  let a = 0;
  let b = raw.length;
  while (a < b && Math.abs(raw[a]!) < edge) a++;
  while (b > a && Math.abs(raw[b - 1]!) < edge) b--;
  a = Math.max(0, a - Math.round(rate * 0.05));
  b = Math.min(raw.length, b + Math.round(rate * 0.1));
  const samples = raw.slice(a, b) as Float32Array<ArrayBuffer>;

  const step = Math.round(rate * 0.02);
  const env: number[] = [];
  for (let i = 0; i < samples.length; i += step) {
    let sum = 0;
    const end = Math.min(samples.length, i + step);
    for (let j = i; j < end; j++) sum += samples[j]! ** 2;
    env.push(Math.sqrt(sum / (end - i)));
  }
  const top = Math.max(1e-4, ...env);
  const spoken = env.filter((v) => v > top * 0.1);
  const level = Math.sqrt(spoken.reduce((n, v) => n + v * v, 0) / Math.max(1, spoken.length));
  const gain = Math.min(6, LOUD / Math.max(1e-4, level));
  const fade = Math.round(rate * 0.008);
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i]! * gain;
    const size = Math.abs(v);
    // Anything over 0.7 is rounded off instead of cut, which would crackle.
    const soft = size > 0.7 ? Math.sign(v) * (0.7 + 0.28 * Math.tanh((size - 0.7) / 0.28)) : v;
    samples[i] = soft * Math.min(1, i / fade, (samples.length - 1 - i) / fade);
  }

  const beats: Clip['beats'] = [];
  for (let i = 0; i < env.length; i++) {
    const v = env[i]! / top;
    if (v < 0.22 || v < (env[i - 1] ?? 0) / top || v <= (env[i + 1] ?? 0) / top) continue;
    const at = Math.max(0, (i - 2) * 0.02);
    const last = beats.at(-1);
    if (last && at - last.at < 0.12) { if (v > last.size) last.size = v; } else beats.push({ at, size: v });
  }
  return { samples, rate, beats };
}
