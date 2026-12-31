import type { Mood } from '../core/types';
import type { Scene } from '../core/weather';

/**
 * Nova's body: one drawing whose parts move between poses. Every pose is a set of numbers, and a change
 * of pose always starts from wherever the parts are at that moment, so nothing ever jumps or has to wait.
 * The poses follow Simar's approved artwork (15 states).
 */
const BASE = {
  x: 0, y: 0, tilt: 0, sx: 1, sy: 1,
  faceX: 0, faceY: 0, faceTilt: 0,
  eye: 1, lookX: 0, lookY: 0, joy: 0, shut: 0,
  browLY: 0, browL: 0, browRY: 0, browR: 0,
  mouth: 0, grin: 0, bend: 1, mouthW: 1,
  // The mittens rest inside the side patches and only appear when a pose uses them.
  lx: 128, ly: 250, la: 62, ls: 0, rx: 270, ry: 250, ra: -62, rs: 0,
  footL: 0, footR: 0, sit: 0, droop: 0, antenna: 0,
  marks: 0, marksL: 0, hop: 0,
  letter: 0, pad: 0, laptop: 0, board: 0, umbrella: 0, sun: 0, snow: 0, cloud: 0, bubble: 0,
  question: 0, zzz: 0, muted: 0,
};
type Rig = typeof BASE;
type Channel = keyof Rig;
const CHANNELS = Object.keys(BASE) as Channel[];

const TALKING: Partial<Rig> = { grin: 1, mouth: 0.75, lx: 160, ly: 254, la: -34, ls: 1, rx: 301, ry: 204, ra: -34, rs: 1, marks: 1, faceTilt: -4 };
const POSES: Record<Mood, Partial<Rig>> = {
  idle: {},
  listening: { eye: 1.1, browLY: -5, browRY: -5, y: -3, sy: 1.012, antenna: -5, marks: 1 },
  thinking: { tilt: -2, faceTilt: -13, faceY: -2, lookX: 3, lookY: -3, browL: -24, browLY: 1, browR: 10, browRY: -7, bend: -0.55, mouthW: 0.55, rx: 246, ry: 212, ra: 58, rs: 1.04, antenna: 3, marks: 1 },
  speaking: TALKING,
  happy: { y: -16, joy: 1, grin: 1, mouth: 1, faceTilt: -5, browLY: -5, browRY: -5, lx: 103, ly: 156, la: 52, ls: 1.05, rx: 293, ry: 152, ra: -58, rs: 1.05, footL: 13, footR: -13, marks: 1, marksL: 1, hop: 1 },
  dancing: { joy: 1, grin: 1, mouth: 0.9, browLY: -4, browRY: -4, lx: 103, ly: 182, la: 30, ls: 1.05, rx: 293, ry: 156, ra: -58, rs: 1.05, marks: 1, marksL: 1 },
  confused: { tilt: -5, faceTilt: -12, faceX: 2, browL: -22, browLY: 2, browR: 8, browRY: -9, mouth: 0.42, mouthW: 0.72, rx: 257, ry: 208, ra: 52, rs: 1, antenna: 6, question: 1 },
  sleeping: { sy: 0.9, sx: 1.05, y: 6, eye: 0.6, shut: 1, faceY: 9, browLY: 14, browRY: 14, browL: 6, browR: -6, mouth: 0.45, mouthW: 0.7, droop: 1, lx: 176, ly: 266, la: 24, ls: 1, rx: 224, ry: 266, ra: -24, rs: 1, sit: 1, zzz: 1 },
  waking: { sy: 1.03, y: -3, joy: 1, mouth: 1, mouthW: 1.05, faceTilt: -4, browLY: -6, browRY: -6, lx: 106, ly: 166, la: 54, ls: 1.05, rx: 292, ry: 160, ra: -58, rs: 1.05, marks: 1, marksL: 1 },
  error: { sy: 0.98, y: 2, eye: 0.88, browL: -26, browR: 26, browLY: 1, browRY: 1, bend: -0.8, mouthW: 0.62, droop: 0.88, lx: 179, ly: 246, la: 20, ls: 1, rx: 221, ry: 246, ra: -20, rs: 1 },
  muted: {},
  reading: { faceTilt: -3, lookY: 4, faceY: 2, letter: 1, lx: 167, ly: 246, la: 18, ls: 1, rx: 273, ry: 244, ra: -18, rs: 1, marks: 1 },
  writing: { faceTilt: -4, lookX: 2, lookY: 4, pad: 1, lx: 170, ly: 236, la: -36, ls: 1.02, rx: 285, ry: 254, ra: -40, rs: 0.95, marks: 1 },
  working: { sy: 0.95, sx: 1.02, y: 5, lookY: 4, faceTilt: -2, eye: 0.95, browL: 44, browR: -44, browLY: 7, browRY: 7, laptop: 1, sit: 1, lx: 158, ly: 254, la: 10, ls: 1, rx: 288, ry: 256, ra: -10, rs: 0.9 },
  organizing: { faceTilt: -4, lookX: 3, lookY: 3, board: 1, lx: 192, ly: 243, la: -36, ls: 1.02, rx: 304, ry: 246, ra: -66, rs: 0.95, marks: 1 },
  weather: {},
  sharing: { ...TALKING, x: -26, rx: 296, ry: 196, bubble: 1, marks: 0 },
};
const SCENES: Record<Scene, Partial<Rig>> = {
  rain: { x: -22, faceTilt: -5, lookX: 3, lookY: -4, browLY: -3, browRY: -6, mouth: 0.4, mouthW: 0.7, umbrella: 1, rx: 286, ry: 204, ra: -80, rs: 1.02 },
  sun: { faceTilt: -5, grin: 1, mouth: 0.7, sun: 1, rx: 298, ry: 210, ra: -34, rs: 1 },
  snow: { sy: 0.98, sx: 0.985, browL: -20, browR: 20, bend: -0.5, mouthW: 0.7, snow: 1, lx: 172, ly: 246, la: 24, ls: 1, rx: 226, ry: 246, ra: -24, rs: 1 },
  cloud: { faceTilt: -5, lookX: 3, lookY: -6, browLY: -4, browRY: -4, cloud: 1, rx: 298, ry: 212, ra: -40, rs: 1 },
};
/** A hint of character while she waits. */
const TEMPER: Record<string, Partial<Rig>> = {
  cheeky: { browL: 10, browR: 6, browRY: -5 },
  cheerful: { browLY: -2, browRY: -2, mouthW: 1.12 },
  calm: {},
};
const GESTURES: Partial<Rig>[] = [
  { rx: 304, ry: 176, ra: -50, rs: 1, grin: 1, mouth: 0.6, marks: 1 }, // a little wave
  { faceTilt: -9, tilt: -3, lookX: -4, browRY: -6 },
  { sy: 1.035, y: -3, shut: 0.7, antenna: -9 },
  { antenna: 16, lookX: 5, lookY: -6, browLY: -3, browRY: -3 },
];

