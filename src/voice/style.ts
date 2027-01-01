import type { Settings } from '../core/settings';
import { takeSentences } from '../core/text';
import type { Mood } from '../core/types';
import type { Robot } from './robot';

export interface NovaVoice { id: string; speaker: number; name: string; pitch: number; speed: number; robot?: Robot }
/** Nova's voices. All are made on the phone for free. They start from a lively human voice, made lower, and the robots add steps, metal and buzz. */
export const VOICES: readonly [NovaVoice, ...NovaVoice[]] = [
  { id: 'nova', speaker: 7, name: 'Cute, no robot', pitch: 0.9, speed: 1.04, robot: { hz: 185, step: 0, life: 1.1, metal: 0, tube: 2.2, buzz: 0, buzzHz: 70 } },
  { id: 'chip-b', speaker: 7, name: 'Cute little robot, soft', pitch: 0.9, speed: 1.04, robot: { hz: 185, step: 0.5, life: 1.15, metal: 0.2, tube: 2.2, buzz: 0.03, buzzHz: 70 } },
  { id: 'chip-a', speaker: 7, name: 'Cute little robot, clearer robot', pitch: 0.9, speed: 1.04, robot: { hz: 185, step: 1, life: 1.15, metal: 0.35, tube: 2.2, buzz: 0.07, buzzHz: 70 } },
  { id: 'chip-c', speaker: 7, name: 'Cute little robot, barely robot', pitch: 0.9, speed: 1.04, robot: { hz: 185, step: 0, life: 1.1, metal: 0.1, tube: 2.2, buzz: 0, buzzHz: 70 } },
  { id: 'chip', speaker: 7, name: 'Cute little robot, full robot', pitch: 0.9, speed: 1.04, robot: { hz: 185, step: 1.5, life: 1.15, metal: 0.7, tube: 2.2, buzz: 0.2, buzzHz: 70 } },
  { id: 'scout', speaker: 7, name: 'Friendly robot', pitch: 0.84, speed: 1, robot: { hz: 150, step: 2, life: 1, metal: 0.55, tube: 3.1, buzz: 0.12, buzzHz: 55 } },
  { id: 'atlas', speaker: 7, name: 'Big deep robot', pitch: 0.77, speed: 0.97, robot: { hz: 112, step: 2, life: 1, metal: 0.6, tube: 4.2, buzz: 0.1, buzzHz: 45 } },
  { id: 'bolt', speaker: 0, name: 'Guy robot', pitch: 1, speed: 1.06, robot: { hz: 135, step: 2, life: 1.3, metal: 0.6, tube: 2.7, buzz: 0.18, buzzHz: 60 } },
  { id: 'tin', speaker: 7, name: 'Extra metallic robot', pitch: 0.84, speed: 0.98, robot: { hz: 135, step: 3.5, life: 0.9, metal: 0.85, tube: 2.5, buzz: 0.32, buzzHz: 48 } },
  { id: 'jasper', speaker: 0, name: 'Easygoing human', pitch: 1, speed: 1.02 },
  { id: 'kiki', speaker: 7, name: 'Bright human', pitch: 1, speed: 1 },
];
export const ownVoice = (uri: string) => (uri === '' ? VOICES[0] : VOICES.find((v) => `nova:${v.id}` === uri));

/**
 * `pitch` is how fast the recording is played, so it also makes the voice smaller or bigger. `speed` is the
 * pace of the words, and `wobble` a small change of pitch that makes each time sound a little different.
 */
export interface Delivery { pitch: number; speed: number; pause: number; wobble: number }

/** How Nova says something: her personality sets the base, and what she is saying and feeling moves it. */
export function delivery(text: string, mood: Mood | undefined, personality: Settings['personality'], chance: () => number = Math.random): Delivery {
  const d = { cheerful: { pitch: 1.02, speed: 1.04, pause: 0.16 }, calm: { pitch: 0.97, speed: 0.92, pause: 0.3 }, cheeky: { pitch: 1.04, speed: 1.1, pause: 0.2 } }[personality];
  const lift = personality === 'calm' ? 0.5 : 1;
  let pitch = d.pitch;
  let speed = d.speed;
  let pause = d.pause;
  const excited = /!/.test(text) || mood === 'happy' || mood === 'dancing';
  if (excited) { pitch += 0.03 * lift; speed += 0.04 * lift; }
  if (/\?\s*$/.test(text)) {
    pitch += 0.015 * lift;
    if (mood === 'happy') pause += 0.3; // The beat before a punch line.
  }
  if (mood === 'error') { pitch -= 0.045; speed -= 0.07; }
  if (mood === 'confused') { pitch += 0.01; speed -= 0.05; }
  if (/^(?:hmm|ooh|aww|oh|um|whoa)\b/i.test(text)) speed -= 0.08;
  if (/\b(?:good night|sleep well|sweet dreams|rest well)\b/i.test(text)) { pitch -= 0.04; speed -= 0.14; pause += 0.1; }
  return { pitch, speed, pause, wobble: 1 + (chance() - 0.5) * 0.025 * lift };
}

/** Cuts a long reply into pieces. The first is short, so she can start talking while the rest is made. `first` is how short. */
export function pieces(text: string, first = 48, long = 110): string[] {
  const out: string[] = [];
  const { done, rest: tail } = takeSentences(`${text.trim()} `);
  for (const s of [...done, tail]) {
    let rest = s.trim();
    while (rest) {
      // The second has to be made while the short first one plays.
      const limit = out.length === 0 ? first : out.length === 1 && first < 40 ? 60 : long;
      let cut = -1;
      if (rest.length > limit) {
        const from = out.length ? Math.min(50, limit - 20) : 12;
        for (const m of rest.matchAll(/[,;:](?=\s)/g)) if (m.index >= from && rest.length - m.index > 12 && (cut < 0 || m.index < limit)) cut = m.index + 1;
        // No comma near enough: stop where a speaker would take a breath anyway.
        if (!out.length && (cut < 0 || cut > limit)) {
          for (const m of rest.matchAll(/\s(?=(?:and|but|because|so|that|which|who|when|where|while|if|with|from|for|to|of|in|on|at|by|into|until|like|than|called|can|could|will|would|may|might|is|are|was|were|has|have|had)\s)/gi)) if (m.index >= 16 && m.index <= limit && rest.length - m.index > 12) cut = m.index;
        }
      }
      out.push((cut < 0 ? rest : rest.slice(0, cut)).trim());
      rest = cut < 0 ? '' : rest.slice(cut).trim();
    }
  }
  // "Hi!" on its own sounds clipped, so very short sentences stay with the next one.
  return out.reduce<string[]>((a, p) => {
    const last = a.at(-1);
    if (last !== undefined && last.length < 16 && last.length + p.length < 70) a[a.length - 1] = `${last} ${p}`;
    else a.push(p);
    return a;
  }, []);
}
