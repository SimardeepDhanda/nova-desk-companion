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
  void navigator.serviceWorker.register('./sw.js').then((reg) => {
    const offer = () => {
      const w = reg?.waiting;
      if (!w || !navigator.serviceWorker.controller) return;
      // An update waits for a quiet moment instead of interrupting a conversation.
      const apply = () => {
        if (document.hidden && !app.timers.next()) w.postMessage('update');
      };
      document.addEventListener('visibilitychange', apply);
    };
    offer();
    reg?.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
  });
  let first = !navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (first) first = false;
    else if (document.hidden) location.reload();
  });
}

if (import.meta.env.DEV || new URLSearchParams(location.search).has('test')) Object.assign(globalThis, { nova: app });
