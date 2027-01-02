import type { FactTopic, SmallTalkKey } from './types';
import type { Settings } from './settings';

type Personality = Settings['personality'];

/** Picks a line, avoiding the one used last time for the same key. */
export class Lines {
  private last = new Map<string, number>();
  constructor(private random: () => number = Math.random) {}
  pick(key: string, options: readonly string[]): string {
    if (options.length === 1) return options[0]!;
    let i = Math.floor(this.random() * options.length);
    if (i === this.last.get(key)) i = (i + 1) % options.length;
    this.last.set(key, i);
    return options[i]!;
  }
}

export const JOKES = [
  'Why did the star go to school? To get a little brighter.',
  'I tried to catch some fog this morning. I mist.',
  'Why don\'t scientists trust atoms? They make up everything.',
  'What do you call a sleeping dinosaur? A dino-snore.',
  'Why was the maths book sad? It had too many problems.',
  'I would tell you a joke about time travel, but you didn\'t like it.',
  'What did one plate say to the other? Dinner is on me.',
  'Why did the scarecrow win an award? He was outstanding in his field.',
  'How does the moon cut its hair? Eclipse it.',
  'What do you call fake spaghetti? An impasta.',
  'Why did the bicycle fall over? It was two tired.',
  'Parallel lines have so much in common. It\'s a shame they\'ll never meet.',
  'Why can\'t your nose be twelve inches long? Then it would be a foot.',
  'What is a computer\'s favourite snack? Microchips.',
];

export const FACTS: Record<FactTopic, string[]> = {
  space: [
    'A day on Venus is longer than a year on Venus.',
    'Light from the Sun takes about eight minutes to reach us.',
    'A teaspoon of a neutron star would weigh billions of tonnes.',
    'Sound can\'t travel through empty space, so space is silent.',
    'Saturn is less dense than water, so it would float if you found a big enough bath.',
    'The footprints on the Moon could last for millions of years, because there is no wind to blow them away.',
  ],
  animals: [
    'Octopuses have three hearts and blue blood.',
    'Wombats make poop shaped like cubes.',
    'Sharks were around before trees.',
    'Sea otters sometimes hold hands while they sleep, so they don\'t drift apart.',
    'Cows have best friends, and can get stressed when they are apart.',
    'Hummingbirds can fly backwards.',
    'A cat\'s nose print is unique, a bit like your fingerprint.',
  ],
  science: [
    'Your brain uses about a fifth of your body\'s energy.',
    'There are more ways to shuffle a deck of cards than there are atoms on Earth.',
    'Your bones are constantly being rebuilt, a little at a time.',
  ],
  food: [
    'Honey almost never spoils if it stays sealed and dry.',
    'Bananas are berries, but strawberries are not.',
  ],
  world: [
    'The Eiffel Tower gets a few inches taller in summer, because metal expands in heat.',
    'Canada has more lakes than any other country.',
    'Russia and Canada are the two biggest countries in the world by area.',
  ],
};

const MOTIVATE = [
  'Pick the smallest next step and do only that. Starting is the hard part, and you can start tiny.',
  'You have gotten through every hard day so far. Let\'s do ten good minutes and see how it feels.',
  'Progress counts, even when it\'s messy. I\'ll be right here glowing at you.',
  'Future you is going to be so pleased you started now. Want me to run a focus timer?',
];

