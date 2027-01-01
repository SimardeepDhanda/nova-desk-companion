/** The sound output. Phones only let it start from a tap, and pause it for calls. */
let own: AudioContext | null = null;
/** While the microphone is open, its audio connection is the one the phone is sure to keep running. */
let mic: () => AudioContext | null = () => null;

export function useMicOutput(get: () => AudioContext | null): void {
  mic = get;
}

export function unlockSpeaker(): void {
  try {
    own ??= new AudioContext();
    void own.resume().catch(() => {});
  } catch {
    // No sound output. Captions still work.
  }
}

/** A running output, or null when the phone will not allow sound right now. */
export async function speaker(): Promise<AudioContext | null> {
  const m = mic();
  if (m?.state === 'running') return m;
  if (!own || own.state === 'closed') {
    own = null;
    unlockSpeaker();
  }
  const c = own as AudioContext | null;
  if (!c) return null;
  // An iPhone can need a moment to hand the sound back, for example after the microphone.
  for (let i = 0; i < 3 && (c.state as string) !== 'running'; i++) await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
  return (c.state as string) === 'running' ? c : null;
}
