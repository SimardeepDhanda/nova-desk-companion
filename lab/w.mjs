import http from 'node:http'; import { chromium, webkit, devices } from 'playwright-core';
const full = { 'default-src': "'none'", 'script-src': "'self' 'wasm-unsafe-eval' blob:", 'worker-src': "'self' blob:", 'style-src': "'self'", 'connect-src': "'self' blob: data:", 'base-uri': "'none'", 'form-action': "'none'" };
const S = (o) => Object.entries(o).map((x) => x.join(' ')).join('; ');
const drop = (k) => { const c = { ...full }; delete c[k]; return S(c); };
const V = { none: '', full: S(full), child: S({ ...full, 'child-src': "'self' blob:" }), noworker: drop('worker-src'), nodefault: drop('default-src'), noscript: drop('script-src'), nobase: drop('base-uri'), noconnect: drop('connect-src'), strictself: S({ ...full, 'script-src': "'self' 'wasm-unsafe-eval' blob: 'unsafe-inline'" }), defself: S({ ...full, 'default-src': "'self' blob:" }) };
const srv = http.createServer((q, r) => { const v = q.url.slice(1); r.writeHead(200, { 'content-type': 'text/html' }); r.end(`<!doctype html>${V[v] ? `<meta http-equiv="Content-Security-Policy" content="${V[v]}">` : ''}<meta name="referrer" content="no-referrer"><body>x`); }).listen(0);
const b = process.argv[2] === 'chrome' ? await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }) : await webkit.launch();
const p = await (await b.newContext(process.argv[2] === 'chrome' ? {} : devices['iPhone 11 landscape'])).newPage(); p.on('console', (m) => console.log('   console:', m.text().slice(0, 300)));
for (const v of Object.keys(V)) { await p.goto(`http://localhost:${srv.address().port}/${v}`);
  const r = await p.evaluate(async () => { const out = []; addEventListener('securitypolicyviolation', (e) => out.push(`violation ${e.violatedDirective} ${e.blockedURI}`));
    for (const type of ['module', 'classic']) for (const code of ['postMessage("ok")', 'WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0])).then(()=>postMessage("wasm ok"),e=>postMessage("wasm "+e))', 'import(URL.createObjectURL(new Blob(["export default 1"],{type:"text/javascript"}))).then(()=>postMessage("import ok"),e=>postMessage("import "+e))']) out.push(type + ': ' + await new Promise((ok) => { try { const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type }); w.onmessage = (e) => ok(e.data); w.onerror = (e) => ok('error ' + e.message); setTimeout(() => ok('timeout'), 3000); } catch (e) { ok('throw ' + e); } }));
    return out; }).catch((e) => e.message);
  console.log('RESULT', v, JSON.stringify(r)); }
await b.close(); srv.close();