const TALK: Record<Exclude<SmallTalkKey, 'joke' | 'fact' | 'coin' | 'dice' | 'motivate' | 'morning' | 'what_can_you_do' | 'who_are_you'>, Record<Personality, string[]>> = {
  hello: {
    cheerful: ['Hey hey! What\'s up?', 'Hi! I was hoping you\'d say hello.', 'Hello! What are we doing?', 'Ooh, hi! You\'re my favourite person at this desk.'],
    calm: ['Hi there.', 'Hello. How can I help?'],
    cheeky: ['Oh, look who remembered me.', 'Hey! I was definitely not napping.', 'Well, well, well. Hello, you.'],
  },
  night: {
    cheerful: ['Good night! Sweet dreams.', 'Sleep well! I\'ll keep the desk safe.'],
    calm: ['Good night. Rest well.'],
    cheeky: ['Good night. I get the desk to myself now.'],
  },
  thanks: {
    cheerful: ['Anytime! That was fun.', 'You got it!', 'Yay, happy to help!'],
    calm: ['You\'re welcome.', 'Of course.'],
    cheeky: ['I know, I\'m great.', 'Put it on my tab.'],
  },
  bye: {
    cheerful: ['See you soon!', 'Bye! I\'ll be right here.'],
    calm: ['Goodbye for now.'],
    cheeky: ['Off you go. I\'ll guard the snacks.'],
  },
  how_are_you: {
    cheerful: ['Glowing, thanks! How are you?', 'Pretty sparkly today. You?', 'Woohoo, I\'m great! How about you?'],
    calm: ['I\'m well, thank you. How are you?'],
    cheeky: ['Living the dream, on a desk. You?'],
  },
  love: {
    cheerful: ['Aww, I love you too!', 'Aww! You just made me glow.'],
    calm: ['That\'s very kind. I like you too.'],
    cheeky: ['Obviously. But thank you.'],
  },
  compliment: {
    cheerful: ['Aww, you\'re making me blush!', 'Ooh, thank you! Say it again.'],
    calm: ['Thank you. That means a lot.'],
    cheeky: ['Go on, I\'m listening.'],
  },
  dance: {
    cheerful: ['Woohoo! Watch this!', 'Okay, music in my head, here we go!'],
    calm: ['Just a little one.'],
    cheeky: ['Try to keep up.'],
  },
  sorry: {
    cheerful: ['No worries at all!'],
    calm: ['That\'s alright.'],
    cheeky: ['I\'ll allow it.'],
  },
};

export function smallTalk(key: SmallTalkKey, s: Pick<Settings, 'personality' | 'name'>, lines: Lines, random: () => number = Math.random, topic?: FactTopic): string {
  switch (key) {
    case 'joke': return lines.pick('joke', JOKES);
    case 'fact': return lines.pick(`fact ${topic ?? ''}`, topic ? FACTS[topic] : Object.values(FACTS).flat());
    case 'motivate': return lines.pick('motivate', MOTIVATE);
    case 'coin': return random() < 0.5 ? 'Heads!' : 'Tails!';
    case 'dice': return `You rolled a ${1 + Math.floor(random() * 6)}!`;
    case 'who_are_you': return `I'm ${s.name}, a little blue companion who lives on your desk. I think right here on the phone.`;
    case 'what_can_you_do': return 'Ask me for the time, the weather, a timer, or what\'s in your email. I can add, finish, move and delete Todoist tasks too, and I know jokes.';
    case 'morning': return 'Good morning!';
    default: return lines.pick(key, TALK[key][s.personality]);
  }
}

export const FILLERS = {
  weather: ['Ooh, let me look outside.', 'Let me check the sky.'],
  tasks: ['Okay, let me check your list.', 'One second, looking at Todoist.'],
  add: ['Got it, adding it now.', 'Okay, sending that to Todoist.'],
  mail: ['Let me look through your email.', 'Ooh, mail! Let me look.'],
  chat: ['Hmm, let me think.', 'Ooh, good one! Let me think.', 'Hmm, good question.'],
} as const;

export function systemPrompt(s: Pick<Settings, 'personality' | 'name'>): string {
  const tone = { cheerful: 'warm and cheerful', calm: 'calm and gentle', cheeky: 'playful and a little cheeky' }[s.personality];
  return `You are ${s.name}, a small, cute blue character who lives on a desk. You are ${tone}. Reply in one or two short, simple spoken sentences. If you are not sure of a fact, say so. This chat cannot see email, tasks, news or the internet, so never say what you can or cannot do with them.`;
}
