import type { App } from './app';
import { Gmail } from '../core/gmail';
import { readLink } from '../core/mailLink';
import type { GroupId } from '../core/models';
import type { Settings } from '../core/settings';
import { Todoist } from '../core/todoist';
import type { Mood } from '../core/types';
import type { Scene } from '../core/weather';
import type { Place } from '../core/weather';
import { ownVoice, VOICES } from '../voice/style';
import { pieces } from '../voice/words';
import { Character } from './character';
import { fullTest, reportText, table, version } from './diagnostics';
import { $, h } from './dom';

const MB = (n: number) => `${Math.round(n / 1e6)} MB`;

export class Panels {
  private preview: Character | null = null;
  constructor(private app: App) {
    app.openSettings = (s) => void this.open(s);
    $('settings').addEventListener('close', () => {
      this.preview?.stop();
      this.preview = null;
      $('settings').replaceChildren();
      app.touch();
      app.refreshStatus();
    });
    $('setup').addEventListener('cancel', (e) => { if (!app.settings.get().setupDone) e.preventDefault(); });
  }

  private s(): Readonly<Settings> {
    return this.app.settings.get();
  }

  private toggle(key: keyof Settings, label: string, hint?: string): HTMLElement {
    return h('label', { class: 'row' }, h('span', {}, label, hint ? h('small', {}, hint) : null),
      h('input', { type: 'checkbox', checked: this.s()[key] as boolean, onChange: (e: Event) => this.app.settings.set({ [key]: (e.target as HTMLInputElement).checked }) }));
  }

  private select<K extends keyof Settings>(key: K, label: string, options: [Settings[K], string][], hint?: string): HTMLElement {
    const el = h('select', { onChange: () => this.app.settings.set({ [key]: options[el.selectedIndex]![0] } as Partial<Settings>) }, options.map(([v, t]) => h('option', { selected: this.s()[key] === v }, t)));
    return h('label', { class: 'row' }, h('span', {}, label, hint ? h('small', {}, hint) : null), el);
  }

  /** A file group with its size, a download button that can resume, and a remove button. */
  private modelRow(id: GroupId, name: string, hint: string, after: () => void): HTMLElement {
    const box = h('div', { class: 'stack' });
    const draw = async (busy = '') => {
      const g = await this.app.models.group(id);
      const have = g ? await this.app.models.installed(id) : false;
      const note = h('small', {}, busy);
      const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': `${name} download` });
      const btn = h('button', { type: 'button', class: have ? 'plain' : 'primary', disabled: !g }, have ? 'Remove' : `Download ${g ? MB(g.size) : ''}`);
      btn.onclick = async () => {
        if (have) {
          await this.app.models.remove(id);
          // Otherwise she would fetch it again.
          if (id === 'voice') this.app.settings.set({ voiceURI: 'phone' });
          else if (id !== 'speech') void this.app.startBrain();
          return draw('Removed.');
        }
        btn.disabled = true;
        bar.hidden = false;
        try {
          await this.app.models.install(id, (a, b) => { bar.value = a / b; note.textContent = `${MB(a)} of ${MB(b)}`; });
          await draw();
          after();
        } catch (e) {
          await draw(`${e instanceof Error ? e.message : 'The download stopped'}. Tap Download to carry on from where it stopped.`);
        }
      };
      box.replaceChildren(h('div', { class: 'row' }, h('span', {}, name, h('small', {}, g ? hint : 'Not included on this server.')), btn), bar, note);
    };
    void draw();
    return box;
  }

