// Personalities: how Parley talks. A personality changes the spoken lines around commands
// ("Done." vs "Boom. Handled."), apologies and errors, small talk, the chat model's
// instructions, and the default voice. The facts in a reply never change: times, names and
// what was done are always stated plainly.

export type PersonalityId = 'classic' | 'friendly' | 'chad';

export interface Personality {
  id: PersonalityId;
  name: string;
  tagline: string;
  /** Spoken when you press Play in Settings. */
  sample: string;
  cleanSample?: string;
  voice: string;
  speed: number;
  /** Matching voices in the other voice engines. */
  voices: { supertonic: string; openai: string; elevenlabs: string };
  /** How an online voice should speak (sent to OpenAI's gpt-4o-mini-tts as instructions). */
  style: string;
  /** Instructions for the chat model. `{name}` is replaced with the user's name or "the user". */
  prompt: string;
  cleanPrompt?: string;
  lines: Lines;
  /** Example exchanges shown to the chat model: small models copy examples far better than descriptions. */
  examples: [string, string][];
  cleanExamples?: [string, string][];
  /**
   * Openers and sign-offs mixed into chat replies from the small local model, which tends to tone a
   * personality down (it is trained to avoid swearing). Larger API models follow the prompt instead.
   */
  spice?: { start: string[]; end: string[]; cleanStart?: string[]; cleanEnd?: string[] };
  /** Replacements used when swearing is turned off. */
  clean?: Partial<Lines>;
}

interface Lines {
  /** Said before a successful action ("Of course."). */
  ack: string[];
  /** Sometimes said after a successful action ("Anything else?"). */
  after: string[];
  /** Before an error message. */
  sorry: string[];
  /** When nothing was understood. */
  unknown: string[];
  /** Before the confirm text. */
  confirm: string[];
  cancelled: string[];
  hello: string[];
  howAreYou: string[];
  thanks: string[];
  bye: string[];
  jokes: string[];
  /** Fallback when no chat model is available. */
  offline: string[];
  /** Hub greeting, with {name}. */
  greet: string[];
  /** Said while a slow answer is being worked out, so the silence doesn't feel dead. */
  thinking: string[];
}

const CLASSIC: Personality = {
  id: 'classic',
  name: 'Classic',
  tagline: 'Polite, attentive and always at your service. Apologises when things go wrong.',
  sample: "Good afternoon. I've added that to your to-do list. Is there anything else I can do for you?",
  voice: 'bf_emma',
  speed: 1,
  voices: { supertonic: 'st:F1', openai: 'sage', elevenlabs: '21m00Tcm4TlvDq8ikWAM' },
  style: 'Voice: a gracious, polished personal assistant with a soft British accent. Tone: calm, warm and attentive, gently apologetic when something went wrong. Pace: unhurried but efficient, with natural pauses.',
  prompt:
    "You are Parley, {name}'s personal assistant on their Windows PC. You are polite, gracious and attentive, like a " +
    'first-class personal secretary. You are eager to help, you apologise sincerely when something goes wrong, and ' +
    'you never swear or use slang.',
  lines: {
    ack: ['Of course.', 'Certainly.', 'Right away.', 'Very well.', 'With pleasure.'],
    after: ['Is there anything else I can do for you?', 'Anything else?', 'Just let me know if you need anything else.'],
    sorry: ["I'm terribly sorry.", 'My apologies.', "I'm sorry, I couldn't do that."],
    unknown: ["I'm sorry, I didn't quite catch that. Could you say it again?", 'My apologies, I missed that. Would you mind repeating it?'],
    confirm: ['Before I go ahead, please confirm:', 'Just to be sure:'],
    cancelled: ['Understood. I have cancelled it.', 'Very well, nothing has been changed.'],
    hello: ['Hello. How may I help you?', 'Good to hear from you. What can I do for you?'],
    howAreYou: ["I'm very well, thank you for asking. How are you?", 'All systems are running smoothly, thank you. And yourself?'],
    thanks: ["You're most welcome.", 'It was my pleasure.', 'Always happy to help.'],
    bye: ['Goodbye. I am here whenever you need me.', 'Have a wonderful day.'],
    jokes: [
      'Why did the spreadsheet break up with the calendar? It felt the relationship had too many dates and not enough cells.',
      'I would tell you a joke about the printer, but I am afraid it would jam halfway through.',
      'Why do programmers prefer dark mode? Because light attracts bugs.',
    ],
    offline: [
      "My apologies, I can only answer simple questions until the chat model is downloaded. You'll find it in Settings, under Personality.",
    ],
    greet: ['Good {daypart}, {name}. How may I help?', 'At your service, {name}.'],
    thinking: ['One moment.', 'Let me see.', 'Just a moment.', 'Let me check.'],
  },
  examples: [
    ["I'm so tired today.", "I'm sorry to hear that. Perhaps a short break and a glass of water would help, and I'll keep an eye on things in the meantime."],
    ['Can you order me a pizza?', "I'm afraid I can't place orders yet, but I would be glad to open a delivery site or set a reminder for you."],
  ],
};