const LINE = '#1d1a22';
const BODY = 'M198 82C150 82 122 124 111 160C103 186 99 214 101 234C103 256 114 274 134 284C154 296 178 299 204 299C232 299 256 295 272 284C288 274 295 254 295 230C295 200 287 164 273 136C256 102 232 82 198 82Z';
const mitt = (n: string) => `<g data-p="mitt${n}"><ellipse rx="26" ry="20.5" fill="url(#n-mitt)" stroke="${LINE}" stroke-width="3.6"/></g>`;
const foot = (n: string, x: number) => `<path data-p="foot${n}" d="M${x - 23} 311C${x - 24} 298 ${x - 12} 293 ${x} 293C${x + 13} 293 ${x + 24} 299 ${x + 23} 311C${x + 22} 319 ${x + 12} 321 ${x} 321C${x - 12} 321 ${x - 22} 319 ${x - 23} 311Z" fill="#83b9ea" stroke="${LINE}" stroke-width="3.4"/>`;
const sole = (n: string) => `<g data-p="sole${n}" opacity="0"><ellipse rx="32" ry="22" fill="#8ac0ee" stroke="${LINE}" stroke-width="3.6"/></g>`;
const flake = (x: number, y: number, r: number) => `<path d="M${x} ${y - r}V${y + r}M${x - r * 0.87} ${y - r / 2}L${x + r * 0.87} ${y + r / 2}M${x - r * 0.87} ${y + r / 2}L${x + r * 0.87} ${y - r / 2}"/>`;

