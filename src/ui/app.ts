import './style.css';
import { Assistant, timerDone, type Stage } from '../core/assistant';
import { LocalBrain, type ModelId } from '../brain/brain';
import { CrashGuard } from '../brain/guard';
import { DemoMail } from '../core/demoMail';
import { finish, TokenHolder } from '../core/googleAuth';
import { Gmail } from '../core/gmail';
import { route } from '../core/intents';
import { ModelStore } from '../core/models';
import { FILLERS, systemPrompt } from '../core/persona';
import { inQuietHours, SecretBox, SettingsStore, type Settings } from '../core/settings';
import { capitalize } from '../core/text';
import { clockFormat } from '../core/time';
import { TimerBox } from '../core/timers';
import { DemoTasks, Todoist } from '../core/todoist';
import type { Card, Mood } from '../core/types';
import { glyph, Weather } from '../core/weather';
import { Ears, type MicState } from '../voice/ears';
import { Mouth } from '../voice/mouth';
import { OwnVoice } from '../voice/own';
import { useMicOutput } from '../voice/speaker';
import { ownVoice } from '../voice/style';
import type { FromWorker } from '../voice/voice.worker';
import { Character } from './character';
import { chime } from './chime';
import { $, h, icon } from './dom';

export interface Latency { what: string; ms: number; filler: boolean; voice: boolean }

/** When there has to be a sound after a request, even if it is only "hmm". */
const SOUND_BY_MS = 2350;

