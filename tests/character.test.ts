import { describe, expect, it } from 'vitest';
import { scene } from '../src/core/weather';

describe('the weather pose', () => {
  it('comes from the forecast, not from a fixed picture', () => {
    expect(scene(61, 12)).toBe('rain');
    expect(scene(95, 20)).toBe('rain');
    expect(scene(0, 22)).toBe('sun');
    expect(scene(3, 10)).toBe('cloud');
    expect(scene(73, -2)).toBe('snow');
    expect(scene(0, -15)).toBe('snow'); // Clear but freezing: she shivers.
  });
});
