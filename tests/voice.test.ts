import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Clip } from '../src/voice/clip';
import { polish } from '../src/voice/clip';
import { Mouth, type MouthEvents } from '../src/voice/mouth';
import { numberWords, sounds, wordList, wordSounds, writtenOut } from '../src/voice/pronounce';
import { pitchOf, robot } from '../src/voice/robot';
import { delivery, ownVoice, pieces, VOICES } from '../src/voice/style';

const list = wordList(new TextEncoder().encode(['bright bɹˈaɪt', 'cat kˈæt', 'kiss kˈɪs', 'octopus ˈɑːktəpəs', 'plan plˈæn', 'stop stˈɑːp', 'walk wˈɔːk', 'well wˈɛl'].sort().join('\n') + '\n'));

describe('reading text aloud', () => {
  it.each([
    ["It's 3:45 PM.", "It's three forty five PM."],
    ["It's 7:05 AM.", "It's seven oh five AM."],
    ['At 12:00', "At twelve o'clock"],
    ['Meet at 5pm or 9 a.m. today', 'Meet at five PM or nine AM today'],
    ['December 31st', 'December thirty first'],
    ['Tue, Jan 12', 'tuesday, january twelve'],
    ['-3° and 21°C', 'minus three degrees and twenty one degrees celsius'],
    ['16.1 kilometers', 'sixteen point one kilometers'],
    ['1,250 plus 1', 'one thousand two hundred fifty plus one'],
    ['built in 1889, moved in 2007, and 2024.', 'built in eighteen eighty nine, moved in two thousand seven, and twenty twenty four.'],
    ['60% of $4.50', 'sixty percent of four dollars fifty'],
    ['Dr. Lee and the Q3 report', 'doctor Lee and the Q three report'],
    ['Well... okay', 'Well. okay'],
    ['buy milk: 2', 'buy milk, two'],
  ])('%s', (a, b) => expect(writtenOut(a)).toBe(b));

  it('counts', () => {
    expect([0, 13, 40, 99, 100, 342, 1001, 2_000_000].map(numberWords)).toEqual(['zero', 'thirteen', 'forty', 'ninety nine', 'one hundred', 'three hundred forty two', 'one thousand one', 'two million']);
  });

  it('finds words, endings, joined words and letters', () => {
    expect(list('cat')).toBe('kˈæt');
    expect(list('ca')).toBeNull();
    expect(list('zzz')).toBeNull();
    expect(list('a')).toBeNull();
    expect(wordSounds('cats', list)).toBe('kˈæts');
    expect(wordSounds("cat's", list)).toBe('kˈæts');
    expect(wordSounds('octopuses', list)).toBe('ˈɑːktəpəsᵻz');
    expect(wordSounds('walked', list)).toBe('wˈɔːkt');
    expect(wordSounds('Brightwell', list)).toBe('bɹˈaɪtwˌɛl');
    expect(wordSounds('PM', list)).toBe('pˌiːˈɛm');
    expect(wordSounds('STOP', list)).toBe('stˈɑːp');
    expect(wordSounds('zorbex', list)).toMatch(/^z/);
  });

  it('keeps the punctuation that shapes the tone, and survives anything', () => {
    expect(sounds('Nova! Stop?', list)).toBe('nˈoʊvə! stˈɑːp?');
    expect(sounds('the octopus, the cat', list)).toBe('ðɪ ˈɑːktəpəs, ðə kˈæt');
    for (const odd of ['', '...', '🎉🎉', '¿Qué?', '你好', "''''", '1/2', '999999999999999999999', 'a@b.co', 'constructor toString']) expect(typeof sounds(odd, list)).toBe('string');
    expect(sounds('constructor', list)).not.toContain('function');
  });
});

describe('the recording', () => {
  it('is trimmed, evened out and never clips', () => {
    const rate = 24000;
    const raw = new Float32Array(rate);
    for (let i = 6000; i < 18000; i++) raw[i] = 0.02 * Math.sin(i / 20) * (Math.floor(i / 3000) % 2 ? 1 : 0.2);
    const c = polish(raw, rate);
    expect(c.samples.length).toBeLessThan(14500);
    const rms = Math.sqrt(c.samples.reduce((n, v) => n + v * v, 0) / c.samples.length);
    expect(rms).toBeGreaterThan(0.04);
    expect(Math.max(...polish(raw.map((v) => v * 60), rate).samples)).toBeLessThan(1);
    expect(c.beats.length).toBeGreaterThan(0);
    expect(polish(new Float32Array(0), rate).samples.length).toBe(0);
  });
});

