// Command pipeline (Section 8.3): rules -> AI fallback -> schema validation -> allow-list and
// risk tier -> confirm if required -> execute -> report.
import type { AIProvider } from '@parley/ai';
import type { CommandOutcome, MailItem, Settings, TodoItem } from '@parley/shared';
import { formatDay, formatWhen } from './dates';
import { bestMatch } from './fuzzy';
import { parseRules } from './parser';
import { intentTools } from './tools';
import { DISABLED_IN_MVP, INTENT_FEATURE, RISK_TIER, type Intent, type IntentOf, validateIntent } from './schema';

export class NotSignedInError extends Error {
  constructor() {
    super('Sign in to your Microsoft account first (Settings > Account).');
  }
}

export type UndoFn = () => Promise<void>;

export interface ExecutorDeps {
  settings(): Settings;
  provider(): AIProvider;
  platform: {
    /** Launch an app by spoken name; resolves to the display name that was opened. */
    openApp(name: string): Promise<string>;
    openUrl(url: string): Promise<void>;
  };
  todos: {
    create(input: { title: string; due?: string; reminder?: string }): Promise<{ undo: UndoFn; note?: string }>;
    list(): Promise<TodoItem[]>;
    complete(item: TodoItem): Promise<{ undo: UndoFn }>;
  };
  mail: {
    listUnread(limit: number): Promise<MailItem[]>;
    search(query: string, limit: number): Promise<MailItem[]>;
    latestFrom(name: string): Promise<MailItem | null>;
    createReplyDraft(messageId: string, comment: string): Promise<{ draftId: string }>;
    deleteMessage(id: string): Promise<void>;
  };
  now?: () => Date;
}

export interface RunOptions {
  onSentence?: (sentence: string) => void;
}

interface Pending {
  intent: Intent;
  utterance: string;
  expires: number;
}

const SEARCH_URL: Record<'bing' | 'google' | 'duckduckgo', string> = {
  bing: 'https://www.bing.com/search?q=',
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
};

let seq = 0;
const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

export class CommandPipeline {
  private pending = new Map<string, Pending>();
  private undos = new Map<string, { fn: UndoFn; expires: number; label: string }>();

  constructor(private deps: ExecutorDeps) {}

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  private outcome(partial: Omit<CommandOutcome, 'id' | 'at'> & { id?: string }): CommandOutcome {
    return { id: partial.id ?? newId(), at: this.now().toISOString(), ...partial };
  }

  allowedIntents(): Intent['name'][] {
    const s = this.deps.settings();
    return (Object.keys(RISK_TIER) as Intent['name'][]).filter((n) => s.features[INTENT_FEATURE[n]] && !DISABLED_IN_MVP.has(n));
  }

  /** Steps 2-4: turn an utterance into a validated intent. */
  async interpret(utterance: string): Promise<{ intent: Intent } | { error: string; incomplete?: boolean }> {
    const s = this.deps.settings();
    const now = this.now();
    const ruled = parseRules(utterance, { now, timeZone: s.timeZone, searchEngine: s.searchEngine, siteShortcuts: s.siteShortcuts });
    if (ruled === 'incomplete') {
      return { error: 'I need a time for that reminder, for example "remind me to call Sam at 3 PM".', incomplete: true };
    }
    let candidate: unknown = ruled;
    if (!candidate) {
      try {
        const allowedIntents = this.allowedIntents();
        candidate = await this.deps.provider().parseIntent(utterance, {
          now, timeZone: s.timeZone, userName: s.userName, allowedIntents, tools: intentTools(allowedIntents),
        });
      } catch (e) {
        return { error: (e as Error).message };
      }
    }
    if (!candidate) return { error: "Sorry, I didn't catch a command in that." };
    const v = validateIntent(candidate);
    if (!v.ok) return { error: `That command isn't allowed (${v.error}).` };
    // A model can misread a date; never set a reminder that would fire immediately for a past time.
    if (v.intent.name === 'create_reminder' && Date.parse(v.intent.when) < now.getTime() - 60_000) {
      return { error: `That time (${formatWhen(new Date(v.intent.when), now, s.timeZone)}) has already passed. When should I remind you?`, incomplete: true };
    }
    return { intent: v.intent };
  }

  /** `onSentence` receives a chat answer sentence by sentence while it is being written. */
  async run(utterance: string, opts: RunOptions = {}): Promise<CommandOutcome> {
    const parsed = await this.interpret(utterance);
    if ('error' in parsed) return this.outcome({ status: parsed.incomplete ? 'unknown' : 'unknown', message: parsed.error, utterance });
    const { intent } = parsed;
    const s = this.deps.settings();

    // Step 5: allow-list and risk tier.
    if (DISABLED_IN_MVP.has(intent.name)) {
      return this.outcome({
        status: 'disabled', intentName: intent.name, utterance,
        message: 'Sending mail is turned off in this version. I can draft it for you to review and send from Outlook instead.',
      });
    }
    if (!s.features[INTENT_FEATURE[intent.name]]) {
      return this.outcome({ status: 'disabled', intentName: intent.name, utterance, message: `That feature is switched off in Settings (${INTENT_FEATURE[intent.name]}).` });
    }
    const tier = RISK_TIER[intent.name];
    if (tier === 2 || (tier === 1 && s.confirmLevel === 'all')) {
      const id = newId();
      this.pending.set(id, { intent, utterance, expires: Date.now() + 120_000 });
      return this.outcome({ id, status: 'needs_confirm', intentName: intent.name, utterance, message: 'Confirm this action', confirmText: this.describe(intent) });
    }
    return this.execute(intent, utterance, opts);
  }