export const CHARACTER_SVG = `
<svg class="nova" viewBox="-2 8 400 326" role="img" aria-label="Nova, a small blue character with an antenna">
  <defs>
    <clipPath id="n-clip"><path d="${BODY}"/></clipPath>
    <linearGradient id="n-blue" x1=".2" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#9ecdf4"/><stop offset="1" stop-color="#7fb6e8"/></linearGradient>
    <linearGradient id="n-face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9d2"/><stop offset="1" stop-color="#fbd9bd"/></linearGradient>
    <linearGradient id="n-mitt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8e6d4"/><stop offset="1" stop-color="#ecd5bf"/></linearGradient>
    <radialGradient id="n-aura"><stop class="glow" offset="0" stop-opacity=".3"/><stop class="glow" offset="1" stop-opacity="0"/></radialGradient>
  </defs>
  <circle class="aura" cx="198" cy="190" r="168" fill="url(#n-aura)"/>
  <ellipse data-p="shadow" cx="200" cy="318" rx="92" ry="9" fill="#05060f" opacity=".45"/>
  <g data-p="whole">
    <g data-p="feet">${foot('L', 167)}${foot('R', 236)}</g>
    <g data-p="body">
      <g data-p="antenna" stroke-linecap="round" fill="none"><path data-p="stalkEdge" stroke="${LINE}" stroke-width="12.5"/><path data-p="stalk" stroke="#8cc3f0" stroke-width="7"/><circle data-p="ball" r="16" fill="url(#n-mitt)" stroke="${LINE}" stroke-width="3"/></g>
      <path d="${BODY}" fill="url(#n-blue)" stroke="${LINE}" stroke-width="4"/>
      <g clip-path="url(#n-clip)" fill="#f0dcc8" stroke="${LINE}" stroke-width="3.6"><path d="M94 206C122 203 144 230 143 252C142 268 130 276 118 271L84 262Z"/><path d="M302 205C276 202 255 230 256 251C257 267 268 275 280 270L312 262Z"/></g>
      <g data-p="face">
        <path d="M203 106C244 106 273 134 273 168C273 195 246 209 203 209C160 209 133 195 133 167C133 133 162 106 203 106Z" fill="url(#n-face)" stroke="${LINE}" stroke-width="3.6"/>
        <g stroke="#f7a496" stroke-width="3.4" stroke-linecap="round"><path d="M151 186l4-7M160 186l4-7M247 184l4-7M256 184l4-7"/></g>
        <g data-p="eyes">
          <g data-p="eyeL"><ellipse rx="8.2" ry="17" fill="#17141a"/><ellipse cx="1.8" cy="-8.5" rx="2" ry="3.6" fill="#fff6e6"/></g>
          <g data-p="eyeR"><ellipse rx="8.2" ry="17" fill="#17141a"/><ellipse cx="1.8" cy="-8.5" rx="2" ry="3.6" fill="#fff6e6"/></g>
        </g>
        <g fill="none" stroke="#17141a" stroke-linecap="round" stroke-width="5">
          <path data-p="joy" d="M165 166Q179 145 193 164M221 164Q234 145 249 163" opacity="0"/>
          <path data-p="shut" d="M164 165L192 162M222 162L250 163" opacity="0"/>
        </g>
        <g fill="none" stroke="${LINE}" stroke-linecap="round" stroke-width="3.8"><path data-p="browL" d="M165 137Q171 126 181 130"/><path data-p="browR" d="M232 130Q241 125 247 136"/></g>
        <path data-p="mouth" stroke="${LINE}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <g data-p="shades" opacity="0"><path d="M152 149H262L258 167Q254 181 238 181Q222 181 217 167L213 157H201L197 167Q192 181 176 181Q160 181 156 167Z" fill="#24212b" stroke="${LINE}" stroke-width="3" stroke-linejoin="round"/><path d="M165 156l-4 12M226 156l-4 12" stroke="#6d7690" stroke-width="4" stroke-linecap="round"/></g>
      </g>
    </g>
    <g data-p="soles">${sole('L')}${sole('R')}</g>
    <g stroke="${LINE}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">
      <g data-p="umbrella" opacity="0"><path d="M294 74L284 214Q282 230 270 228Q261 226 263 216" fill="none" stroke="${LINE}" stroke-width="10"/><path d="M294 74L284 214Q282 230 270 228Q261 226 263 216" fill="none" stroke="#c9d8e8" stroke-width="4.5"/><path d="M298 22V12" stroke-width="7"/><path d="M194 86Q210 24 298 22Q372 30 388 96Q372 82 354 92Q338 76 318 86Q292 72 268 84Q246 70 228 82Q210 74 194 86Z" fill="#83b9ea"/><path d="M298 22Q262 46 268 84M298 22Q326 48 318 86" fill="none"/><g fill="#8fc8f2" stroke="none"><path data-p="dropA" d="M346 112Q334 130 346 134Q358 130 346 112Z"/><path data-p="dropB" d="M374 134Q362 152 374 156Q386 152 374 134Z"/></g></g>
      <g data-p="letter" opacity="0"><path d="M176 206L220 220L266 204L262 258L219 274L179 260Z" fill="#fdebd6"/><path d="M220 220L219 274" fill="none"/></g>
      <g data-p="pad" opacity="0"><g transform="rotate(6 245 236)"><rect x="211" y="200" width="68" height="70" rx="5" fill="#fdebd6"/><path d="M219 206v-10q5-6 6 1M232 206v-10q5-6 6 1M245 206v-10q5-6 6 1M258 206v-10q5-6 6 1" fill="none" stroke-width="3"/><path d="M222 222h44M222 235h44M222 248h28" stroke="#b69a82" stroke-width="2.6"/></g></g>
      <g data-p="pencil" opacity="0"><path d="M160 202L170 195L205 240L206 254L194 249Z" fill="#f0b13f"/><path d="M194 249L205 240L206 254Z" fill="#fdebd6"/><path d="M160 202L170 195L175 202L166 209Z" fill="#f2998c"/></g>
      <g data-p="board" opacity="0"><g transform="rotate(8 256 232)"><rect x="211" y="182" width="90" height="102" rx="7" fill="#fdebd6"/><path d="M236 176h40v14h-40Z" fill="#d6b072"/><circle cx="256" cy="172" r="6" fill="#d6b072"/><g fill="none" stroke-width="3"><path d="M222 203h12v12h-12zM222 226h12v12h-12zM222 249h12v12h-12zM243 210h44M243 233h44M243 256h30"/><path d="M224 208l5 5l9-12" stroke="#4c9a6d" stroke-width="4"/><path data-p="check" d="M224 231l5 5l9-12" stroke="#4c9a6d" stroke-width="4"/></g></g></g>
      <g data-p="pen" opacity="0"><path d="M183 200L193 195L219 238L217 249L208 243Z" fill="#7d93d6"/></g>
      <g data-p="laptop" opacity="0"><path d="M150 282H296L300 291H146Z" fill="#c8b8a8"/><path d="M166 210Q167 204 173 204H292Q299 204 298 211L286 283H158Z" fill="#fdebd6"/><circle cx="228" cy="243" r="7.5" fill="#a5b1bd"/></g>
      <g data-p="bubble" opacity="0"><path d="M300 92Q300 80 312 80H384Q396 80 396 92V138Q396 150 384 150H334L312 166L316 150H312Q300 150 300 138Z" fill="#fdebd6"/><path d="M314 100h68M314 115h68M314 130h42" stroke-width="4"/></g>
    </g>
    ${mitt('L')}${mitt('R')}
    <g data-p="sun" opacity="0"><circle cx="338" cy="92" r="20" fill="#ffd27a" stroke="${LINE}" stroke-width="3.4"/><path data-p="rays" d="M338 60v-10M338 124v10M306 92h-10M370 92h10M315 69l-7-7M361 115l7 7M315 115l-7 7M361 69l7-7" stroke="#ffd27a" stroke-width="5.5" stroke-linecap="round"/></g>
    <g data-p="snow" opacity="0" stroke="#d9ecff" stroke-width="4.5" stroke-linecap="round" fill="none"><g data-p="flakeA">${flake(330, 84, 17)}</g><g data-p="flakeB">${flake(78, 128, 12)}</g><g data-p="flakeC">${flake(352, 150, 10)}</g></g>
    <g data-p="cloud" opacity="0"><path d="M302 118Q288 116 290 102Q292 90 306 91Q311 72 331 73Q349 74 353 90Q372 88 373 104Q373 118 358 118Z" fill="#dfe9f7" stroke="${LINE}" stroke-width="3.4" stroke-linejoin="round"/></g>
    <g fill="none" stroke="#fbe6cd" stroke-width="6" stroke-linecap="round"><path data-p="marks" d="M286 124l7-13M297 131l13-9M301 144l15-1" opacity="0"/><path data-p="marksL" d="M108 118l-8-12M97 126l-14-8M92 139l-15 0" opacity="0"/></g>
    <g fill="#fbe6cd" font-family="ui-rounded,system-ui,sans-serif" font-weight="800"><text data-p="question" x="296" y="106" font-size="46" opacity="0">?</text><g data-p="zzz" opacity="0"><text x="306" y="96" font-size="17">z</text><text x="322" y="78" font-size="23">z</text><text x="342" y="56" font-size="31">z</text></g></g>
    <g data-p="muted" opacity="0"><circle cx="330" cy="104" r="26" fill="#3a2333" stroke="#ff8f8f" stroke-width="3"/><path d="M330 89a6.500 6.500 0 0 1 6.500 6.500v8a6.500 6.500 0 0 1-13 0v-8a6.500 6.500 0 0 1 6.500-6.500zM318 104a12 12 0 0 0 24 0M330 116v6M316 89l29 30" fill="none" stroke="#ffb0b0" stroke-width="3.600" stroke-linecap="round"/></g>
  </g>
</svg>`;