describe('the way she says it', () => {
  const at = (t: string, m?: Parameters<typeof delivery>[1], p: Parameters<typeof delivery>[2] = 'cheerful') => delivery(t, m, p, () => 0.5);
  it('follows her mood and personality', () => {
    expect(at('Time\'s up!').pitch).toBeGreaterThan(at('Time\'s up.').pitch);
    expect(at('Done.', 'happy').speed).toBeGreaterThan(at('Done.', 'error').speed);
    expect(at('Hi.', undefined, 'calm').speed).toBeLessThan(at('Hi.', undefined, 'cheeky').speed);
    expect(at('Good night! Sweet dreams.').speed).toBeLessThan(at('Good morning!').speed);
  });
  it('starts long replies with a short piece', () => {
    expect(pieces('Cats purr because they have a special way of releasing a special kind of sound.')).toEqual(['Cats purr because they have a special way', 'of releasing a special kind of sound.']);
    expect(pieces('You have 4 tasks for today: buy milk, call the dentist, and 2 more.')[0]).toBe('You have 4 tasks for today: buy milk,');
    expect(pieces("Hey hey! What's up?")).toEqual(["Hey hey! What's up?"]);
    expect(pieces('10 miles is about 16.1 kilometers.')).toEqual(['10 miles is about 16.1 kilometers.']);
    for (const t of ['Yes', 'One. Two. Three.', 'It is 16.1 degrees, and Dr. Lee said so, because he looked at it. Okay?']) expect(pieces(t).join(' ')).toBe(t);
  });
  it('knows her own voices from the iPhone\'s', () => {
    expect(ownVoice('')).toBe(VOICES[0]);
    expect(ownVoice('nova:atlas')?.name).toBe('Big deep robot');
    expect(ownVoice('phone')).toBeUndefined();
    expect(ownVoice('com.apple.voice.Ava')).toBeUndefined();
  });
});

describe('talking in her own voice', () => {
  const clip = (): Clip => ({ samples: new Float32Array(2400), rate: 24000, beats: [{ at: 0.02, size: 1 }] });
  class Sound {
    state = 'running'; destination = {}; started: number[] = [];
    resume() { return Promise.resolve(); }
    createBuffer() { return { copyToChannel: () => {} }; }
    createBufferSource() {
      const { started } = this;
      const n = { onended: null as (() => void) | null, buffer: null, playbackRate: { value: 1 }, connect() {}, disconnect() {}, start() { started.push(performance.now()); setTimeout(() => n.onended?.(), 100); }, stop() {} };
      return n;
    }
  }
  const out = new Sound(); // The app keeps one sound output, so the tests do too.
  const setup = (line: (text: string, later: boolean) => Promise<Clip | null>) => {
    vi.useFakeTimers();
    out.started = [];
    vi.stubGlobal('AudioContext', function () { return out; });
    const log: string[] = [];
    const ev: MouthEvents = { onStart: () => log.push('start'), onAudible: () => log.push('sound'), onSentence: (t) => log.push(t), onWord: () => log.push('mouth'), onEnd: () => log.push('end') };
    const cancelled: string[] = [];
    const own = { state: 'ready' as const, rehearse: () => {}, line: (text: string, _v: unknown, _p: number, later = false) => ({ clip: line(text, later), cancel: () => cancelled.push(text) }) };
    return { mouth: new Mouth(ev, own, undefined), log, out, cancelled };
  };
  const wait = (ms: number, v: Clip | null) => new Promise<Clip | null>((r) => setTimeout(() => r(v), ms));

  it('plays each piece in order and moves the mouth', async () => {
    const { mouth, log } = setup(() => wait(50, clip()));
    mouth.say('Hello there my friend. And how are you doing today?', { caption: 'Whole' });
    await vi.runAllTimersAsync();
    expect(log).toEqual(['start', 'Whole', 'sound', 'mouth', 'Whole', 'sound', 'mouth', 'end']);
    vi.useRealTimers();
  });
  it('hums when the words are late, then answers', async () => {
    const { mouth, out } = setup((_t, later) => (later ? Promise.resolve(clip()) : wait(4000, clip())));
    const t = performance.now();
    mouth.say('A slow answer.', { by: t + 2000 });
    await vi.runAllTimersAsync();
    expect(out.started.map((x) => Math.round((x - t) / 1000))).toEqual([2, 4]);
    vi.useRealTimers();
  });
  it('can be interrupted', async () => {
    const { mouth, log, cancelled } = setup(() => wait(500, clip()));
    mouth.say('Hello there my friend. And how are you doing today?');
    await vi.advanceTimersByTimeAsync(100);
    mouth.stop();
    await vi.runAllTimersAsync();
    expect(log).not.toContain('sound');
    expect(log.filter((x) => x === 'end')).toHaveLength(1);
    expect(cancelled.length).toBeGreaterThan(0);
    expect(mouth.speaking()).toBe(false);
    vi.useRealTimers();
  });
  it('falls back to captions when a line cannot be made', async () => {
    const { mouth, log } = setup(() => Promise.resolve(null));
    mouth.say('Hello.');
    await vi.runAllTimersAsync();
    expect(log.at(-1)).toBe('end');
    expect(log).toContain('sound');
    vi.useRealTimers();
  });
});