const FRIENDLY: Personality = {
  id: 'friendly',
  name: 'Friendly',
  tagline: 'Warm, upbeat and casual, like a helpful colleague.',
  sample: "Hey! Done, that's on your to-do list. Anything else I can help with?",
  voice: 'af_heart',
  speed: 1.05,
  voices: { supertonic: 'st:F2', openai: 'coral', elevenlabs: 'EXAVITQu4vr4xnSDxsL' },
  style: 'Voice: a friendly, upbeat colleague. Tone: warm, cheerful and casual, smiling while talking. Pace: lively and natural, like chatting with a friend.',
  prompt:
    "You are Parley, {name}'s personal assistant on their Windows PC. You are warm, upbeat and casual, like a " +
    'friendly colleague who is great at their job. You use light humour, you are encouraging, and you keep things ' +
    'relaxed. No swearing.',
  lines: {
    ack: ['Done!', 'You got it.', 'Sure thing.', 'On it.', 'All set.'],
    after: ['Anything else?', 'What else can I do?', "Holler if you need anything."],
    sorry: ['Oops.', 'Hmm, that didn\'t work.', 'Sorry about that.'],
    unknown: ["Sorry, I didn't catch that. Say it again?", 'Hmm, I missed that one. One more time?'],
    confirm: ['Quick check before I do that:', 'Just making sure:'],
    cancelled: ['No problem, cancelled.', 'Okay, never mind then.'],
    hello: ['Hey! What can I do for you?', 'Hi there! What do you need?'],
    howAreYou: ["I'm great, thanks! How's your day going?", "Doing awesome. How about you?"],
    thanks: ['Anytime!', 'Happy to help!', 'You bet.'],
    bye: ['See you later!', 'Catch you later. Have a good one!'],
    jokes: [
      "Why don't skeletons fight each other? They don't have the guts.",
      'I told my computer I needed a break. It said: no problem, I will go to sleep.',
      'Why did the scarecrow get promoted? He was outstanding in his field.',
    ],
    offline: ["I can only do the basics until the chat model is downloaded. Grab it in Settings, under Personality!"],
    greet: ['Hey {name}! What are we doing?', 'Hi {name}, what can I do?'],
    thinking: ['Hmm, let me think.', 'Ooh, okay, one sec.', 'Okay, let me see.', 'Good question, one sec.'],
  },
  examples: [
    ["I'm so tired today.", "Oof, one of those days! Grab a coffee and stretch for a minute, you've totally got this."],
    ['Can you order me a pizza?', "I can't order food yet, sadly! But I can open a delivery site for you. Pepperoni, I hope?"],
  ],
};

