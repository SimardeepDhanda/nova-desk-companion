/**
 * Turns Nova's sentences into the sounds her voice model reads. Words come from a pronunciation list of
 * 168,000 entries. Names and slang that are not in it are worked out from their parts, then letter by letter.
 */

const VOWEL = /^[ˈˌ]?[aɑæɐɔoəɚɛɜiɪᵻuʊʌe]/;

/** Said differently from the list, or missing from it. */
const SPECIAL: Record<string, string> = {
  nova: 'nˈoʊvə', "nova's": 'nˈoʊvəz', todoist: 'tədˈuːɪst', gmail: 'dʒˈiːmeɪl', spotify: 'spˈɑːɾɪfˌaɪ', pomodoro: 'pˌɑːmədˈɔːɹoʊ',
  aww: 'ˈɔː', aw: 'ˈɔː', ooh: 'ˈuː', woohoo: 'wˌuːhˈuː', hmm: 'həm', hm: 'həm', mmm: 'mˈmm', ta: 'tˈɑː', da: 'dˈɑː',
  the: 'ðə', a: 'ɐ', to: 'tə', of: 'ʌv', and: 'ænd', or: 'ɔːɹ', for: 'fɔːɹ', in: 'ɪn', on: 'ɔn', my: 'maɪ', me: 'miː', we: 'wiː', he: 'hiː', she: 'ʃiː', i: 'aɪ', have: 'hæv', has: 'hæz', can: 'kæn', at: 'æt', by: 'baɪ', was: 'wʌz', an: 'ɐn', be: 'biː', get: 'ɡɛt', go: 'ɡˌoʊ', so: 'sˌoʊ', "there's": 'ðɛɹz', went: 'wɛnt', about: 'ɐbˌaʊt', impasta: 'ɪmpˈɑːstə', "i'm": 'aɪm', "i'll": 'aɪl', "i've": 'aɪv', "i'd": 'aɪd',
};
const LETTERS: Record<string, string> = {
  a: 'ˈeɪ', b: 'bˈiː', c: 'sˈiː', d: 'dˈiː', e: 'ˈiː', f: 'ˈɛf', g: 'dʒˈiː', h: 'ˈeɪtʃ', i: 'ˈaɪ', j: 'dʒˈeɪ', k: 'kˈeɪ', l: 'ˈɛl', m: 'ˈɛm',
  n: 'ˈɛn', o: 'ˈoʊ', p: 'pˈiː', q: 'kjˈuː', r: 'ˈɑːɹ', s: 'ˈɛs', t: 'tˈiː', u: 'jˈuː', v: 'vˈiː', w: 'dˈʌbəljˌuː', x: 'ˈɛks', y: 'wˈaɪ', z: 'zˈiː',
};
/** The last resort: a rough reading of a word by its letters, longest match first. */
const RULES: [string, string][] = ([
  ['tion', 'ʃən'], ['sion', 'ʒən'], ['ough', 'oʊ'], ['augh', 'ɔː'], ['eigh', 'eɪ'], ['igh', 'aɪ'], ['tch', 'tʃ'], ['dge', 'dʒ'], ['sch', 'ʃ'],
  ['ch', 'tʃ'], ['sh', 'ʃ'], ['th', 'θ'], ['ph', 'f'], ['wh', 'w'], ['ck', 'k'], ['ng', 'ŋ'], ['qu', 'kw'], ['kn', 'n'], ['wr', 'ɹ'], ['gh', 'ɡ'],
  ['ee', 'iː'], ['ea', 'iː'], ['oo', 'uː'], ['ai', 'eɪ'], ['ay', 'eɪ'], ['oa', 'oʊ'], ['ow', 'oʊ'], ['ou', 'aʊ'], ['oi', 'ɔɪ'], ['oy', 'ɔɪ'], ['au', 'ɔː'], ['aw', 'ɔː'], ['ew', 'uː'], ['ie', 'iː'], ['ei', 'eɪ'], ['ey', 'i'], ['ue', 'uː'],
  ['ar', 'ɑːɹ'], ['er', 'ɚ'], ['ir', 'ɜː'], ['or', 'ɔːɹ'], ['ur', 'ɜː'],
  ['a', 'æ'], ['b', 'b'], ['c', 'k'], ['d', 'd'], ['e', 'ɛ'], ['f', 'f'], ['g', 'ɡ'], ['h', 'h'], ['i', 'ɪ'], ['j', 'dʒ'], ['k', 'k'], ['l', 'l'], ['m', 'm'], ['n', 'n'], ['o', 'ɑː'], ['p', 'p'], ['q', 'k'], ['r', 'ɹ'], ['s', 's'], ['t', 't'], ['u', 'ʌ'], ['v', 'v'], ['w', 'w'], ['x', 'ks'], ['y', 'i'], ['z', 'z'],
]);

