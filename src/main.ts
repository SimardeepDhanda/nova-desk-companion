import { App } from './ui/app';
import { Panels } from './ui/settings';

const app = new App();
const panels = new Panels(app);

async function start(): Promise<void> {
  if (!app.settings.get().setupDone) await panels.setup();
  else {
    app.refreshStatus();
    await app.startEverything();
  }
}
void start();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  void sw.register('./sw.js').then((reg) => {
    // Nova can stay open for weeks on a desk, so she looks for updates herself.
    const look = () => { if (navigator.onLine && !document.hidden) void reg?.update().catch(() => {}); };
    setInterval(look, 30 * 60_000);
    document.addEventListener('visibilitychange', look);
  });
  let first = !sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (first) return void (first = false);
    // The new version starts at the next quiet moment, and never in the middle of a conversation.
    let calm = 0;
    const wait = setInterval(() => {
      calm = app.quiet() ? calm + 1 : 0;
      if (document.hidden || calm >= 3) { clearInterval(wait); location.reload(); }
    }, 1000);
  });
  // Tells the new version that this page knows how to do that.
  sw.addEventListener('message', (e) => { if (e.data === 'updated') e.ports[0]?.postMessage('ok'); });
  sw.startMessages();
}

if (import.meta.env.DEV || new URLSearchParams(location.search).has('test')) Object.assign(globalThis, { nova: app });
