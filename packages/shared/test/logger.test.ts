import { describe, expect, it } from 'vitest';
import { Logger, redact } from '../src';

describe('logger redaction', () => {
  it('never writes transcripts, mail bodies or tokens', () => {
    const lines: string[] = [];
    const log = new Logger((l) => lines.push(l));
    log.info('dictation', { transcript: 'secret words', body: 'mail body', token: 'abc', ms: 120 });
    log.info('auth', { header: 'Bearer eyJhbGciOiJ.eyJzdWIiOiIx.c2lnbmF0dXJl' });
    const out = lines.join('\n');
    expect(out).not.toContain('secret words');
    expect(out).not.toContain('mail body');
    expect(out).not.toContain('eyJhbGciOiJ');
    expect(out).toContain('"ms":120');
  });
  it('keeps safe fields', () => {
    expect(redact({ intent: 'open_app', durationMs: 5 })).toEqual({ intent: 'open_app', durationMs: 5 });
  });
});
