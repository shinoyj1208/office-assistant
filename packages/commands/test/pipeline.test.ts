import { describe, expect, it, vi } from 'vitest';
import { MockProvider } from '@parley/ai';
import { DEFAULT_SETTINGS, type Settings } from '@parley/shared';
import { CommandPipeline, type ExecutorDeps } from '../src';
import { NOW } from './utterances';

function make(overrides: Partial<Settings> = {}) {
  const settings: Settings = { ...DEFAULT_SETTINGS, timeZone: 'UTC', ...overrides };
  const undoCreate = vi.fn(async () => {});
  const deps: ExecutorDeps = {
    settings: () => settings,
    provider: () => new MockProvider(() => 'UTC'),
    platform: { openApp: vi.fn(async (n: string) => n), openUrl: vi.fn(async () => {}) },
    todos: {
      create: vi.fn(async () => ({ undo: undoCreate })),
      list: vi.fn(async () => [{ id: '1', listId: 'l', title: 'Buy printer paper', completed: false, source: 'graph' as const }]),
      complete: vi.fn(async () => ({ undo: async () => {} })),
    },
    mail: {
      listUnread: vi.fn(async () => [{ id: 'm1', from: 'Priya', fromAddress: 'p@x.com', subject: 'Q4 report', preview: 'Please review the attached draft. Thanks!', received: NOW.toISOString() }]),
      search: vi.fn(async () => []),
      latestFrom: vi.fn(async () => ({ id: 'm1', from: 'Priya', fromAddress: 'p@x.com', subject: 'Q4', preview: '', received: NOW.toISOString() })),
      createReplyDraft: vi.fn(async () => ({ draftId: 'd1' })),
      deleteMessage: vi.fn(async () => {}),
    },
    now: () => NOW,
  };
  return { pipeline: new CommandPipeline(deps), deps, undoCreate };
}

describe('command pipeline', () => {
  it('creates a reminder, echoes the time and can undo', async () => {
    const { pipeline, deps, undoCreate } = make();
    const o = await pipeline.run('Remind me to send the report at 4 PM.');
    expect(o.status).toBe('done');
    expect(o.message).toBe('Reminder set for today 4:00 PM');
    expect(deps.todos.create).toHaveBeenCalledWith({ title: 'Send the report', due: '2026-12-11T16:00:00.000Z', reminder: '2026-12-11T16:00:00.000Z' });
    const u = await pipeline.undo(o.id);
    expect(u.status).toBe('done');
    expect(undoCreate).toHaveBeenCalled();
  });

  it('never sends mail in the MVP', async () => {
    const { pipeline } = make();
    const o = await pipeline.run('send an email to Sam saying hello');
    expect(o.status).toBe('disabled');
  });

  it('asks for confirmation when confirm level is "all"', async () => {
    const { pipeline, deps } = make({ confirmLevel: 'all' });
    const o = await pipeline.run('open teams');
    expect(o.status).toBe('needs_confirm');
    expect(o.confirmText).toContain('teams');
    expect(deps.platform.openApp).not.toHaveBeenCalled();
    const c = await pipeline.confirm(o.id, true);
    expect(c.status).toBe('done');
    expect(deps.platform.openApp).toHaveBeenCalledWith('teams');
  });

  it('respects feature switches', async () => {
    const { pipeline } = make({ features: { ...DEFAULT_SETTINGS.features, mail: false } });
    const o = await pipeline.run('summarize my unread mail');
    expect(o.status).toBe('disabled');
  });

  it('drafts a reply without sending', async () => {
    const { pipeline, deps } = make();
    const o = await pipeline.run('Draft a reply to the last email from Priya saying I will review it tomorrow');
    expect(o.status).toBe('done');
    expect(deps.mail.createReplyDraft).toHaveBeenCalledWith('m1', 'I will review it tomorrow.');
  });

  it('summarizes unread mail locally', async () => {
    const { pipeline } = make();
    const o = await pipeline.run('summarize my mail');
    expect(o.lines?.[0]).toBe('Priya: Q4 report — Please review the attached draft.');
  });

  it('falls back to the provider for questions', async () => {
    const { pipeline } = make();
    const o = await pipeline.run('what is 12 times 7?');
    expect(o.intentName).toBe('ask');
    expect(o.message).toBe("That's 84.");
  });

  it('completes the best-matching to-do', async () => {
    const { pipeline, deps } = make();
    const o = await pipeline.run('mark printer paper as done');
    expect(o.status).toBe('done');
    expect(deps.todos.complete).toHaveBeenCalled();
  });
});

describe('streamed answers', () => {
  it('passes onSentence to the provider for questions', async () => {
    const { pipeline, deps } = make();
    const provider = new MockProvider(() => 'UTC');
    const ask = vi.spyOn(provider, 'ask');
    deps.provider = () => provider;
    const onSentence = vi.fn();
    const o = await pipeline.run('why is the sky blue', { onSentence });
    expect(o.intentName).toBe('ask');
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ onSentence }));
  });
});
