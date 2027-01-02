# Status

Written 1 January 2027.

**Nova works from start to finish in desktop test browsers. She has had one short test on a real iPhone 11.** The rest of [the checklist](IPHONE_CHECKLIST.md) is still to do. Unless it says iPhone, everything below is what computers could prove.

## First test on an iPhone 11 (iOS 27.3.1)

| What | Result |
|---|---|
| Hearing | Ready in 2.5 s, and 0.29 s to understand a sentence |
| Thinking model | LFM2.5 ready in 2.1 s, 43 word pieces a second |
| Estimated reply | 0.8 s for a command, 1.2 s for chat, with the iPhone's voice |
| Animation | 60 frames a second |
| Second test, 1 January | The voice sounded full of static, tasks could not be moved, and follow-ups did not work. Changed: new voices, the microphone rests while she talks, updates that start by themselves, and many more ways to ask for a move. Not seen on the phone yet |
| Her own voice | Missing. She got it after the app was installed, and updates did not fetch it. Now they do, but this has not been seen on the phone yet |

## Reply times measured so far

Target: a reply starts within 3 seconds of the end of your sentence.

| Request | To the first sound of her own voice |
|---|---|
| "Hey Nova, what time is it?" | 1.2 to 1.4 s |
| "Hey Nova, what's the weather like tomorrow?" (forecast already loaded) | 1.2 s |
| "Hey Nova, how do airplanes fly?" (a real chat answer) | 1.6 to 1.8 s |
| Safari's engine, a typed chat question | 1.2 to 2.4 s over five runs |
| Safari's engine, estimate for a spoken command | 2.0 to 2.1 s |
| Safari's engine, estimate for a spoken chat question | 2.8 to 2.9 s |

Nova starts thinking at your first short pause, and starts talking at the first natural break in her sentence. On a phone that makes speech slowly, that first piece is shorter. If the words are not ready after 2.35 seconds, she says something short first, such as "Hmm, let's see."

These figures come from shared servers, so they vary between runs. An iPhone 11 may be slower or faster. For about half a minute after opening she prepares her standby lines, and replies can take a little longer.

## Tested

| What | How | Result |
|---|---|---|
| Commands, tasks, email answers, timers, settings, safety rules | 227 automated tests | All pass |
| Wake phrase | 48 synthetic voice clips played through a browser microphone | 47 of 48 heard, and 48 of 48 with added background noise |
| Similar phrases, such as "Hey Noah" | 10 clips, with and without noise | No false wakes |
| Understanding requests | 48 synthetic clips | 47 of 48 right |
| Setup, voice, cards, settings, offline start | The built app in Chrome | All pass |
| Sleeping | Left alone until she slept, then called by name | Wakes and answers |
| Microphone interruptions | Muted by "another app", paused, and turned off | Says so, and comes back by itself or after one tap |
| Timers | App closed while one timer ended and another ran | The first is announced on return, the second is still right |
| Weather with no internet | A two hour old forecast | Says it is two hours old, then updates when the internet is back |
| Waiting on the desk | Microphone on, nobody talking | No network traffic, about 8% of one processor core |
| Animation | Counted frames | About 60 a second in Chrome while thinking, 28 to 56 in the newest Safari engine on a test server with no graphics card |
| iOS 17's Safari engine (WebKit 17.4 on Linux) | The built app, no microphone. This test build can't keep downloaded files, so they were read from the test server | Hearing, chat and commands work. With her own voice, the estimate is 2.6 s for a command and 3.8 s for chat, with a "hmm" from 2.35 s to cover the wait. The newest engine is quicker |
| New look | All 15 poses from the approved artwork, driven by real events | Tasks, weather and a focus session show the right poses in order |
| Final check | The same tests on GitHub's servers, in Chrome and in Safari's engine | A version is published only if these pass. Results are under [Actions](https://github.com/SimardeepDhanda/nova-desk-companion/actions) |
| Todoist | Made-up account | Lists, adds, finishes, moves one or several, and deletes, asks before deleting, never claims an unconfirmed task was saved |
| Gmail | Made-up account | The setup page, the script run against a stand-in for Google, still connected after a restart, an interview time found and quoted, text inside an email ignored, a refused code never reported as "no reply" |
| Follow-ups | One wake phrase, then a second request five seconds later | Answered without the wake phrase |
| Cards | Left alone after a reply | Close by themselves |
| An update from a version without her voice | Voice removed, old settings restored, app reopened | She downloads her voice by herself |
| Her voices | 39 of her lines in each of three voices, written down by a separate speech recogniser | Nearly every word right. "Hmm", "woohoo" and "cats purr" were misheard |
| Clean sound | Microsoft's DNSMOS measure of speech quality, 1 to 5 | 3.45, up from 3.19 for the voice before |
| Updates | A new version published while Nova was open, and the jump from the version before | Starts by itself at a quiet moment |
| Privacy | All network traffic recorded, built files searched | Only the weather, Todoist and Google services were contacted. No secrets and no way to change email |
| Safari's engine (WebKit 27.2 on Linux, iPhone 11 screen size) | The built app, no microphone | Hearing, chat, commands and offline files all work |

## Not tested

- **Most things on a real iPhone**: memory, heat, loudness, the wake phrase across a room, the Home Screen app, screen lock, interruptions.
- **Real voices.** Every speech test used computer-made voices, some with added noise.
- **Her voice through the iPhone's speaker**: loudness, crackle, and whether the phone keeps up. The iPhone's own voices, used as a backup, are also untested.
- **Memory on the phone.** Hearing uses 200 MB and her voice about 120 MB, besides the thinking model. If Nova is closed by the phone twice while loading or talking, she switches to the iPhone's voice by herself.
- **Real accounts.** No real Gmail account was used, and no real task was changed. The Gmail script has not run at Google yet.
- **Live weather.** Tests used a made-up forecast in Open-Meteo's published format.
- **A long day on the charger.** The sleep, timer and interruption tests lasted minutes, not hours.
- **The graphics processor option** for the thinking model.

## Known limits

- Before iOS 18.4, a Home Screen app can't keep the screen on ([WebKit bug 254545](https://bugs.webkit.org/show_bug.cgi?id=254545)). Set Auto-Lock to Never.
- iPhones do not let a web app listen or ring timers with the screen locked or the app closed.
- The small thinking model gets some facts wrong. Fun facts and jokes come from a written list instead.
- In Safari's engine, starting up took about 15 seconds before both hearing and chat were ready. This happens only when the app opens.
- iPhones play sound more quietly while the microphone is on ([WebKit bug 236219](https://bugs.webkit.org/show_bug.cgi?id=236219)). There is a setting for it.
- iOS 27.0 can crackle while the microphone is on ([WebKit bug 326286](https://bugs.webkit.org/show_bug.cgi?id=326286)). One report says 27.2 fixed it.

## Next

1. Update Nova on the iPhone 11, and check that she speaks in her own voice.
2. Run the speed test again and items 1 to 9 of the checklist, and share the copied report.
3. Connect Gmail.
4. Adjust the wake phrase and the model to what the phone shows.
5. Only then add more, such as Spotify or a smart bulb.
