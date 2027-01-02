import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Every place Nova may talk to. Anything else is blocked by the browser itself. */
const CONNECT = ["'self'", 'https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com', 'https://api.todoist.com', 'https://script.google.com', 'https://script.googleusercontent.com'];
const csp = (dev: boolean) => [
  "default-src 'none'",
  // 'wasm-unsafe-eval' lets WebAssembly run. The language model library starts its worker from a blob.
  `script-src 'self' 'wasm-unsafe-eval' blob:${dev ? " 'unsafe-inline'" : ''}`,
  "worker-src 'self' blob:",
  `style-src 'self'${dev ? " 'unsafe-inline'" : ''}`,
  "img-src 'self' data:",
  `connect-src ${[...CONNECT, 'blob:', 'data:', ...(dev ? ['ws:'] : [])].join(' ')}`,
  "manifest-src 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ');

function nova(): Plugin {
  let dev = false;
  let outDir = 'dist';
  return {
    name: 'nova',
    configResolved(c) { dev = c.command === 'serve'; outDir = c.build.outDir; },
    transformIndexHtml: (html) => html.replace('%CSP%', csp(dev)),
    closeBundle() {
      if (dev) return;
      const files: string[] = [];
      const walk = (d: string) => readdirSync(d).forEach((n) => { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(relative(outDir, p)); });
      walk(outDir);
      const keep = files.filter((f) => !f.startsWith('models/') && !['sw.js', 'index.html', 'gmail.html', '.nojekyll'].includes(f) && !f.endsWith('.map')).sort();
      const h = createHash('sha256');
      for (const f of ['index.html', 'gmail.html', ...keep]) h.update(f).update(readFileSync(join(outDir, f)));
      const sw = readFileSync(join(outDir, 'sw.js'), 'utf8').replace('__VERSION__', h.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(['./', 'gmail.html', ...keep]));
      writeFileSync(join(outDir, 'sw.js'), sw);
      writeFileSync(join(outDir, '.nojekyll'), '');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [nova()],
  define: { __BUILT__: JSON.stringify(new Date().toISOString()) },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, rollupOptions: { input: { main: 'index.html', gmail: 'gmail.html' } } },
});