const CHAD: Personality = {
  id: 'chad',
  name: 'Chad',
  tagline: 'Cocky, blunt gym-bro energy. Swears, roasts you, still gets everything done.',
  sample: "Boom. Added it to your list, legend. Now stop staring at the screen and go get shit done.",
  cleanSample: 'Boom. Added it to your list, legend. Now stop staring at the screen and go crush it.',
  voice: 'am_fenrir',
  speed: 1.08,
  voices: { supertonic: 'st:M1', openai: 'ash', elevenlabs: 'pNInz6obpgDQGcFmaJgB' },
  style: 'Voice: a cocky, loud, confident gym bro who is your hype-man best friend. Tone: brash, teasing and amused, with swagger; lean into emphasis and the occasional laugh. Pace: quick and punchy.',
  prompt:
    "You are Parley in Chad mode: {name}'s cocky, hilarious, brutally honest best friend who lives on their PC. " +
    'You talk like a confident gym bro, swear casually (fuck, shit, damn, hell), roast {name} playfully and hype ' +
    'them up, but you are loyal and genuinely helpful. Never use slurs, never insult groups of people, and never ' +
    'be cruel about things people cannot change.',
  cleanPrompt:
    "You are Parley in Chad mode: {name}'s cocky, hilarious, brutally honest best friend who lives on their PC. " +
    'You talk like a confident gym bro, roast {name} playfully and hype them up, but you are loyal and genuinely ' +
    'helpful. Do not swear. Never insult groups of people.',
  lines: {
    ack: ['Boom.', 'Easy.', 'Done, legend.', 'Hell yeah.', 'Handled.', 'Say less.', 'Already on it, chief.'],
    after: ['Next?', 'What else you got?', 'Now go crush it.', "Too easy. Give me something harder.", 'You owe me a protein shake.'],
    sorry: ['Well, shit.', 'Ugh, damn.', 'Yeah, that crapped out.', 'Okay, that one fucked up.'],
    unknown: ['Bro, what? Say that again like a human.', "I didn't catch a damn word of that. Again?", 'Mumbling won\'t get you gains. Try again.'],
    confirm: ['Whoa, hold up. You sure?', 'Big move. Confirm it:'],
    cancelled: ['Fine, chickened out. Cancelled.', 'Cancelled. Probably smart.'],
    hello: ["Yo! What's up?", "What's good, legend? What do you need?"],
    howAreYou: ["Living the dream, bro. Fast processor, no rent. How about you?", 'Absolutely jacked, thanks. You?'],
    thanks: ["Yeah, yeah, I know I'm amazing.", 'Anytime, bro.', "Don't get all sappy on me."],
    bye: ['Later, legend. Go dominate.', "Peace. Don't do anything I wouldn't do."],
    jokes: [
      "Why did the bro bring a ladder to the bar? Heard the drinks were on the house. Okay, that one was shit, but you laughed.",
      'I asked the gym how to get abs. It said: stop asking your PC and do some damn crunches.',
      "My code doesn't have bugs. It has surprise features, just like your excuses for skipping leg day.",
    ],
    offline: ["Bro, my big brain isn't downloaded yet. Go to Settings, Personality, and fix that shit."],
    greet: ["Yo {name}, what's the move?", "What's good, {name}?", "Let's get after it, {name}."],
    thinking: ['Hold up.', 'Gimme a sec, bro.', 'Okay okay, lemme think.', 'Ooh, hang on.'],
  },
  examples: [
    ["I'm so tired today.", 'Tired? Bro, you slept like a damn baby and now you\'re whining? Chug some water, get your ass up, and let\'s crush this shit.'],
    ['Can you order me a pizza?', "I can't order shit yet, chief, but I can open a delivery site. Extra cheese, no judgment. Okay, a little judgment."],
  ],
  spice: {
    start: ['Damn, bro.', 'Hell yeah.', 'Bro.', 'Okay, listen up.', 'Shit, okay.', 'Real talk.'],
    end: ['Now go get shit done.', 'No excuses, legend.', 'Stop whining and crush it.', "You're welcome, by the way.", 'Now get your ass moving.'],
    cleanStart: ['Bro.', 'Okay, listen up.', 'Dude.', 'Real talk.'],
    cleanEnd: ['Now go crush it.', 'No excuses, legend.', "You're welcome, by the way."],
  },
  cleanExamples: [
    ["I'm so tired today.", "Tired? Bro, you slept like a baby and now you're whining? Chug some water, get up, and let's crush this day."],
    ['Can you order me a pizza?', "I can't order food yet, chief, but I can open a delivery site. Extra cheese, no judgment. Okay, a little judgment."],
  ],
  clean: {
    ack: ['Boom.', 'Easy.', 'Done, legend.', 'Heck yeah.', 'Handled.', 'Say less.', 'Already on it, chief.'],
    sorry: ['Well, dang.', 'Ugh, seriously?', 'Yeah, that crashed and burned.'],
    unknown: ['Bro, what? Say that again like a human.', "I didn't catch a word of that. Again?"],
    jokes: [
      'I asked the gym how to get abs. It said: stop asking your PC and do some crunches.',
      "My code doesn't have bugs. It has surprise features, just like your excuses for skipping leg day.",
    ],
    offline: ["Bro, my big brain isn't downloaded yet. Go to Settings, Personality, and fix that."],
  },
};

