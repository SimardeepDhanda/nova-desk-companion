import { describe, expect, it } from 'vitest';
import { evaluate, parseDuration, route } from '../src/core/intents';
import { clean, stripWake, takeSentences, wordsToNumbers } from '../src/core/text';

const r = (s: string, voice = false) => route(s, 'Hey Nova', voice).intent;

describe('text helpers', () => {
  it('turns number words into digits', () => {
    expect(wordsToNumbers('start a twenty five minute timer')).toBe('start a 25 minute timer');
    expect(wordsToNumbers('one hundred and five')).toBe('105');
    expect(wordsToNumbers('two thousand twenty six')).toBe('2026');
    expect(wordsToNumbers('one two three')).toBe('1 2 3');
    expect(wordsToNumbers('salt and pepper')).toBe('salt and pepper');
  });
  it('strips the wake phrase, including mishearings from voice only', () => {
    expect(stripWake('hey nova what time is it', 'Hey Nova')).toEqual({ rest: 'what time is it', heard: true });
    expect(stripWake('and i said hey nova what time is it', 'Hey Nova', true).rest).toBe('what time is it');
    expect(stripWake('he noah tell me a fact', 'Hey Nova', true).rest).toBe('tell me a fact');
    expect(stripWake(clean('Tell me a novel idea'), 'Hey Nova').rest).toBe('tell me a novel idea');
    expect(stripWake('hey pip hello', 'Hey Pip', true).rest).toBe('hello');
  });
  it('splits sentences without breaking on titles', () => {
    expect(takeSentences('Hi there! Dr. Lee called. And')).toEqual({ done: ['Hi there!', 'Dr. Lee called.'], rest: ' And' });
    expect(takeSentences('Half a sent')).toEqual({ done: [], rest: 'Half a sent' });
  });
});

describe('durations and sums', () => {
  it.each([
    ['25 minutes', 1500], ['1 hour and 30 minutes', 5400], ['half an hour', 1800], ['an hour and a half', 5400],
    ['90 seconds', 90], ['1.5 hours', 5400], ['a minute', 60], ['2 and a half minutes', 150],
  ])('%s', (s, n) => expect(parseDuration(s)).toBe(n));
  it('has none', () => expect(parseDuration('for the pasta')).toBeNull());
  it('evaluates', () => {
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('1/0')).toBeNull();
    expect(evaluate('alert(1)')).toBeNull();
  });
});

