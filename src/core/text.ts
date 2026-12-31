const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** "twenty five" -> "25", "one hundred and five" -> "105". Leaves other words alone. */
export function wordsToNumbers(input: string): string {
  const words = input.split(' ');
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    const start = i;
    let total = 0;
    let current = 0;
    let seen = false;
    let last: 'unit' | 'ten' | 'big' | null = null;
    while (i < words.length) {
      const w = words[i]!;
      if (w in UNITS && (last === null || last === 'big' || (last === 'ten' && UNITS[w]! < 10 && UNITS[w]! > 0))) {
        current += UNITS[w]!;
        last = 'unit';
      } else if (w in TENS && (last === null || last === 'big')) {
        current += TENS[w]!;
        last = 'ten';
      } else if (w === 'hundred' && seen && current > 0 && current < 100) {
        current *= 100;
        last = 'big';
      } else if (w === 'thousand' && seen && current > 0) {
        total += current * 1000;
        current = 0;
        last = 'big';
      } else if (w === 'and' && last === 'big' && words[i + 1] !== undefined && (words[i + 1]! in UNITS || words[i + 1]! in TENS)) {
        // "one hundred and five"
      } else {
        break;
      }
      seen = true;
      i++;
    }
    if (seen) {
      out.push(String(total + current));
    } else {
      out.push(words[start]!);
      i = start + 1;
    }
  }
  return out.join(' ');
}

/** Lower case, no punctuation except what numbers and times need. */
export function clean(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\bto-day\b/g, 'today')
    .replace(/\bto-morrow\b/g, 'tomorrow')
    .replace(/\bto-night\b/g, 'tonight')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(?<!\d)-(?=\d)/g, ' minus ')
    .replace(/(\p{L})-(?=\p{L})/gu, '$1 ')
    .replace(/(\d)-(?=\p{L})/gu, '$1 ')
    .replace(/(?<!\d)[.:]|[.:](?!\d)/g, ' ')
    .replace(/[^\p{L}\p{N}'.:%+*/@&\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ways the small speech models write down "Hey Nova". */
const NOVA_HEARD = ['nova', 'novah', 'noba', 'novel', 'no va', 'nover', 'innova', 'inova', 'anova', 'hanova', 'knova', 'noah', 'nola', 'nava', 'novo', 'know va'];

/**
 * Removes the wake phrase and anything before it. `loose` accepts the usual mishearings,
 * and is only used on audio that the wake word detector has already matched.
 * `heard` is true when the text contained one.
 */
export function stripWake(text: string, wakePhrase: string, loose = false): { rest: string; heard: boolean } {
  const phrase = clean(wakePhrase);
  if (!loose) {
    // Typed text: only the exact phrase counts, so "tell me a novel idea" is left alone.
    const m = new RegExp(`^${escapeRe(phrase)}\\b[\\s,]*`, 'i').exec(text);
    return m ? { rest: text.slice(m[0].length).trim(), heard: true } : { rest: text, heard: false };
  }
  const name = phrase.replace(/^(hey|hi|hello|ok|okay|yo)\s+/, '');
  const names = name === 'nova' ? NOVA_HEARD : [name];
  const nameRe = names.map(escapeRe).join('|');
  const greeting = `(?:hey|hay|hi|he|hello|ok|okay|a|ay|yo|and|in|oh)`;
  const full = new RegExp(`^(?:.{0,24}?\\b)?${greeting}\\s*(?:${nameRe})\\b\\s*`, 'i');
  const alone = new RegExp(`^(?:${names.filter((n) => !['novel', 'noah', 'no va', 'nola', 'nava', 'novo', 'know va'].includes(n)).map(escapeRe).join('|')})\\b\\s*`, 'i');
  for (const re of [full, alone]) {
    const m = re.exec(text);
    if (m) return { rest: text.slice(m[0].length).trim(), heard: true };
  }
  return { rest: text, heard: false };
}

export function capitalize(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

export function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * Splits off the opening of an unfinished sentence at a place where people pause anyway, so the voice
 * can start before the sentence is complete. The opening has to make sense if nothing follows it.
 */
export function takeOpening(buffer: string): string | null {
  // The number is how many different words have to come first for the pause to sound natural.
  const re = /([,;:])\s+(?=\S)|\s+(?=(because|but|so|which|while|since|although|when|where|and|by|with|from|that|if|until|through|into|to|for)\s)/gi;
  for (const m of buffer.matchAll(re)) {
    const head = buffer.slice(0, m.index + (m[1] ? 1 : 0));
    const words = new Set(head.toLowerCase().trim().split(/\s+/)).size;
    if (words >= (/^(?:and|by|with|from|that|if|until|through|into|to|for)$/i.test(m[2] ?? '') ? 5 : 3) && !/[.!?]/.test(head)) return head;
  }
  return null;
}

/** Splits streamed text into finished sentences and the unfinished tail. */
export function takeSentences(buffer: string): { done: string[]; rest: string } {
  const done: string[] = [];
  let rest = buffer;
  for (;;) {
    const m = /^([\s\S]*?[.!?]["')\]]?)(?=\s)/.exec(rest);
    if (!m) break;
    const s = m[1]!;
    if (/\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e)\.$/i.test(s)) {
      const next = /^([\s\S]*?[.!?]["')\]]?\s+[\s\S]*?[.!?]["')\]]?)(?=\s)/.exec(rest);
      if (!next) break;
      done.push(next[1]!.trim());
      rest = rest.slice(next[1]!.length);
      continue;
    }
    done.push(s.trim());
    rest = rest.slice(s.length);
  }
  return { done, rest };
}
