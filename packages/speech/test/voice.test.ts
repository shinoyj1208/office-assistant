import { describe, expect, it } from 'vitest';
import { prepareForSpeech, splitForSpeech } from '../src/voice';
import { splitLongAudio } from '../src/whisper';
import { trimSilence } from '../src/audio';

describe('splitForSpeech', () => {
  it('splits sentences and keeps decimals whole', () => {
    expect(splitForSpeech('Version 4.5 is out. Want me to open it? Sure!')).toEqual(['Version 4.5 is out.', 'Want me to open it?', 'Sure!']);
  });
  it('keeps a short opener separate so speech starts sooner', () => {
    expect(splitForSpeech('Done. Reminder set for 4 PM.')).toEqual(['Done.', 'Reminder set for 4 PM.']);
    expect(splitForSpeech('Ok. Opening Teams.')).toEqual(['Ok. Opening Teams.']);
  });
  it('breaks very long sentences at commas', () => {
    const long = Array.from({ length: 12 }, (_, i) => `item number ${i} on the list`).join(', ') + '.';
    const parts = splitForSpeech(long, 120);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long);
  });
  it('turns line breaks into pauses and drops markdown symbols', () => {
    expect(splitForSpeech('**Unread:**\n- Budget review\n- Lunch')).toEqual(['Unread: Budget review.', 'Lunch']);
  });
  it('returns nothing for empty text', () => {
    expect(splitForSpeech('   ')).toEqual([]);
  });
});

describe('prepareForSpeech', () => {
  it('reads times and app words naturally', () => {
    expect(prepareForSpeech('Reminder set for tomorrow 4:00 PM.')).toBe('Reminder set for tomorrow 4 PM.');
    expect(prepareForSpeech('Added to your to-do list.')).toBe('Added to your to do list.');
    expect(prepareForSpeech('Opened https://example.com/a?b=1 for you.')).toBe('Opened the link for you.');
  });
});

describe('splitLongAudio', () => {
  it('leaves short audio alone', () => {
    expect(splitLongAudio(new Float32Array(16000 * 10))).toHaveLength(1);
  });
  it('splits long audio at a quiet point under 28 seconds', () => {
    const a = new Float32Array(16000 * 60);
    for (let i = 0; i < a.length; i++) a[i] = Math.sin(i / 7) * 0.3;
    a.fill(0, 16000 * 25, 16000 * 25.5); // a pause at 25 s
    const parts = splitLongAudio(a);
    expect(parts.length).toBe(3);
    expect(parts[0].length / 16000).toBeGreaterThan(24.9);
    expect(parts[0].length / 16000).toBeLessThan(25.6);
    expect(parts.reduce((n, p) => n + p.length, 0)).toBe(a.length);
  });
});

describe('trimSilence (adaptive)', () => {
  it('keeps quiet speech in a silent room', () => {
    const a = new Float32Array(48000);
    for (let i = 16000; i < 32000; i++) a[i] = Math.sin(i / 5) * 0.008; // very quiet talker
    expect(trimSilence(a).length).toBeGreaterThan(16000);
  });
  it('trims steady background hum around speech', () => {
    const a = new Float32Array(64000);
    for (let i = 0; i < a.length; i++) a[i] = Math.sin(i / 3) * 0.01; // hum
    for (let i = 24000; i < 40000; i++) a[i] += Math.sin(i / 5) * 0.3;
    const t = trimSilence(a);
    expect(t.length).toBeLessThan(28000);
    expect(t.length).toBeGreaterThan(16000);
  });
});