  async confirm(id: string, accept: boolean): Promise<CommandOutcome> {
    const p = this.pending.get(id);
    this.pending.delete(id);
    if (!p || p.expires < Date.now()) return this.outcome({ status: 'error', message: 'That request expired. Please ask again.' });
    if (!accept) return this.outcome({ status: 'done', intentName: p.intent.name, message: 'Cancelled. Nothing was changed.' });
    return this.execute(p.intent, p.utterance);
  }

  async undo(id: string): Promise<CommandOutcome> {
    const u = this.undos.get(id);
    this.undos.delete(id);
    if (!u || u.expires < Date.now()) return this.outcome({ status: 'error', message: 'Too late to undo that one.' });
    try {
      await u.fn();
      return this.outcome({ status: 'done', message: `Undone: ${u.label}` });
    } catch (e) {
      return this.outcome({ status: 'error', message: `Couldn't undo: ${(e as Error).message}` });
    }
  }

  /** Plain description of exactly what an intent will do, for the confirm card. */
  describe(intent: Intent): string {
    const s = this.deps.settings();
    const now = this.now();
    switch (intent.name) {
      case 'open_app': return `Open the app "${intent.appName}".`;
      case 'open_url': return `Open ${intent.url} in your browser.`;
      case 'web_search': return `Search ${intent.engine} for "${intent.query}".`;
      case 'create_reminder': return `Create a reminder "${intent.title}" for ${formatWhen(new Date(intent.when), now, s.timeZone)}.`;
      case 'create_todo': return `Add "${intent.title}" to your to-do list${intent.due ? `, due ${formatDay(new Date(intent.due), now, s.timeZone)}` : ''}.`;
      case 'complete_todo': return `Mark "${intent.title}" as complete.`;
      case 'draft_reply': return `Create a reply draft${intent.from ? ` to the latest email from ${intent.from}` : ''} saying: "${intent.body}". It will not be sent.`;
      case 'send_mail': return `Send an email${intent.to ? ` to ${intent.to}` : ''} saying: "${intent.body}".`;
      default: return `Run "${intent.name}".`;
    }
  }

  /** Register an undo for an action done outside the pipeline (for example a click in the UI). */
  trackUndo(fn: UndoFn, label: string): string {
    return this.registerUndo(fn, label);
  }

  private registerUndo(fn: UndoFn, label: string): string {
    const id = newId();
    this.undos.set(id, { fn, label, expires: Date.now() + 60_000 });
    for (const [k, v] of this.undos) if (v.expires < Date.now()) this.undos.delete(k);
    return id;
  }

  private async execute(intent: Intent, utterance: string, opts: RunOptions = {}): Promise<CommandOutcome> {
    try {
      return await this.dispatch(intent, utterance, opts);
    } catch (e) {
      const err = e as Error;
      return this.outcome({ status: 'error', intentName: intent.name, utterance, message: err.message || 'Something went wrong.' });
    }
  }