const PROPS = ['letter', 'pad', 'laptop', 'board', 'umbrella', 'bubble', 'sun', 'snow', 'cloud'] as const;
const ease = (k: number) => k * k * (3 - 2 * k);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const n = (v: number) => (Math.abs(v) < 0.005 ? '0' : v.toFixed(2));

export class Character {
  private root: SVGSVGElement;
  private el: Record<string, SVGElement> = {};
  private shown = new Map<string, string>();
  private moodNow: Mood = 'idle';
  private resting: Mood = 'idle';
  private scene: Scene = 'cloud';
  private temper: Partial<Rig> = {};
  private gesture: Partial<Rig> | null = null;
  private mutedMark = false;
  private from: Rig = { ...BASE };
  private to: Rig = { ...BASE };
  private now: Rig = { ...BASE };
  private since = 0;
  private length = 1;
  private glance = { x: 0, y: 0 };
  private blinkAt = 0;
  private gestureAt = 0;
  private wordAt = -1e9;
  private wordMs = 0;
  private talkingUntil = 0;
  private loud = 0;
  private frame = 0;
  private drawnAt = 0;
  private running = false;
  private returnTimer: ReturnType<typeof setTimeout> | undefined;
  private still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  constructor(host: HTMLElement) {
    // Constant markup from this file. Nothing from outside the app is ever inserted this way.
    host.innerHTML = CHARACTER_SVG;
    this.root = host.querySelector('svg')!;
    for (const e of this.root.querySelectorAll<SVGElement>('[data-p]')) this.el[e.dataset.p!] = e;
    const t = performance.now();
    this.blinkAt = t + 2500;
    this.gestureAt = t + 15_000;
    this.set('idle');
    this.since = -1e9;
    this.draw(t);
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
    const same = m === this.moodNow && !this.gesture;
    this.moodNow = m;
    this.root.dataset.mood = m;
    this.gesture = null;
    if (m !== 'speaking' && m !== 'sharing' && m !== 'weather') this.hush();
    this.glance = { x: 0, y: 0 };
    if (!same) this.blend(m === 'listening' ? 140 : m === 'sleeping' ? 600 : 200);
  }

