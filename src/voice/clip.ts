/** A spoken line, ready to play. `beats` are the moments where the mouth opens, and how widely. */
export interface Clip { samples: Float32Array<ArrayBuffer>; rate: number; beats: { at: number; size: number }[] }

const LOUD = 0.15;

/** Trims the silence, evens out the loudness so quiet lines carry across a desk, and finds the syllables. */
export function polish(raw: Float32Array, rate: number): Clip {
  let peak = 0;
  for (const v of raw) peak = Math.max(peak, Math.abs(v));
  const edge = Math.max(0.006, peak * 0.02);
  let a = 0;
  let b = raw.length;
  while (a < b && Math.abs(raw[a]!) < edge) a++;
  while (b > a && Math.abs(raw[b - 1]!) < edge) b--;
  a = Math.max(0, a - Math.round(rate * 0.015));
  b = Math.min(raw.length, b + Math.round(rate * 0.06));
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