/** Connects the character, the ears, the voice and the assistant. */
export class App {
  readonly base = new URL('./', location.href.split(/[?#]/)[0]).toString();
  readonly settings = new SettingsStore();
  readonly todoistToken = new SecretBox('nova.todoist');
  readonly google = new TokenHolder();
  readonly models = new ModelStore(this.base);
  readonly guard = new CrashGuard();
  readonly brain = new LocalBrain(this.models, this.guard, () => this.refreshStatus());
  readonly weather = new Weather();
  readonly character = new Character($('character'));
  readonly voice = new OwnVoice(this.base, () => this.voiceChanged());
  readonly mouth: Mouth;
  readonly ears: Ears;
  readonly timers: TimerBox;
  readonly assistant: Assistant;
  /** Kept in memory only, and holds no words that were said. */
  readonly latencies: Latency[] = [];
  speechInfo: { initMs: number; heapMB: number } | null = null;
  speechError = '';
  onSelfTest: ((r: Extract<FromWorker, { type: 'selftest' }>) => void) | null = null;
  openSettings: (section?: string) => void = () => {};

  private demoTasks = new DemoTasks();
  private demoMail = new DemoMail();
  private muted = false;
  private listening = false;
  private asleep = false;
  private endMood: Mood = 'idle';
  private expectReply = false;
  private lastSaid = '';
  /** How Nova stands while she gives this answer: beside its card, or just talking. */
  private answerPose: Mood = 'speaking';
  /** What she is busy with until the answer is ready. */
  private doing: Mood = 'thinking';
  private micResting = false;
  private speechMissing = false;
  private sounding: { entry: Latency; since: number } | null = null;
  private measuring: { what: string; since: number; voice: boolean } | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | undefined;
  private captionTimer: ReturnType<typeof setTimeout> | undefined;
  private clockTimer: ReturnType<typeof setTimeout> | undefined;
  private lock: WakeLockSentinel | null = null;

  constructor() {
    const S = () => this.settings.get();
    this.mouth = new Mouth({
      onStart: () => {
        this.ears.gate(true);
        // Otherwise the phone's silent switch would mute her while the microphone is off.
        if (this.ears.mic !== 'live' && !this.mouth.silent) this.audioSession('playback');
        if (this.settings.get().micOffWhileTalking && this.ears.mic === 'live' && !this.mouth.silent) {
          this.micResting = true;
          this.ears.closeMic();
          this.audioSession('playback');
        }
      },
      onAudible: () => {
        if (this.sounding) this.sounding.entry.ms = Math.round(performance.now() - this.sounding.since);
        this.sounding = null;
      },
      onSentence: (t) => this.caption(t),
      onWord: (n) => this.character.word(n),
      onEnd: () => this.finishedTalking(),
    }, this.voice);
    this.ears = new Ears(this.base, { onWorker: (m) => this.heard(m), onMic: (s, d) => this.micChanged(s, d), busy: () => this.mouth.speaking() });
    useMicOutput(() => this.ears.output());
    this.timers = new TimerBox((t, late) => {
      if (this.listening) {
        this.listening = false;
        this.drawMic();
      }
      this.wakeUp();
      void chime();
      this.character.react('happy', 2500);
      this.stage.say(timerDone(t, late, this.timers), { first: true, filler: false, mood: 'happy' });
      this.endMood = 'happy';
      this.drawTimer();
    });
    this.assistant = new Assistant({
      settings: S, weather: this.weather, timers: this.timers, brain: this.brain,
      tasks: () => (S().demo ? this.demoTasks : this.todoistToken.get() ? new Todoist(() => this.todoistToken.get()) : null),
      mail: () => (S().demo ? this.demoMail : this.google.get() ? new Gmail(() => this.google.get()) : null),
      mailExpired: () => this.google.expired(),
    }, this.stage);

    this.bind();
    this.applySettings();
    this.settings.onChange((_, changed) => this.applySettings(changed));
    this.tick();
    this.timers.check();
    this.drawTimer();
    this.touch();
    this.takeSignIn();
    void this.refreshWeather();
  }

  private stage: Stage = {
    say: (text, { first, filler, joins, mood }) => {
      const since = this.measuring?.since;
      if (first) this.mark(filler);
      // A short "let me look" is said without putting down the letter or the clipboard.
      if (filler) { if (this.character.mood === 'thinking') this.character.set('speaking'); }
      else if (this.character.mood !== 'dancing') this.character.set(this.answerPose);
      this.lastSaid = joins ? `${this.lastSaid} ${text}` : text;
      this.mouth.say(text, { caption: this.lastSaid, ...(mood ? { mood } : {}), ...(first && since !== undefined ? { by: since + SOUND_BY_MS } : {}) });
    },
    card: (c) => {
      this.showCard(c);
      if (c?.scene) this.character.setScene(c.scene);
      this.answerPose = !c ? 'speaking' : c.kind === 'weather' ? 'weather' : 'sharing';
    },
    mood: (m) => {
      this.doing = m;
      this.character.set(m);
      if (m === 'dancing') this.endMood = 'dancing';
    },
    end: ({ expectReply, mood }) => {
      this.expectReply = expectReply;
      this.endMood = mood;
      if (mood === 'dancing') this.character.set('dancing');
      if (!this.mouth.speaking()) this.finishedTalking();
      this.touch();
    },
    hush: () => this.mouth.stop(),
    sleep: () => this.fallAsleep(),
    wake: () => this.wakeUp(),
    mute: () => { void this.setMuted(true); this.caption('Microphone off. Tap the microphone to turn it back on.'); },
  };

  // ---- setup of parts -------------------------------------------------

  async startSpeech(): Promise<void> {
    this.speechMissing = !(await this.models.installed('speech'));
    if (this.speechMissing) return this.refreshStatus();
    const s = this.settings.get();
    this.speechError = '';
    this.guard.begin('speech');
    this.ears.startEngine({ wakePhrase: s.wakePhrase, name: s.name, sensitivity: s.wakeSensitivity, vocabulary: s.vocabulary });
    this.refreshStatus();
  }

  async pickModel(): Promise<ModelId | null> {
    const want = this.settings.get().brain;
    if (want === 'off') return null;
    const lfm = await this.models.installed('lfm');
    const smol = await this.models.installed('smol');
    if (want === 'smol') return smol ? 'smol' : null;
    if (want === 'lfm') return lfm ? 'lfm' : null;
    return lfm ? 'lfm' : smol ? 'smol' : null;
  }

  async startBrain(): Promise<void> {
    if (this.settings.get().brain === 'off') return this.brain.unload();
    const id = await this.pickModel();
    if (!id) return this.brain.setMissing();
    const s = this.settings.get();
    try {
      await this.brain.load(id, s.accelerator === 'gpu', [{ role: 'system', content: systemPrompt(s) }]);
    } catch {
      // A GPU problem should not cost Nova her voice in conversation.
      if (s.accelerator === 'gpu') {
        this.settings.set({ accelerator: 'cpu' });
        await this.brain.load(id, false, [{ role: 'system', content: systemPrompt(s) }]).catch(() => {});
      }
    }
  }

  async startVoice(): Promise<void> {
    if (!ownVoice(this.settings.get().voiceURI) || !this.settings.get().speak) return this.voice.stop();
    if (!(await this.models.installed('voice'))) return this.voice.stop('missing');
    if (this.voice.state === 'loading' || this.voice.state === 'ready') return;
    this.guard.begin('voice');
    this.voice.start();
  }

  private voiceChanged(): void {
    if (this.voice.state !== 'loading') {
      if (this.voice.state !== 'missing' && this.voice.state !== 'off') this.guard.end();
      this.voiceSettled.splice(0).forEach((f) => f());
    }
    if (this.voice.state === 'ready') this.rehearse();
    this.refreshStatus();
  }
  private voiceSettled: (() => void)[] = [];

  /** The lines that fill a wait have to be there before the wait. */
  private rehearse(): void {
    this.mouth.rehearse(Object.values(FILLERS).flat());
  }

  /** Speech first, because that is what people notice. Then her voice, then the language model. */
  async startEverything(): Promise<void> {
    const crashed = this.guard.crashedDuring;
    if (crashed?.startsWith('brain:lfm') && this.settings.get().brain !== 'smol') {
      const lighter = await this.models.installed('smol');
      this.settings.set({ brain: lighter ? 'smol' : 'off' });
      this.caption(`The bigger thinking model closed the app last time, so ${lighter ? 'I switched to a lighter one' : 'chat is off for now. Settings has a lighter one to download'}.`);
    } else if (crashed === 'voice' || ((crashed === 'running' || crashed?.startsWith('brain:')) && ownVoice(this.settings.get().voiceURI) && (await this.models.installed('voice')))) {
      this.settings.set({ voiceURI: 'phone' });
      this.caption('The phone ran out of room for my own voice last time, so I\'m borrowing the iPhone\'s. You can change it back in Settings.');
    } else if (crashed?.startsWith('brain:')) {
      this.settings.set({ brain: 'off', accelerator: 'cpu' });
      this.caption('Loading the thinking model closed the app last time, so chat is off for now. You can turn it on in Settings.');
    }
    if (crashed === 'speech') {
      this.speechError = 'Loading speech closed the app last time. Tap to try again.';
      this.refreshStatus();
    } else await this.startSpeech();
    if (!this.ears.engineReady && !this.speechError && (await this.models.installed('speech'))) await this.speechSettled();
    await this.startVoice();
    if (this.voice.state === 'loading') await new Promise<void>((r) => { this.voiceSettled.push(r); setTimeout(r, 60_000); });
    await this.startBrain();
    this.watch();
  }

  /** Everything fits while loading, but can still be too much in use. Ten good minutes, or leaving normally, clears the note. */
  private watching: ReturnType<typeof setTimeout> | undefined;
  private watch(): void {
    if (document.hidden) return;
    this.guard.begin('running');
    clearTimeout(this.watching);
    this.watching = setTimeout(() => this.guard.end(), 600_000);
  }

  private settled: (() => void)[] = [];
  private speechSettled(): Promise<void> {
    return new Promise((r) => {
      this.settled.push(r);
      setTimeout(r, 60_000);
    });
  }

  // ---- listening ------------------------------------------------------

  private heard(m: FromWorker): void {
    switch (m.type) {
      case 'ready':
        this.guard.end();
        this.speechInfo = { initMs: m.initMs, heapMB: m.heapMB };
        this.settled.splice(0).forEach((f) => f());
        this.updateEars();
        this.refreshStatus();
        return;
      case 'failed':
        this.guard.end();
        this.speechError = m.message;
        this.listening = false;
        this.settled.splice(0).forEach((f) => f());
        this.refreshStatus();
        return;
      case 'level':
        if (this.listening) this.character.level(m.value);
        return;
      case 'selftest':
        this.onSelfTest?.(m);
        return;
      case 'wake': {
        const slept = this.asleep;
        this.wakeUp();
        this.assistant.cancel();
        this.listening = true;
        this.you('');
        this.caption('');
        // A startled blink first if she was asleep. She is already listening behind it.
        if (slept) setTimeout(() => { if (this.listening && this.character.mood === 'waking') this.character.set('listening'); }, 350);
        else this.character.set('listening');
        this.drawMic();
        this.touch();
        return;
      }
      case 'speech':
        // More words after a pause: whatever was being prepared is for half a question.
        this.assistant.dropDraft();
        if (this.listening && this.character.mood === 'thinking') this.character.set('listening');
        this.touch();
        return;
      case 'heard':
        this.you(m.text);
        if (!m.final) {
          if (m.text.split(' ').length < 3) return; // "What" is only the start of a question.
          if (route(m.text, this.settings.get().wakePhrase).intent.type === 'chat') this.character.set('thinking');
          this.assistant.guess(m.text);
          return;
        }
        this.listening = false;
        this.drawMic();
        void this.ask(m.text, true, m.sinceSpeechEndMs);
        return;
      case 'nothing':
        this.listening = false;
        this.expectReply = false;
        this.character.set(this.restMood());
        this.drawMic();
        return;
    }
  }

  async ask(text: string, voice: boolean, waited = 0): Promise<void> {
    this.expectReply = false; // Before stopping, or an unanswered question would open the microphone again.
    this.mouth.stop();
    this.wakeUp();
    this.touch();
    this.you(capitalize(text));
    this.caption('');
    this.endMood = 'idle';
    this.doing = 'thinking';
    this.answerPose = 'speaking';
    this.character.set('thinking');
    const m = { what: 'chat', since: performance.now() - waited, voice };
    this.measuring = m;
    m.what = route(text, this.settings.get().wakePhrase).intent.type;
    await this.assistant.handle(text, voice, waited);
    this.drawTimer();
    void this.refreshWeather();
  }

  /** Tap to talk: starts listening, or stops whatever Nova is doing. */
  async tapTalk(): Promise<void> {
    this.touch();
    if (this.mouth.speaking() || this.assistant.busy()) {
      this.assistant.cancel();
      this.expectReply = false;
      this.endMood = 'idle';
      this.mouth.stop();
      this.character.set(this.restMood());
      return;
    }
    if (this.asleep) this.wakeUp();
    if (this.listening) {
      this.listening = false;
      this.updateEars();
      this.character.set(this.restMood());
      return this.drawMic();
    }
    if (this.muted) return this.caption('I\'m muted. Tap the microphone button first.');
    if (!this.ears.engineReady) return this.showComposer(true);
    this.micResting = false;
    if (this.ears.mic !== 'live' && !(await this.openMic())) return this.showComposer(true);
    this.beginListening();
  }

  async openMic(): Promise<boolean> {
    this.audioSession('auto');
    if (this.ears.mic === 'interrupted' && (await this.ears.resume())) return true;
    return this.ears.openMic();
  }

  private beginListening(): void {
    this.listening = true;
    this.you('');
    this.caption('');
    this.character.set('listening');
    this.ears.gate(false);
    this.ears.mode('listen');
    this.drawMic();
  }

  /** Chooses between waiting for the wake phrase and not listening at all. */
  updateEars(): void {
    if (this.listening) return;
    const s = this.settings.get();
    const on = !this.muted && s.wakeEnabled && !inQuietHours(s, new Date()) && this.ears.mic === 'live';
    this.ears.mode(on ? 'wake' : 'off');
  }

  async setMuted(on: boolean): Promise<void> {
    this.muted = on;
    this.character.setMuted(on);
    if (on) {
      this.listening = false;
      this.ears.mode('off');
      this.ears.closeMic(); // Really off: the phone's own microphone light goes out too.
    } else if (await this.openMic()) {
      this.updateEars();
    }
    this.character.rest(this.restMood());
    this.character.set(this.restMood());
    this.drawMic();
    this.refreshStatus();
  }

  private micChanged(s: MicState, detail?: string): void {
    this.micDetail = detail ?? '';
    if (s !== 'live' && s !== 'starting' && this.listening) {
      this.listening = false;
      this.character.set(this.restMood());
    }
    this.updateEars();
    this.drawMic();
    this.refreshStatus();
  }
  private micDetail = '';

  // ---- talking --------------------------------------------------------

  private finishedTalking(): void {
    this.character.hush();
    clearTimeout(this.captionTimer);
    this.captionTimer = setTimeout(() => { this.you(''); this.caption(''); }, 6000);
    if (this.assistant.busy()) {
      // A filler has finished and the real answer is still on its way.
      this.character.set(this.doing);
      return;
    }
    if (!this.micResting && this.ears.mic !== 'live') this.audioSession('auto');
    this.character.rest(this.restMood());
    const mood = this.endMood;
    this.endMood = 'idle';
    if (mood === 'dancing') this.character.react('dancing', 3600);
    else if (mood === 'happy' || mood === 'confused' || mood === 'error') this.character.react(mood, 1700);
    else this.character.set(this.restMood());
    const again = this.expectReply || (this.settings.get().keepListening && mood !== 'error');
    this.expectReply = false;
    // Leave the tail of her own voice out of the microphone.
    setTimeout(async () => {
      if (this.mouth.speaking() || this.assistant.busy()) return;
      if (this.micResting) {
        this.micResting = false;
        this.audioSession('auto');
        if (!this.muted && !document.hidden) await this.openMic();
        if (this.mouth.speaking() || this.assistant.busy()) return;
      }
      this.ears.gate(false);
      if (again && !this.muted && this.ears.engineReady && this.ears.mic === 'live') this.beginListening();
      else this.updateEars();
    }, 300);
  }

  /** Tells iPhones which volume to use. Other browsers do not have this. */
  private audioSession(type: 'auto' | 'playback'): void {
    const s = (navigator as { audioSession?: { type: string } }).audioSession;
    if (s) s.type = type;
  }

  private mark(filler: boolean): void {
    const m = this.measuring;
    if (!m) return;
    this.measuring = null;
    const entry = { what: m.what, ms: Math.round(performance.now() - m.since), filler, voice: m.voice };
    this.latencies.push(entry);
    this.sounding = { entry, since: m.since }; // Corrected when the phone's voice really starts.
    if (this.latencies.length > 50) this.latencies.shift();
  }

  // ---- sleep, quiet hours, screen -------------------------------------

  private restMood(): Mood {
    return this.asleep ? 'sleeping' : this.focusing() ? 'working' : this.muted ? 'muted' : 'idle';
  }

  /** A focus session is running, so Nova works alongside. */
  private focusing(): boolean {
    return this.timers.all().some((t) => t.phase === 'focus');
  }

  touch(): void {
    clearTimeout(this.sleepTimer);
    const m = this.settings.get().sleepAfterMinutes;
    if (m > 0) this.sleepTimer = setTimeout(() => (this.mouth.speaking() || this.listening || this.assistant.busy() || this.focusing() || document.querySelector('dialog[open]') ? this.touch() : this.fallAsleep()), m * 60_000);
  }

  private fallAsleep(): void {
    this.asleep = true;
    this.showCard(null);
    this.you('');
    this.caption('');
    this.character.rest('sleeping');
    this.character.set('sleeping');
    $('dim').hidden = false;
    this.updateEars();
  }

  wakeUp(): void {
    if (!this.asleep) return;
    this.asleep = false;
    $('dim').hidden = true;
    this.character.rest(this.restMood());
    this.character.react('waking', 600);
    this.touch();
  }

  async keepAwake(): Promise<void> {
    if (!('wakeLock' in navigator) || document.hidden || (this.lock && !this.lock.released)) return;
    try {
      this.lock = await navigator.wakeLock.request('screen');
    } catch {
      this.lock = null; // Low Power Mode refuses this. The setup guide covers Auto-Lock.
    }
  }
  screenHeld(): boolean {
    return !!this.lock && !this.lock.released;
  }

  // ---- drawing --------------------------------------------------------

  private bind(): void {
    $('character').addEventListener('click', () => void this.tapTalk());
    $('btn-mic').addEventListener('click', () => {
      this.touch();
      // The first press turns the microphone on. After that it is a plain mute switch.
      if (this.ears.mic !== 'live' && !this.muted) void this.openMic().then(() => this.updateEars());
      else void this.setMuted(!this.muted);
    });
    $('btn-type').append(icon('keys'));
    $('btn-type').addEventListener('click', () => this.showComposer($('composer').hidden !== false));
    $('btn-settings').append(icon('gear'));
    $('btn-settings').addEventListener('click', () => this.openSettings());
    $('corner-right').addEventListener('click', () => void this.ask('what is the weather today', false));
    $('timer').addEventListener('click', () => void this.ask('how much time is left', false));
    $('status').addEventListener('click', () => this.statusAction());
    $<HTMLFormElement>('composer').addEventListener('submit', (e) => {
      e.preventDefault();
      const i = $<HTMLInputElement>('ask');
      const t = i.value.trim();
      if (!t) return;
      i.value = '';
      this.mouth.unlock();
      void this.ask(t, false);
    });
    $('ask').addEventListener('keydown', (e) => { if (e.key === 'Escape') this.showComposer(false); });
    // Phones allow sound only after a touch, so the first one is used for that.
    addEventListener('click', () => { this.mouth.unlock(); void this.keepAwake(); }, { once: true, capture: true });
    addEventListener('pointerdown', () => { if (this.asleep) this.wakeUp(); this.touch(); });
    document.addEventListener('visibilitychange', () => void this.visibility());
    addEventListener('pagehide', () => this.guard.end());
    addEventListener('online', () => { this.refreshStatus(); void this.refreshWeather(); });
    addEventListener('offline', () => this.refreshStatus());
  }

  private async visibility(): Promise<void> {
    if (document.hidden) {
      this.guard.end(); // Leaving while something loads is not a crash.
      this.character.stop();
      this.assistant.cancel();
      this.mouth.stop();
      if (this.listening) {
        this.listening = false;
        this.updateEars();
      }
      return;
    }
    this.character.start();
    this.character.set(this.restMood());
    if (this.watching) this.watch();
    this.tick();
    this.timers.check();
    void this.keepAwake();
    void this.refreshWeather();
    // Carry on listening only if it was on before, was not muted, and the phone allows it.
    if (!this.muted && this.ears.mic === 'interrupted') await this.ears.resume();
    this.updateEars();
    this.refreshStatus();
  }

  applySettings(changed: (keyof Settings)[] = []): void {
    const s = this.settings.get();
    this.mouth.voiceURI = s.voiceURI;
    this.mouth.rate = s.voiceRate;
    this.mouth.silent = !s.speak || inQuietHours(s, new Date());
    this.mouth.personality = s.personality;
    if (changed.some((c) => c === 'voiceURI' || c === 'speak')) void this.startVoice();
    if (changed.some((c) => c === 'voiceURI' || c === 'voiceRate' || c === 'personality')) this.rehearse();
    document.body.classList.toggle('calm', s.reduceMotion);
    $('character').setAttribute('aria-label', `Talk to ${s.name}`);
    document.title = s.name;
    this.character.setPersonality(s.personality);
    if (changed.some((c) => c === 'wakePhrase' || c === 'name' || c === 'wakeSensitivity' || c === 'vocabulary')) void this.startSpeech();
    if (changed.some((c) => c === 'brain' || c === 'accelerator' || c === 'personality' || c === 'name')) {
      this.assistant.forget();
      void this.startBrain();
    }
    if (changed.some((c) => c === 'latitude' || c === 'units' || c === 'cityLabel')) void this.refreshWeather();
    if (changed.includes('sleepAfterMinutes')) this.touch();
    this.updateEars();
    this.drawMic();
    this.refreshStatus();
    this.tickOnce();
  }

  private tickOnce(): void {
    const zone = this.settings.get().timeZone;
    const now = new Date();
    const z = zone ? { timeZone: zone } : {};
    $('clock').textContent = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...z }).replace(/\s?[AP]M/, '');
    $('date').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', ...z });
  }

  private minute = -1;
  private tick(): void {
    clearTimeout(this.clockTimer);
    const m = new Date().getMinutes();
    if (m !== this.minute) {
      this.minute = m;
      this.tickOnce();
      const s = this.settings.get();
      this.mouth.silent = !s.speak || inQuietHours(s, new Date());
      this.updateEars();
      if (m % 15 === 0) void this.refreshWeather();
    }
    this.drawTimer();
    this.clockTimer = setTimeout(() => { if (!document.hidden) this.tick(); }, this.timers.next() ? 1000 : Math.max(1000, 60_050 - (Date.now() % 60_000)));
  }

  private drawTimer(): void {
    const n = this.timers.next();
    const el = $('timer');
    const wasHidden = el.hidden;
    this.character.rest(this.restMood());
    el.hidden = !n;
    if (!n) return;
    el.textContent = clockFormat(this.timers.remaining(n));
    el.setAttribute('aria-label', `Timer${n.label ? ` for ${n.label}` : ''}`);
    if (wasHidden) this.tick();
  }

  async refreshWeather(): Promise<void> {
    const s = this.settings.get();
    const el = $('corner-right');
    if (s.latitude === null || s.longitude === null) {
      el.hidden = true;
      return;
    }
    const d = navigator.onLine ? await this.weather.get(s.latitude, s.longitude, s.units).catch(() => this.weather.peek(s.latitude!, s.longitude!, s.units)) : this.weather.peek(s.latitude, s.longitude, s.units);
    const old = d ? Date.now() - d.fetchedAt > 3 * 3_600_000 : true;
    el.hidden = !d || old;
    if (!d || old) return;
    el.classList.toggle('stale', !this.weather.isFresh(d));
    el.replaceChildren(icon(glyph(d.code)), `${d.temp}°`);
    el.setAttribute('aria-label', `Weather: ${d.temp} degrees`);
  }

  showCard(c: Card | null): void {
    const el = $('card');
    document.body.classList.toggle('with-card', !!c);
    el.hidden = !c;
    if (!c) return el.replaceChildren();
    el.replaceChildren(
      h('header', {}, h('h2', {}, c.title), h('button', { type: 'button', 'aria-label': 'Close', onClick: () => this.showCard(null) }, icon('close') as unknown as Node)),
      h('ul', {}, c.rows.map((r) => h('li', r.icon ? { class: 'day' } : {}, r.icon ? (icon(r.icon) as unknown as Node) : null, h('b', {}, r.main, r.end ? h('i', {}, r.end) : null), r.sub ? h('span', {}, r.sub) : null, r.href ? h('div', {}, h('a', { href: r.href, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Gmail')) : null)), c.rows.length ? null : h('li', {}, h('span', {}, 'Nothing here.'))),
      h('p', { class: `source${c.demo ? ' demo' : ''}` }, c.source),
    );
  }

  private you(t: string): void {
    $('you').textContent = t ? capitalize(t) : '';
  }
  caption(t: string): void {
    clearTimeout(this.captionTimer);
    $('nova').textContent = t;
    if (t && !this.mouth.speaking()) this.captionTimer = setTimeout(() => this.caption(''), 7000);
  }

  showComposer(on: boolean): void {
    $('composer').hidden = !on;
    document.body.classList.toggle('composing', on);
    if (on) $('ask').focus();
  }

  drawMic(): void {
    const b = $('btn-mic');
    const live = this.ears.mic === 'live' && !this.muted;
    b.className = this.muted ? 'off' : this.listening ? 'hearing' : live ? 'live' : '';
    b.replaceChildren(icon(live || this.listening ? 'mic' : 'micoff'));
    b.setAttribute('aria-label', this.muted ? 'Microphone is off. Turn it on' : live ? 'Microphone is on. Turn it off' : 'Turn the microphone on');
  }

  private statusAction: () => void = () => {};
  refreshStatus(): void {
    const el = $('status');
    const show = (text: string, action: () => void, warn = false) => {
      el.hidden = false;
      el.textContent = text;
      el.classList.toggle('warn', warn);
      this.statusAction = action;
    };
    const s = this.settings.get();
    if (!s.setupDone) return void (el.hidden = true);
    if (this.micResting) return void (el.hidden = true);
    if (this.muted) return show('Microphone off. Tap to turn on', () => void this.setMuted(false), true);
    if (this.speechError) return show('Hearing isn\'t working. Tap to retry', () => void this.startSpeech(), true);
    if (this.speechMissing) return show('I can\'t hear yet. Tap to download', () => this.openSettings('hearing'), true);
    if (this.ears.mic === 'blocked') return show('Microphone access is off. Tap for help', () => this.openSettings('help-mic'), true);
    if (this.ears.engineReady && this.ears.mic !== 'live' && this.ears.mic !== 'starting') return show(this.micDetail ? `${this.micDetail}. Tap to resume` : 'Tap to start listening', () => void this.openMic().then(() => this.updateEars()), this.micDetail !== '');
    if (!this.ears.engineReady && this.guardedLoading()) return show('Waking up my ears', () => {});
    if (this.voice.state === 'loading') return show('Warming up my voice', () => {});
    if (this.brain.state() === 'loading') return show('Warming up my thinking', () => {});
    if (this.voice.state === 'missing') return show('My own voice isn\'t here yet. Tap to download', () => this.openSettings('own-voice'));
    if (this.google.expired() && !s.demo) return show('Gmail pass ran out. Tap to renew', () => this.openSettings('gmail'));
    if (s.demo) return show('Demo mode: sample tasks and email', () => this.openSettings('demo'));
    if (!navigator.onLine) return show('Offline. Voice and chat still work', () => {});
    el.hidden = true;
  }
  private guardedLoading(): boolean {
    return !this.speechInfo && !this.speechError;
  }

  private takeSignIn(): void {
    const f = sessionStorage.getItem('nova.google.fragment');
    if (!f) return;
    sessionStorage.removeItem('nova.google.fragment');
    this.acceptPass(f);
  }
  acceptPass(text: string): string {
    const r = finish(text, localStorage);
    if (r.ok) {
      this.google.set(r.token);
      this.settings.set({ demo: false });
      this.refreshStatus();
      this.caption('Gmail is connected. I can read it, and nothing else.');
      return '';
    }
    return { state: 'That pass was not made by this app. Start again with Connect Gmail.', scope: 'Gmail reading was not ticked on Google\'s page. Try again and tick the box.', denied: 'Google sign-in was cancelled.', format: 'That does not look like a sign-in pass.', expired: 'That pass is too old. Connect again.' }[r.reason];
  }
}
