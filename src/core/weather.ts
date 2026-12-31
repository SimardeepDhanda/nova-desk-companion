import { requestJson, type Fetcher } from './http';
import { capitalize } from './text';
import type { Card, Intent, Reply } from './types';

export interface WeatherData {
  fetchedAt: number;
  temp: number;
  feels: number;
  code: number;
  wind: number;
  days: { date: string; code: number; max: number; min: number; rainChance: number }[];
}
export interface Place { latitude: number; longitude: number; label: string; timeZone: string }

export const FRESH_MS = 15 * 60_000;
const KEY = 'nova.weather.v1';

export function describe(code: number): string {
  if (code === 0) return 'clear skies';
  if (code === 1) return 'mostly clear';
  if (code === 2) return 'partly cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'foggy';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 80 && code <= 82) return 'rain showers';
  if (code >= 95) return 'thunderstorms';
  return 'mixed weather';
}

/** "It'll be cloudy" or "Expect rain", whichever is a real sentence. */
function outlook(code: number): string {
  const d = describe(code);
  return /clear$|cloudy$|foggy$/.test(d) ? `It'll be ${d}` : `Expect ${d}`;
}

export function glyph(code: number): 'sun' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog' {
  if (code <= 1) return 'sun';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  if (code >= 51) return 'rain';
  return 'cloud';
}

/** What Nova holds or wears while she talks about the weather. */
export type Scene = 'rain' | 'sun' | 'snow' | 'cloud';

export function scene(code: number, feels: number): Scene {
  const g = glyph(code);
  if (g === 'rain' || g === 'storm') return 'rain';
  if (g === 'snow' || feels <= -5) return 'snow';
  return g === 'sun' ? 'sun' : 'cloud';
}

interface ForecastResponse {
  current: { temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number };
  daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] };
}

export class Weather {
  private cache: { key: string; data: WeatherData } | null = null;
  private inflight: { key: string; result: Promise<WeatherData> } | null = null;

  constructor(
    private fetcher: Fetcher = (u, i) => fetch(u, i),
    private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
    private now: () => number = Date.now,
  ) {
    try {
      const c = JSON.parse(storage.getItem(KEY) ?? 'null') as { key: string; data: WeatherData } | null;
      if (c && typeof c.key === 'string' && typeof c.data?.fetchedAt === 'number' && Array.isArray(c.data.days)) this.cache = c;
    } catch {
      this.cache = null;
    }
  }

  private key(lat: number, lon: number, units: string) {
    return `${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  }

  peek(lat: number, lon: number, units: string): WeatherData | null {
    return this.cache?.key === this.key(lat, lon, units) ? this.cache.data : null;
  }

  isFresh(d: WeatherData): boolean {
    return this.now() - d.fetchedAt < FRESH_MS;
  }

  async get(lat: number, lon: number, units: 'celsius' | 'fahrenheit'): Promise<WeatherData> {
    const key = this.key(lat, lon, units);
    const cached = this.peek(lat, lon, units);
    if (cached && this.isFresh(cached)) return cached;
    if (this.inflight?.key === key) return this.inflight.result;
    const q = new URLSearchParams({
      latitude: String(lat), longitude: String(lon), timezone: 'auto', forecast_days: '3',
      current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      ...(units === 'fahrenheit' ? { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph' } : {}),
    });
    const result = requestJson<ForecastResponse>(this.fetcher, `https://api.open-meteo.com/v1/forecast?${q}`, {}, 5000)
      .then((r) => {
        const data: WeatherData = {
          fetchedAt: this.now(),
          temp: Math.round(r.current.temperature_2m), feels: Math.round(r.current.apparent_temperature),
          code: r.current.weather_code, wind: Math.round(r.current.wind_speed_10m),
          days: r.daily.time.map((date, i) => ({
            date, code: r.daily.weather_code[i] ?? 3, max: Math.round(r.daily.temperature_2m_max[i] ?? 0),
            min: Math.round(r.daily.temperature_2m_min[i] ?? 0), rainChance: r.daily.precipitation_probability_max[i] ?? 0,
          })),
        };
        this.cache = { key, data };
        try {
          this.storage.setItem(KEY, JSON.stringify(this.cache));
        } catch {
          // Cached in memory only.
        }
        return data;
      })
      .finally(() => {
        if (this.inflight?.result === result) this.inflight = null;
      });
    this.inflight = { key, result };
    return result;
  }

