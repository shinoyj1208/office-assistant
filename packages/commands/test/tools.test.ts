import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockProvider, OpenAICompatibleEngine, localIsoWithOffset, parseIntentWithTools, type AIProvider, type IntentContext } from '@parley/ai';
import { DEFAULT_SETTINGS, type Settings } from '@parley/shared';
import { CommandPipeline, intentTools, type ExecutorDeps } from '../src';
import { NOW } from './utterances';

describe('intent tools', () => {
  it('builds one tool per allowed intent from the schema', () => {
    const tools = intentTools(['create_reminder', 'ask', 'draft_reply']);
    expect(tools.map((t) => t.name)).toEqual(['create_reminder', 'draft_reply', 'ask']);
    const reminder = tools[0].parameters as { properties: Record<string, { description?: string }>; required: string[] };
    expect(Object.keys(reminder.properties)).toEqual(['title', 'when']);
    expect(reminder.required).toEqual(['title', 'when']);
    expect(reminder.properties.when.description).toMatch(/ISO 8601/);
  });

  it('hides ids the model cannot know', () => {
    const [draft] = intentTools(['draft_reply']);
    expect(Object.keys((draft.parameters as { properties: object }).properties)).toEqual(['from', 'body']);
  });

  it('never offers intents that are not allowed', () => {
    expect(intentTools([]).length).toBe(0);
    expect(intentTools(['ask']).map((t) => t.name)).toEqual(['ask']);
  });
});

describe('localIsoWithOffset', () => {
  it('writes local time with the zone offset', () => {
    const d = new Date('2026-12-11T12:00:00Z');
    expect(localIsoWithOffset(d, 'UTC')).toBe('2026-12-11T12:00:00+00:00');
    expect(localIsoWithOffset(d, 'Asia/Kolkata')).toBe('2026-12-11T17:30:00+05:30');
    expect(localIsoWithOffset(d, 'America/New_York')).toBe('2026-12-11T07:00:00-05:00');
  });
});

const ctx = (allowed: string[]): IntentContext => ({
  now: NOW, timeZone: 'UTC', allowedIntents: allowed, tools: intentTools(allowed as never),
});

function stubFetch(message: unknown, status = 200) {
  const fn = vi.fn(async () => new Response(JSON.stringify(status === 200 ? { choices: [{ message }] } : message), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('parseIntentWithTools', () => {
  afterEach(() => vi.unstubAllGlobals());
  const engine = () => new OpenAICompatibleEngine({ baseUrl: 'https://api.example.com/v1/', apiKey: 'k', model: 'm' });

  it('turns a tool call into an intent and sends the tools', async () => {
    const fetch = stubFetch({ tool_calls: [{ type: 'function', function: { name: 'create_reminder', arguments: '{"title":"Call Priya","when":"2026-12-11T13:00:00+00:00"}' } }] });
    const out = await parseIntentWithTools(engine(), 'remind me after lunch to call priya', ctx(['create_reminder', 'ask']));
    expect(out).toEqual({ name: 'create_reminder', title: 'Call Priya', when: '2026-12-11T13:00:00+00:00' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(init.body as string);
    expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['create_reminder', 'ask']);
    expect(body.messages[0].content).toContain('2026-12-11T');
  });

  it('keeps the tool name authoritative over the arguments', async () => {
    stubFetch({ tool_calls: [{ function: { name: 'ask', arguments: '{"name":"send_mail","prompt":"hi"}' } }] });
    expect(await parseIntentWithTools(engine(), 'hi', ctx(['ask']))).toEqual({ name: 'ask', prompt: 'hi' });
  });

  it('ignores tools that were not offered', async () => {
    stubFetch({ tool_calls: [{ function: { name: 'send_mail', arguments: '{"body":"x"}' } }] });
    expect(await parseIntentWithTools(engine(), 'email sam', ctx(['ask']))).toBeNull();
  });

  it('treats a text answer as a question', async () => {
    stubFetch({ content: 'Sure, what time?' });
    expect(await parseIntentWithTools(engine(), 'remind me later', ctx(['create_reminder', 'ask']))).toEqual({ name: 'ask', prompt: 'remind me later' });
  });

  it('reports a server that rejects tools', async () => {
    stubFetch({ error: { message: 'tools are not supported by this model' } }, 400);
    await expect(parseIntentWithTools(engine(), 'x', ctx(['ask']))).rejects.toThrow(/answered 400.*tool/);
  });
});

describe('pipeline with a tool-calling provider', () => {
  function make(intent: unknown) {
    const settings: Settings = { ...DEFAULT_SETTINGS, timeZone: 'UTC' };
    const base = new MockProvider(() => 'UTC');
    const parseIntent = vi.fn(async () => intent);
    const provider: AIProvider = { ...base, ask: base.ask.bind(base), summarize: base.summarize.bind(base), parseIntent };
    const deps = {
      settings: () => settings,
      provider: () => provider,
      platform: { openApp: vi.fn(async (n: string) => n), openUrl: vi.fn(async () => {}) },
      todos: { create: vi.fn(async () => ({ undo: async () => {} })), list: vi.fn(async () => []), complete: vi.fn() },
      mail: { listUnread: vi.fn(), search: vi.fn(), latestFrom: vi.fn(), createReplyDraft: vi.fn(), deleteMessage: vi.fn() },
      now: () => NOW,
    } as unknown as ExecutorDeps;
    return { pipeline: new CommandPipeline(deps), deps, parseIntent };
  }

  it('runs a model-parsed reminder through the normal checks', async () => {
    const when = new Date(NOW.getTime() + 3 * 3600_000).toISOString();
    const { pipeline, deps, parseIntent } = make({ name: 'create_reminder', title: 'Call Priya', when });
    const o = await pipeline.run('ping me in three hours about calling priya');
    expect(o.status).toBe('done');
    expect(deps.todos.create).toHaveBeenCalledWith({ title: 'Call Priya', due: when, reminder: when });
    const passed = (parseIntent.mock.calls[0] as unknown as [string, IntentContext])[1];
    expect(passed.tools?.some((t) => t.name === 'create_reminder')).toBe(true);
    expect(passed.tools?.some((t) => t.name === 'send_mail')).toBe(false);
  });

  it('refuses a reminder in the past', async () => {
    const { pipeline, deps } = make({ name: 'create_reminder', title: 'Call Priya', when: new Date(NOW.getTime() - 86_400_000).toISOString() });
    const o = await pipeline.run('ping me about calling priya');
    expect(o.status).toBe('unknown');
    expect(o.message).toMatch(/already passed/);
    expect(deps.todos.create).not.toHaveBeenCalled();
  });

  it('still rejects invalid model output', async () => {
    const { pipeline } = make({ name: 'open_url', url: 'http://evil.example.com' });
    const o = await pipeline.run('take me somewhere nice');
    expect(o.message).toMatch(/isn't allowed/);
  });
});
