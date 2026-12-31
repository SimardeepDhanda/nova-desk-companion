# Status

Written 31 December 2026.

**Nova works from start to finish in desktop test browsers. She has not run on a real iPhone yet.** The iPhone 11 is the one test that matters most, and [the checklist](IPHONE_CHECKLIST.md) covers it. Everything below is what computers could prove.

## Reply times measured so far

Target: a reply starts within 3 seconds of the end of your sentence.

| Request | Measured on a computer |
|---|---|
| "Hey Nova, what time is it?" | 0.6 s |
| "Hey Nova, what's the weather like tomorrow?" (forecast already loaded) | 0.6 s |
| Typed built-in commands | under 0.01 s |
| Typed chat question, LFM2.5 on one processor core | 0.3 to 0.8 s to the first sentence |
| Safari's engine, estimate for a spoken command | 1.0 s |
| Safari's engine, estimate for a spoken chat question | 2.5 s |

The Safari figures come from Nova's own speed test on a shared server, and they vary: an earlier run gave 3.6 seconds for chat. Spoken times run from the end of speech to the caption. The iPhone's own voice adds a little. An iPhone 11 may be slower, so if an answer is not ready after 2.1 seconds, Nova says something short such as "Let me think" first. That keeps the first sound inside 3 seconds, but the full answer can come later.

## Tested

| What | How | Result |
|---|---|---|
| Commands, tasks, email answers, timers, settings, safety rules | 145 automated tests | All pass |
| Wake phrase | 48 synthetic voice clips, three runs | 48 of 48 heard each time |
| Similar phrases, such as "Hey Noah" | 10 clips, three runs | No false wakes |
| Understanding requests | 48 synthetic clips | 47 of 48 right |
| Setup, voice through a fake microphone, cards, settings, offline start | The built app in Chrome | All pass |
| Todoist | Made-up account | Lists, adds once, never claims an unconfirmed task was saved |
| Gmail | Made-up account | Sign-in, read-only requests, an interview time found and quoted, text inside an email ignored |
| Privacy | All network traffic recorded | Only the weather, Todoist and Google services were contacted |
| Safari's engine (WebKit 27.2 on Linux, iPhone 11 screen size) | The built app, no microphone | Hearing, chat, commands and offline files all work |
| Final check | The same tests on GitHub's servers with LFM2.5 | 145 of 145 automated tests, 26 of 26 in Chrome, 4 of 4 in Safari's engine |

## Not tested

- **Anything on a real iPhone**: speed, memory, heat, loudness, the wake phrase across a room, the Home Screen app, screen lock, interruptions.
- **Real voices.** Every speech test used computer-made voices in a quiet recording.
- **The iPhone's spoken voice.** Test browsers have none, so they only showed captions.
- **Real accounts.** No real Todoist or Gmail account was used. Google sign-in from a Home Screen app is the least certain part.
- **Live weather.** Tests used a made-up forecast in Open-Meteo's published format.
- **The graphics processor option** for the thinking model.

## Known limits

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
