/**
 * An iPhone closes a web app that uses too much memory, without telling it why. A note is written
 * before each heavy step and removed after it. If the note is still there at the next start, that
 * step probably closed the app, so Nova starts lighter instead of crashing again and again.
 */
const KEY = 'nova.loading';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class CrashGuard {
  readonly crashedDuring: string | null;
  constructor(private store: Store = localStorage) {
    this.crashedDuring = store.getItem(KEY);
    store.removeItem(KEY);
  }
  begin(step: string): void {
    this.store.setItem(KEY, step);
  }
  end(): void {
    this.store.removeItem(KEY);
  }
}