  /** Plays a mood briefly, then settles. */
  react(m: Mood, ms: number): void {
    this.set(m);
    this.returnTimer = setTimeout(() => this.set(this.resting), ms);
  }

  /** Which weather the weather pose shows. Always comes from the forecast that was fetched. */
  setScene(s: Scene): void {
    this.scene = s;
    if (this.moodNow === 'weather') this.blend(200);
  }

  setPersonality(p: string): void {
    this.temper = TEMPER[p] ?? {};
    if (this.moodNow === 'idle') this.blend(200);
  }

  setMuted(on: boolean): void {
    if (on === this.mutedMark) return;
    this.mutedMark = on;
    this.blend(200);
  }

  /** One spoken word. This is the only thing that moves her mouth while she talks. */
  word(length: number): void {
    const t = performance.now();
    this.wordAt = t;
    this.wordMs = Math.min(420, 130 + length * 28);
    this.talkingUntil = t + 700;
  }

  /** The voice has stopped, so the mouth does too. */
  hush(): void {
    this.talkingUntil = 0;
    this.wordAt = -1e9;
  }

  level(v: number): void {
    this.loud = Math.min(1, v * 4);
    this.root.style.setProperty('--level', this.loud.toFixed(2));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.frame = requestAnimationFrame(this.loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  private target(): Rig {
    const m = this.moodNow;
    return { ...BASE, ...(m === 'idle' || m === 'muted' ? this.temper : {}), ...(m === 'weather' ? SCENES[this.scene] : POSES[m]), ...this.gesture, muted: this.mutedMark ? 1 : 0 };
  }

  private blend(ms: number): void {
    // From wherever everything is right now, even halfway through another change.
    const t = performance.now();
    this.pose(t);
    this.from = { ...this.now };
    this.to = this.target();
    this.since = t;
    this.length = ms;
  }

  private pose(t: number): number {
    const k = Math.min(1, Math.max(0, (t - this.since) / this.length));
    const e = ease(k);
    for (const c of CHANNELS) this.now[c] = k >= 1 ? this.to[c] : mix(this.from[c], this.to[c], e);
    return k;
  }

  private calm(): boolean {
    return (this.still?.matches ?? false) || document.body.classList.contains('calm');
  }

  private loop = (t: number): void => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.loop);
    // Full speed only while something is changing. Resting needs far fewer frames.
    const busy = t - this.since < this.length + 40 || t < this.talkingUntil || this.now.hop > 0 || this.moodNow === 'dancing' || t < this.blinkAt + 200 && t > this.blinkAt - 20;
    const gap = busy ? 0 : this.calm() ? 250 : this.moodNow === 'sleeping' ? 60 : 30;
    if (t - this.drawnAt < gap) return;
    this.drawnAt = t;
    this.fidget(t);
    this.draw(t);
  };

