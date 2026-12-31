import type { Mood } from '../core/types';

/** A star with fat, rounded points, drawn as one smooth path. */
function starPath(cx: number, cy: number, outer: number, inner: number, round: number): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    // The two feet points are pulled in so she sits rather than stands on spikes.
    const r = i % 2 ? inner : outer * (i === 4 || i === 6 ? 0.93 : i === 0 ? 1.04 : 1);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  const f = (n: number) => n.toFixed(1);
  let d = '';
  pts.forEach((p, i) => {
    const a = pts[(i + 9) % 10]!;
    const b = pts[(i + 1) % 10]!;
    const k = i % 2 ? round * 0.62 : round;
    const from = [p[0] + (a[0] - p[0]) * k, p[1] + (a[1] - p[1]) * k];
    const to = [p[0] + (b[0] - p[0]) * k, p[1] + (b[1] - p[1]) * k];
    d += `${i ? 'L' : 'M'}${f(from[0]!)} ${f(from[1]!)}Q${f(p[0])} ${f(p[1])} ${f(to[0]!)} ${f(to[1]!)}`;
  });
  return `${d}Z`;
}

const MOUTHS = {
  smile: 'M184 232Q200 246 216 232',
  grin: 'M178 228Q200 236 222 228Q219 258 200 258Q181 258 178 228Z',
  small: 'M192 233Q200 239 208 233Q207 245 200 245Q193 245 192 233Z',
  open: 'M184 230Q200 236 216 230Q214 254 200 254Q186 254 184 230Z',
  oh: 'M192 236Q192 227 200 227Q208 227 208 236Q208 247 200 247Q192 247 192 236Z',
  flat: 'M188 237Q200 235 212 237',
  wobble: 'M184 239Q191 232 198 238T214 236',
  sad: 'M187 242Q200 231 213 242',
} as const;
type MouthShape = keyof typeof MOUTHS;

const REST: Record<Mood, MouthShape> = {
  idle: 'smile', listening: 'small', thinking: 'flat', speaking: 'smile', happy: 'grin', confused: 'wobble',
  sleeping: 'smile', waking: 'oh', error: 'sad', muted: 'smile', dancing: 'grin',
};

const eye = (side: 'l' | 'r', x: number) => `
  <g class="eye eye-${side}">
    <g class="lid">
      <ellipse class="eyeball" cx="${x}" cy="196" rx="15" ry="19.5"/>
      <g class="shine"><circle cx="${x + 5}" cy="188" r="5.6"/><circle cx="${x - 5}" cy="203" r="2.8"/></g>
    </g>
    <path class="closed" d="M${x - 15} 199Q${x} 211 ${x + 15} 199"/>
    <path class="joy" d="M${x - 15} 203Q${x} 183 ${x + 15} 203"/>
  </g>`;

const arm = (side: 'l' | 'r') => {
  const m = side === 'l' ? 1 : -1;
  const x = (n: number) => (200 + (n - 200) * m).toFixed(1);
  return `<g class="arm arm-${side}"><path class="limb" d="M${x(112)} 226Q${x(88)} 240 ${x(82)} 262"/><circle class="mitt" cx="${x(80)}" cy="268" r="15"/><path class="thumb" d="M${x(91)} 259q${(7 * m).toFixed(1)} -3 ${(8 * m).toFixed(1)} 4"/></g>`;
};

const boot = (side: 'l' | 'r') => {
  const m = side === 'l' ? 1 : -1;
  const x = (n: number) => (200 + (n - 200) * m).toFixed(1);
  return `<g class="leg leg-${side}"><path class="limb" d="M${x(163)} 296L${x(161)} 326"/><path class="boot" d="M${x(174)} 316L${x(174)} 342Q${x(174)} 346 ${x(168)} 346L${x(142)} 346Q${x(134)} 346 ${x(136)} 337Q${x(139)} 328 ${x(150)} 327L${x(150)} 316Z"/><path class="cuff" d="M${x(176)} 316L${x(148)} 316"/></g>`;
};

