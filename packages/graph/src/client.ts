// Microsoft Graph client: mail, To Do, calendar (Section 9). Plain fetch.
// 401 -> one forced silent refresh then re-sign-in; 429/503 -> honour Retry-After (Section 9.4).
import type { MailItem, TodoItem } from '@parley/shared';

const GRAPH = 'https://graph.microsoft.com/v1.0';

export class GraphError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Thrown for network failures, so callers can queue work for later (offline). */
export class GraphNetworkError extends Error {}

export interface TokenSource {
  /** Get an access token. `forceRefresh` asks for a fresh one after a 401. */
  getToken(forceRefresh?: boolean): Promise<string>;
}

export interface GraphClientOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

interface GraphMessage {
  id: string;
  subject?: string;
  bodyPreview?: string;
  receivedDateTime: string;
  webLink?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
}

interface GraphTask {
  id: string;
  title: string;
  status: string;
  dueDateTime?: { dateTime: string; timeZone: string };
  reminderDateTime?: { dateTime: string; timeZone: string };
  isReminderOn?: boolean;
}

const MAIL_FIELDS = 'id,subject,bodyPreview,receivedDateTime,from,webLink';

function toMail(m: GraphMessage): MailItem {
  return {
    id: m.id,
    from: m.from?.emailAddress?.name || m.from?.emailAddress?.address || 'Unknown sender',
    fromAddress: m.from?.emailAddress?.address ?? '',
    subject: m.subject ?? '',
    preview: m.bodyPreview ?? '',
    received: m.receivedDateTime,
    webLink: m.webLink,
  };
}

