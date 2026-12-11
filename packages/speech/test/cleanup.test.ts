import { describe, expect, it } from 'vitest';
import { cleanTranscript, trimSilence } from '../src';

describe('cleanTranscript', () => {
  it('removes fillers, fixes case and punctuation', () => {
    expect(cleanTranscript(' um so i think uh we should ship it')).toBe('So I think we should ship it.');
  });
  it('drops non-speech tags', () => {
    expect(cleanTranscript('[BLANK_AUDIO]')).toBe('');
    expect(cleanTranscript('(music) hello there')).toBe('Hello there.');
  });
  it('collapses stutters and capitalises sentences', () => {
    expect(cleanTranscript('the the report is done. next we review')).toBe('The report is done. Next we review.');
  });
  it('turns times written with a dot into clock times', () => {
    expect(cleanTranscript('Call Priya at 4.30 tomorrow')).toBe('Call Priya at 4:30 tomorrow.');
    expect(cleanTranscript('the meeting is 10.15 a.m. on friday')).toBe('The meeting is 10:15 AM on friday.');
    expect(cleanTranscript('revenue grew 4.5 percent')).toBe('Revenue grew 4.5 percent.');
  });
  it('applies custom vocabulary', () => {
    expect(cleanTranscript('send it to contoso', [{ from: 'contoso', to: 'Contoso Ltd' }])).toBe('Send it to Contoso Ltd.');
  });
});

describe('trimSilence', () => {
  it('returns empty for silence', () => {
    expect(trimSilence(new Float32Array(16000)).length).toBe(0);
  });
  it('keeps the voiced part with padding', () => {
    const a = new Float32Array(48000);
    for (let i = 16000; i < 32000; i++) a[i] = Math.sin(i / 5) * 0.3;
    const t = trimSilence(a);
    expect(t.length).toBeGreaterThan(16000);
    expect(t.length).toBeLessThan(27000); // 1 s of speech plus 300 ms padding each side
  });
});