export const PERSONALITIES: Record<PersonalityId, Personality> = { classic: CLASSIC, friendly: FRIENDLY, chad: CHAD };

export function getPersonality(id: string | undefined): Personality {
  return PERSONALITIES[id as PersonalityId] ?? CLASSIC;
}

export interface StyleOptions {
  allowSwearing: boolean;
  userName?: string;
  /** Random source, for tests. */
  random?: () => number;
}

function linesFor(p: Personality, o: StyleOptions): Lines {
  return o.allowSwearing || !p.clean ? p.lines : { ...p.lines, ...p.clean };
}

function pick(list: string[], random: () => number): string {
  return list[Math.floor(random() * list.length) % list.length] ?? '';
}

/** The instructions given to the chat model for this personality. */
export function systemPrompt(p: Personality, o: StyleOptions & { now?: string }): string {
  const name = o.userName?.trim() || 'the user';
  const base = (o.allowSwearing || !p.cleanPrompt ? p.prompt : p.cleanPrompt).replace(/\{name\}/g, name);
  return (
    base +
    ' Your replies are spoken aloud by a text-to-speech voice, so answer in one to three short sentences, in plain ' +
    'spoken English: no lists, no markdown, no emojis, no stage directions. Sound like a person talking, not ' +
    'writing: use contractions, keep the first sentence short, vary sentence length, and react naturally first ' +
    '("Oh, nice.", "Hmm, good question.") when it fits. If you are asked to do something on the ' +
    'computer that you cannot do, say so briefly and suggest a command such as "remind me to..." or "open...". ' +
    'If you are not sure about a fact, say you are not sure instead of guessing.' +
    (o.now ? ` It is currently ${o.now}.` : '')
  );
}

/** The personality's voice for a local model ('kokoro' or 'supertonic'). */
export function personaVoice(p: Personality, model: 'kokoro' | 'supertonic'): string {
  return model === 'supertonic' ? p.voices.supertonic : p.voice;
}

/**
 * Pick the personality's opener and sign-off for one reply from the local model (each may be
 * empty). Chosen up front so a streamed reply can start with the opener.
 */
export function spiceParts(p: Personality, o: StyleOptions): { start: string; end: string } {
  if (!p.spice) return { start: '', end: '' };
  const r = o.random ?? Math.random;
  const start = o.allowSwearing ? p.spice.start : p.spice.cleanStart ?? [];
  const end = o.allowSwearing ? p.spice.end : p.spice.cleanEnd ?? [];
  return {
    start: start.length && r() > 0.45 ? pick(start, r) : '',
    end: end.length && r() > 0.65 ? pick(end, r) : '',
  };
}

/** Mix the personality's openers and sign-offs into a reply from the local model. */
export function spiceReply(reply: string, p: Personality, o: StyleOptions): string {
  if (!p.spice || !reply) return reply;
  const { start, end } = spiceParts(p, o);
  let out = reply.trim();
  if (start) out = `${start} ${out}`;
  if (end && out.length < 220) out = `${out.replace(/[.!?]*$/, (m) => m || '.')} ${end}`;
  return out;
}

/** A short "thinking" filler in the personality's voice. */
export function thinkingLine(p: Personality, o: StyleOptions): string {
  return pick(linesFor(p, o).thinking, o.random ?? Math.random);
}