  private fidget(t: number): void {
    if (t > this.blinkAt + 170) {
      this.blinkAt = t + 3000 + Math.random() * 3000;
      if (this.moodNow === 'idle' && Math.random() < 0.4) this.glance = Math.random() < 0.5 ? { x: 0, y: 0 } : { x: (Math.random() - 0.5) * 10, y: (Math.random() - 0.5) * 6 };
    }
    if (t < this.gestureAt) return;
    this.gestureAt = t + 20_000 + Math.random() * 40_000;
    if (this.moodNow !== 'idle' || this.calm()) return;
    this.gesture = GESTURES[Math.floor(Math.random() * GESTURES.length)]!;
    this.blend(280);
    setTimeout(() => {
      if (!this.gesture) return;
      this.gesture = null;
      this.blend(320);
    }, 1500);
  }

  private put(id: string, attr: string, v: string): void {
    const key = id + attr;
    if (this.shown.get(key) === v) return;
    this.shown.set(key, v);
    this.el[id]!.setAttribute(attr, v);
  }

  private draw(t: number): void {
    this.pose(t);
    const v = this.now;
    const s = t / 1000;
    const move = this.calm() ? 0 : 1;
    const wave = (speed: number, size: number) => Math.sin(s * speed) * size * move;
    const m = this.moodNow;
    const talking = t < this.talkingUntil;
    const asleep = v.zzz;

    const jump = v.hop * Math.max(0, Math.sin(((t - this.since) / 1000) * Math.PI * 2 / 0.62)) * 13 * move;
    const groove = m === 'dancing' ? 1 : 0;
    const breath = wave(asleep > 0.5 ? 1.15 : 2.1, 1);
    const shiver = v.snow * wave(46, 0.9);
    this.put('whole', 'transform', `translate(${n(v.x + shiver + groove * wave(7, 9))} ${n(-jump - groove * Math.abs(wave(7, 7)))})`);
    this.put('body', 'transform', `translate(200 ${n(299 + v.y)}) rotate(${n(v.tilt + wave(1.6, 0.6) + groove * wave(7, 5))}) scale(${n(v.sx - breath * 0.004)} ${(v.sy + breath * (asleep > 0.5 ? 0.014 : 0.008)).toFixed(4)}) translate(-200 -299)`);
    this.put('feet', 'opacity', n(1 - v.sit));
    this.put('footL', 'transform', `translate(0 ${n(groove * Math.max(0, wave(7, -8)))}) rotate(${n(v.footL)} 167 300)`);
    this.put('footR', 'transform', `translate(0 ${n(groove * Math.min(0, wave(7, 8)))}) rotate(${n(v.footR)} 236 300)`);
    this.put('soles', 'opacity', n(v.sit));
    this.put('soleL', 'opacity', n(v.sit));
    this.put('soleR', 'opacity', n(v.sit));
    this.put('soleL', 'transform', `translate(${n(148 - v.laptop * 4)} ${n(299)}) rotate(-12) scale(${n(0.8 + v.sit * 0.2)})`);
    this.put('soleR', 'transform', `translate(${n(252 + v.laptop * 46)} ${n(299)}) rotate(12) scale(${n(0.8 + v.sit * 0.2)})`);
    this.put('shadow', 'rx', n(92 + v.sit * 10 - jump * 0.9));
    this.put('shadow', 'cx', n(200 + v.x));

    // The antenna bends over when she is asleep or sorry.
    const d = v.droop;
    const bx = mix(256, 273, d);
    const by = mix(38, 90, d);
    const stalk = `M209 86C${n(mix(212, 216, d))} ${n(mix(56, 48, d))} ${n(mix(230, 268, d))} ${n(mix(38, 34, d))} ${n(bx)} ${n(by)}`;
    this.put('stalk', 'd', stalk);
    this.put('stalkEdge', 'd', stalk);
    this.put('ball', 'cx', n(mix(271, 275, d)));
    this.put('ball', 'cy', n(mix(35, 103, d)));
    this.put('antenna', 'transform', `rotate(${n(v.antenna + wave(2.3, asleep > 0.5 ? 1 : 2.4) + (talking ? wave(9, 2) : 0) + jump * 0.5)} 209 86)`);

    const blink = this.now.shut > 0.5 || !move ? 1 : t > this.blinkAt && t < this.blinkAt + 160 ? Math.max(0.08, Math.abs(t - this.blinkAt - 80) / 80) : 1;
    const gx = v.lookX + this.glance.x;
    const gy = v.lookY + this.glance.y + v.letter * wave(2.4, 2) + v.board * wave(2.6, 2);
    this.put('face', 'transform', `translate(${n(v.faceX + gx * 0.35)} ${n(v.faceY + gy * 0.35)}) rotate(${n(v.faceTilt + (talking ? wave(3.4, 1.6) : 0))} 203 160)`);
    const eyes = Math.max(0, 1 - Math.max(v.joy, v.shut) * 1.6);
    this.put('eyes', 'opacity', n(eyes));
    this.put('eyeL', 'transform', `translate(${n(180 + gx)} ${n(162 + gy)}) scale(${n(1 + (v.eye - 1) * 0.5)} ${n(v.eye * blink)})`);
    this.put('eyeR', 'transform', `translate(${n(235 + gx)} ${n(162 + gy)}) scale(${n(1 + (v.eye - 1) * 0.5)} ${n(v.eye * blink)})`);
    this.put('joy', 'opacity', n(Math.max(0, v.joy * 1.6 - 0.6)));
    this.put('shut', 'opacity', n(Math.max(0, v.shut * 1.6 - 0.6)));
    this.put('browL', 'transform', `translate(0 ${n(v.browLY)}) rotate(${n(v.browL)} 173 131)`);
    this.put('browR', 'transform', `translate(0 ${n(v.browRY)}) rotate(${n(v.browR)} 240 131)`);
    this.put('shades', 'opacity', n(v.sun));
    this.put('shades', 'transform', `translate(0 ${n((1 - v.sun) * -14)})`);
    this.mouth(t, v, talking);

    // Mittens, with a little life in whatever they are doing.
    const scribble = v.pad * wave(13, 3.2) + v.board * wave(5, 2.4);
    const typing = v.laptop * wave(15, 2);
    const talkWave = talking ? wave(4.4, 5) : 0;
    const flap = v.hop * wave(12, 5) + groove * wave(7, 14);
    this.put('mittL', 'transform', `translate(${n(v.lx + scribble)} ${n(v.ly + v.y + scribble * 0.5 + typing + flap)}) rotate(${n(v.la + flap)}) scale(${n(0.55 + v.ls * 0.45)})`);
    this.put('mittR', 'transform', `translate(${n(v.rx)} ${n(v.ry + v.y - typing + (v.rs > 0.5 && !v.umbrella ? talkWave : 0) - flap + (this.gesture ? wave(11, 4) : 0))}) rotate(${n(v.ra + talkWave + flap + (this.gesture ? wave(11, 14) : 0))}) scale(${n(0.55 + v.rs * 0.45)})`);
    this.put('mittL', 'opacity', n(Math.min(1, v.ls * 1.8)));
    this.put('mittR', 'opacity', n(Math.min(1, v.rs * 1.8)));

    for (const p of PROPS) {
      this.put(p, 'opacity', n(v[p]));
      this.put(p, 'transform', `translate(0 ${n((1 - v[p]) * 16 + v.y * (p === 'laptop' ? 0.4 : 0.8) + (p === 'board' ? 7 : 0))})`);
    }
    this.put('pencil', 'opacity', n(v.pad));
    this.put('pencil', 'transform', `translate(${n(scribble)} ${n((1 - v.pad) * 16 + scribble * 0.5)})`);
    this.put('pen', 'opacity', n(v.board));
    this.put('pen', 'transform', `translate(${n(scribble)} ${n(7 + (1 - v.board) * 16 + scribble * 0.5)})`);
    if (v.board > 0) this.put('check', 'opacity', n(move ? Math.min(1, Math.max(0, ((t - this.since) / 1000 % 3) * 2 - 1)) : 1));
    if (v.umbrella > 0) {
      this.put('dropA', 'transform', `translate(0 ${n(((s * 26) % 22) * move)})`);
      this.put('dropB', 'transform', `translate(0 ${n(((s * 26 + 9) % 22) * move)})`);
    }
    if (v.sun > 0) this.put('rays', 'transform', `rotate(${n(s * 14 * move % 360)} 338 92)`);
    if (v.snow > 0) for (const [i, f] of (['flakeA', 'flakeB', 'flakeC'] as const).entries()) this.put(f, 'transform', `translate(${n(wave(1.3 + i * 0.4, 5))} ${n(wave(1 + i * 0.3, 6))})`);
    if (v.cloud > 0) this.put('cloud', 'transform', `translate(${n(wave(0.9, 6))} ${n((1 - v.cloud) * 16)})`);
    this.put('marks', 'opacity', n(v.marks));
    this.put('marksL', 'opacity', n(v.marksL));
    // With both arms up, the lines move out of the way of the mittens.
    this.put('marks', 'transform', `translate(${n(v.marksL * 14)} ${n(v.marksL * -28)})`);
    this.put('marksL', 'transform', `translate(${n(v.marksL * -8)} ${n(v.marksL * -20)})`);
    this.put('question', 'opacity', n(v.question));
    this.put('question', 'transform', `rotate(${n(8 + wave(3, 5))} 308 90)`);
    this.put('zzz', 'opacity', n(v.zzz * (0.7 + wave(1.15, 0.3))));
    this.put('zzz', 'transform', `translate(${n(wave(1.15, 3))} ${n(wave(1.15, -5))})`);
    this.put('muted', 'opacity', n(v.muted));
  }

