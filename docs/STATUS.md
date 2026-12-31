# Status

Written 31 December 2026.

**Nova works from start to finish in desktop test browsers. She has not run on a real iPhone yet.** The iPhone 11 is the one test that matters most, and [the checklist](IPHONE_CHECKLIST.md) covers it. Everything below is what computers could prove.

## Reply times measured so far

Target: a reply starts within 3 seconds of the end of your sentence.

| Request | Measured on a computer |
|---|---|
| "Hey Nova, what time is it?" | 0.6 s |
| "Hey Nova, what's the weather like tomorrow?" (forecast already loaded) | 0.6 s |
| "Hey Nova, how do airplanes fly?" (a real chat answer) | 1.1 to 1.4 s |
| Typed built-in commands | under 0.01 s |
| Safari's engine, estimate for a spoken command | 1.0 s |
| Safari's engine, estimate for a spoken chat question | 1.5 to 2.4 s over five runs |

Chat used to be estimated at 2.5 to 3.6 seconds in Safari's engine. Nova now starts thinking at your first short pause, and starts talking at the first natural break in her sentence.

The Safari figures come from Nova's own speed test on a shared server, so they vary between runs. Spoken times run from the end of speech to the caption, and the iPhone's own voice adds a little. An iPhone 11 may be slower. If an answer is not ready after 2.1 seconds, Nova says something short such as "Let me think" first.

## Tested

| What | How | Result |
|---|---|---|
| Commands, tasks, email answers, timers, settings, safety rules | 151 automated tests | All pass |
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
| iOS 17's Safari engine (WebKit 17.4 on Linux) | The built app, no microphone. This test build can't keep downloaded files, so they were read from the test server | Hearing, chat and commands work. Estimates over two runs: 0.8 to 1.0 s for a command, 1.5 to 2.1 s for chat. Starting up takes about 25 s |
| New look | All 15 poses from the approved artwork, driven by real events | Tasks, weather and a focus session show the right poses in order |
| Final check | The same tests on GitHub's servers | 151 of 151 automated tests, 40 of 40 in Chrome, 4 of 4 in each of the two Safari engines |
| Todoist | Made-up account | Lists, adds once, never claims an unconfirmed task was saved |
| Gmail | Made-up account | Sign-in, read-only requests, an interview time found and quoted, text inside an email ignored, an expired pass never reported as "no reply" |
| Privacy | All network traffic recorded, built files searched | Only the weather, Todoist and Google services were contacted. No secrets and no way to change email |
| Safari's engine (WebKit 27.2 on Linux, iPhone 11 screen size) | The built app, no microphone | Hearing, chat, commands and offline files all work |

## Not tested

- **Anything on a real iPhone**: speed, memory, heat, loudness, the wake phrase across a room, the Home Screen app, screen lock, interruptions.
- **Real voices.** Every speech test used computer-made voices, some with added noise.
- **The iPhone's spoken voice.** Test browsers have none, so they only showed captions.
- **Real accounts.** No real Todoist or Gmail account was used. Google sign-in from a Home Screen app is the least certain part.
- **Live weather.** Tests used a made-up forecast in Open-Meteo's published format.
- **A long day on the charger.** The sleep, timer and interruption tests lasted minutes, not hours.
- **The graphics processor option** for the thinking model.

## Known limits

- Before iOS 18.4, a Home Screen app can't keep the screen on ([WebKit bug 254545](https://bugs.webkit.org/show_bug.cgi?id=254545)). Set Auto-Lock to Never.
- iPhones do not let a web app listen or ring timers with the screen locked or the app closed.
- Gmail has to be reconnected about once an hour.
- The small thinking model gets some facts wrong. Fun facts and jokes come from a written list instead.
- In Safari's engine, starting up took about 15 seconds before both hearing and chat were ready. This happens only when the app opens.
- iPhones play sound more quietly while the microphone is on ([WebKit bug 236219](https://bugs.webkit.org/show_bug.cgi?id=236219)). There is a setting for it.
- iOS 27.0 can crackle while the microphone is on ([WebKit bug 326286](https://bugs.webkit.org/show_bug.cgi?id=326286)). One report says 27.2 fixed it.

## Next

1. Publish the site and install Nova on the iPhone 11.
2. Run the speed test and items 1 to 9 of the checklist, and share the copied report.
3. Connect Todoist, then Gmail.
4. Adjust the wake phrase and the model to what the phone shows.
5. Only then add more, such as Spotify or a smart bulb.
