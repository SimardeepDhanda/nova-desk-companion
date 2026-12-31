import { expect, it } from 'vitest';
import { CrashGuard } from '../src/brain/guard';
import { MemoryStore } from './helpers';

it('blames a step only after it was cut short twice in a row', () => {
  const s = new MemoryStore();
  new CrashGuard(s).begin('brain:lfm:cpu');
  const second = new CrashGuard(s);
  expect(second.crashedDuring).toBeNull();
  second.begin('brain:lfm:cpu');
  const third = new CrashGuard(s);
  expect(third.crashedDuring).toBe('brain:lfm:cpu');
  third.begin('brain:smol:cpu');
  third.end();
  expect(new CrashGuard(s).crashedDuring).toBeNull();
});
it('forgets a step that finished', () => {
  const s = new MemoryStore();
  const g = new CrashGuard(s);
  g.begin('speech');
  g.end();
  expect(new CrashGuard(s).crashedDuring).toBeNull();
});
