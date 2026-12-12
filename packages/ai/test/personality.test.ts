import { describe, expect, it } from 'vitest';
import {
  PERSONALITIES, exampleTurns, getPersonality, greeting, smallTalk, spiceReply, styleOutcome, systemPrompt, tidyReply,
} from '../src';

const first = () => 0; // always pick the first line; never add optional extras
const SWEARS = /\b(fuck\w*|shit\w*|damn|hell|ass|crap\w*)\b/i;
const opts = (allowSwearing = true) => ({ allowSwearing, userName: 'Sam', random: first });

describe('styleOutcome', () => {
  const done = { status: 'done' as const, intentName: 'create_todo', message: 'Added to your to-do list', speak: 'Added to your list.' };

  it('wraps a result in each personality without changing the facts', () => {
    expect(styleOutcome(done, PERSONALITIES.classic, opts()).speak).toBe('Of course. Added to your list.');
    expect(styleOutcome(done, PERSONALITIES.friendly, opts()).speak).toBe('Done! Added to your list.');
    expect(styleOutcome(done, PERSONALITIES.chad, opts()).speak).toBe('Boom. Added to your list.');
    // The headline on the card stays factual.
    expect(styleOutcome(done, PERSONALITIES.chad, opts()).message).toBe('Added to your to-do list');
  });

  it('keeps times and names in reminders', () => {
    const o = { status: 'done' as const, intentName: 'create_reminder', message: 'Reminder set for today 4:00 PM', speak: "Okay. I'll remind you today 4:00 PM." };
    expect(styleOutcome(o, PERSONALITIES.classic, opts()).speak).toBe("Of course. I'll remind you today 4:00 PM.");
  });

  it('apologises in Classic and swears in Chad on errors', () => {
    const err = { status: 'error' as const, intentName: 'open_app', message: "I couldn't find an app called Foo." };
    expect(styleOutcome(err, PERSONALITIES.classic, opts()).speak).toBe("I'm terribly sorry. I couldn't find an app called Foo.");
    expect(styleOutcome(err, PERSONALITIES.chad, opts()).speak).toMatch(SWEARS);
    expect(styleOutcome(err, PERSONALITIES.chad, opts(false)).speak).not.toMatch(SWEARS);
  });

  it('uses the personality line when nothing was understood', () => {
    const o = { status: 'unknown' as const, message: "Sorry, I didn't catch a command in that." };
    expect(styleOutcome(o, PERSONALITIES.chad, opts()).speak).toBe('Bro, what? Say that again like a human.');
  });

  it('phrases confirmations and cancellations', () => {
    const c = { status: 'needs_confirm' as const, intentName: 'open_url', message: 'Confirm this action', confirmText: 'Open https://example.com in your browser.' };
    expect(styleOutcome(c, PERSONALITIES.chad, opts()).speak).toBe('Whoa, hold up. You sure? open https://example.com in your browser.');
    const x = { status: 'done' as const, message: 'Cancelled. Nothing was changed.' };
    expect(styleOutcome(x, PERSONALITIES.classic, opts()).speak).toBe('Understood. I have cancelled it.');
  });

  it('leaves chat answers alone', () => {
    const a = { status: 'done' as const, intentName: 'ask', message: 'Hello there.', speak: 'Hello there.' };
    expect(styleOutcome(a, PERSONALITIES.chad, opts()).speak).toBe('Hello there.');
  });
});

describe('clean mode', () => {
  it('Chad never swears anywhere when swearing is off', () => {
    const p = PERSONALITIES.chad;
    const o = opts(false);
    for (let r = 0; r < 1; r += 0.02) { // every line in every list
      const ro = { ...o, random: () => r };
      for (const q of ['hi', 'how are you', 'thanks', 'bye', 'tell me a joke']) expect(smallTalk(q, p, ro)).not.toMatch(SWEARS);
      expect(spiceReply('That works.', p, ro)).not.toMatch(SWEARS);
      expect(styleOutcome({ status: 'error', message: 'Nope.' }, p, ro).speak).not.toMatch(SWEARS);
      expect(styleOutcome({ status: 'done', intentName: 'create_todo', message: 'Added', speak: 'Added to your list.' }, p, ro).speak).not.toMatch(SWEARS);
      expect(styleOutcome({ status: 'done', message: 'Cancelled. Nothing was changed.' }, p, ro).speak).not.toMatch(SWEARS);
      expect(styleOutcome({ status: 'needs_confirm', message: 'Confirm', confirmText: 'Open it.' }, p, ro).speak).not.toMatch(SWEARS);
      expect(greeting(p, { ...ro, hour: 9 })).not.toMatch(SWEARS);
      expect(styleOutcome({ status: 'unknown', message: "I didn't catch that." }, p, ro).speak).not.toMatch(SWEARS);
    }
    expect(systemPrompt(p, o)).toMatch(/do not swear/i);
    expect(exampleTurns(p, o).map((m) => m.content).join(' ')).not.toMatch(SWEARS);
  });

  it('Classic and Friendly never swear', () => {
    for (const p of [PERSONALITIES.classic, PERSONALITIES.friendly]) {
      const all = [...Object.values(p.lines).flat(), p.prompt, p.sample, ...p.examples.flat()].join(' ');
      expect(all).not.toMatch(SWEARS);
    }
  });
});

describe('small talk and greetings', () => {
  it('answers greetings, thanks and jokes in character', () => {
    expect(smallTalk('Hey Parley!', PERSONALITIES.chad, opts())).toBe("Yo! What's up?");
    expect(smallTalk('how are you?', PERSONALITIES.classic, opts())).toMatch(/thank you for asking/);
    expect(smallTalk('tell me a joke', PERSONALITIES.friendly, opts())).toMatch(/skeletons/);
    expect(smallTalk('remind me to call Sam at 4', PERSONALITIES.chad, opts())).toBeNull();
  });

  it('greets by name and time of day', () => {
    expect(greeting(PERSONALITIES.classic, { ...opts(), hour: 9 })).toBe('Good morning, Sam. How may I help?');
    expect(greeting(PERSONALITIES.classic, { ...opts(), userName: '', hour: 20 })).toBe('Good evening. How may I help?');
    expect(greeting(PERSONALITIES.chad, { ...opts(), userName: '', hour: 9 })).toBe("Yo legend, what's the move?");
  });

  it('falls back to Classic for unknown ids', () => {
    expect(getPersonality('professional').id).toBe('classic');
  });

  it('puts the name and voice rules in the chat instructions', () => {
    const s = systemPrompt(PERSONALITIES.friendly, { ...opts(), now: 'Friday 10:30 AM' });
    expect(s).toContain("Sam's personal assistant");
    expect(s).toContain('no markdown');
    expect(s).toContain('It is currently Friday 10:30 AM.');
  });
});

describe('tidyReply', () => {
  it('removes stage directions, markdown and emojis', () => {
    expect(tidyReply('(Laughs) Alright, **settle down**, man 😂. You got this!')).toBe('Alright, settle down, man. You got this!');
  });
  it('keeps at most three sentences and drops a cut-off fragment', () => {
    expect(tidyReply('One. Two! Three? Four.')).toBe('One. Two! Three?');
    expect(tidyReply('That is a great idea. Let me think about the')).toBe('That is a great idea.');
  });
  it('strips a speaker label and thinking blocks', () => {
    expect(tidyReply('<think>hmm</think>Parley: Sure thing.')).toBe('Sure thing.');
  });
});
