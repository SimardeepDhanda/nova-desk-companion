/** Downloads model files once, checks them, and keeps them in Cache Storage for offline use. */
export interface Part { path: string; size: number; sha256: string }
export interface ModelFile { name: string; size: number; parts: Part[] }
export interface Group { title: string; license: string; size: number; files: ModelFile[] }
export interface Manifest { format: 1; groups: Record<string, Group> }
export type GroupId = 'speech' | 'voice' | 'voice-sam' | 'voice-guy' | 'lfm' | 'smol';

const CACHE = 'nova-models-v1';

export class ModelStore {
  private manifest: Manifest | null = null;
  constructor(private base: string) {}

  private url(path: string): string {
    return new URL(`models/${path}`, this.base).toString();
  }

  async load(): Promise<Manifest | null> {
    if (this.manifest) return this.manifest;
    const url = this.url('manifest.json');
    const cache = await caches.open(CACHE);
    try {
      // A weak connection must not hold up the start when the files are already here.
      const old = await cache.match(url);
      const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(old ? 2500 : 20_000) });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error(String(res.status));
      const m = (await res.clone().json()) as Manifest;
      await cache.put(url, res);
      this.manifest = m;
      if (old) await this.prune(m);
    } catch {
      const c = await cache.match(url);
      this.manifest = c ? ((await c.json()) as Manifest) : null;
    }
    return this.manifest;
  }

  private async prune(m: Manifest): Promise<void> {
    const keep = new Set([this.url('manifest.json'), ...Object.values(m.groups).flatMap((g) => g.files.flatMap((f) => f.parts.map((p) => this.url(p.path))))]);
    const cache = await caches.open(CACHE);
    for (const r of await cache.keys()) if (!keep.has(r.url)) await cache.delete(r);
  }

  async group(id: GroupId): Promise<Group | null> {
    return (await this.load())?.groups[id] ?? null;
  }

  async installed(id: GroupId): Promise<boolean> {
    const g = await this.group(id);
    if (!g) return false;
    const have = new Set((await (await caches.open(CACHE)).keys()).map((r) => r.url));
    return g.files.every((f) => f.parts.every((p) => have.has(this.url(p.path))));
  }

  /** Picks up where it left off: finished parts are kept if the download is interrupted. */
  async install(id: GroupId, onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<void> {
    const g = await this.group(id);
    if (!g) throw new Error('The model files are not on this server');
    const cache = await caches.open(CACHE);
    let done = 0;
    for (const f of g.files) {
      for (const p of f.parts) {
        const url = this.url(p.path);
        if (!(await cache.match(url))) {
          const base = done;
          const data = await this.fetchPart(url, p, (n) => onProgress(base + n, g.size), signal);
          await cache.put(url, new Response(data, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(p.size) } }));
        }
        done += p.size;
        onProgress(done, g.size);
      }
    }
  }

  private async fetchPart(url: string, p: Part, onBytes: (n: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { ...(signal ? { signal } : {}), cache: 'no-store' });
        if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
        const out = new Uint8Array(p.size);
        let at = 0;
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (at + value.length > p.size) throw new Error('Unexpected file size');
          out.set(value, at);
          at += value.length;
          onBytes(at);
        }
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', out))].map((b) => b.toString(16).padStart(2, '0')).join('');
        if (at !== p.size || hash !== p.sha256) throw new Error('A downloaded file was damaged');
        return out.buffer;
      } catch (e) {
        if (signal?.aborted || attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
      }
    }
  }

  async blob(id: GroupId, name: string): Promise<Blob> {
    const f = (await this.group(id))?.files.find((x) => x.name === name);
    if (!f) throw new Error(`${name} is not in the manifest`);
    const cache = await caches.open(CACHE);
    const parts: Blob[] = [];
    for (const p of f.parts) {
      const r = await cache.match(this.url(p.path));
      if (!r) throw new Error('A model file is missing. Download it again in Settings.');
      const part = await r.blob();
      if (part.size !== p.size) throw new Error('A model file is incomplete. Download it again in Settings.');
      parts.push(part);
    }
    return new Blob(parts);
  }

  async remove(id: GroupId): Promise<void> {
    const g = await this.group(id);
    const cache = await caches.open(CACHE);
    for (const f of g?.files ?? []) for (const p of f.parts) await cache.delete(this.url(p.path));
  }
}