describe.runIf(existsSync('public/models/manifest.json'))('the real pronunciation list', () => {
  const m = JSON.parse(readFileSync('public/models/manifest.json', 'utf8')) as { groups: Record<string, { files: { name: string; parts: { path: string }[] }[] }> };
  const f = m.groups.voice?.files.find((x) => x.name === 'voice-words.txt');
  const find = f ? wordList(Buffer.concat(f.parts.map((p) => readFileSync(`public/models/${p.path}`)))) : () => null;
  const known = new Set(readFileSync(`public/models/${m.groups.voice?.files.find((x) => x.name === 'voice-tokens.txt')?.parts[0]?.path ?? 'manifest.json'}`, 'utf8').split('\n').map((l) => l[0]));
  it.runIf(f)('covers what Nova says, in sounds her voice knows', async () => {
    expect(find('hello')).toBeTruthy();
    expect(find('the')).toBeTruthy();
    const persona = await import('../src/core/persona');
    for (const line of [...persona.JOKES, ...Object.values(persona.FACTS).flat(), ...Object.values(persona.FILLERS).flat()]) {
      for (const c of sounds(line, find)) expect(known.has(c), `${c} in ${line}`).toBe(true);
    }
  });
});

describe('a slower phone', () => {
  it('gets a short first piece, and the words stay the same', () => {
    for (const t of ['The footprints on the Moon could last for millions of years, because there is no wind to blow them away.', "It'll be cloudy tomorrow, with a high of 2 and a low of -5.", 'Octopuses have three hearts and blue blood.']) {
      const p = pieces(t, 30);
      expect(p[0]!.length).toBeLessThanOrEqual(30);
      expect(p.join(' ')).toBe(t);
    }
  });
});

describe('the robot voice', () => {
  const rate = 24000;
  /** A buzzing tone with a few overtones that rises from `a` to `b` hertz, like a question. */
  const voice = (a: number, b: number) => { let turn = 0; return Float32Array.from({ length: rate }, (_, i) => { turn += (a + ((b - a) * i) / rate) / rate; let v = 0; for (let k = 1; k < 9; k++) v += Math.sin(2 * Math.PI * k * turn) / k; return v * 0.2; }); };
  const middle = (x: Float32Array, from = 0, to = 1) => { const p = [...pitchOf(x, rate)]; const t = p.slice(p.length * from, p.length * to).filter((v) => v > 0).sort((m, n) => m - n); return t[t.length >> 1]!; };
  const plain = { hz: 150, step: 2, life: 1, metal: 0, tube: 3, buzz: 0, buzzHz: 50 };
  it('hears how high a voice is', () => expect(Math.abs(middle(voice(300, 300)) - 300)).toBeLessThan(6));
  it('brings a high voice down to its own height, and keeps the rise', () => {
    const y = robot(voice(260, 360), rate, plain);
    expect(y.length).toBe(rate);
    expect(Math.abs(middle(y) - 150)).toBeLessThan(15);
    expect(middle(y, 0.75, 0.95) / middle(y, 0.05, 0.25)).toBeGreaterThan(1.12);
  });
  it('allows for being played more slowly', () => expect(Math.abs(middle(robot(voice(300, 300), rate, plain, 0.8)) * 0.8 - 150)).toBeLessThan(8));
  it('stays in bounds, and copes with silence and nothing', () => {
    for (const v of VOICES) if (v.robot) {
      const c = polish(robot(voice(250, 330), rate, v.robot, v.pitch), rate);
      expect(c.samples.every((q) => Math.abs(q) < 1)).toBe(true);
    }
    expect(robot(new Float32Array(0), rate, plain).length).toBe(0);
    expect(robot(new Float32Array(5000), rate, plain).every((q) => q === 0)).toBe(true);
  });
});