describe('router', () => {
  const table: [string, object][] = [
    ['What time is it?', { type: 'get_time' }],
    ['Hey Nova, what time is it?', { type: 'get_time' }],
    ["What's the date today?", { type: 'get_date' }],
    ['Start a 25-minute timer.', { type: 'start_timer', seconds: 1500 }],
    ['Set a timer for ten minutes for the pasta', { type: 'start_timer', seconds: 600, label: 'pasta' }],
    ['Remind me in 20 minutes to check the oven', { type: 'start_timer', seconds: 1200, label: 'check the oven' }],
    ['Set a timer', { type: 'clarify', about: 'timer_length' }],
    ['Stop the timer', { type: 'stop_timer' }],
    ['How much time is left on the timer?', { type: 'timer_status' }],
    ['Start a pomodoro', { type: 'start_pomodoro' }],
    ["What's the weather like tomorrow?", { type: 'get_weather', when: 'tomorrow' }],
    ['Do I need an umbrella?', { type: 'get_weather', when: 'today', aspect: 'rain' }],
    ["How's the weather?", { type: 'get_weather', when: 'now' }],
    ['What tasks do I have today?', { type: 'list_tasks', range: 'today' }],
    ["What's overdue?", { type: 'list_tasks', range: 'overdue' }],
    ["What's due tomorrow?", { type: 'list_tasks', range: 'tomorrow' }],
    ['Show me my upcoming tasks', { type: 'list_tasks', range: 'upcoming' }],
    ['Add a task to call the recruiter tomorrow.', { type: 'add_task', text: 'call the recruiter tomorrow', reminder: false }],
    ['Add buy milk to my to-do list', { type: 'add_task', text: 'buy milk' }],
    ['Add a task to email Sam about the weather', { type: 'add_task', text: 'email sam about the weather' }],
    ['Remind me to send my resume on Friday.', { type: 'add_task', text: 'send my resume on friday', reminder: true }],
    ['Add a task', { type: 'clarify', about: 'task_text' }],
    ['Did I hear back from the Larkspur recruiter?', { type: 'mail', kind: 'reply_check', who: 'larkspur recruiter' }],
    ['Has Priya replied yet?', { type: 'mail', kind: 'reply_check', who: 'priya' }],
    ['What time is my interview with Brightwell?', { type: 'mail', kind: 'event_time', who: 'brightwell', topic: 'interview' }],
    ['When is my Brightwell interview?', { type: 'mail', kind: 'event_time', who: 'brightwell', topic: 'interview' }],
    ['What time is my interview based on the email?', { type: 'mail', kind: 'event_time', who: '', topic: 'interview' }],
    ['Do I have any unread emails from my professor?', { type: 'mail', kind: 'unread', who: 'professor' }],
    ['Tell me what my most recent email from Alex says.', { type: 'mail', kind: 'latest', who: 'alex' }],
    ['What did the Larkspur email say?', { type: 'mail', kind: 'latest', who: 'larkspur' }],
    ['Who emailed me?', { type: 'mail', kind: 'latest', who: '' }],
    ['Did the Larkspur recruiter email me?', { type: 'mail', kind: 'reply_check', who: 'larkspur recruiter' }],
    ['How many unread emails do I have?', { type: 'mail', kind: 'unread', who: '' }],
    ['Read my latest email', { type: 'mail', kind: 'latest', who: '' }],
    ['Tell me a fun fact about space', { type: 'smalltalk', key: 'fact', topic: 'space' }],
    ['Send an email to Alex', { type: 'unsupported', what: 'mail_write' }],
    ['Delete all my emails', { type: 'unsupported', what: 'mail_write' }],
    ['Mark that task as done', { type: 'edit_task', action: 'done', name: 'that', sure: true }],
    ['Mark laundry as done', { type: 'edit_task', action: 'done', name: 'laundry', sure: true }],
    ['Check off buy milk', { type: 'edit_task', action: 'done', name: 'buy milk' }],
    ['I finished my homework', { type: 'edit_task', action: 'done', name: 'homework', sure: false }],
    ['Can you delete the dentist task', { type: 'edit_task', action: 'delete', name: 'dentist', sure: true }],
    ['Remove buy milk from my to-do list', { type: 'edit_task', action: 'delete', name: 'buy milk', sure: true }],
    ['Move the dentist to Friday at 3', { type: 'edit_task', action: 'move', name: 'dentist', to: 'friday at 3' }],
    ['Reschedule call mom to tomorrow', { type: 'edit_task', action: 'move', name: 'call mom', to: 'tomorrow' }],
    ['Rename buy milk to buy oat milk', { type: 'edit_task', action: 'rename', name: 'buy milk', to: 'buy oat milk' }],
    ['Delete all my tasks', { type: 'unsupported', what: 'all_tasks' }],
    ['Undo that', { type: 'undo' }],
    ['How do I delete an app?', { type: 'chat' }],
    ["What's 15 percent of 80?", { type: 'calc', value: 12 }],
    ['What is 12 times 7?', { type: 'calc', value: 84 }],
    ['What is 100 fahrenheit in celsius', { type: 'convert', result: 37.8 }],
    ['Tell me a joke', { type: 'smalltalk', key: 'joke' }],
    ['Tell me a fun fact', { type: 'smalltalk', key: 'fact' }],
    ['Good morning', { type: 'smalltalk', key: 'morning' }],
    ['Go to sleep', { type: 'sleep' }],
    ['Never mind', { type: 'no' }],
    ['Stop', { type: 'stop' }],
    ['Why does it rain?', { type: 'chat' }],
    ['How do airplanes fly?', { type: 'chat' }],
    ['What should I say in my interview?', { type: 'chat' }],
    ['How many tests should I write?', { type: 'chat' }],
    ['Tell me a novel idea', { type: 'chat' }],
    ['Who has the most time at the top of the charts?', { type: 'chat' }],
  ];
  it.each(table)('%s', (text, want) => expect(r(text)).toMatchObject(want));

  it('does not answer "what time" before the sentence is over', () => {
    expect(route('what time')).toEqual({ intent: { type: 'get_time' }, complete: false });
    expect(route('what time is')).toEqual({ intent: { type: 'get_time' }, complete: false });
    expect(route('what time is it').complete).toBe(true);
  });

  it('copes with what the speech model really wrote in testing', () => {
    expect(r('SAME AS IT', true)).toEqual({ type: 'get_time' });
    expect(r('WHAT TASK DO I HAVE TO-DAY', true)).toMatchObject({ type: 'list_tasks', range: 'today' });
    expect(r('AND A TASK TO CALL THE RECRUITER TO-MORROW', true)).toMatchObject({ type: 'add_task', text: 'call the recruiter tomorrow' });
    expect(r('HEY NOVA AT A TASK TO CALL THE RECRUITER TOMORROW', true)).toMatchObject({ type: 'add_task', text: 'call the recruiter tomorrow' });
    expect(r("HEY NOVA LET'S OVERDO", true)).toMatchObject({ type: 'list_tasks', range: 'overdue' });
    expect(r('HE NOAH TELL ME A FUN FACT ABOUT SPACE', true)).toMatchObject({ type: 'smalltalk', key: 'fact', topic: 'space' });
  });

  it('only finishes early when the request cannot grow', () => {
    expect(route('what time is it').complete).toBe(true);
    expect(route('start a 5 minute timer').complete).toBe(true);
    expect(route('add a task to call').complete).toBe(false);
    expect(route('what tasks do i have').complete).toBe(false);
    expect(route('start a timer').complete).toBe(false);
  });
});

