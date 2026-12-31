import './ui/style.css';
import { hasPendingState, makePass } from './core/googleAuth';

const fragment = location.hash;
// Take the pass out of the address bar and history straight away.
history.replaceState(null, '', location.pathname);
const text = document.getElementById('auth-text')!;
const button = document.getElementById('auth-copy') as HTMLButtonElement;
const title = document.querySelector('h1')!;
const params = new URLSearchParams(fragment.slice(1));

if (!fragment || params.get('error')) {
  title.textContent = 'Sign-in was cancelled';
  text.textContent = 'Nothing was connected. Go back to Nova to try again.';
} else if (hasPendingState(fragment, localStorage)) {
  // Same storage as the app, so finish without any copying. Session storage ends with this window.
  sessionStorage.setItem('nova.google.fragment', makePass(fragment));
  location.replace(new URL('./', location.href).toString());
} else {
  title.textContent = 'Almost there';
  text.textContent = 'Tap the button, go back to Nova, open Settings, then tap Paste sign-in pass. The pass works for one hour, and only in the app that asked for it.';
  button.hidden = false;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(makePass(fragment));
      button.textContent = 'Copied. Go back to Nova.';
    } catch {
      text.textContent = 'Copying was blocked. Close this page and try signing in again.';
    }
  };
}
