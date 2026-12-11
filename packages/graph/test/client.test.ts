import { describe, expect, it, vi } from 'vitest';
import { GraphClient, GraphError, GraphNetworkError } from '../src';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

describe('GraphClient', () => {
  it('refreshes the token once on 401', async () => {
    const getToken = vi.fn(async (force?: boolean) => (force ? 'fresh' : 'stale'));
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(401, { error: { code: 'InvalidAuthenticationToken' } }))
      .mockResolvedValueOnce(json(200, { displayName: 'A', userPrincipalName: 'a@x.com' }));
    const g = new GraphClient({ getToken }, { fetch });
    await g.me();
    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh');
  });

  it('honours Retry-After on 429', async () => {
    const sleep = vi.fn(async () => {});
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(429, {}, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(json(200, { value: [] }));
    const g = new GraphClient({ getToken: async () => 't' }, { fetch, sleep });
    expect(await g.listUnread(3)).toEqual([]);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('raises GraphError with the service message', async () => {
    const fetch = vi.fn().mockResolvedValue(json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }));
    const g = new GraphClient({ getToken: async () => 't' }, { fetch });
    await expect(g.listUnread()).rejects.toBeInstanceOf(GraphError);
  });

  it('raises GraphNetworkError when offline', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const g = new GraphClient({ getToken: async () => 't' }, { fetch });
    await expect(g.me()).rejects.toBeInstanceOf(GraphNetworkError);
  });

  it('creates a task with a UTC reminder on the default list', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, { value: [{ id: 'L1', wellknownListName: 'defaultList', displayName: 'Tasks' }] }))
      .mockResolvedValueOnce(json(201, { id: 'T1', title: 'Send report', status: 'notStarted', isReminderOn: true, reminderDateTime: { dateTime: '2026-12-11T16:00:00.0000000', timeZone: 'UTC' } }));
    const g = new GraphClient({ getToken: async () => 't' }, { fetch });
    const t = await g.createTask({ title: 'Send report', reminder: '2026-12-11T16:00:00.000Z' });
    expect(t.reminder).toBe('2026-12-11T16:00:00.000Z');
    const body = JSON.parse(fetch.mock.calls[1][1].body);
    expect(body).toMatchObject({ title: 'Send report', isReminderOn: true, reminderDateTime: { timeZone: 'UTC' } });
  });
});