export type Lookup = (word: string) => string | null;

/** Binary search in the sorted list, which stays as plain bytes to save memory. */
export function wordList(data: Uint8Array): Lookup {
  const text = new TextDecoder();
  const line = (at: number): [string, string, number, number] => {
    let a = at;
    while (a > 0 && data[a - 1] !== 10) a--;
    let b = at;
    while (b < data.length && data[b] !== 10) b++;
    const s = text.decode(data.subarray(a, b));
    const i = s.indexOf(' ');
    return [s.slice(0, i), s.slice(i + 1), a, b];
  };
  return (word) => {
    let lo = 0;
    let hi = data.length - 1;
    while (lo < hi) {
      const [w, sounds, a, b] = line((lo + hi) >> 1);
      if (w === word) return sounds;
      if (w < word) lo = b + 1;
      else hi = a - 1;
    }
    return null;
  };
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINAL: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

export function numberWords(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? ` ${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberWords(n % 100)}` : ''}`;
  for (const [size, name] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1000, 'thousand']] as const) {
    if (n >= size) return `${numberWords(Math.floor(n / size))} ${name}${n % size ? ` ${numberWords(n % size)}` : ''}`;
  }
  return String(n);
}
const digits = (s: string) => [...s].map((d) => ONES[Number(d)]).join(' ');
function ordinalWords(n: number): string {
  const w = numberWords(n).split(' ');
  const last = w.pop()!;
  return [...w, ORDINAL[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)].join(' ');
}
const whole = (s: string) => {
  const n = s.replace(/,/g, '');
  return n.length > 15 || /^0\d/.test(n) ? digits(n) : numberWords(Number(n));
};

const SHORT: Record<string, string> = {
  dr: 'doctor', mr: 'mister', mrs: 'missus', ms: 'miz', st: 'saint', vs: 'versus', etc: 'et cetera', approx: 'about',
  mon: 'monday', tue: 'tuesday', wed: 'wednesday', thu: 'thursday', fri: 'friday', jan: 'january', feb: 'february', aug: 'august', sep: 'september', sept: 'september', oct: 'october', nov: 'november', dec: 'december',
};

/** Writes out everything that is not a word: "3:05 PM" becomes "three oh five P M". */
export function writtenOut(text: string): string {
  const num = String.raw`\d[\d,]*(?:\.\d+)?`;
  return ` ${text.normalize('NFC')} `
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d"()[\]{}]/g, ' ').replace(/[\u2013\u2014]|\s-+\s/g, ', ').replace(/\u2026|\.{2,}/g, '.')
    .replace(/\b(dr|mr|mrs|ms|st|vs|etc|approx)\.(?=\s)/gi, (_, a: string) => SHORT[a.toLowerCase()]!)
    .replace(/\b(mon|tue|wed|thu|fri|jan|feb|aug|sept?|oct|nov|dec)\b\.?(?=\s*,|\s+\d)/gi, (_, a: string) => SHORT[a.toLowerCase()]!)
    .replace(/\be\.g\.,?/gi, 'for example,').replace(/\bi\.e\.,?/gi, 'that is,')
    .replace(/\b([ap])\.m\.(?=\s+[a-z\d])/g, (_, a: string) => `${a.toUpperCase()}M`).replace(/\b([ap])\.m\./gi, (_, a: string) => `${a.toUpperCase()}M.`)
    .replace(/https?:\/\/\S+/g, 'a link').replace(/([\w.+-]+)@([\w-]+)\.(\w+)/g, '$1 at $2 dot $3')
    .replace(/\b(\d{1,2}):(\d{2})(?:\s?([ap]m)\b)?/gi, (_, h: string, m: string, ap?: string) => `${numberWords(Number(h))} ${m === '00' ? (ap ? '' : "o'clock") : m[0] === '0' ? `oh ${ONES[Number(m)]}` : numberWords(Number(m))} ${ap ? ap.toUpperCase() : ''}`)
    .replace(/(\d)\s?([ap]m)\b/gi, (_, d: string, ap: string) => `${d} ${ap.toUpperCase()}`)
    .replace(/([$€£])\s?(\d[\d,]*)(?:\.(\d\d))?\b/g, (_, s: string, a: string, c?: string) => `${whole(a)} ${{ $: 'dollar', '€': 'euro', '£': 'pound' }[s]}${a === '1' ? '' : 's'}${c && c !== '00' ? ` ${numberWords(Number(c))}` : ''}`)
    .replace(/(^|[\s(])[-\u2212](?=\d)/g, '$1minus ')
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, n: string) => ordinalWords(Number(n)))
    .replace(/(\d)\s*°\s*([CF])?\b/g, (_, d: string, u?: string) => `${d} degrees ${u === 'C' ? 'celsius' : u === 'F' ? 'fahrenheit' : ''}`).replace(/°/g, ' degrees ')
    .replace(/(\d)\s*km\/h\b/gi, '$1 kilometers an hour').replace(/(\d)\s*km\b/gi, '$1 kilometers').replace(/(\d)\s*kg\b/gi, '$1 kilograms').replace(/(\d)\s*cm\b/gi, '$1 centimeters').replace(/(\d)\s*mph\b/gi, '$1 miles an hour')
    .replace(/(\d)\s?%/g, '$1 percent').replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/=/g, ' equals ').replace(/(\d)\s*[×*]\s*(?=\d)/g, '$1 times ').replace(/#\s?(?=\d)/g, 'number ')
    .replace(/\b(1[1-9]|20)(\d\d)\b(?![,.]?\d|\s*(?:percent|times|plus|minus|degrees|kilo|miles|dollars|euros))/g, (_, a: string, b: string) => (a === '20' && b[0] === '0' ? `two thousand ${b === '00' ? '' : ONES[Number(b)]}` : `${numberWords(Number(a))} ${b === '00' ? 'hundred' : b[0] === '0' ? `oh ${ONES[Number(b)]}` : numberWords(Number(b))}`))
    .replace(new RegExp(num, 'g'), (n) => { const [a, b] = n.replace(/,+$/, '').split('.'); return `${whole(a!)}${b ? ` point ${digits(b)}` : ''}${n.endsWith(',') ? ',' : ''}`; })
    .replace(/([A-Za-z])(?=(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b)(?<=\b[A-Z])/g, '$1 ').replace(/[:;]/g, ',').replace(/[/_|~^<>\\]/g, ' ')
    .replace(/\s+([.,!?])/g, '$1').replace(/([,.!?])[,.]+/g, '$1').replace(/\s+/g, ' ').trim();
}

const ending = (sounds: string) => (/(?:s|z|ʃ|ʒ|tʃ|dʒ)$/.test(sounds) ? 'ᵻz' : /[ptkfθ]$/.test(sounds) ? 's' : 'z');

export function wordSounds(raw: string, find: Lookup): string {
  const w = raw.toLowerCase();
  const known = (x: string): string | null => (Object.hasOwn(SPECIAL, x) ? SPECIAL[x]! : find(x));
  // "PM" and "GPS" are spelled. "STOP" is only loud.
  if (/^[A-Z]{1,5}$/.test(raw) && raw !== 'A' && raw !== 'I' && (raw.length <= 2 ? !['OK', 'NO', 'GO', 'SO', 'IT', 'IS', 'IN', 'ON', 'OH', 'HI', 'MY', 'ME', 'WE', 'TO', 'DO', 'UP', 'AT', 'BE', 'IF', 'OF', 'OR', 'AN', 'AS', 'BY', 'HE'].includes(raw) : !find(w) || !/[AEIOUY]/.test(raw))) {
    return [...w].map((c, i, all) => (i < all.length - 1 ? LETTERS[c]!.replace('ˈ', 'ˌ') : LETTERS[c]!)).join('');
  }
  const whole = known(w)?.replace(/oːɹ/g, 'ɔːɹ');
  if (whole) return whole;
  const base = (x: string) => known(x) ?? null;
  const poss = /^(.+?)(?:'s|s')$/.exec(w);
  if (poss) { const s = wordSounds(poss[1]!, find); return s + ending(s); }
  for (const [re, add, back] of [[/ies$/, 'z', 'y'], [/es$/, null, ''], [/s$/, null, ''], [/s$/, null, 'e'], [/ing$/, 'ɪŋ', ''], [/ing$/, 'ɪŋ', 'e'], [/ed$/, 'd', ''], [/d$/, 'd', ''], [/er$/, 'ɚ', ''], [/er$/, 'ɚ', 'e'], [/ly$/, 'li', ''], [/y$/, 'i', ''], [/ish$/, 'ɪʃ', ''], [/ness$/, 'nəs', ''], [/less$/, 'ləs', '']] as [RegExp, string | null, string][]) {
    if (!re.test(w)) continue;
    const stem = w.replace(re, back);
    const s = stem.length > 2 ? base(stem) : null;
    if (s) return s + (add === 'd' ? (/[td]$/.test(s) ? 'ᵻd' : /[pkfθsʃ]$/.test(s) ? 't' : 'd') : add ?? ending(s));
  }
  // Two known words stuck together, such as "Brightwell".
  let split: [string, string] | null = null;
  for (let i = 3; i <= w.length - 3; i++) {
    const a = find(w.slice(0, i));
    const b = a && find(w.slice(i));
    if (a && b && (!split || Math.abs(i - w.length / 2) < Math.abs(split[0].length - w.length / 2))) split = [w.slice(0, i), w.slice(i)];
  }
  if (split) return find(split[0])! + find(split[1])!.replace('ˈ', 'ˌ');
  if (!/[aeiouy]/.test(w) && w.length <= 5) return [...w].map((c) => LETTERS[c] ?? '').join('');
  let out = '';
  for (let i = 0; i < w.length;) {
    if (w[i] === w[i + 1] && !'eo'.includes(w[i]!)) { i++; continue; }
    if (w[i] === 'e' && i === w.length - 1 && i > 1) break;
    const r = RULES.find(([k]) => w.startsWith(k, i));
    if (r) out += r[1];
    i += r?.[0].length ?? 1;
  }
  return out.replace(/[aɑæɔoɚɛɜiɪuʌe]/, 'ˈ$&');
}

/** One string of sounds with its punctuation, which the voice uses for pauses and tone. */
export function sounds(text: string, find: Lookup): string {
  const parts = writtenOut(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/-/g, ' ').match(/[A-Za-z']+|[.,!?]/g) ?? [];
  let out = '';
  parts.forEach((p, i) => {
    if (/^[.,!?]$/.test(p)) { if (out && !/[.,!?]$/.test(out)) out += p; return; }
    const word = p.replace(/^'+|'+$/g, '');
    if (!word) return;
    let s = wordSounds(word, find);
    const next = parts[i + 1];
    const lower = word.toLowerCase();
    if ((lower === 'the' || lower === 'to') && next && /^[A-Za-z]/.test(next) && VOWEL.test(wordSounds(next, find))) s = lower === 'the' ? 'ðɪ' : 'tʊ';
    out += `${out ? ' ' : ''}${s}`;
  });
  return out;
}
