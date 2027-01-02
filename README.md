# Nova

Nova is a small blue character who lives on a spare iPhone on your desk. Say "Hey Nova" and she answers: the time, the weather, timers, your Todoist tasks, what is in your email, or a chat.

Listening, thinking and her voice all happen on the phone. No AI service is used, nothing costs money, and your voice never leaves the phone.

![Nova's home screen](docs/home.png)

## Put Nova on your iPhone

You need an iPhone 11 or newer with about 1 GB free. Nova is tested in the Safari engines of iOS 17 and iOS 27, so **iOS 17.4 or later** should work. If something misbehaves on an older version, updating iOS is the first thing to try.

1. Publish the site (next section), which gives you an address starting with `https://`.
2. Open that address in **Safari** on the phone.
3. Tap Share, then **Add to Home Screen**. Keep "Open as Web App" on.
4. Open Nova from the Home Screen, not from Safari. The Home Screen app has its own storage.
5. Tap **Download** and stay on Wi-Fi. It happens once.
6. Allow the microphone, then choose your city.
7. In iPhone Settings, set Display & Brightness > Auto-Lock to **Never** (required before iOS 18.4, where Home Screen apps can't keep the screen on themselves), and turn off Low Power Mode. Keep the phone on its charger.
8. Nova has her own voice, made on the phone. To try another, open Settings > Listening and voice > Voice. Another voice is a 63 MB download. Tap **Hear it** once it has loaded.
9. In Nova's settings, tap **Run speed test**. It shows whether replies start within 3 seconds on your phone.

After a reply she keeps listening for a few seconds, so you can carry on without the wake phrase. Say thanks when you are done.

Tap Nova once each time you open the app. iPhones only turn on the microphone and sound after a tap.

Updates start by themselves, a few seconds after you open her or while she waits on the desk. The version is at the bottom of Settings.

Then go through the [iPhone checklist](docs/IPHONE_CHECKLIST.md).

## Publish the site

A microphone only works on a secure (`https://`) address, so the files have to be hosted somewhere. Both ways below are free. The site holds no personal data: your tokens and settings stay on the phone.

**GitHub Pages.** On GitHub's free plan the repository must be public.

1. Repository Settings > General > Change visibility > Public.
2. Settings > Pages > Source: **GitHub Actions**.
3. Actions > Test and publish > **Run workflow**. About five minutes later the address is `https://YOUR-NAME.github.io/nova-desk-companion/`.

**Cloudflare Pages.** The repository can stay private.

1. On a computer, run `npm ci`, `npm run models` and `npm run build`.
2. In the Cloudflare dashboard, create a Pages project by direct upload and drop in the `dist` folder. The model files are cut into 20 MB parts to fit its 25 MB limit.

## Connect Todoist

In Todoist, open Settings > Integrations > Developer and copy the API token. In Nova, open Settings > Todoist, paste it and tap Connect.

Nova can read, add, finish, move, rename and delete tasks:

- "Add a task to call the dentist tomorrow at 3"
- "Mark call the dentist as done", then "undo that" if it was a mistake
- "Move the dentist to Friday", "push laundry back a week" or "move all my tasks to tomorrow"
- "Rename buy milk to buy oat milk"
- "Delete the dentist task"

She always asks before deleting, and before moving several tasks at once. She only says something was saved after Todoist confirms it. If the connection drops halfway she tells you to check, and does not try again, so you never get duplicates.

"Remember on this phone" keeps the token in the app's storage, which is weaker than a password manager: anyone who can unlock the phone could use it. Turn it off and Nova forgets the token when the app closes.

## Connect Gmail

Once, about five minutes, on a computer. It is free and stays connected. Open `gmail.html` on your Nova site, for example `https://YOUR-NAME.github.io/nova-desk-companion/gmail.html`, and follow the steps there. They end with a square code to scan with the phone.

How it works: Google lets a browser app read mail for only an hour at a time. So the page helps you make a tiny script in your own Google account, which passes your mail to Nova.

- **Nova can only read.** The script asks Google for the `gmail.readonly` permission and nothing else, so Google itself refuses sending, deleting and changing. Emails she reads stay unread.
- **The script answers only to a long random key.** The key is made on your computer and kept on your phone. Treat the code like a password: whoever has it can read your mail. On the phone it is as safe as the Todoist token above.
- **To cut Nova off**, delete the script at [script.google.com](https://script.google.com), or remove it under [your Google account's connections](https://myaccount.google.com/connections).
- Email is never given to the thinking model. Nova searches and quotes, so she cannot make up an interview time, and text inside an email cannot give her instructions.
- Work and school accounts may not allow scripts like this.

## What works without internet

| | Offline |
|---|---|
| Wake phrase, speech, voice, chat | Yes |
| Time, timers, sums, conversions, jokes | Yes |
| Weather | The last forecast, marked with its age |
| Todoist, Gmail | No, and Nova says so |

## Limits worth knowing

- **Nova has to be open on screen.** iPhones do not let a web app listen, or ring a timer, in the background or with the screen locked. Timers keep correct time and tell you when you come back.
- **Chat is simple.** A model small enough for an iPhone 11 is good for a friendly line or two, and it gets facts wrong. Time, weather, timers, tasks and email never use it.
- **The microphone rests while Nova talks.** iPhones play everything in phone-call quality while it is open ([WebKit bug 311451](https://bugs.webkit.org/show_bug.cgi?id=311451)), so she closes it, answers, and opens it again. That takes up to a second, and the words "I'm listening" show when she is ready. Tap her to interrupt.
- **iOS may delete website storage** when space is very low. Nova then downloads her parts again.

## How it fits together

| Part | What it is |
|---|---|
| Wake phrase and speech | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) in WebAssembly, 82 MB of models (Apache-2.0) |
| Thinking | [LFM2.5 230M](https://huggingface.co/LiquidAI/LFM2.5-230M-GGUF) with [wllama](https://github.com/ngxson/wllama), about 150 MB. Backup: SmolLM2 135M, 98 MB (Apache-2.0) |
| Voice | [Piper](https://github.com/rhasspy/piper) voices with sherpa-onnx, 63 MB each. The standard one and the guy were learned from NICT's [Hi-Fi-CAPTAIN](https://ast-astrec.nict.go.jp/en/release/hi-fi-captain/) recordings (CC BY-NC-SA 4.0, so not for commercial use), and Sam from [Accenture's recordings](https://github.com/Sam-Accenture-Non-Binary-Voice/non-binary-voice-files) (Apache-2.0). They are played without effects. Pronunciations come from the k2-fsa word list, built on CMUdict (BSD). If it is missing, she borrows an on-device iPhone voice. Network voices are never used |
| Weather | [Open-Meteo](https://open-meteo.com), free, no account |

LFM2.5 is free for personal use under the LFM Open License, which has a revenue limit for companies.

Requests such as "start a 25 minute timer" are recognised by rules and answered at once. Only open conversation goes to the model. If an answer would take longer than about 2 seconds, Nova says something short first.

## Work on the code

```sh
npm ci
npm run models   # downloads the free models, needs huggingface.co and github.com
npm run dev      # http://localhost:5173
npm test         # commands, tasks, email, timers, and the real speech engine
npm run build && npm run e2e   # drives the built app in Chrome with a fake microphone
npm run lint
```

Tests use made-up accounts. `.env.example` lists the optional starting values: name, wake phrase, model and city. `src/core` holds commands and services, `src/voice` hearing and speech, `src/brain` the model, `src/ui` the screen.

Status and test results: [docs/STATUS.md](docs/STATUS.md). The speech engine's build steps: [tools/speech-wasm](tools/speech-wasm/README.md).
