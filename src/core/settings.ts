export interface Settings {
  name: string;
  wakePhrase: string;
  wakeEnabled: boolean;
  wakeSensitivity: 'low' | 'normal' | 'high';
  /** Names Nova should listen out for, one per line: companies, people, places. */
  vocabulary: string;
  /** Empty for Nova's own voice, `nova:` and a name for another of hers, `phone`, or one voice of the iPhone. */
  voiceURI: string;
  voiceRate: number;
  speak: boolean;
  personality: 'cheerful' | 'calm' | 'cheeky';
  cityLabel: string;
  latitude: number | null;
  longitude: number | null;
  timeZone: string;
  units: 'celsius' | 'fahrenheit';
  sleepAfterMinutes: number;
  quietStart: string;
  quietEnd: string;
  quietEnabled: boolean;
  confirmVoiceTasks: boolean;
  keepListening: boolean;
  /** Closes the microphone during replies, because iPhones turn other sound down while it is open. */
  micOffWhileTalking: boolean;
  brain: 'auto' | 'lfm' | 'smol' | 'off';
  accelerator: 'cpu' | 'gpu';
  demo: boolean;
  reduceMotion: boolean;
  setupDone: boolean;
  /** Which set of starting values this phone has already been given. */
  rev: number;
}

/** Starting values from an optional .env.local file. Everything can be changed later in Settings. */
const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
const coordinate = (v: string | undefined, limit: number): number | null => (v?.trim() && Math.abs(Number(v)) <= limit ? Number(v) : null);
const city = { lat: coordinate(env.VITE_CITY_LATITUDE, 90), lon: coordinate(env.VITE_CITY_LONGITUDE, 180) };
const hasCity = city.lat !== null && city.lon !== null;

export const DEFAULTS: Settings = {
  name: env.VITE_NAME || 'Nova',
  wakePhrase: env.VITE_WAKE_PHRASE || `Hey ${env.VITE_NAME || 'Nova'}`,
  wakeEnabled: true,
  wakeSensitivity: 'normal',
  vocabulary: '',
  voiceURI: '',
  voiceRate: 1,
  speak: true,
  personality: 'cheerful',
  cityLabel: hasCity ? env.VITE_CITY || 'Home' : '',
  latitude: hasCity ? city.lat : null,
  longitude: hasCity ? city.lon : null,
  timeZone: (hasCity && env.VITE_TIME_ZONE) || '',
  units: 'celsius',
  sleepAfterMinutes: 5,
  quietStart: '23:00',
  quietEnd: '07:00',
  quietEnabled: false,
  confirmVoiceTasks: true,
  keepListening: true,
  // An iPhone plays everything in phone-call quality, or with a crackle, for as long as its microphone is open.
  // https://bugs.webkit.org/show_bug.cgi?id=311451 and 326286
  micOffWhileTalking: /iPhone|iPad/.test(globalThis.navigator?.userAgent ?? ''),
  brain: (['auto', 'lfm', 'smol', 'off'] as const).find((b) => b === env.VITE_MODEL) ?? 'auto',
  accelerator: 'cpu',
  demo: false,
  reduceMotion: false,
  setupDone: false,
  rev: 3,
};

const KEY = 'nova.settings.v1';
type Listener = (s: Settings, changed: (keyof Settings)[]) => void;

export class SettingsStore {
  private value: Settings;
  private listeners = new Set<Listener>();

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
    this.value = { ...DEFAULTS, ...this.read() };
  }

  private read(): Partial<Settings> {
    try {
      const raw = JSON.parse(this.storage.getItem(KEY) ?? '{}') as Record<string, unknown>;
      // Follow-ups without the wake phrase, and her own voice, for phones set up before.
      if (raw.rev !== DEFAULTS.rev) {
        for (const k of ['keepListening', 'voiceURI', 'voiceRate', 'micOffWhileTalking', 'rev']) delete raw[k];
      }
      const out: Record<string, unknown> = {};
      for (const [k, d] of Object.entries(DEFAULTS)) {
        const v = raw[k];
        if (v === undefined) continue;
        if (typeof v === typeof d || ((k === 'latitude' || k === 'longitude') && (typeof v === 'number' || v === null))) out[k] = v;
      }
      return out as Partial<Settings>;
    } catch {
      return {};
    }
  }

  get(): Readonly<Settings> {
    return this.value;
  }

  set(patch: Partial<Settings>): void {
    const changed = (Object.keys(patch) as (keyof Settings)[]).filter((k) => patch[k] !== this.value[k]);
    if (!changed.length) return;
    this.value = { ...this.value, ...patch };
    try {
      this.storage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      // Private browsing or a full disk: the setting still applies until the app closes.
    }
    for (const l of this.listeners) l(this.value, changed);
  }

  onChange(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export function inQuietHours(s: Pick<Settings, 'quietEnabled' | 'quietStart' | 'quietEnd'> & { timeZone?: string }, now: Date): boolean {
  if (!s.quietEnabled) return false;
  const mins = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  // The same clock that is on the screen, which can be set to another city.
  const n = mins(now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(s.timeZone ? { timeZone: s.timeZone } : {}) }));
  const a = mins(s.quietStart);
  const b = mins(s.quietEnd);
  return a === b ? false : a < b ? n >= a && n < b : n >= a || n < b;
}

/**
 * The Todoist token. Kept in memory, and written to this device only when the owner asks for that.
 * Browser storage is not a keychain: anyone who can unlock and use the phone could read it.
 */
export class SecretBox {
  private memory = '';
  constructor(private key: string, private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage) {
    this.memory = storage.getItem(key) ?? '';
  }
  get(): string {
    return this.memory;
  }
  set(value: string, remember: boolean): void {
    this.memory = value.trim();
    if (remember && this.memory) this.storage.setItem(this.key, this.memory);
    else this.storage.removeItem(this.key);
  }
  clear(): void {
    this.set('', false);
  }
}
