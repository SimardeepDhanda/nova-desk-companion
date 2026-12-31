import http from 'node:http'; import fs from 'node:fs'; import { chromium, webkit, devices } from 'playwright-core';
const N = 'node_modules/@wllama/'; const M = JSON.parse(fs.readFileSync('public/models/manifest.json')).groups.smol.files[0].parts.map((p) => 'public/models/' + p.path);
const F = { '/w.js': N + 'wllama/esm/index.js', '/main.wasm': N + 'wllama/esm/wasm/wllama.wasm', '/compat.wasm': N + 'wllama-compat/wasm/wllama.wasm' };
const srv = http.createServer((q, r) => { if (q.url === '/m.gguf') { r.writeHead(200); return r.end(Buffer.concat(M.map((f) => fs.readFileSync(f)))); } const f = F[q.url] ?? (q.url.startsWith('/') && fs.existsSync(N + 'wllama/esm' + q.url) && q.url !== '/' ? N + 'wllama/esm' + q.url : null); r.writeHead(200, { 'content-type': f ? (f.endsWith('wasm') ? 'application/wasm' : 'text/javascript') : 'text/html' }); r.end(f ? fs.readFileSync(f) : '<!doctype html><body>x'); }).listen(0);
const chrome = process.argv[2] === 'chrome';
const b = chrome ? await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }) : await webkit.launch();
for (const ios of [true, false]) {
  const p = await (await b.newContext(ios && !chrome ? devices['iPhone 11 landscape'] : {})).newPage(); p.on('console', (m) => console.log('   console:', m.text().slice(0, 400))); p.on('pageerror', (e) => console.log('   pageerror', e.message)); p.on('crash', () => console.log('   PAGE CRASH'));
  await p.goto(`http://localhost:${srv.address().port}/`);
  const r = await Promise.race([p.evaluate(async (chrome) => {
    const out = []; const log = (x) => { out.push(x); console.log('step ' + x); };
    if (chrome) { delete WebAssembly.Suspending; delete WebAssembly.promising; }
    const RW = Worker; globalThis.codes = [];
    const RB = Blob; globalThis.Blob = class extends RB { constructor(a, o) { super(a, o); if (o?.type === 'text/javascript') codes.push(this); } };
    globalThis.Worker = class extends RW { constructor(u, o) { super(u, o); log('worker created ' + JSON.stringify(o)); this.addEventListener('error', (e) => log(`worker error: ${e.constructor.name} msg=${e.message} at ${e.lineno}:${e.colno} ${e.error}`)); this.addEventListener('message', (e) => log('msg ' + JSON.stringify(e.data)?.slice(0, 160))); } };
    log(`jspi ${'Suspending' in WebAssembly} isolated ${crossOriginIsolated}`);
    const { Wllama } = await import('/w.js'); const w = new Wllama({ default: '/main.wasm' }, {}); w.setCompat({ wasm: '/compat.wasm' });
    try { const blob = await (await fetch('/m.gguf')).blob(); await w.loadModel([blob], { n_ctx: 512, n_threads: 1, n_gpu_layers: 0 }); log('loaded'); const c = await w.createCompletion({ prompt: 'The sky is', max_tokens: 8 }); log(c.choices[0].text); } catch (e) { log('failed ' + e.message); }
    if (!codes.length) return out;
    const text = await codes[0].text(); log('code size ' + text.length + ' of ' + codes.length);
    for (const type of ['module', 'classic']) log(type + ' alone: ' + await new Promise((ok) => { const x = new RW(URL.createObjectURL(new RB([text], { type: 'text/javascript' })), { type }); x.onerror = (e) => ok(`${e.constructor.name} ${e.message} ${e.lineno}:${e.colno}`); setTimeout(() => ok('no error in 3 s'), 3000); }));
    await import(URL.createObjectURL(new RB(['if(0){' + '}\n' + 'export const a=1;\nfunction q(){' + text + '}'], { type: 'text/javascript' }))).then(() => log('parses'), (e) => log('parse: ' + e + ' ' + e.line + ':' + e.column));
    return out;
  }, chrome), new Promise((ok) => setTimeout(() => ok('timeout 60'), 60000))]).catch((e) => 'evaluate: ' + e.message);
  console.log('RESULT ios', ios, JSON.stringify(r).slice(0, 1500));
}
await b.close(); srv.close();