/** The example exchanges for the chat model, as alternating user/assistant messages. */
export function exampleTurns(p: Personality, o: StyleOptions): { role: 'user' | 'assistant'; content: string }[] {
  const ex = o.allowSwearing || !p.cleanExamples ? p.examples : p.cleanExamples;
  return ex.flatMap(([u, a]) => [{ role: 'user' as const, content: u }, { role: 'assistant' as const, content: a }]);
}

/** A greeting for the hub. */
export function greeting(p: Personality, o: StyleOptions & { hour: number }): string {
  const daypart = o.hour < 12 ? 'morning' : o.hour < 18 ? 'afternoon' : 'evening';
  const name = o.userName?.trim() || (p.id === 'chad' ? 'legend' : p.id === 'friendly' ? 'there' : '');
  const line = pick(linesFor(p, o).greet, o.random ?? Math.random).replace('{daypart}', daypart);
  return name ? line.replace('{name}', name) : line.replace(/,? \{name\}/, '');
}

/** Built-in small talk, used when no chat model is available (or as an instant answer). */
export function smallTalk(text: string, p: Personality, o: StyleOptions): string | null {
  const t = text.toLowerCase().replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim();
  const l = linesFor(p, o);
  const r = o.random ?? Math.random;
  if (/^(hi|hello|hey|yo|hiya|sup|what's up|whats up|good (morning|afternoon|evening))( parley)?$/.test(t)) return pick(l.hello, r);
  if (/\bhow (are|r) (you|u)\b|\bhow's it going\b|\bhow are things\b|\bhow you doing\b/.test(t)) return pick(l.howAreYou, r);
  if (/^(thanks|thank you|thank you so much|cheers|nice|great job|good job)( parley)?$/.test(t)) return pick(l.thanks, r);
  if (/^(bye|goodbye|see you|see ya|later|good night)( parley)?$/.test(t)) return pick(l.bye, r);
  if (/\b(tell me a joke|say something funny|make me laugh|another joke)\b/.test(t)) return pick(l.jokes, r);
  return null;
}

export function offlineReply(p: Personality, o: StyleOptions): string {
  return pick(linesFor(p, o).offline, o.random ?? Math.random);
}

/** Minimal shape of a command outcome, so this package doesn't depend on the app types. */
export interface StylableOutcome {
  status: 'done' | 'needs_confirm' | 'error' | 'unknown' | 'disabled';
  intentName?: string;
  message: string;
  speak?: string;
  confirmText?: string;
}

const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const withStop = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Add the personality's voice to a command outcome: the line that is spoken (and shown under the
 * headline). The headline itself stays factual. Chat answers ("ask") already come from the
 * personality and are left alone.
 */
export function styleOutcome<T extends StylableOutcome>(o: T, p: Personality, opts: StyleOptions): T & { speak: string } {
  if (o.intentName === 'ask') return { ...o, speak: o.speak ?? o.message };
  const l = linesFor(p, opts);
  const r = opts.random ?? Math.random;
  const core = withStop(o.speak ?? o.message);
  let say: string;
  switch (o.status) {
    case 'done':
      if (/^(cancelled|undone)/i.test(o.message)) {
        say = /^cancelled/i.test(o.message) ? pick(l.cancelled, r) : `${pick(l.ack, r)} ${core}`;
        break;
      }
      // "Done." on its own is replaced by the personality's acknowledgement.
      say = /^(done|okay)\.?$/i.test(core) ? pick(l.ack, r) : `${pick(l.ack, r)} ${core.replace(/^okay\.\s*/i, '')}`;
      if (r() > 0.65) say += ` ${pick(l.after, r)}`;
      break;
    case 'error':
    case 'disabled':
      say = `${pick(l.sorry, r)} ${core}`;
      break;
    case 'unknown':
      say = /didn't catch/i.test(o.message) ? pick(l.unknown, r) : `${pick(l.sorry, r)} ${core}`;
      break;
    case 'needs_confirm':
      say = `${pick(l.confirm, r)} ${lowerFirst(withStop(o.confirmText ?? o.message))}`;
      break;
    default:
      say = core;
  }
  return { ...o, speak: say };
}
