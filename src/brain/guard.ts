/**
 * An iPhone closes a web app that uses too much memory, without telling it why. A note is written
 * before each heavy step and removed after it. If the same note is still there at two starts in a
 * row, that step probably closed the app, so Nova starts lighter instead of crashing again and again.
 * The same goes for the first minutes of normal use, which is the step called "running".
 * Once is not enough, because closing the app by hand while it loads looks exactly the same.
 */
const KEY = 'nova.loading';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class CrashGuard {
  readonly crashedDuring: string | null;
  private before: { step: string; times: number } | null;
  constructor(private store: Store = localStorage) {
    const m = /^(\d+) (.+)$/.exec(store.getItem(KEY) ?? '');
    this.before = m ? { step: m[2]!, times: Number(m[1]) } : null;
    this.crashedDuring = this.before && this.before.times >= 2 ? this.before.step : null;
    store.removeItem(KEY);
  }
  begin(step: string): void {
    const times = this.before?.step === step ? this.before.times + 1 : 1;
    this.store.setItem(KEY, `${this.crashedDuring ? 1 : times} ${step}`);
  }
  end(): void {
    this.store.removeItem(KEY);
  }
}
