import { speaker } from '../voice/speaker';

export async function chime(): Promise<void> {
  const c = await speaker();
  if (!c) return; // The caption and animation still show that the timer finished.
  [0, 0.18, 0.36, 0.9, 1.08, 1.26].forEach((t, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = [784, 988, 1319][i % 3]!;
    g.gain.setValueAtTime(0, c.currentTime + t);
    g.gain.linearRampToValueAtTime(0.35, c.currentTime + t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + t + 0.5);
    o.connect(g).connect(c.destination);
    o.start(c.currentTime + t);
    o.stop(c.currentTime + t + 0.55);
  });
}
