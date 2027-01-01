import './ui/style.css';
import qrcode from 'qrcode-generator';
import { Gmail } from './core/gmail';
import { deployment, makeCode, MANIFEST, newKey, readLink, script } from './core/mailLink';
import { $, h } from './ui/dom';

/** The page where the owner sets up read-only Gmail on a computer, then carries the code over to the phone. */
const arrived = decodeURIComponent(location.hash.slice(1));
if (arrived) history.replaceState(null, '', location.pathname); // Out of the address bar and the history.

function copyButton(label: string, text: () => string): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'primary' }, label);
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text());
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = label; }, 2500);
    } catch {
      b.textContent = 'Copying was blocked';
    }
  };
  return b;
}

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

function square(text: string): Node {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`);
  svg.setAttribute('class', 'qr');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Square code to scan with the iPhone');
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

function onPhone(code: string): void {
  $('guide').replaceChildren(h('h1', {}, 'Almost there'), h('p', {}, 'Tap the button. Then open Nova from your Home Screen, go to Settings, Gmail, and tap Connect Gmail.'),
    h('div', { class: 'actions' }, copyButton('Copy the code', () => code)));
}

function onComputer(): void {
  // Kept for this tab only, so that a reload does not leave the script with a key nobody has.
  const key = sessionStorage.getItem('nova.mail.key') ?? newKey();
  sessionStorage.setItem('nova.mail.key', key);
  const address = h('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/.../exec', 'aria-label': 'Web app address', spellcheck: false });
  const note = h('p', { role: 'status' });
  const result = h('div', {});
  const test = h('button', { type: 'button', class: 'primary' }, 'Test it');
  test.onclick = async () => {
    const id = deployment(address.value);
    result.replaceChildren();
    if (!id) return void (note.textContent = 'That address does not look right. It starts with https://script.google.com and ends in /exec.');
    test.disabled = true;
    note.textContent = 'Asking your script. This can take a few seconds.';
    const code = makeCode(id, key);
    try {
      await new Gmail(() => readLink(code)).check();
      note.textContent = 'It works.';
      result.replaceChildren(h('h2', {}, '5. Carry it to the phone'),
        h('p', {}, 'Point the iPhone\'s Camera at this square, open the page it offers, and tap Copy the code. Then in Nova: Settings, Gmail, Connect Gmail.'),
        square(`${new URL('gmail.html', location.href)}#${encodeURIComponent(code)}`),
        h('p', {}, 'Treat this square like a password: whoever scans it can read your mail. Close this page when you are done.'),
        h('div', { class: 'actions' }, copyButton('Copy the code instead', () => code)));
    } catch (e) {
      note.textContent = (e as { kind?: string }).kind === 'auth' ? 'The script answered, but with another key. Copy the code from step 1 again, save, and make a new deployment.'
        : 'No answer. Check that "Who has access" is Anyone, that you allowed Gmail in step 3, and that you pasted both files.';
    }
    test.disabled = false;
  };
  const steps = (...s: (Node | string | (Node | string)[])[]) => h('ol', {}, s.map((x) => h('li', {}, ...(Array.isArray(x) ? x : [x]))));
  $('guide').replaceChildren(
    h('h1', {}, 'Connect Gmail to Nova'),
    h('p', { class: 'lead' }, 'Once, about five minutes, free. Do this on a computer, signed in to the Google account Nova should read.'),
    h('p', {}, 'You will make a tiny script in your own Google account. It can only read mail, and only Nova knows its key. Nova never gets your password, and nothing goes through anyone else\'s server.'),
    h('h2', {}, '1. Make the script'),
    steps(['Open ', link('https://script.google.com/create', 'a new Google script'), '.'], ['Click ', h('b', {}, 'Untitled project'), ' at the top and name it Nova.'], 'Delete everything in the editor, then copy this and paste it there.'),
    h('div', { class: 'actions' }, copyButton('Copy the script', () => script(key))),
    h('h2', {}, '2. Make it read-only'),
    steps(['Click the gear, ', h('b', {}, 'Project Settings'), ', and tick ', h('b', {}, 'Show "appsscript.json" manifest file in editor'), '.'], ['Go back to the editor, the ', h('b', {}, '< >'), ' icon, and open ', h('b', {}, 'appsscript.json'), '.'], 'Replace everything in it with this, then save with Ctrl+S or Cmd+S.'),
    h('div', { class: 'actions' }, copyButton('Copy the settings', () => MANIFEST)),
    h('h2', {}, '3. Turn it on'),
    steps(['Click ', h('b', {}, 'Deploy'), ', ', h('b', {}, 'New deployment'), '. If it asks for a type, pick ', h('b', {}, 'Web app'), '.'],
      ['"Execute as" should say ', h('b', {}, 'Me'), ' and "Who has access" ', h('b', {}, 'Anyone'), '. Anyone can knock, but the script only answers Nova\'s key. Click ', h('b', {}, 'Deploy'), '.'],
      ['Click ', h('b', {}, 'Authorize access'), ' and pick your account. Google says it has not checked this app, because you just made it. Click ', h('b', {}, 'Advanced'), ', then ', h('b', {}, 'Go to Nova'), '.'],
      'Google should list only one thing: view your email messages and settings. Allow it. If it lists sending or deleting, stop and redo step 2.'),
    h('h2', {}, '4. Test it'), h('p', {}, 'Copy the Web app address that Google shows, the one ending in /exec, and paste it here.'),
    address, h('div', { class: 'actions' }, test), note, result,
  );
}

if (readLink(arrived)) onPhone(arrived);
else onComputer();
