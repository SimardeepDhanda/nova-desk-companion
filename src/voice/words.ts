import vocab from './vocab.json';

const SCORES = vocab as Record<string, number>;
const LONGEST = Math.max(...Object.keys(SCORES).map((k) => k.length));

/** Upper case letters only: all that these speech models can write. Digits must be spelled out. */
export function spokenForm(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[\u2019]/g, "'").replace(/[^A-Z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Best split of a phrase into the model's word pieces (Viterbi over a unigram vocabulary). */
export function pieces(phrase: string): string[] | null {
  const spoken = spokenForm(phrase);
  if (!spoken) return null;
  const s = `▁${spoken.replace(/ /g, '▁')}`;
  const best = Array<number>(s.length + 1).fill(-Infinity);
  const from = Array<number>(s.length + 1).fill(-1);
  best[0] = 0;
  for (let i = 0; i < s.length; i++) {
    if (best[i] === -Infinity) continue;
    for (let j = i + 1; j <= Math.min(s.length, i + LONGEST); j++) {
      const score = SCORES[s.slice(i, j)];
      if (score !== undefined && best[i]! + score > best[j]!) {
        best[j] = best[i]! + score;
        from[j] = i;
      }
    }
  }
  if (best[s.length] === -Infinity) return null;
  const out: string[] = [];
  for (let j = s.length; j > 0; j = from[j]!) out.unshift(s.slice(from[j]!, j));
  return out;
}

export type Sensitivity = 'low' | 'normal' | 'high';
const LEVEL: Record<Sensitivity, { boost: number; threshold: number; variants: boolean }> = {
  low: { boost: 1, threshold: 0.25, variants: false },
  normal: { boost: 2, threshold: 0.1, variants: true },
  high: { boost: 3, threshold: 0.05, variants: true },
};

/** Spellings the small wake model tends to hear, measured against synthetic voices. */
const NOVA_VARIANTS = ['HEY NOVAH', 'A NOVA', 'HAY NOVA', 'HEY NOBA', 'HEY NO VA', 'HANOVA', 'HEY NOVER', 'HE NOVA', 'HEY KNOW VA', 'AND NOVA', 'INOVA', 'HI NOVA'];

export function wakeKeywords(phrase: string, level: Sensitivity): string {
  const { boost, threshold, variants } = LEVEL[level];
  const main = spokenForm(phrase) || 'HEY NOVA';
  const name = main.replace(/^(?:HEY|HI|HELLO|OK|OKAY|YO) /, '');
  const list = [main];
  if (variants) {
    if (main === 'HEY NOVA') list.push(...NOVA_VARIANTS);
    else if (name !== main) list.push(`HAY ${name}`, `HE ${name}`, `HI ${name}`);
  }
  return [...new Set(list)].map((p) => pieces(p)).filter((p): p is string[] => p !== null)
    .map((p) => `${p.join(' ')} :${boost.toFixed(1)} #${threshold} @WAKE`).join('\n');
}

const COMMAND_WORDS = [
  'NOVA', 'HEY NOVA', 'TASKS', 'TASK', 'ADD A TASK', 'TASKS DO I HAVE', 'TODAY', 'TOMORROW', 'TIMER', 'START A', 'SET A TIMER', 'STOP THE TIMER',
  'MINUTE TIMER', 'POMODORO', 'TODOIST', 'RECRUITER', 'INTERVIEW', 'EMAILS', 'UNREAD EMAILS', 'REPLY', 'WEATHER', "WHAT'S THE WEATHER", "WHAT'S OVERDUE", 'OVERDUE', 'REMIND ME TO',
  'DID I HEAR BACK FROM', 'PROFESSOR', 'NEVER MIND', 'GO TO SLEEP', 'RESUME',
];

/** Words the recogniser should lean towards: Nova's commands plus the owner's own names. */
export function hotwords(vocabulary: string, name: string): string {
  const own = vocabulary.split('\n').flatMap((l) => l.split('=')).map(spokenForm).filter((w) => w.length > 1);
  return [...new Set([...COMMAND_WORDS, spokenForm(name), ...own])].filter((w) => w && pieces(w)).slice(0, 200).join('\n') + '\n';
}

export function vocabFile(): string {
  return `<blk>\t0\n<sos/eos>\t0\n<unk>\t0\n${Object.entries(SCORES).map(([k, v]) => `${k}\t${v}`).join('\n')}\n`;
}