export const CHARACTER_SVG = `
<svg class="nova" viewBox="40 20 320 350" role="img" aria-label="Nova, a small star character">
  <defs>
    <radialGradient id="n-body" cx="42%" cy="30%" r="80%"><stop offset="0" stop-color="#fff0c2"/><stop offset=".45" stop-color="#ffd27a"/><stop offset="1" stop-color="#f59a68"/></radialGradient>
    <linearGradient id="n-scarf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7f8cf0"/><stop offset="1" stop-color="#5a62c9"/></linearGradient>
    <radialGradient id="n-aura"><stop class="glow" offset="0" stop-opacity=".36"/><stop class="glow" offset="1" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse class="shadow" cx="200" cy="351" rx="78" ry="9"/>
  <circle class="aura" cx="200" cy="205" r="158" fill="url(#n-aura)"/>
  <g class="rings"><circle cx="200" cy="205" r="150"/><circle cx="200" cy="205" r="168"/></g>
  <g class="whole">
    ${boot('l')}${boot('r')}
    <g class="body">
      <g class="tuft"><path d="M203 82C196 60 206 46 224 42C216 52 218 62 214 82Z"/><path d="M199 84C186 70 184 58 190 47C194 58 204 64 208 82Z"/></g>
      <path class="star" d="${starPath(200, 208, 134, 92, 0.46)}" fill="url(#n-body)"/>
      <path class="gleam" d="M142 158Q156 128 184 116"/>
      <g class="freckles"><circle cx="146" cy="266" r="3"/><circle cx="157" cy="276" r="2.2"/><circle cx="252" cy="270" r="2.6"/></g>
      <g class="scarf"><path class="tail" d="M236 262Q262 274 258 306Q248 314 236 307Q240 286 222 272Z"/><path d="M136 250Q200 290 264 250Q270 262 262 270Q200 304 138 270Q130 262 136 250Z"/><path class="fold" d="M156 268Q200 288 244 268"/><circle class="knot" cx="234" cy="268" r="10"/></g>
      <g class="face">
        <ellipse class="cheek" cx="146" cy="222" rx="13" ry="8"/><ellipse class="cheek" cx="254" cy="222" rx="13" ry="8"/>
        ${eye('l', 168)}${eye('r', 232)}
        <path class="brow brow-l" d="M155 168Q167 161 179 166"/><path class="brow brow-r" d="M221 166Q233 161 245 168"/>
        <path class="mouth" d="${MOUTHS.smile}"/>
      </g>
      ${arm('l')}${arm('r')}
    </g>
  </g>
  <g class="orbit"><path class="spark" d="M200 40Q202 50 212 52Q202 54 200 64Q198 54 188 52Q198 50 200 40Z"/></g>
  <g class="zzz"><text x="272" y="124">z</text><text x="290" y="98">z</text><text x="312" y="68">z</text></g>
  <g class="dots"><circle cx="286" cy="112" r="5"/><circle cx="304" cy="94" r="7"/><circle cx="328" cy="70" r="10"/></g>
  <g class="muted-mark"><circle cx="296" cy="98" r="24"/><path d="M296 84a6 6 0 0 1 6 6v8a6 6 0 0 1-12 0v-8a6 6 0 0 1 6-6zM285 98a11 11 0 0 0 22 0M296 109v6M283 84l27 29"/></g>
</svg>`;

/**
 * Drives Nova's body. The mood comes only from real events (listening, thinking, speaking);
 * this class adds small signs of life such as blinks and glances on top.
 */
export class Character {
  private root: SVGSVGElement;
  private mouth: SVGPathElement;
  private moodNow: Mood = 'idle';
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private returnTimer: ReturnType<typeof setTimeout> | undefined;
  private resting: Mood = 'idle';
  private mouthTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  constructor(host: HTMLElement) {
    // Constant markup from this file. Nothing from outside the app is ever inserted this way.
    host.innerHTML = CHARACTER_SVG;
    this.root = host.querySelector('svg')!;
    this.mouth = host.querySelector('.mouth')!;
    this.set('idle');
    this.start();
  }

  get mood(): Mood {
    return this.moodNow;
  }

  /** The mood Nova settles back into after a short reaction. */
  rest(m: Mood): void {
    const settled = this.moodNow === this.resting;
    this.resting = m;
    if (settled) this.set(m);
  }

  set(m: Mood): void {
    clearTimeout(this.returnTimer);
    this.moodNow = m;
    this.root.dataset.mood = m;
    this.shape(REST[m]);
    if (m !== 'speaking') this.root.classList.remove('gesture-l', 'gesture-r');
    this.look(0, 0);
  }

  /** Plays a mood briefly, then settles. */
  react(m: Mood, ms: number): void {
    this.set(m);
    this.returnTimer = setTimeout(() => this.set(this.resting), ms);
  }

  private shape(s: MouthShape): void {
    this.mouth.setAttribute('d', MOUTHS[s]);
    this.mouth.classList.toggle('filled', MOUTHS[s].endsWith('Z'));
  }

  /** One spoken word: open, change shape by length, close. */
  word(length: number): void {
    if (this.moodNow !== 'speaking' && this.moodNow !== 'dancing') return;
    clearTimeout(this.mouthTimer);
    const seq: MouthShape[] = length <= 2 ? ['small'] : length <= 5 ? ['open', 'small'] : ['open', 'oh', 'small'];
    const step = (i: number) => {
      this.shape(seq[i] ?? 'smile');
      if (i < seq.length) this.mouthTimer = setTimeout(() => step(i + 1), 95);
    };
    step(0);
    if (Math.random() < 0.16) {
      const c = Math.random() < 0.5 ? 'gesture-l' : 'gesture-r';
      this.root.classList.add(c);
      this.later(() => this.root.classList.remove(c), 700);
    }
  }

  level(v: number): void {
    this.root.style.setProperty('--level', String(Math.min(1, v * 4).toFixed(2)));
  }

  private look(x: number, y: number): void {
    this.root.style.setProperty('--lx', `${x}px`);
    this.root.style.setProperty('--ly', `${y}px`);
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.root.classList.remove('paused');
    this.blink();
    this.glance();
  }

  stop(): void {
    this.running = false;
    this.root.classList.add('paused');
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }

  private blink(): void {
    this.later(() => {
      if (!['sleeping', 'happy', 'dancing'].includes(this.moodNow)) {
        this.root.classList.add('blink');
        this.later(() => this.root.classList.remove('blink'), 130);
      }
      this.blink();
    }, 2200 + Math.random() * 4200);
  }

  private glance(): void {
    this.later(() => {
      if (this.moodNow === 'idle' || this.moodNow === 'muted') {
        const r = Math.random();
        if (r < 0.55) {
          this.look((Math.random() - 0.5) * 13, (Math.random() - 0.5) * 8);
          this.later(() => { if (this.moodNow === 'idle' || this.moodNow === 'muted') this.look(0, 0); }, 1300);
        } else if (r < 0.85) {
          const pose = ['pose-wave', 'pose-stretch', 'pose-tilt'][Math.floor(Math.random() * 3)]!;
          this.root.classList.add(pose);
          this.later(() => this.root.classList.remove(pose), 1800);
        }
      }
      this.glance();
    }, 4500 + Math.random() * 6500);
  }
}
