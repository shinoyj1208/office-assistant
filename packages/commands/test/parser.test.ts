import { describe, expect, it } from 'vitest';
import { formatWhen, parseRules, validateIntent } from '../src';
import { NOW, SAMPLES, TZ } from './utterances';

const ctx = {
  now: NOW,
  timeZone: TZ,
  searchEngine: 'bing' as const,
  siteShortcuts: [{ name: 'company intranet', url: 'https://intranet.example.com' }],
};

describe('rule parser regression suite', () => {
  for (const s of SAMPLES) {
    it(s.say, () => {
      const r = parseRules(s.say, ctx);
      if (s.expect === null) return expect(r).toBeNull();
      if (s.expect === 'incomplete') return expect(r).toBe('incomplete');
      expect(r).toMatchObject(s.expect);
      // Everything the rules produce must pass schema validation.
      expect(validateIntent(r).ok).toBe(true);
    });
  }
});

describe('date parsing', () => {
  it('sets 4 PM today and echoes it', () => {
    const r = parseRules('remind me to send the report at 4 PM', ctx) as { when: string };
    expect(r.when).toBe('2026-12-11T16:00:00.000Z');
    expect(formatWhen(new Date(r.when), NOW, TZ)).toBe('today 4:00 PM');
  });
  it('moves a time that already passed to tomorrow', () => {
    const r = parseRules('remind me to stand up at 9 am', ctx) as { when: string };
    expect(r.when).toBe('2026-12-12T09:00:00.000Z');
  });
  it('defaults a date-only reminder to 9 AM', () => {
    const r = parseRules('remind me tomorrow to book the room', ctx) as { when: string };
    expect(r.when).toBe('2026-12-12T09:00:00.000Z');
  });
  it('respects the user time zone', () => {
    const r = parseRules('remind me to call home at 4 pm', { ...ctx, timeZone: 'Asia/Kolkata' }) as { when: string };
    expect(r.when).toBe('2026-12-11T10:30:00.000Z');
    expect(formatWhen(new Date(r.when), NOW, 'Asia/Kolkata')).toBe('today 4:00 PM');
  });
});

describe('schema validation', () => {
  it('rejects unknown intents', () => {
    expect(validateIntent({ name: 'delete_everything' }).ok).toBe(false);
  });
  it('rejects unknown parameters', () => {
    expect(validateIntent({ name: 'open_app', appName: 'Teams', admin: true }).ok).toBe(false);
  });
  it('rejects non-https URLs', () => {
    expect(validateIntent({ name: 'open_url', url: 'http://example.com' }).ok).toBe(false);
    expect(validateIntent({ name: 'open_url', url: 'file:///C:/Windows' }).ok).toBe(false);
    expect(validateIntent({ name: 'open_url', url: 'https://example.com' }).ok).toBe(true);
  });
  it('accepts JSON strings from a provider', () => {
    expect(validateIntent('{"name":"ask","prompt":"hi"}').ok).toBe(true);
    expect(validateIntent('not json').ok).toBe(false);
  });
});
