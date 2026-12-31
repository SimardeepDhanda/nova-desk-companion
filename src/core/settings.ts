export interface Settings {
  name: string;
  wakePhrase: string;
  wakeEnabled: boolean;
  wakeSensitivity: 'low' | 'normal' | 'high';
  /** Names Nova should listen out for, one per line: companies, people, places. */
  vocabulary: string;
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
  googleClientId: string;
  reduceMotion: boolean;
  setupDone: boolean;
}

export const DEFAULTS: Settings = {
  name: 'Nova',
  wakePhrase: 'Hey Nova',
  wakeEnabled: true,
  wakeSensitivity: 'normal',
  vocabulary: '',
  voiceURI: '',
  voiceRate: 1.05,
  speak: true,
  personality: 'cheerful',
  cityLabel: '',
  latitude: null,
  longitude: null,
  timeZone: '',
  units: 'celsius',
  sleepAfterMinutes: 5,
  quietStart: '23:00',
  quietEnd: '07:00',
  quietEnabled: false,
  confirmVoiceTasks: true,
  keepListening: false,
  micOffWhileTalking: false,
  brain: 'auto',
  accelerator: 'cpu',
  demo: false,
  googleClientId: (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '',
  reduceMotion: false,
  setupDone: false,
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
      const out: Record<string, unknown> = {};
      for (const [k, d] of Object.entries(DEFAULTS)) {
        const v = raw[k];
        if (v === undefined) continue;
        if (typeof v === typeof d || (d === null && (typeof v === 'number' || v === null))) out[k] = v;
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

export function inQuietHours(s: Pick<Settings, 'quietEnabled' | 'quietStart' | 'quietEnd'>, now: Date): boolean {
  if (!s.quietEnabled) return false;
  const mins = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const n = now.getHours() * 60 + now.getMinutes();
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