  async findCity(name: string): Promise<Place[]> {
    const q = new URLSearchParams({ name, count: '6', language: 'en', format: 'json' });
    const r = await requestJson<{ results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number; timezone?: string }[] }>(
      this.fetcher, `https://geocoding-api.open-meteo.com/v1/search?${q}`, {}, 6000);
    return (r.results ?? []).map((p) => ({
      latitude: p.latitude, longitude: p.longitude, timeZone: p.timezone ?? '',
      label: [p.name, p.admin1, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', '),
    }));
  }
}

export function weatherReply(d: WeatherData, intent: Extract<Intent, { type: 'get_weather' }>, city: string, fresh: boolean, now: number, today: string): Reply {
  const short = city.split(',')[0] ?? city;
  const todayIdx = Math.max(0, d.days.findIndex((x) => x.date === today));
  const day = d.days[intent.when === 'tomorrow' ? todayIdx + 1 : todayIdx];
  const mins = Math.round((now - d.fetchedAt) / 60_000);
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const age = mins < 60 ? count(mins, 'minute') : mins < 1440 ? count(Math.round(mins / 60), 'hour') : count(Math.round(mins / 1440), 'day');
  const known = fresh || (day !== undefined && d.days.some((x) => x.date === today));
  if (!day || !known) return { say: "I can't get a new forecast right now, and my last one is too old to trust.", mood: 'error' };
  let say: string;
  if (intent.aspect === 'rain') {
    const w = intent.when === 'tomorrow' ? 'tomorrow' : 'today';
    const snow = glyph(day.code) === 'snow';
    say = day.rainChance >= 50 ? `Yes, probably. There's a ${day.rainChance} percent chance of ${snow ? 'snow' : 'rain'} ${w}.`
      : day.rainChance >= 25 ? `Maybe. It's a ${day.rainChance} percent chance ${w}.`
      : `You should be fine. There's only a ${day.rainChance} percent chance ${w}.`;
  } else if (intent.when === 'tomorrow') {
    say = `${outlook(day.code)} tomorrow, with a high of ${day.max} and a low of ${day.min}.`;
    if (day.rainChance >= 40) say += ` There's a ${day.rainChance} percent chance of rain or snow.`;
  } else if (intent.when === 'today') {
    say = `It's ${d.temp} now in ${short}. ${outlook(day.code)} today, with a high of ${day.max}.`;
  } else {
    say = `It's ${d.temp} degrees in ${short} with ${describe(d.code)}.`;
    if (Math.abs(d.feels - d.temp) >= 3) say += ` It feels like ${d.feels}.`;
  }
  if (intent.aspect === 'clothes') say += d.feels <= 5 ? ' Wear a warm coat.' : d.feels <= 14 ? ' A jacket is a good idea.' : ' You can skip the jacket.';
  if (!fresh) say = `I can't reach the forecast, so this is from ${age} ago. ${say}`;
  const card: Card = {
    kind: 'weather', title: city,
    scene: intent.when === 'now' ? scene(d.code, d.feels) : scene(day.code, intent.when === 'today' ? d.feels : day.max), source: `Open-Meteo, updated ${mins < 1 ? 'just now' : `${age} ago`}`,
    rows: d.days.slice(todayIdx, todayIdx + 3).map((x, i) => ({
      main: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${x.date}T12:00`).toLocaleDateString('en-US', { weekday: 'long' }),
      end: `${x.max}° / ${x.min}°`, icon: glyph(x.code),
      sub: capitalize(describe(x.code)) + (x.rainChance >= 10 ? `, ${x.rainChance}% chance of rain or snow` : ''),
    })),
  };
  return { say, card, mood: 'speaking' };
}