/** Graph returns dateTimeTimeZone without an offset; we always write UTC. */
function fromGraphDate(d?: { dateTime: string; timeZone: string }): string | undefined {
  if (!d) return undefined;
  const iso = /Z|[+-]\d\d:\d\d$/.test(d.dateTime) ? d.dateTime : `${d.dateTime}${d.timeZone?.toUpperCase() === 'UTC' ? 'Z' : ''}`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

function toGraphDate(iso: string) {
  return { dateTime: new Date(iso).toISOString().replace('Z', ''), timeZone: 'UTC' };
}

function toTodo(listId: string, t: GraphTask): TodoItem {
  return {
    id: t.id,
    listId,
    title: t.title,
    due: fromGraphDate(t.dueDateTime),
    reminder: t.isReminderOn ? fromGraphDate(t.reminderDateTime) : undefined,
    completed: t.status === 'completed',
    source: 'graph',
  };
}

export class GraphClient {
  private fetchImpl: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;
  private defaultListId: string | null = null;

  constructor(private tokens: TokenSource, opts: GraphClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((...a) => fetch(...a));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  async request<T>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.tokens.getToken(refreshed);
      let res: Response;
      try {
        res = await this.fetchImpl(path.startsWith('http') ? path : GRAPH + path, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extraHeaders },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (e) {
        throw new GraphNetworkError(`Network error: ${(e as Error).message}`);
      }
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        continue;
      }
      if ((res.status === 429 || res.status === 503) && attempt < this.maxRetries) {
        const ra = Number(res.headers.get('Retry-After'));
        await this.sleep(Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2 ** attempt * 1000, 30_000));
        continue;
      }
      if (!res.ok) {
        let msg = `Microsoft Graph error ${res.status}`;
        let code: string | undefined;
        try {
          const j = (await res.json()) as { error?: { code?: string; message?: string } };
          code = j.error?.code;
          if (j.error?.message) msg = `${msg}: ${j.error.message}`;
        } catch { /* ignore */ }
        throw new GraphError(res.status, msg, code);
      }
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
  }

  // ---- profile ----
  me() {
    return this.request<{ displayName: string; userPrincipalName: string; mail?: string }>('GET', '/me?$select=displayName,userPrincipalName,mail');
  }

  // ---- mail ----
  async listUnread(limit = 5): Promise<MailItem[]> {
    // Graph requires $orderby properties to appear first in $filter.
    const q = `$filter=${encodeURIComponent('receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false')}&$top=${limit}&$select=${MAIL_FIELDS}&$orderby=receivedDateTime desc`;
    const r = await this.request<{ value: GraphMessage[] }>('GET', `/me/mailFolders/inbox/messages?${q}`);
    return r.value.map(toMail);
  }

  async searchMail(query: string, limit = 8): Promise<MailItem[]> {
    const safe = query.replace(/["\\]/g, ' ').trim();
    const fromMatch = /^from\s+(.+)$/i.exec(safe);
    const search = fromMatch ? `from:${fromMatch[1]}` : safe;
    const r = await this.request<{ value: GraphMessage[] }>(
      'GET',
      `/me/messages?$search=${encodeURIComponent(`"${search}"`)}&$top=${limit}&$select=${MAIL_FIELDS}`,
    );
    return r.value.map(toMail).sort((a, b) => b.received.localeCompare(a.received));
  }

  async latestFrom(name: string): Promise<MailItem | null> {
    const safe = name.replace(/["\\]/g, ' ').trim();
    const r = await this.request<{ value: GraphMessage[] }>(
      'GET',
      `/me/mailFolders/inbox/messages?$search=${encodeURIComponent(`"from:${safe}"`)}&$top=10&$select=${MAIL_FIELDS}`,
    );
    const items = r.value.map(toMail).sort((a, b) => b.received.localeCompare(a.received));
    return items[0] ?? null;
  }

  async createReplyDraft(messageId: string, comment: string): Promise<{ draftId: string }> {
    const r = await this.request<{ id: string }>('POST', `/me/messages/${encodeURIComponent(messageId)}/createReply`, { comment });
    return { draftId: r.id };
  }

  async createDraft(to: string, subject: string, body: string): Promise<{ draftId: string }> {
    const r = await this.request<{ id: string }>('POST', '/me/messages', {
      subject,
      body: { contentType: 'Text', content: body },
      toRecipients: to ? [{ emailAddress: { address: to } }] : [],
    });
    return { draftId: r.id };
  }

  deleteMessage(id: string) {
    return this.request<void>('DELETE', `/me/messages/${encodeURIComponent(id)}`);
  }

  // ---- To Do ----
  async getDefaultListId(): Promise<string> {
    if (this.defaultListId) return this.defaultListId;
    const r = await this.request<{ value: { id: string; wellknownListName?: string; displayName: string }[] }>('GET', '/me/todo/lists');
    const list = r.value.find((l) => l.wellknownListName === 'defaultList') ?? r.value[0];
    if (!list) throw new GraphError(404, 'No Microsoft To Do list found.');
    this.defaultListId = list.id;
    return list.id;
  }

  async listTasks(includeCompleted = false): Promise<TodoItem[]> {
    const listId = await this.getDefaultListId();
    const filter = includeCompleted ? '' : `&$filter=${encodeURIComponent("status ne 'completed'")}`;
    const r = await this.request<{ value: GraphTask[] }>('GET', `/me/todo/lists/${listId}/tasks?$top=50${filter}`);
    return r.value.map((t) => toTodo(listId, t));
  }

  async createTask(input: { title: string; due?: string; reminder?: string }): Promise<TodoItem> {
    const listId = await this.getDefaultListId();
    const body: Record<string, unknown> = { title: input.title };
    if (input.due) body.dueDateTime = toGraphDate(input.due);
    if (input.reminder) {
      body.isReminderOn = true;
      body.reminderDateTime = toGraphDate(input.reminder);
    }
    const t = await this.request<GraphTask>('POST', `/me/todo/lists/${listId}/tasks`, body);
    return toTodo(listId, t);
  }

  setTaskStatus(listId: string, taskId: string, completed: boolean) {
    return this.request<GraphTask>('PATCH', `/me/todo/lists/${listId}/tasks/${taskId}`, { status: completed ? 'completed' : 'notStarted' });
  }

  deleteTask(listId: string, taskId: string) {
    return this.request<void>('DELETE', `/me/todo/lists/${listId}/tasks/${taskId}`);
  }

  // ---- Calendar (optional feature) ----
  createEvent(subject: string, startIso: string, endIso: string, reminderMinutes = 15) {
    return this.request<{ id: string }>('POST', '/me/events', {
      subject,
      start: toGraphDate(startIso),
      end: toGraphDate(endIso),
      isReminderOn: true,
      reminderMinutesBeforeStart: reminderMinutes,
    });
  }
}