  private async dispatch(intent: Intent, utterance: string, opts: RunOptions): Promise<CommandOutcome> {
    const s = this.deps.settings();
    const now = this.now();
    const base = { intentName: intent.name, utterance };
    switch (intent.name) {
      case 'open_app': {
        const name = await this.deps.platform.openApp(intent.appName);
        return this.outcome({ ...base, status: 'done', message: `Opening ${name}`, speak: `Opening ${name}.` });
      }
      case 'open_url': {
        await this.deps.platform.openUrl(intent.url);
        const host = new URL(intent.url).hostname.replace(/^www\./, '');
        return this.outcome({ ...base, status: 'done', message: `Opening ${host}`, speak: `Opening ${host}.` });
      }
      case 'web_search': {
        await this.deps.platform.openUrl(SEARCH_URL[intent.engine] + encodeURIComponent(intent.query));
        return this.outcome({ ...base, status: 'done', message: `Searching for "${intent.query}"`, speak: 'Here are the search results.' });
      }
      case 'create_reminder': return this.createTask(intent, base);
      case 'create_todo': return this.createTask(intent, base);
      case 'list_todos': {
        const items = (await this.deps.todos.list()).filter((t) => !t.completed);
        if (!items.length) return this.outcome({ ...base, status: 'done', message: 'Your to-do list is clear.', speak: 'Your to-do list is clear.' });
        const lines = items.slice(0, 10).map((t) => (t.due ? `${t.title} · ${formatDay(new Date(t.due), now, s.timeZone)}` : t.title));
        return this.outcome({ ...base, status: 'done', message: `${items.length} open to-do${items.length === 1 ? '' : 's'}`, lines, speak: `You have ${items.length} open to-dos. ${items.slice(0, 3).map((t) => t.title).join('. ')}.` });
      }
      case 'complete_todo': {
        const items = (await this.deps.todos.list()).filter((t) => !t.completed);
        const match = bestMatch(intent.title, items, (t) => t.title, 0.55);
        if (!match) return this.outcome({ ...base, status: 'error', message: `I couldn't find a to-do matching "${intent.title}".` });
        const { undo } = await this.deps.todos.complete(match);
        const id = this.registerUndo(undo, `completed "${match.title}"`);
        return this.outcome({ ...base, id, status: 'done', message: `Marked "${match.title}" complete`, undoable: true, speak: 'Done.' });
      }
      case 'list_unread_mail': {
        const mail = await this.deps.mail.listUnread(intent.limit);
        if (!mail.length) return this.outcome({ ...base, status: 'done', message: 'No unread mail. Nice.', speak: 'You have no unread mail.' });
        return this.outcome({
          ...base, status: 'done', message: `${mail.length} unread message${mail.length === 1 ? '' : 's'}`,
          lines: mail.map((m) => `${m.from} — ${m.subject || '(no subject)'}`),
          speak: `You have ${mail.length} unread. Latest from ${mail[0].from}: ${mail[0].subject}.`,
        });
      }
      case 'summarize_mail': {
        const mail = await this.deps.mail.listUnread(5);
        if (!mail.length) return this.outcome({ ...base, status: 'done', message: 'No unread mail to summarize.', speak: 'You have no unread mail.' });
        const provider = this.deps.provider();
        const lines = await Promise.all(mail.map(async (m) => `${m.from}: ${m.subject || '(no subject)'} — ${await provider.summarize(m.preview)}`));
        return this.outcome({ ...base, status: 'done', message: `Summary of ${mail.length} unread`, lines, speak: `Here's your latest unread mail. ${mail.slice(0, 3).map((m) => `From ${m.from}: ${m.subject}`).join('. ')}.` });
      }
      case 'search_mail': {
        const mail = await this.deps.mail.search(intent.query, 8);
        if (!mail.length) return this.outcome({ ...base, status: 'done', message: `No mail found for "${intent.query}".` });
        return this.outcome({
          ...base, status: 'done', message: `${mail.length} message${mail.length === 1 ? '' : 's'} for "${intent.query}"`,
          lines: mail.map((m) => `${m.from} — ${m.subject || '(no subject)'} · ${formatDay(new Date(m.received), now, s.timeZone)}`),
        });
      }
      case 'draft_reply': {
        let messageId = intent.messageId;
        let to = intent.from ?? '';
        if (!messageId) {
          if (!intent.from) throw new Error('Which email should I reply to?');
          const m = await this.deps.mail.latestFrom(intent.from);
          if (!m) return this.outcome({ ...base, status: 'error', message: `I couldn't find a recent email from ${intent.from}.` });
          messageId = m.id;
          to = m.from;
        }
        const { draftId } = await this.deps.mail.createReplyDraft(messageId, intent.body);
        const id = this.registerUndo(() => this.deps.mail.deleteMessage(draftId), 'reply draft deleted');
        return this.outcome({
          ...base, id, status: 'done', undoable: true,
          message: `Reply draft to ${to} saved in Outlook Drafts`, lines: [`"${intent.body}"`, 'Review and send it from Outlook.'],
          speak: `I saved a reply draft to ${to}. It's in your Drafts folder.`,
        });
      }
      case 'send_mail':
        return this.outcome({ ...base, status: 'disabled', message: 'Sending mail is turned off in this version.' });
      case 'ask': {
        const { text } = await this.deps.provider().ask({ prompt: intent.prompt, onSentence: opts.onSentence });
        return this.outcome({ ...base, status: 'done', message: text, speak: text });
      }
    }
  }

  private async createTask(intent: IntentOf<'create_reminder'> | IntentOf<'create_todo'>, base: { intentName: string; utterance: string }) {
    const s = this.deps.settings();
    const now = this.now();
    if (intent.name === 'create_reminder') {
      const { undo, note } = await this.deps.todos.create({ title: intent.title, due: intent.when, reminder: intent.when });
      const when = formatWhen(new Date(intent.when), now, s.timeZone);
      const id = this.registerUndo(undo, `reminder "${intent.title}"`);
      return this.outcome({
        ...base, id, status: 'done', undoable: true,
        message: `Reminder set for ${when}`, lines: [intent.title, ...(note ? [note] : [])],
        speak: `Okay. I'll remind you ${when}.`,
      });
    }
    const { undo, note } = await this.deps.todos.create({ title: intent.title, due: intent.due });
    const id = this.registerUndo(undo, `to-do "${intent.title}"`);
    const due = intent.due ? `, due ${formatDay(new Date(intent.due), now, s.timeZone)}` : '';
    return this.outcome({
      ...base, id, status: 'done', undoable: true,
      message: `Added to your to-do list${due}`, lines: [intent.title, ...(note ? [note] : [])], speak: 'Added to your list.',
    });
  }
}