  /** The mouth is one path: a curve when closed, and a rounded or D shaped opening when open. */
  private mouth(t: number, v: Rig, talking: boolean): void {
    let open = v.mouth;
    if (talking || this.moodNow === 'speaking' || this.moodNow === 'sharing' || this.moodNow === 'weather') {
      const w = (t - this.wordAt) / this.wordMs;
      open = w >= 0 && w < 1 ? 0.25 + Math.sin(w * Math.PI) * 0.75 : talking ? 0.2 : this.moodNow === 'weather' ? v.mouth : 0;
    }
    const x = 208;
    const y = 189;
    const w = 10 * v.mouthW;
    if (open < 0.06) {
      const b = 9.5 * v.bend * Math.min(1, v.mouthW + 0.1);
      const c = y + (v.bend < 0 ? 5 : 0);
      this.put('mouth', 'd', `M${n(x - w)} ${n(c)}Q${x} ${n(c + b)} ${n(x + w)} ${n(c)}`);
      this.put('mouth', 'fill', 'none');
      return;
    }
    const half = mix(7.5, 13, v.grin) * v.mouthW;
    const h = mix(5, 21, open);
    const top = mix(y - h * 0.45, y - 5, v.grin);
    const round = h * 0.5 * (1 - v.grin); // How far the top edge rises: none for a grin, a full arc for an "o".
    this.put('mouth', 'd', `M${n(x - half)} ${n(top + round)}Q${n(x - half * 0.9)} ${n(top - round * 0.1)} ${x} ${n(top + v.grin * 2)}Q${n(x + half * 0.9)} ${n(top - round * 0.1)} ${n(x + half)} ${n(top + round)}Q${n(x + half)} ${n(top + h)} ${x} ${n(top + h)}Q${n(x - half)} ${n(top + h)} ${n(x - half)} ${n(top + round)}Z`);
    this.put('mouth', 'fill', '#ea7d74');
  }
}
