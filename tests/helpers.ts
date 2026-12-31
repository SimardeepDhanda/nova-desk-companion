import type { Settings } from '../src/core/settings';
import { DEFAULTS } from '../src/core/settings';
import type { Card, Mood } from '../src/core/types';
import type { Stage } from '../src/core/assistant';

export class MemoryStore {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

export const settings = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULTS, latitude: 43.7, longitude: -79.4, cityLabel: 'Toronto, Ontario, Canada', ...o });

export class FakeStage implements Stage {
  said: string[] = [];
  fillers: string[] = [];
  cards: (Card | null)[] = [];
  moods: Mood[] = [];
  ended: { expectReply: boolean; mood: Mood }[] = [];
  events: string[] = [];
  say(t: string, o: { first: boolean; filler: boolean }) { (o.filler ? this.fillers : this.said).push(t); }
  card(c: Card | null) { this.cards.push(c); }
  mood(m: Mood) { this.moods.push(m); }
  end(o: { expectReply: boolean; mood: Mood }) { this.ended.push(o); }
  hush() { this.events.push('hush'); }
  sleep() { this.events.push('sleep'); }
  wake() { this.events.push('wake'); }
  mute() { this.events.push('mute'); }
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