  private cityPicker(done?: () => void): HTMLElement {
    const app = this.app;
    const list = h('div', { class: 'choices' });
    const now = h('small', {}, this.s().cityLabel ? `Now: ${this.s().cityLabel}` : 'No city yet');
    const input = h('input', { type: 'search', placeholder: 'City name', 'aria-label': 'City name', enterKeyHint: 'search' });
    const find = async () => {
      const q = input.value.trim();
      if (q.length < 2) return;
      list.replaceChildren('Searching');
      try {
        const r = await app.weather.findCity(q);
        list.replaceChildren(...(r.length ? r.map((p: Place) => h('button', { type: 'button', class: 'plain', onClick: () => {
          app.settings.set({ cityLabel: p.label, latitude: p.latitude, longitude: p.longitude, timeZone: p.timeZone });
          now.textContent = `Now: ${p.label}`;
          list.replaceChildren();
          input.value = '';
          done?.();
        } }, p.label)) : ['No match. Check the spelling.']));
      } catch {
        list.replaceChildren('Could not search. Check the internet connection.');
      }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } });
    return h('div', { class: 'stack' }, input, h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain', onClick: find }, 'Find city'), now), list);
  }

  private todoist(): HTMLElement {
    const app = this.app;
    const note = h('small', { role: 'status' }, app.todoistToken.get() ? 'Connected.' : 'Not connected.');
    const input = h('input', { type: 'password', placeholder: 'Paste your Todoist API token', 'aria-label': 'Todoist API token', autocomplete: 'off', spellcheck: false });
    const keep = h('input', { type: 'checkbox', checked: true });
    return h('div', { class: 'stack' }, input,
      h('label', { class: 'row' }, h('span', {}, 'Remember on this phone', h('small', {}, 'Saved in this app\'s storage, which is not as strong as a password manager. Anyone who can unlock this phone could use it. Turn this off to paste it again after each restart.')), keep),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', onClick: async () => {
          const t = input.value.trim();
          if (!t) return;
          note.textContent = 'Checking';
          try {
            await new Todoist(() => t).list('today');
            app.todoistToken.set(t, keep.checked);
            app.settings.set({ demo: false });
            input.value = '';
            note.textContent = 'Connected. Try "what tasks do I have today?"';
          } catch (e) {
            note.textContent = (e as { kind?: string }).kind === 'auth' ? 'Todoist did not accept that token.' : 'Could not reach Todoist. Try again.';
          }
        } }, 'Connect'),
        h('button', { type: 'button', class: 'plain danger', onClick: () => { app.todoistToken.clear(); note.textContent = 'Disconnected, and the token was erased.'; } }, 'Disconnect'), note));
  }

  private gmail(): HTMLElement {
    const app = this.app;
    const note = h('small', { role: 'status' }, readLink(app.mailLink.get()) ? 'Connected. It stays connected.' : 'Not connected.');
    const input = h('input', { type: 'password', placeholder: 'Paste the code, it starts with nova-mail', 'aria-label': 'Gmail code', autocomplete: 'off', spellcheck: false });
    const page = new URL('gmail.html', app.base).toString();
    return h('div', { class: 'stack' },
      h('small', {}, 'Once, on a computer, open this page. It takes about five minutes and ends with a code for this phone:'),
      h('b', { class: 'address' }, page.replace('https://', '')),
      input,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', onClick: async () => {
          const code = input.value.trim() || (await navigator.clipboard.readText().catch(() => '')).trim();
          const link = readLink(code);
          if (!link) return void (note.textContent = 'That is not a Gmail code. It starts with nova-mail.');
          note.textContent = 'Checking';
          try {
            await new Gmail(() => link).check();
            app.mailLink.set(code, true);
            app.settings.set({ demo: false });
            input.value = '';
            note.textContent = 'Connected for good. Try "do I have any new emails?"';
          } catch (e) {
            note.textContent = (e as { kind?: string }).kind === 'auth' ? 'Your script refused this code. Copy it again from the computer.' : 'No answer from your script. Check step 3 on the computer.';
          }
        } }, 'Connect Gmail'),
        h('button', { type: 'button', class: 'plain danger', onClick: () => { app.mailLink.clear(); note.textContent = 'Disconnected, and the code was erased. To cut access at Google too, delete the script at script.google.com.'; } }, 'Disconnect'), note));
  }

  private version(): HTMLElement {
    const note = h('small', { role: 'status' }, 'Updates arrive by themselves while Nova is open and online.');
    return h('div', { class: 'stack' }, h('b', {}, version()),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain', onClick: async () => {
        note.textContent = 'Looking';
        const reg = await navigator.serviceWorker?.getRegistration();
        await reg?.update().catch(() => {});
        note.textContent = reg?.installing || reg?.waiting ? 'Found a new version. Close Settings, and it starts in a few seconds.' : 'This is the newest version.';
      } }, 'Check for updates'), note));
  }

  private async open(section = ''): Promise<void> {
    const app = this.app;
    const d = $<HTMLDialogElement>('settings');
    if (d.open) return;
    const voices = app.mouth.list();
    const voiceNote = h('small', { role: 'status' });
    const sample = () => {
      const v = ownVoice(this.s().voiceURI);
      voiceNote.textContent = !v || app.voice.state === 'ready' ? '' : app.voice.state === 'loading' ? 'Her voice is still loading, so this may take a moment.' : 'Her own voice is not running, so this is the iPhone\'s.';
      app.mouth.stop();
      app.mouth.say(`Hi, I'm ${this.s().name}. Here's how I sound. I can help with your tasks, or we can just talk.`);
    };
    const voicePick = this.select('voiceURI', 'Voice', [
      ...VOICES.map((v, i): [string, string] => [i ? `nova:${v.id}` : '', `Nova: ${v.name}${i ? ' (63 MB more)' : ''}`]),
      ['phone', 'iPhone: best one'], ...voices.map((v): [string, string] => [v.uri, `iPhone: ${v.name} (${v.lang})`]),
    ], 'Pick one, then tap Hear it once it has loaded.');
    const phrase = h('input', { type: 'text', value: this.s().wakePhrase, maxLength: 24, autocapitalize: 'words' });
    const phraseNote = h('small', {}, 'Two or three clear words work best.');
    phrase.addEventListener('change', () => {
      const v = phrase.value.trim();
      if (v.split(/\s+/).length < 2 || !pieces(v)) {
        phraseNote.textContent = 'Use at least two words, letters only. Kept the old one.';
        phrase.value = this.s().wakePhrase;
        return;
      }
      phraseNote.textContent = `Now listening for "${v}".`;
      app.settings.set({ wakePhrase: v });
    });
    const name = h('input', { type: 'text', value: this.s().name, maxLength: 16 });
    name.addEventListener('change', () => {
      const v = name.value.trim() || 'Nova';
      const old = this.s();
      const follows = old.wakePhrase.toLowerCase() === `hey ${old.name}`.toLowerCase() && pieces(`Hey ${v}`) !== null;
      app.settings.set({ name: v, ...(follows ? { wakePhrase: `Hey ${v}` } : {}) });
      phrase.value = this.s().wakePhrase;
    });
    const vocab = h('textarea', { value: this.s().vocabulary, placeholder: 'Larkspur\nBrightwell\nprofessor = Helen Osei', 'aria-label': 'Names to know', spellcheck: false });
    vocab.addEventListener('change', () => app.settings.set({ vocabulary: vocab.value }));
    const range = (key: 'voiceRate', label: string, min: number, max: number) => {
      const i = h('input', { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(this.s()[key]) });
      i.addEventListener('change', () => { app.settings.set({ [key]: Number(i.value) }); app.mouth.stop(); app.mouth.say('This is how fast I talk. Is that okay?'); });
      return h('label', { class: 'row' }, h('span', {}, label), i);
    };
    const time = (key: 'quietStart' | 'quietEnd', label: string) => {
      const i = h('input', { type: 'time', value: this.s()[key], 'aria-label': label });
      i.addEventListener('change', () => { if (i.value) app.settings.set({ [key]: i.value }); });
      return i;
    };

    const stage = h('div', { class: 'stage' });
    const moods: [Mood, string, Scene?][] = [['idle', 'Idle'], ['listening', 'Listening'], ['thinking', 'Thinking'], ['speaking', 'Speaking'], ['sleeping', 'Sleeping'], ['waking', 'Waking'], ['confused', 'Confused'], ['happy', 'Celebrating'], ['error', 'Trouble'], ['reading', 'Reading email'], ['writing', 'Writing'], ['working', 'Focus time'], ['organizing', 'Checking tasks'], ['weather', 'Rain', 'rain'], ['weather', 'Sun', 'sun'], ['weather', 'Snow', 'snow'], ['weather', 'Cloud', 'cloud'], ['sharing', 'Sharing'], ['muted', 'Muted'], ['dancing', 'Dancing']];
    const report = h('div', {});
    const testNote = h('small', { role: 'status' });
    const testBtn = h('button', { type: 'button', class: 'primary' }, 'Run speed test');
    testBtn.onclick = async () => {
      testBtn.disabled = true;
      app.mouth.stop();
      const rows = await fullTest(app, (t) => { testNote.textContent = t; }).catch((e: unknown) => [{ name: 'Test stopped', value: e instanceof Error ? e.message : String(e), ok: false }]);
      testNote.textContent = 'Done.';
      report.replaceChildren(table(rows), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain', onClick: () => void navigator.clipboard.writeText(reportText(rows, app)).then(() => { testNote.textContent = 'Copied. It has timings only, nothing you said.'; }) }, 'Copy report')));
      testBtn.disabled = false;
    };

    d.replaceChildren(h('div', { class: 'sheet' },
      h('header', {}, h('h1', {}, 'Settings'), h('button', { type: 'button', class: 'primary', onClick: () => d.close() }, 'Done')),

      h('h2', { id: 'sec-voice' }, 'Listening and voice'),
      this.toggle('wakeEnabled', `Listen for "${this.s().wakePhrase}"`, 'Works while the app is open on screen. Otherwise, tap Nova to talk.'),
      h('div', { class: 'stack' }, h('label', { class: 'row' }, h('span', {}, 'Wake phrase'), phrase), phraseNote),
      this.select('wakeSensitivity', 'Wake sensitivity', [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']], 'Raise it if you get ignored. Lower it if Nova wakes on her own.'),
      h('div', { class: 'stack' }, h('span', {}, 'Names to know'), h('small', {}, 'One per line, so they are heard correctly. "professor = Helen Osei" tells Nova who you mean.'), vocab),
      this.toggle('keepListening', 'Keep listening after a reply', 'Lets you carry on without the wake phrase. She stops listening after a few quiet seconds, or when you say thanks.'),
      this.toggle('micOffWhileTalking', 'Rest the microphone while talking', 'Keep this on for clear sound. iPhones play sound in phone-call quality while the microphone is on. You can still tap her to interrupt.'),
      this.toggle('speak', 'Speak out loud', 'Off shows captions only.'),
      h('span', { id: 'sec-own-voice' }),
      this.modelRow('voice', 'Nova\'s own voice', 'Made on this phone, so it works offline. Without it she borrows the iPhone\'s voice.', () => void app.startVoice()),
      voicePick,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain', onClick: () => sample() }, 'Hear it'), voiceNote),
      range('voiceRate', 'Speaking speed', 0.8, 1.4),
      this.toggle('quietEnabled', 'Quiet hours', 'No wake phrase and no voice. Tapping still works.'),
      h('div', { class: 'row' }, h('span', {}, 'Quiet from and until'), time('quietStart', 'Quiet hours start'), time('quietEnd', 'Quiet hours end')),
      h('p', { id: 'sec-help-mic' }, 'If the microphone is blocked: open iPhone Settings, Apps, Safari, Microphone, and choose Ask or Allow. Then close and reopen Nova.'),

      h('h2', {}, 'Character'),
      h('label', { class: 'row' }, h('span', {}, 'Name'), name),
      this.select('personality', 'Personality', [['cheerful', 'Cheerful'], ['calm', 'Calm'], ['cheeky', 'Cheeky']]),
      this.select('sleepAfterMinutes', 'Fall asleep after', [[1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [60, '1 hour'], [0, 'Never']], 'The wake phrase still works while asleep.'),
      this.toggle('reduceMotion', 'Less movement'),

      h('h2', { id: 'sec-weather' }, 'Weather'), this.cityPicker(),
      this.select('units', 'Temperature', [['celsius', 'Celsius'], ['fahrenheit', 'Fahrenheit']]),

      h('h2', { id: 'sec-todoist' }, 'Todoist'), h('p', {}, 'In Todoist, open Settings, Integrations, Developer, and copy the API token. Nova can read, add, finish, move, rename and delete tasks. She always asks before deleting.'),
      this.todoist(), this.toggle('confirmVoiceTasks', 'Ask before adding a spoken task', 'Catches words that were misheard.'),

      h('h2', { id: 'sec-gmail' }, 'Gmail'), h('p', {}, 'Connect once and it stays connected. Read-only: Nova can\'t send, delete or change anything, and emails she reads stay unread.'), this.gmail(),

      h('h2', { id: 'sec-thinking' }, 'Thinking, on this phone'),
      this.modelRow('lfm', 'LFM2.5, 230M', 'The smarter one. Best choice if it runs well.', () => void app.startBrain()),
      this.modelRow('smol', 'SmolLM2, 135M', 'Smaller and simpler. A lighter backup.', () => void app.startBrain()),
      this.select('brain', 'Use', [['auto', 'Best one downloaded'], ['lfm', 'LFM2.5'], ['smol', 'SmolLM2'], ['off', 'Off']], 'Time, weather, timers, tasks and email never need this.'),
      this.select('accelerator', 'Run on', [['cpu', 'Main processor'], ['gpu', 'Graphics processor']], 'Run the speed test with each one and keep the faster.'),
      h('span', { id: 'sec-hearing' }),
      this.modelRow('speech', 'Hearing', 'Wake phrase and speech recognition.', () => void app.startSpeech()),

      h('h2', { id: 'sec-test' }, 'Speed test and checks'), h('div', { class: 'actions' }, testBtn, testNote), report,
      h('h2', {}, 'Animation preview'), stage, h('div', { class: 'actions' }, moods.map(([m, t, scene]) => h('button', { type: 'button', class: 'plain', onClick: () => {
        if (scene) this.preview!.setScene(scene);
        this.preview!.setMuted(m === 'muted');
        this.preview!.set(m);
        if (m === 'speaking' || m === 'sharing') [0, 260, 520, 900, 1150, 1500].forEach((ms, i) => setTimeout(() => this.preview?.word(3 + (i % 3) * 3), ms));
      } }, t))),

      h('h2', { id: 'sec-demo' }, 'Try without accounts'), this.toggle('demo', 'Demo mode', 'Uses made-up tasks and email, always labelled as samples. Your accounts are not touched.'),

      h('h2', { id: 'sec-version' }, 'Version'), this.version(),

      h('h2', {}, 'Privacy'),
      h('p', {}, 'Your voice, questions, tasks and email are never sent to an AI service. Listening and thinking happen on this phone. The internet is used only for: Open-Meteo (your city\'s position), Todoist (your tasks), your own Google script (your email searches), and this app\'s own site (updates).'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain danger', onClick: async (e: Event) => {
        const b = e.currentTarget as HTMLButtonElement;
        if (b.dataset.sure !== 'yes') {
          b.dataset.sure = 'yes';
          b.textContent = 'Tap again to erase settings, logins and downloads';
          setTimeout(() => { b.dataset.sure = ''; b.textContent = 'Erase everything on this phone'; }, 5000);
          return;
        }
        app.ears.closeMic();
        app.ears.stopEngine();
        await app.brain.unload();
        app.todoistToken.clear();
        app.mailLink.clear();
        localStorage.clear();
        sessionStorage.clear();
        await Promise.all((await navigator.serviceWorker?.getRegistrations() ?? []).map((r) => r.unregister()));
        await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
        location.reload();
      } }, 'Erase everything on this phone')),
    ));
    d.showModal();
    this.preview = new Character(stage);
    if (section) document.getElementById(`sec-${section}`)?.scrollIntoView();
  }

  /** First start: download, microphone, city. Each step can be skipped or repeated. */
  async setup(): Promise<void> {
    const app = this.app;
    const d = $<HTMLDialogElement>('setup');
    const page = (...c: (Node | string | null)[]) => { d.replaceChildren(h('div', { class: 'sheet' }, ...c.filter((x): x is Node | string => x !== null))); d.scrollTop = 0; };
    const speech = await app.models.group('speech');
    const voice = await app.models.group('voice');
    const lfm = await app.models.group('lfm');
    const smol = await app.models.group('smol');
    const brain: GroupId | null = lfm ? 'lfm' : smol ? 'smol' : null;
    const total = (speech?.size ?? 0) + (voice?.size ?? 0) + (brain ? (await app.models.group(brain))!.size : 0);
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    const iphone = /iPhone|iPad/.test(navigator.userAgent);
    const finish = () => {
      app.settings.set({ setupDone: true });
      d.close();
      app.refreshStatus();
      app.caption(`Say "${this.s().wakePhrase}", or tap me.`);
      void app.startEverything();
    };

    const city = () => page(h('h1', {}, 'Where are you?'), h('p', {}, 'For the weather and the clock. Only this city\'s position is sent to the weather service.'), this.cityPicker(finish), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'plain', onClick: finish }, 'Skip')));
    const mic = () => {
      const note = h('p', { class: 'note', role: 'status' });
      const next = h('button', { type: 'button', class: 'plain', onClick: city }, 'Skip');
      page(h('h1', {}, 'Can I listen?'), h('p', {}, 'Your phone will ask to use the microphone. Sound is understood on this phone, then thrown away. It is never recorded or sent anywhere.'),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onClick: async (e: Event) => {
          (e.target as HTMLButtonElement).disabled = true;
          app.mouth.unlock();
          if (await app.openMic()) return city();
          note.textContent = 'The microphone did not start. You can type instead, and fix this later in Settings.';
          next.textContent = 'Carry on';
        } }, 'Allow microphone'), next), note);
    };
    const download = async () => {
      const bar = h('progress', { max: 1, value: 0, 'aria-label': 'Download progress' });
      const note = h('p', { class: 'note', role: 'status' }, 'Starting');
      page(h('h1', {}, 'Getting ready'), h('p', {}, 'This happens once. Keep the app open and the phone on its charger.'), bar, note);
      void navigator.storage?.persist?.().catch(() => false);
      await app.keepAwake();
      let base = 0;
      try {
        for (const g of ['speech', voice ? 'voice' : null, brain] as (GroupId | null)[]) {
          if (!g) continue;
          await app.models.install(g, (a) => { bar.value = (base + a) / total; note.textContent = `${MB(base + a)} of ${MB(total)}`; });
          base += (await app.models.group(g))!.size;
        }
        mic();
      } catch (e) {
        note.textContent = `${e instanceof Error ? e.message : 'The download stopped'}. What you have so far is kept.`;
        note.after(h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onClick: () => void download() }, 'Try again'), h('button', { type: 'button', class: 'plain', onClick: mic }, 'Skip for now')));
      }
    };
    const pic = h('div', { class: 'stage' });
    page(pic, h('div', {}, h('h1', {}, `Hi, I'm ${this.s().name}`), h('p', { class: 'lead' }, 'I\'d like to live on your desk.'),
      iphone && !standalone ? h('p', { class: 'note' }, 'First, add me to your Home Screen: tap Share, then Add to Home Screen, and keep "Open as Web App" on. Then open me from there, because the Home Screen app keeps its own copy of everything.') : null,
      h('p', {}, speech ? `I need to download my hearing, my voice and my thinking parts once, ${MB(total)} in total. After that they work without internet.` : 'My hearing, voice and thinking parts are not on this server yet, so for now I can only read what you type.'),
      h('div', { class: 'actions' }, speech ? h('button', { type: 'button', class: 'primary', onClick: () => { app.mouth.unlock(); void download(); } }, `Download ${MB(total)}`) : null, h('button', { type: 'button', class: speech ? 'plain' : 'primary', onClick: speech ? mic : city }, speech ? 'Skip, just look around' : 'Carry on'))));
    d.firstElementChild!.classList.add('hello');
    const c = new Character(pic);
    c.react('happy', 1500);
    d.addEventListener('close', () => { c.stop(); d.replaceChildren(); }, { once: true });
    d.showModal();
  }
}

