import type { FactTopic, Intent, MailKind, Routed, SmallTalkKey, TaskAction, TaskRange } from './types';
import { clean, stripWake, wordsToNumbers } from './text';

const done = (intent: Intent): Routed => ({ intent, complete: true });
const open = (intent: Intent): Routed => ({ intent, complete: false });

const UNIT_SECONDS: Record<string, number> = {
  second: 1, seconds: 1, sec: 1, secs: 1, minute: 60, minutes: 60, min: 60, mins: 60, minuteses: 60,
  hour: 3600, hours: 3600, hr: 3600, hrs: 3600,
};

/** Adds up "1 hour and 30 minutes", "90 seconds", "half an hour", "1.5 hours". */
export function parseDuration(text: string): number | null {
  let t = text
    .replace(/\bhalf an? hour\b/g, '30 minutes')
    .replace(/\b(?:a )?quarter (?:of an )?hour\b/g, '15 minutes')
    .replace(/\bhalf a minute\b/g, '30 seconds')
    .replace(/\b(\d+) and a half (hours?|minutes?)\b/g, (_, n: string, u: string) => `${Number(n) + 0.5} ${u}`)
    .replace(/\b(?:an?) (hour|minute|second)\b(?! timer)/g, '1 $1')
    .replace(/\b(?:an?) (hour|minute) timer\b/g, '1 $1 timer')
    .replace(/\b(hour|minute) and a half\b/g, (_, u: string) => (u === 'hour' ? 'hour 30 minutes' : 'minute 30 seconds'));
  let total = 0;
  let found = false;
  t = t.replace(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|minuteses|hours?|hrs?)\b/g, (_, n: string, u: string) => {
    total += Number(n) * UNIT_SECONDS[u]!;
    found = true;
    return '';
  });
  void t;
  return found && total > 0 ? Math.round(total) : null;
}

