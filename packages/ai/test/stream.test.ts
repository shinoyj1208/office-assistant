import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAICompatibleEngine, PERSONALITIES, SentenceStream, thinkingLine } from '../src';

/** Feed text a few characters at a time, like a token stream. */
function feed(text: string, opts?: ConstructorParameters<typeof SentenceStream>[1], step = 3) {
  const out: string[] = [];
  const s = new SentenceStream((x) => out.push(x), opts);
  for (let i = 0; i < text.length; i += step) s.push(text.slice(i, i + step));
  s.end();
  return out;
}

describe('SentenceStream', () => {
  it('emits each sentence as soon as it is complete', () => {
    const out: string[] = [];
    const s = new SentenceStream((x) => out.push(x));
    s.push('Oh, nice. That');
    expect(out).toEqual(['Oh, nice.']);
    s.push(' sounds great! Want');
    expect(out).toEqual(['Oh, nice.', 'That sounds great!']);
    s.push(' more?');
    expect(out).toHaveLength(2); // could still be "more?!" or "more?\"" — wait for more text or the end
    expect(s.end()).toBe('Oh, nice. That sounds great! Want more?');
  });

  it('does not split decimals, abbreviations or initials', () => {
    expect(feed('Version 4.5 is out. Dr. Lee said e.g. tomorrow works. J. R. R. Tolkien wrote it.')).toEqual([
      'Version 4.5 is out.', 'Dr. Lee said e.g. tomorrow works.', 'J. R. R. Tolkien wrote it.',
    ]);
  });

  it('drops think blocks, markdown and stage directions', () => {
    expect(feed('<think>the user wants a joke</think>**Sure** *grins* here goes. Why did the chicken cross the road?')).toEqual([
      'Sure here goes.', 'Why did the chicken cross the road?',
    ]);
  });

  it('waits for a think block to close', () => {
    const out: string[] = [];
    const s = new SentenceStream((x) => out.push(x));
    s.push('<think>Hmm. Let me reason. ');
    expect(out).toEqual([]);
    s.push('Done.</think>Hello there. ');
    expect(out).toEqual(['Hello there.']);
  });

  it('stops at the sentence limit and says so', () => {
    const onLimit = vi.fn();
    const out = feed('One. Two. Three. Four. Five.', { maxSentences: 3, onLimit });
    expect(out).toEqual(['One.', 'Two.', 'Three.']);
    expect(onLimit).toHaveBeenCalledTimes(1);
  });

  it('starts a long first sentence at a clause break', () => {
    const long = 'Honestly the best way to get through a long quarterly report without losing your mind entirely, is to break it into small chunks. Easy.';
    const out = feed(long, { earlyClauseChars: 60 });
    expect(out[0]).toMatch(/entirely,$/);
    expect(out[1]).toBe('is to break it into small chunks.');
    expect(out[2]).toBe('Easy.');
  });

  it('finishes a reply cut off mid-sentence', () => {
    expect(feed('That works. And then we')).toEqual(['That works.', 'And then we.']);
  });

  it('treats line breaks as sentence ends', () => {
    expect(feed('Here you go\nFirst thing\n\nSecond thing')).toEqual(['Here you go', 'First thing', 'Second thing.']);
  });
});

describe('thinking lines', () => {
  it('every personality has some, without swearing', () => {
    for (const p of Object.values(PERSONALITIES)) {
      const line = thinkingLine(p, { allowSwearing: false, random: () => 0 });
      expect(line.length).toBeGreaterThan(3);
      expect(line).not.toMatch(/fuck|shit|damn/i);
    }
  });
});

function sse(chunks: string[]) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(c) {
      for (const x of chunks) c.enqueue(enc.encode(x));
      c.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const delta = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;

describe('OpenAICompatibleEngine.stream', () => {
  afterEach(() => vi.unstubAllGlobals());
  const engine = () => new OpenAICompatibleEngine({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' });

  it('parses server-sent events, even split mid-line', async () => {
    const body = delta('Hel') + delta('lo there.') + ': keep-alive\n\n' + delta(' Bye.') + 'data: [DONE]\n\n';
    const fetch = vi.fn(async () => sse([body.slice(0, 17), body.slice(17, 60), body.slice(60)]));
    vi.stubGlobal('fetch', fetch);
    const pieces: string[] = [];
    const text = await engine().stream([{ role: 'user', content: 'hi' }], (d) => pieces.push(d));
    expect(text).toBe('Hello there. Bye.');
    expect(pieces).toEqual(['Hel', 'lo there.', ' Bye.']);
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string).stream).toBe(true);
  });

  it('returns what it has when stopped on purpose', async () => {
    const ctrl = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const enc = new TextEncoder();
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(enc.encode(delta('First. ')));
          init.signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        },
      }), { status: 200 });
    }));
    const text = await engine().stream([{ role: 'user', content: 'hi' }], () => ctrl.abort(), { signal: ctrl.signal });
    expect(text).toBe('First. ');
  });

  it('reports server errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 401 })));
    await expect(engine().stream([{ role: 'user', content: 'hi' }], () => {})).rejects.toThrow(/answered 401/);
  });
});
