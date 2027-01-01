/**
 * Turns a clear human voice into a robot with feelings, the kind from a TV show. The rise and fall of the
 * speech stays, because that carries the personality. What changes is how high it is, how it moves from note
 * to note (in steps, like a machine choosing them) and a light ring of metal around it. With no steps, metal
 * or buzz, all that is left is the same person with a lower voice.
 */
export interface Robot {
  /** Middle of the voice in hertz, as heard. A child is near 300, a woman 200, a man 110. */
  hz: number;
  /** Size of the steps between notes, in semitones. 0 glides like a person. */
  step: number;
  /** How much of the original rise and fall stays. 1 is all of it. */
  life: number;
  /** Strength of the metal tube sound, 0 to 1, and its length in milliseconds. */
  metal: number;
  tube: number;
  /** Strength and speed of the electric buzz. */
  buzz: number;
  buzzHz: number;
}

/** Pitch for every 5 ms: hertz, or 0 where there is no tone, such as in "s". */
export function pitchOf(x: Float32Array, rate: number, low = 80, high = 480): Float32Array {
  // Half the samples are plenty to hear the tone, and a quarter of the work.
  const n = x.length >> 1;
  const y = new Float32Array(n);
  for (let i = 1; i < n; i++) y[i] = (x[2 * i - 1]! + 2 * x[2 * i]! + (x[2 * i + 1] ?? 0)) / 4;
  const r = rate / 2;
  const hop = Math.round(r * 0.005);
  const win = Math.round(r * 0.025);
  const from = Math.floor(r / high);
  const to = Math.ceil(r / low);
  const frames = Math.ceil(n / hop);
  const out = new Float32Array(frames);
  let top = 0;
  for (const v of y) top = Math.max(top, Math.abs(v));
  const corr = new Float32Array(to + 2);
  for (let f = 0; f < frames; f++) {
    const a = Math.max(0, f * hop - ((win + to) >> 1));
    if (a + win + to >= n) continue;
    let e0 = 0;
    for (let i = a; i < a + win; i++) e0 += y[i]! ** 2;
    if (Math.sqrt(e0 / win) < top * 0.02) continue;
    let best = 0;
    for (let lag = from; lag <= to; lag++) {
      let c = 0;
      let e = 0;
      for (let i = a; i < a + win; i++) { const v = y[i + lag]!; c += y[i]! * v; e += v * v; }
      corr[lag] = c / Math.sqrt(e0 * e + 1e-12);
      best = Math.max(best, corr[lag]!);
    }
    if (best < 0.55) continue;
    // The shortest wave that fits nearly as well as the best one, or it would come out an octave low.
    for (let lag = from + 1; lag < to; lag++) if (corr[lag]! > best * 0.9 && corr[lag]! >= corr[lag - 1]! && corr[lag]! >= corr[lag + 1]!) {
      // The true length lies between two samples. Without this the pitch moves in tiny steps.
      const bend = corr[lag - 1]! - 2 * corr[lag]! + corr[lag + 1]!;
      out[f] = r / (lag + (bend ? (0.5 * (corr[lag - 1]! - corr[lag + 1]!)) / bend : 0));
      break;
    }
  }
  return out.map((_, i) => {
    const near = [out[i - 2], out[i - 1], out[i], out[i + 1], out[i + 2]].map((v) => v ?? 0).sort((p, q) => p - q);
    return near[2]!;
  });
}

/** `played` is how fast the result will be played, which also moves its pitch. */
export function robot(x: Float32Array, rate: number, by: Robot, played = 1): Float32Array {
  const f0 = pitchOf(x, rate);
  const hop = Math.round(rate / 2 * 0.005) * 2;
  const at = (i: number) => f0[Math.min(f0.length - 1, Math.round(i / hop))] ?? 0;
  /** The pitch at any moment, averaged over its 25 ms, so that it glides. */
  const glide = (i: number) => {
    let sum = 0;
    let all = 0;
    for (let f = Math.ceil(i / hop - 3); f <= i / hop + 3; f++) {
      const v = f0[f] ?? 0;
      const w = 3 - Math.abs(f - i / hop);
      if (v > 0 && w > 0) { sum += v * w; all += w; }
    }
    return all ? sum / all : 0;
  };
  const tones = [...f0].filter((v) => v > 0).sort((a, b) => a - b);
  const mid = tones[tones.length >> 1] ?? 200;

  // Where each wave of the voice begins.
  const marks: { at: number; size: number; hz: number }[] = [];
  for (let i = 0; i < x.length;) {
    const hz = at(i);
    const size = Math.round(rate / (hz || 200));
    let peak = i;
    if (hz) {
      const before = marks.at(-1);
      const reach = Math.round(size * (before?.hz ? 0.2 : 0.5));
      if (before?.hz) {
        // Each wave is lined up with the one before by its shape. Going by the loudest point alone sounds rough.
        let best = -Infinity;
        for (let j = Math.max(0, i - reach); j < Math.min(x.length, i + reach); j++) {
          let same = 0;
          let power = 1e-9;
          for (let n = -size >> 1; n < size >> 1; n += 2) { const v = x[j + n] ?? 0; same += v * (x[before.at + n] ?? 0); power += v * v; }
          const fit = same / Math.sqrt(power);
          if (fit > best) { best = fit; peak = j; }
        }
      } else for (let j = Math.max(0, i - reach); j < Math.min(x.length, i + reach); j++) if (x[j]! > x[peak]!) peak = j;
    }
    marks.push({ at: peak, size, hz });
    i = Math.max(peak + size, i + (size >> 1));
  }

  // Lay the same waves down again at the robot's own notes. Hiss and clicks keep their place.
  const out = new Float32Array(x.length);
  let note = 0;
  for (let t = 0, k = 0; t < x.length;) {
    while (k + 1 < marks.length && Math.abs(marks[k + 1]!.at - t) <= Math.abs(marks[k]!.at - t)) k++;
    const m = marks[k]!;
    for (let j = -m.size; j < m.size; j++) {
      const to = Math.round(t) + j;
      if (to >= 0 && to < out.length) out[to]! += (x[m.at + j] ?? 0) * (0.5 + 0.5 * Math.cos((Math.PI * j) / m.size));
    }
    if (m.hz) {
      let semis = 12 * Math.log2((glide(t) || m.hz) / mid) * by.life;
      // It stays on a note until the voice has clearly moved to another, so it does not flutter between two.
      if (by.step) { if (Math.abs(semis - note) > by.step * 0.65) note = Math.round(semis / by.step) * by.step; semis = note; }
      t += rate / ((by.hz / played) * 2 ** (semis / 12));
    } else t += m.size;
  }

  // A short metal tube: the sound comes back a moment later, a little softer each time, from two lengths.
  const d1 = Math.round((by.tube / 1000) * rate * played);
  const d2 = Math.round(d1 * 1.37);
  const ring = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) {
    const back = 0.5 * (ring[i - d1] ?? 0) + 0.35 * (ring[i - d2] ?? 0);
    ring[i] = out[i]! + by.metal * back;
  }
  const turn = (2 * Math.PI * by.buzzHz) / played / rate;
  for (let i = 0; i < ring.length; i++) ring[i]! *= 1 - by.buzz + by.buzz * Math.sin(turn * i);
  return ring;
}