/** Evaluates + - * / with precedence. Returns null for anything else. */
export function evaluate(expr: string): number | null {
  const tokens = expr.match(/\d+(?:\.\d+)?|[-+*/()]/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) return null;
  let i = 0;
  const factor = (): number => {
    const t = tokens[i++];
    if (t === '(') {
      const v = sum();
      if (tokens[i++] !== ')') throw new Error('unbalanced');
      return v;
    }
    if (t === '-') return -factor();
    if (t === undefined || !/^\d/.test(t)) throw new Error('syntax');
    return Number(t);
  };
  const product = (): number => {
    let v = factor();
    while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  try {
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

function parseCalc(t: string): Intent | null {
  let e = t
    .replace(/^(?:what'?s|what is|how much is|calculate|work out|compute|and)\s+/, '')
    .replace(/\bequals?\b.*$/, '');
  const pct = /^(\d+(?:\.\d+)?) ?(?:%|percent|per cent) of (\d+(?:\.\d+)?)$/.exec(e.trim());
  if (pct) {
    const value = (Number(pct[1]) / 100) * Number(pct[2]);
    return { type: 'calc', expression: `${pct[1]}% of ${pct[2]}`, value: tidy(value) };
  }
  e = e
    .replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-')
    .replace(/\b(?:times|multiplied by|x)\b/g, '*').replace(/\b(?:divided by|over)\b/g, '/')
    .trim();
  if (!/^[\d.+\-*/()\s]+$/.test(e) || !/\d\s*[-+*/]\s*[(-]?\s*\d/.test(e)) return null;
  const value = evaluate(e);
  if (value === null) return null;
  return { type: 'calc', expression: e.replace(/\s+/g, ' '), value: tidy(value) };
}

const tidy = (n: number) => Math.round(n * 1000) / 1000;

const CONVERSIONS: [RegExp, string, RegExp, string, (n: number) => number][] = [
  [/fahrenheit|f/, 'Fahrenheit', /celsius|c/, 'Celsius', (n) => ((n - 32) * 5) / 9],
  [/celsius|c/, 'Celsius', /fahrenheit|f/, 'Fahrenheit', (n) => (n * 9) / 5 + 32],
  [/miles?/, 'miles', /kilometers?|kilometres?|km/, 'kilometres', (n) => n * 1.609344],
  [/kilometers?|kilometres?|km/, 'kilometres', /miles?/, 'miles', (n) => n / 1.609344],
  [/pounds?|lbs?/, 'pounds', /kilograms?|kilos?|kg/, 'kilograms', (n) => n * 0.45359237],
  [/kilograms?|kilos?|kg/, 'kilograms', /pounds?|lbs?/, 'pounds', (n) => n / 0.45359237],
  [/inches|inch/, 'inches', /centimeters?|centimetres?|cm/, 'centimetres', (n) => n * 2.54],
  [/centimeters?|centimetres?|cm/, 'centimetres', /inches|inch/, 'inches', (n) => n / 2.54],
  [/feet|foot/, 'feet', /meters?|metres?|m/, 'metres', (n) => n * 0.3048],
  [/meters?|metres?|m/, 'metres', /feet|foot/, 'feet', (n) => n / 0.3048],
];

function parseConversion(t: string): Intent | null {
  const m = /(-?\d+(?:\.\d+)?)\s*(?:degrees?\s*)?([a-z]+)\s+(?:in|to|into|as)\s+(?:degrees?\s*)?([a-z]+)$/.exec(t);
  if (!m) return null;
  for (const [from, fromName, to, toName, fn] of CONVERSIONS) {
    if (new RegExp(`^(?:${from.source})$`).test(m[2]!) && new RegExp(`^(?:${to.source})$`).test(m[3]!)) {
      const value = Number(m[1]);
      return { type: 'convert', value, from: fromName, to: toName, result: Math.round(fn(value) * 10) / 10 };
    }
  }
  return null;
}

const SMALLTALK: [SmallTalkKey, RegExp][] = [
  ['morning', /^good morning\b/],
  ['night', /^(?:good ?night|night night|sleep well)\b/],
  ['thanks', /^(?:thanks?|thank you|cheers|much appreciated|ty)\b(?!.*\b(?:email|mail|task|timer)\b)/],
  ['bye', /^(?:bye|goodbye|see you|see ya|talk (?:to you )?later)\b/],
  ['hello', /^(?:hi|hello|hey|yo|hiya|howdy|good (?:afternoon|evening))(?: there| you)?$/],
  ['how_are_you', /^(?:how are you|how're you|how(?:'s| is) it going|how you doing|how do you feel|what's up|how was your day)\b/],
  ['who_are_you', /^(?:who are you|what are you|what(?:'s| is) your name|introduce yourself|tell me about yourself)\b/],
  ['what_can_you_do', /^(?:what can (?:you|i) (?:do|ask|say)|help|what do you do|how do you work)\b/],
  ['joke', /\b(?:tell me|say|know|got|give me|another|hear)\b.*\bjokes?\b|^(?:make me laugh|jokes?)\b/],
  ['fact', /^(?:(?:tell|give) me (?:a|another|some|one|an) )?(?:random |fun |cool |interesting )+facts?$|^(?:tell me something (?:interesting|cool|fun|random))$/],
  ['love', /^i (?:really )?(?:love|like) you\b/],
  ['compliment', /^(?:you(?:'re| are) (?:so |really |very )?(?:cute|great|awesome|amazing|the best|adorable|funny|smart|sweet)|good (?:job|work|star|girl|boy)|well done|nice work)\b/],
  ['dance', /^(?:can you |please )?(?:dance|do a (?:little )?dance|show me (?:a|your) (?:dance|moves))\b/],
  ['coin', /\b(?:flip|toss) a coin\b|^heads or tails\b/],
  ['dice', /\broll (?:a|the|some) (?:dice|die)\b/],
  ['sorry', /^(?:i'm |i am )?sorry\b/],
  ['motivate', /\b(?:motivate me|cheer me up|pep talk|encourage me|i need motivation)\b/],
];

function factTopic(w: string): FactTopic | null {
  if (/\b(?:space|stars?|planets?|moon|sun|galaxy|universe|astronomy)\b/.test(w)) return 'space';
  if (/\b(?:animals?|cats?|dogs?|birds?|sharks?|octopus(?:es)?|ocean|sea|fish|nature)\b/.test(w)) return 'animals';
  if (/\b(?:science|physics|math|maths|body|brain|numbers?)\b/.test(w)) return 'science';
  if (/\b(?:food|fruit|honey|bananas?)\b/.test(w)) return 'food';
  if (/\b(?:canada|world|earth|geography|places?)\b/.test(w)) return 'world';
  return null;
}

/** Mail words, including how the speech model tends to hear them. */
const MAIL = /\b(?:e ?mails?|e ?mailed|emiles|mails?|inbox|gmail|unready mails|messages? from)\b/;
const TASK = /\b(?:tasks?|to ?dos?|to do list|to do's|todoist|to-dos?)\b/;
const TASK_HEARD = /\bwhat (?:tests?|tasks?|tastes?|task's) (?:do|to|did) i have\b/;

function taskRange(t: string): TaskRange {
  if (/\bover ?du(?:e|ed)\b|\boverdo\b|\blate\b|\bmissed\b/.test(t)) return 'overdue';
  if (/\btomorrow\b/.test(t)) return 'tomorrow';
  if (/\b(?:upcoming|coming up|this week|next|week|later)\b/.test(t)) return 'upcoming';
  return 'today';
}

const TRAILING = /\s+(?:please|thanks|thank you|for me)$/;

function addTask(t: string): Routed | null {
  const m =
    /^(?:please |can you |could you |and )*(?:add|at|create|make|put|new|and|had|edit|added)\s+(?:a |an |another |the |me a )*(?:new )?(?:task|test|tasks|to ?do|to do|reminder|todoist task)(?:\s+(?:to|called|for|that says|saying|named|of))?\b\s*(.*)$/.exec(t) ??
    /^(?:please |can you |could you )*(?:add|put)\s+(.+?)\s+(?:to|on|in|into)\s+(?:my |the )?(?:to ?do list|to ?dos?|task list|tasks|todoist|list)\b\s*(.*)$/.exec(t);
  if (m) {
    const text = [m[1], m[2]].filter(Boolean).join(' ').replace(TRAILING, '').trim();
    // "at a task" and "and a task" are mishearings of "add a task", but only when something follows.
    if (/^(?:at|and|had|edit|added)\b/.test(t) && !text) return null;
    return text ? open({ type: 'add_task', text, reminder: false }) : open({ type: 'clarify', about: 'task_text' });
  }
  const r = /^(?:please |can you |could you )*(?:remind|remember|i might|reminds) me (?:to|about|that)\s+(.+)$/.exec(t);
  if (r) return open({ type: 'add_task', text: r[1]!.replace(TRAILING, ''), reminder: true });
  if (/^(?:please |can you )*remind me$/.test(t)) return open({ type: 'clarify', about: 'task_text' });
  return null;
}

const WEEKDAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
/** The start of a date or time, in a form that Todoist reads. */
const WHEN = new RegExp(`^(?:the )?(?:today|tonight|tomorrow|day after tomorrow|(?:this |next |every |this coming |the following )?(?:${WEEKDAY}|week(?:end)?|month|year|morning|evening)|(?:this )?afternoon|noon|midnight|no (?:due )?date|in (?:\\d+|an?) (?:days?|weeks?|months?|hours?)|(?:${MONTH} )?\\d+(?:st|nd|rd|th)?(?::\\d\\d)?)\\b`);
const VAGUE = /^(?:a |an |some |the )?(?:different|another|new|other|later|better) (?:date|day|time|due date|deadline)$|^later$|^(?:something|somewhere) else$/;
const ORDINALS = ['zeroth', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];

/** "January fifth at three p m" becomes "january 5th at 3 pm". */
export function dateWords(s: string): string {
  const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
  const ord = ORDINALS.slice(1).join('|');
  return wordsToNumbers(s.toLowerCase().replace(/\bthirtieth\b/g, '30th')
    .replace(new RegExp(`\\b(twenty|thirty)[ -](${ord})\\b`, 'g'), (_, t: string, o: string) => nth((t === 'twenty' ? 20 : 30) + ORDINALS.indexOf(o)))
    .replace(new RegExp(`\\b(${ord})\\b`, 'g'), (o: string) => nth(ORDINALS.indexOf(o))))
    .replace(/\b([ap]) m\b/g, '$1m').replace(/(\d) o'?clock\b/g, '$1:00').replace(/\b(\d{1,2}) (\d\d) ?([ap]m)\b/g, '$1:$2 $3')
    .replace(new RegExp(`\\b(?:the )?(\\d+(?:st|nd|rd|th)?) of (${MONTH})\\b`), '$2 $1').replace(/^(?:(?:on|for|by|due|to|until|till|be) )+/, '').replace(/ (?:instead|please)$/, '').trim();
}

const ASK = '(?:please |nova |can you |could you |would you |will you |can i |could i |can we |help me |i want to |i want you to |i need you to |i need to |i\'d like to |i\'d like you to |i would like to |let\'s |go ahead and |actually |and |then |also )*';
const LIST = /\s+(?:from|off|on|in|of)\s+(?:my |the )?(?:to ?do list|to ?dos?|task list|tasks|todoist(?: app| list)?|list)$/;

/** The name of a task, without the words around it. */
const taskName = (s: string) => s.replace(LIST, '')
  .replace(/^(?:off )?(?:my |the |that |this )?(?:todoist )?(?:tasks?|to ?dos?|to do)(?: (?:called|named|that says|about|to|for))?\s+/, '')
  .replace(/\s+(?:todoist )?(?:task|to ?do|off)$/, '').replace(/^(?:my|the)\s+/, '').trim();

const MANY = new RegExp(`^(all )?(?:of )?(?:my |the |of my |of the )*(?:(today|tomorrow|over ?due|upcoming)(?:'s)? )?(?:todoist )?(?:tasks|to ?dos)(?: (?:that are |which are )?(?:for |from |due |on )*(today|tomorrow|over ?due))?$`);

/** "Move laundry to Friday", and the many other ways to say it. */
function moveTask(t: string, mk: (action: TaskAction, name: string, to?: string, sure?: boolean) => Routed, about: boolean): Routed | null {
  // "I need laundry moved to Friday."
  const said = t.replace(/^(?:i need|i want|i'd like|please get|can you get|get|have)\s+(.+?)\s+(moved|pushed|rescheduled|changed|switched|postponed)\b/, (_, n: string) => `move ${n}`);
  const m = new RegExp(`^${ASK}(move|reschedule|push|postpone|bump|delay|change|switch|shift|set|make|put|bring|update|edit|modify)(?: the)?(?: (?:due )?(?:date|day|time|deadline)(?: (?:of|for|on))?)?(?:\\s+(.+))?$`).exec(said);
  if (!m || /\b(?:timer|alarm|weather|volume)\b/.test(t) || /^(?:me|us|you|your|my (?:name|mind|voice))\b/.test(m[2] ?? '')) return null;
  const verb = m[1]!;
  const dated = /\b(?:due )?(?:date|deadline)\b/.test(said.slice(0, said.length - (m[2] ?? '').length));
  const body = (m[2] ?? '').replace(/ (?:instead|please)$/, '');
  const go = (rawName: string, to: string, sure: boolean): Routed => {
    const name = rawName.replace(new RegExp(`\\s*\\b(?:from|that's|which is|that is) (?:on |for |due )*(?:today|tomorrow|(?:next |this |last )?(?:${WEEKDAY}|week))$`), '').replace(/ (?:over|back|forward|out|up|off|to be|due|date)$/, '').trim();
    const many = MANY.exec(name) ?? (/^(?:everything|all of (?:it|them)|them all|them|all)$/.test(name) ? [name, 'all'] : null);
    if (!many) return mk('move', name, to, sure || dated);
    const day = (many[2] ?? many[3] ?? '').replace(' ', '');
    return open({ type: 'edit_task', action: 'move', name: '', to, sure: true, text: t, scope: day ? (day as TaskRange) : 'shown', all: !!many[1] });
  };
  // Each place where the date could begin, so that "call to mom" can be part of a name.
  for (const at of body.matchAll(new RegExp(`\\s+(?:(?:back|over|forward|out)\\s+)?(?:to be due|to|until|till|for|due|on|by)\\s+(?:be (?:due )?)?(?:on |for )?|\\s+(?=(?:today|tonight|tomorrow|next week|(?:next |this )?${WEEKDAY})\\b)`, 'g'))) {
    const rest = dateWords(body.slice(at.index + at[0].length));
    const name = body.slice(0, at.index);
    if (WHEN.test(rest)) { if (!name.endsWith(' from') && !/^(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*\bto\b/.test(rest)) return go(name, rest, about); continue; }
    if (VAGUE.test(rest)) return go(name, '', about);
  }
  const by = /^(.+?) (?:back |out |forward )?(?:by )?(an?|\d+) (day|week|month)s?(?: later)?$/.exec(wordsToNumbers(body));
  if (by && /^(?:move|push|postpone|delay|bump|shift|reschedule)$/.test(verb)) return go(by[1]!, `+${by[2]!.startsWith('a') ? 1 : by[2]} ${by[3]}`, about);
  if (/^(?:change|switch)$/.test(verb) && about && !dated) {
    const to = /^(.+?) to (.+)$/.exec(body);
    if (to) return mk('rename', to[1]!, to[2]!);
  }
  if (/^(?:reschedule|postpone|delay)$/.test(verb) || dated || (about && /^(?:move|change|edit|update|modify|push|shift)$/.test(verb))) return go(body, '', about);
  return null;
}

/** Finishing, deleting, moving and renaming. `sure` is false for words that could also be a chat. */
function editTask(t: string): Routed | null {
  if (MAIL.test(t) && !TASK.test(t)) return null;
  const about = TASK.test(t) || LIST.test(t);
  const mk = (action: TaskAction, name: string, to = '', sure = about): Routed => {
    const n = taskName(name);
    if (/^(?:all|everything|all of (?:it|them)|all (?:my |the |of my )?(?:tasks?|to ?dos?))$/.test(n) || /^(?:all|every)\b/.test(name)) return done({ type: 'unsupported', what: 'all_tasks' });
    return open({ type: 'edit_task', action, name: /^(?:|a|an|my|the|one of|some|task|tasks|to ?do)$/.test(n.replace(/\b(?:my|the|a) (?:tasks?|to ?dos?)$/, '').trim()) ? '' : n, to: to.trim(), sure, text: t });
  };
  let m = new RegExp(`^${ASK}(?:mark|set|check|tick)\\s+(.+?)\\s+(?:as |off as |to )?(?:done|complete|completed|finished|off)$`).exec(t);
  if (m) return mk('done', m[1]!, '', true);
  m = new RegExp(`^${ASK}(?:check off|tick off|cross off|complete|close)\\s+(.+)$`).exec(t);
  if (m) return mk('done', m[1]!);
  m = /^(?:i |i've |i have |i'm |i am )(?:just |already )?(?:finished|completed|done with|did)\s+(.+)$/.exec(t) ?? (about ? new RegExp(`^${ASK}finish\\s+(.+)$`).exec(t) : null);
  if (m) return mk('done', m[1]!);
  m = new RegExp(`^${ASK}(?:delete|remove|erase|get rid of|take)\\s+(.+)$`).exec(t);
  if (m && (about || !/^\S*\s*take\b/.test(t))) return mk('delete', m[1]!);
  m = new RegExp(`^${ASK}rename\\s+(.+?)\\s+(?:to|as)\\s+(.+)$`).exec(t) ?? new RegExp(`^${ASK}change the name of\\s+(.+?)\\s+to\\s+(.+)$`).exec(t);
  if (m) return mk('rename', m[1]!, m[2]!, true);
  const moved = moveTask(t, mk, about);
  if (moved) return moved;
  return null;
}

const STOPWORDS = new Set(
  ('a an the my me i did do does have has had any is are was were get got hear heard back from about for of to in on at with and or ' +
    'reply replied respond responded response replies answer answered email emails mail mails message messages inbox gmail unread new latest recent most last ' +
    'what whats when where who which time date day that this there it its say says said tell read show check find search look based please yet today ' +
    'how many you can could would again send sent write wrote wrote anything something if').split(' '),
);
const EVENT_WORDS = /\b(?:interview|meeting|appointment|call|exam|flight|class|session|orientation|event|test|booking|reservation|viewing)\b/;

function names(t: string): string {
  return t.split(' ').map((w) => w.replace(/'s$/, '')).filter((w) => w && !STOPWORDS.has(w)).join(' ').trim();
}

function mail(t: string): Routed | null {
  const mk = (kind: MailKind, who: string, topic = ''): Routed => ({ intent: { type: 'mail', kind, who, topic }, complete: false });

  if (/\b(?:send|write|draft|compose|forward|delete|archive|trash|star|label)\b.*(?:\be ?mails?\b|\bmail\b|\binbox\b)/.test(t) || /^(?:reply|respond) to\b/.test(t) || /\bmark\b.*\bread\b/.test(t)) {
    return done({ type: 'unsupported', what: 'mail_write' });
  }

  const event = EVENT_WORDS.exec(t);
  if (event && /\b(?:what time|when|what day|what date|where|time has|time is)\b/.test(t) && !/\bremind\b/.test(t)) {
    const topic = event[0];
    const after = /\b(?:with|at|for|from)\s+(.+?)(?:\s+based on.*)?$/.exec(t.slice(event.index));
    const before = t.slice(0, event.index).replace(/.*\b(?:my|the)\s+/, '');
    const who = names((after ? after[1]! : before).replace(EVENT_WORDS, ''));
    return mk('event_time', who, topic);
  }

  if (/\b(?:hear|heard|here|hears) (?:anything |something )?(?:back )?from\b/.test(t) || (/\b(?:reply|replied|replies|respond|responded|response|answered|written back|write back|get back|got back)\b/.test(t) && /\b(?:did|has|have|any|get|got|is there|was there)\b/.test(t))) {
    const from = /\bfrom\s+(.+)$/.exec(t);
    const verb = /\b(?:did|has|have)\s+(.+?)\s+(?:reply|replied|respond|responded|answer|answered|write|written|get|got)\b/.exec(t);
    const who = names(from ? from[1]! : verb ? verb[1]! : '');
    return who ? mk('reply_check', who) : open({ type: 'clarify', about: 'mail_who' });
  }
  if (!MAIL.test(t)) return null;
  // "Did Sam email me", "has the recruiter emailed".
  const sent = /^(?:did|has|have)\s+(.+?)\s+(?:e ?mail|e ?mailed)\b(?!\s+(?:say|from))/.exec(t);
  if (sent && names(sent[1]!)) return mk('reply_check', names(sent[1]!));
  const from = /\b(?:from|for|by)\s+(.+?)(?:\s+(?:say|says|said|about|today|yesterday|this week).*)?$/.exec(t);
  // Without "from", the name sits in front: "what did the Larkspur email say".
  const who = names(from ? from[1]! : (/^(.*?)\be ?mails?\b/.exec(t)?.[1] ?? '').replace(/\b(?:unread|unready|unriddy|unred|new|any|many|inbox|recently|important|newest)\b/g, ''));
  if (/\b(?:unread|unready|unriddy|unred|new|any)\b/.test(t)) return mk('unread', who);
  const about = /\babout\s+(.+)$/.exec(t);
  if (about) return mk('search', who, names(about[1]!));
  return mk('latest', who);
}

function timer(t: string): Routed | null {
  if (/\bpomodoro|pomodora|\bfocus (?:session|timer|mode|time)\b/.test(t) && !/\b(?:stop|cancel|end)\b/.test(t)) return done({ type: 'start_pomodoro' });
  const about = /\b(?:timers?|time murd|pomodoro|countdown|alarm)\b/.test(t);
  if (about && /\b(?:stop|stopped|cancel|clear|end|delete|turn off|remove|dismiss)\b/.test(t)) return done({ type: 'stop_timer' });
  if ((about && /\b(?:how much|how long|left|remaining|status|check)\b/.test(t)) || /^how (?:much time|long)(?: is| do i have)? (?:left|remaining|do i have left)/.test(t)) {
    return done({ type: 'timer_status' });
  }
  const seconds = parseDuration(t);
  const inTime = /^(?:please |can you )*remind me in (.+?)(?: (?:to|about|that) (.+))?$/.exec(t) ?? null;
  const toIn = /^(?:please |can you )*remind me (?:to|about) (.+) in ((?:\d|an? |half ).+)$/.exec(t);
  if (inTime && seconds) return open({ type: 'start_timer', seconds, label: (inTime[2] ?? '').trim() });
  if (toIn) {
    const s = parseDuration(toIn[2]!);
    if (s && s <= 24 * 3600) return done({ type: 'start_timer', seconds: s, label: toIn[1]!.trim() });
  }
  if (about || /^(?:count ?down|set|start|time)\b.*\b(?:minutes?|seconds?|hours?)\b/.test(t)) {
    if (!seconds) return /\b(?:set|start|started|starts?|begin|new|dart)\b|^timer$/.test(t) ? open({ type: 'clarify', about: 'timer_length' }) : null;
    const label = /\b(?:for|called|named)\s+(?!\d|an? (?:hour|minute)|half)(.+)$/.exec(t);
    const lbl = (label ? label[1]! : '').replace(/\b(?:the|my|a)\s+/g, '').replace(/\d+ (?:minutes?|hours?|seconds?).*/, '').trim();
    return done({ type: 'start_timer', seconds: Math.min(seconds, 24 * 3600), label: lbl });
  }
  return null;
}

/**
 * Turns one request into a typed command without using the language model.
 * Anything it does not recognise becomes `chat`.
 */
export function route(raw: string, wakePhrase = 'Hey Nova', fromVoice = false): Routed {
  const cleaned = clean(raw);
  let t = stripWake(cleaned, wakePhrase, fromVoice).rest;
  const original = t;
  t = wordsToNumbers(t).replace(/^(?:um+|uh+|so|okay|ok|well|please)\s+/, '').replace(/\s+(?:please|nova)$/, '').trim();
  if (!t) return open({ type: 'smalltalk', key: 'hello' });

  if (/^(?:yes|yeah|yep|yup|sure|correct|do it|go ahead|sounds good|that's right|please do|ok|okay|confirm|absolutely|right)$/.test(t)) return done({ type: 'yes' });
  if (/^(?:no|nope|nah|cancel|never ?mind|don't|forget it|no thanks?|no thank you|wrong)$/.test(t)) return done({ type: 'no' });
  if (/^(?:stop|stop it|stop talking|be quiet|quiet|shut up|shush|hush|enough|that's enough|ok stop)$/.test(t)) return done({ type: 'stop' });
  if (/^(?:go to sleep|sleep|take a nap|nap time|sleep now|rest now)$/.test(t)) return done({ type: 'sleep' });
  if (/^(?:wake up|are you awake|rise and shine)$/.test(t)) return done({ type: 'wake' });
  if (/^(?:mute|mute yourself|mute the mic(?:rophone)?|stop listening|turn off (?:the |your )?mic(?:rophone)?)$/.test(t)) return done({ type: 'mute' });

  const tm = timer(t);
  if (tm) return tm;

  // Adding comes before mail and weather, so "add a task to email Sam" stays a task.
  const add = addTask(original.replace(/\s+(?:please)$/, ''));
  if (add) return add;

  if (/^(?:undo|undo (?:that|it)|put (?:it|that) back|change it back|bring (?:it|that) back)$/.test(t)) return done({ type: 'undo' });
  const edit = editTask(original.replace(TRAILING, ''));
  if (edit) return edit;

  const m = mail(t);
  if (m) return m;

  if (TASK.test(t) || TASK_HEARD.test(t) || /\b(?:what(?:'s| is| do i have)|let's|anything|is anything) (?:over ?du(?:e|ed)|overdo|due)\b/.test(t) || /^over ?due$/.test(t) || /\bon my (?:plate|agenda|list)\b/.test(t) || /\bwhat do i (?:have|need) to do\b/.test(t)) {
    const range = taskRange(t);
    // "What tasks do I have" might still be followed by "tomorrow".
    const explicit = /\b(?:today|tomorrow|overdue|overdo|overdued|week|upcoming)\b/.test(t);
    return { intent: { type: 'list_tasks', range }, complete: explicit };
  }

  if (/\b(?:weather|whether like|forecast|temperature|umbrella|raining|rain|snow|snowing|degrees outside|jacket|coat|sunny|cold outside|hot outside|cold out|warm out|hot out)\b/.test(t) && !/\b(?:why|how does|how do|what causes|explain|what is (?:rain|snow))\b/.test(t)) {
    const when = /\btomorrow\b/.test(t) ? 'tomorrow' : /\b(?:today|tonight|later|forecast|this (?:morning|afternoon|evening)|umbrella|rain|snow)\b/.test(t) ? 'today' : 'now';
    const aspect = /\b(?:umbrella|rain|raining|snow|snowing)\b/.test(t) ? 'rain' : /\b(?:jacket|coat|wear)\b/.test(t) ? 'clothes' : 'general';
    return { intent: { type: 'get_weather', when, aspect }, complete: when === 'tomorrow' || /\b(?:today|tonight|now|right now|outside)\b/.test(t) };
  }

  // Could be the start of "what time is my interview", so wait for the full pause.
  if (/^what time(?: is)?$/.test(t)) return open({ type: 'get_time' });
  if (/\bwhat(?:'s| is)? (?:the )?(?:current )?time(?: is it| right now| now)?$/.test(t) || /^(?:do you (?:know|have) the time|(?:what )?time is it|same as it|time is it|time|what time's it)$/.test(t) || /\bwhat time (?:is it|it is)\b/.test(t) || /^tell me the time$/.test(t)) return done({ type: 'get_time' });
  if (/\b(?:what(?:'s| is)? (?:the |today's )?(?:date|day)(?: is it| today| is today)?|what day is it|what's today|today's date)\b/.test(t)) return done({ type: 'get_date' });

  const conv = parseConversion(t);
  if (conv) return done(conv);
  const calc = parseCalc(t);
  if (calc) return open(calc);

  if (/^(?:brief me|daily brief|morning brief|(?:give me )?(?:my|a|the) (?:daily |morning )?(?:brief|briefing|summary)|how(?:'s| is) my day(?: looking)?|what(?:'s| is) my day (?:like|look like)|what does my day look like)$/.test(t)) return done({ type: 'brief' });

  if (/\b(?:turn (?:on|off)|play|open|call|text|order|buy)\b/.test(t) && /\b(?:lights?|lamp|music|song|spotify|youtube|netflix|mom|dad|uber|pizza)\b/.test(t) && !/^(?:why|how|what|who)\b/.test(t)) {
    return done({ type: 'unsupported', what: 'other' });
  }

  // Facts come from a checked list, because small models make up the fun ones.
  const fact = /\bfacts? (?:about|on) (?:the |an? )?(.+)$/.exec(t);
  const topic = fact && !/^(?:why|how|is|are)\b/.test(t) ? factTopic(fact[1]!) : null;
  if (topic) return done({ type: 'smalltalk', key: 'fact', topic });

  for (const [key, re] of SMALLTALK) if (re.test(t)) return { intent: { type: 'smalltalk', key }, complete: key !== 'hello' && key !== 'thanks' };

  return open({ type: 'chat', text: original });
}
