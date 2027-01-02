import type { Settings } from '../core/settings';
import { takeSentences } from '../core/text';
import type { Mood } from '../core/types';
import type { GroupId } from '../core/models';

/** `group` holds the voice itself. The word list they share is in `voice`. */
export interface NovaVoice { id: string; group: GroupId; name: string; speed: number }
/** Nova's voices: real people, learned by a small free model that runs on the phone. They are played just as they are, with no effects. */
export const VOICES: readonly [NovaVoice, ...NovaVoice[]] = [
  { id: 'claire', group: 'voice', name: 'Clear and lively', speed: 1 },
  { id: 'sam', group: 'voice-sam', name: 'Sam, neither man nor woman', speed: 1 },
  { id: 'guy', group: 'voice-guy', name: 'Friendly guy', speed: 1 },
];
export const ownVoice = (uri: string) => (uri === '' ? VOICES[0] : VOICES.find((v) => `nova:${v.id}` === uri));

/** `speed` is the pace of the words, and `pause` the breath after them, in seconds. */
export interface Delivery { speed: number; pause: number }

/** How Nova says something: her personality sets the base, and what she is saying and feeling moves it. */
export function delivery(text: string, mood: Mood | undefined, personality: Settings['personality']): Delivery {
  const d = { cheerful: { speed: 1, pause: 0.2 }, calm: { speed: 0.9, pause: 0.32 }, cheeky: { speed: 1.06, pause: 0.22 } }[personality];
  let { speed, pause } = d;
  if (/!/.test(text) || mood === 'happy' || mood === 'dancing') speed += personality === 'calm' ? 0.01 : 0.03;
  if (/\?\s*$/.test(text) && mood === 'happy') pause += 0.3; // The beat before a punch line.
  if (mood === 'error') speed -= 0.05;
  if (mood === 'confused') speed -= 0.04;
  if (/^(?:hmm|ooh|aww|oh|um|whoa)\b/i.test(text)) speed -= 0.08;
  if (/\b(?:good night|sleep well|sweet dreams|rest well)\b/i.test(text)) { speed -= 0.12; pause += 0.1; }
  return { speed, pause };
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