describe('moving tasks, however it is said', () => {
  const move = (q: string) => { const i = route(q).intent; return i.type === 'edit_task' && i.action === 'move' ? [i.scope ?? i.name, i.to] : i.type; };
  it.each([
    ['change the date of my laundry task to friday', 'laundry', 'friday'],
    ['move laundry to a different date', 'laundry', ''],
    ['can you change the date for laundry', 'laundry', ''],
    ['can you put laundry on friday', 'laundry', 'friday'],
    ['change laundry from today to tomorrow', 'laundry', 'tomorrow'],
    ['move laundry to the day after tomorrow', 'laundry', 'the day after tomorrow'],
    ['reschedule laundry', 'laundry', ''],
    ['push laundry back a week', 'laundry', '+1 week'],
    ['i need laundry moved to friday', 'laundry', 'friday'],
    ['move laundry tomorrow', 'laundry', 'tomorrow'],
    ['move call to mom to friday', 'call to mom', 'friday'],
    ['move laundry to january fifth at three p m', 'laundry', 'january 5th at 3 pm'],
    ['move laundry to the twenty third', 'laundry', 'the 23rd'],
    ['Nova, move laundry to next week', 'laundry', 'next week'],
    ['can you move my tasks to a different date', 'shown', ''],
    ['move my task to tomorrow', '', 'tomorrow'],
    ["move today's tasks to tomorrow", 'today', 'tomorrow'],
    ['move overdue tasks to today', 'overdue', 'today'],
  ])('%s', (q, name, to) => expect(move(q)).toEqual([name, to]));
  it.each(['change my name to sam', 'what should i move to friday', 'i changed my mind', 'set a 5 minute timer for tea'])('leaves "%s" alone', (q) => expect(typeof move(q)).toBe('string'));
});
