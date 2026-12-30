// Glue between the packages: auth, Graph, to-dos with offline queue, reminders scheduler,
// mail, speech and the command pipeline.
import { Notification, app, powerMonitor, safeStorage, shell } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AuthService, CALENDAR_SCOPES, NeedsSignInError } from '@parley/auth';
import { createProvider, getPersonality, styleOutcome, thinkingLine, type AIProvider } from '@parley/ai';
import { Conversation } from './conversation';
import { CommandPipeline, NotSignedInError, formatWhen, type ExecutorDeps } from '@parley/commands';
import { GraphClient, GraphNetworkError } from '@parley/graph';
import { createPlatformAdapter } from '@parley/platform';
import { WhisperEngine, cleanTranscript, durationSeconds, trimSilence } from '@parley/speech';
import {
  BASE_VOCABULARY, WHISPER_MODELS, type AuthStatus, type ChatMessage, type CommandOutcome, type Logger, type MailItem,
  type AIStatus, type ModelStatus, type ReplyStream, type Settings, type TodoItem, type TranscribeMode, type TranscribeResult,
} from '@parley/shared';
import type { AppStore, LocalReminder } from './store';

export interface ServiceEvents {
  authChanged(s: AuthStatus): void;
  modelProgress(s: ModelStatus): void;
  aiProgress(s: AIStatus): void;
  dataChanged(what: 'todos' | 'mail' | 'results' | 'chat'): void;
  reminderFired(r: LocalReminder): void;
  /** A reply is being written (and maybe spoken): for the island. */
  replyStream(r: ReplyStream): void;
}

/** Speaks replies as they're written. Provided by the app (the voice service). */
export interface ReplySpeaker {
  /** A streamed voice job, or null if replies can't be streamed now (the island then speaks them). */
  open(): { id: string; push(text: string): void; end(): void } | null;
}

/** How long a spoken command can be silent before Parley says "one moment". */
const THINKING_DELAY_MS = 1200;

/** The line the island speaks for an outcome (kept identical to the island's own choice). */
function spokenLine(o: CommandOutcome): string {
  return o.status === 'needs_confirm' ? `Please confirm. ${o.confirmText ?? ''}` : o.speak ?? o.message;
}

export class Services {
  auth!: AuthService;
  graph!: GraphClient;
  platform = createPlatformAdapter();
  pipeline: CommandPipeline;
  conversation: Conversation;
  speaker: ReplySpeaker | null = null;
  private whisper: WhisperEngine | null = null;
  private modelState: ModelStatus;
  private recent: CommandOutcome[] = [];
  private chats: ChatMessage[];
  private authError: string | undefined;
  private timers: NodeJS.Timeout[] = [];

  constructor(private store: AppStore, private log: Logger, private events: ServiceEvents) {
    this.configureAuth();
    this.conversation = new Conversation(() => this.store.settings, log, (s) => this.events.aiProgress(s));
    // Small replaced Base as the default because it's far more accurate with names and noise.
    // Move earlier installs over if they never downloaded Base.
    if (store.settings.whisperModel === 'base.en' && !this.engine().isDownloaded()) {
      store.setSettings({ whisperModel: 'small.en' });
    }
    this.modelState = { model: store.settings.whisperModel, downloaded: false, downloading: false, progress: 0 };
    this.refreshModelState();
    this.chats = store.loadChats();

    const deps: ExecutorDeps = {
      settings: () => this.store.settings,
      provider: () => this.chatProvider(),
      platform: {
        openApp: (n) => this.platform.openApp(n),
        openUrl: (u) => this.platform.openUrl(u),
      },
      todos: {
        create: (i) => this.createTodo(i),
        list: () => this.listTodos(),
        complete: (t) => this.completeTodo(t),
      },
      mail: {
        listUnread: (n) => this.withGraph((g) => g.listUnread(n)),
        search: (q, n) => this.withGraph((g) => g.searchMail(q, n)),
        latestFrom: (n) => this.withGraph((g) => g.latestFrom(n)),
        createReplyDraft: (id, c) => this.withGraph((g) => g.createReplyDraft(id, c)),
        deleteMessage: (id) => this.withGraph((g) => g.deleteMessage(id)),
      },
    };
    this.pipeline = new CommandPipeline(deps);
  }

  // ---------------- lifecycle ----------------

  start() {
    this.timers.push(setInterval(() => this.tickReminders(), 15_000));
    this.timers.push(setInterval(() => void this.flushQueue(), 60_000));
    powerMonitor.on('resume', () => {
      this.log.info('resume');
      this.tickReminders();
      void this.flushQueue();
    });
    this.tickReminders();
    void this.flushQueue();
    void this.platform.listApps(); // warm the app list
    // Load the speech model in the background so the first command isn't slow.
    this.timers.push(setTimeout(() => this.warmUpSpeech(), 3000));
    this.timers.push(setTimeout(() => this.conversation.warmUp(), 6000));
  }

  private warmUpSpeech() {
    const e = this.engine();
    if (!e.isDownloaded() || e.loaded) return;
    const started = Date.now();
    void e.load().then(
      () => this.log.info('model.warm', { ms: Date.now() - started }),
      (err) => this.log.warn('model.warmFailed', { error: err as Error }),
    );
  }

  stop() {
    this.timers.forEach(clearInterval);
  }

  // ---------------- auth ----------------

  clientId() {
    return this.store.settings.clientId.trim() || (typeof __PARLEY_CLIENT_ID__ === 'string' ? __PARLEY_CLIENT_ID__ : '') || process.env.PARLEY_CLIENT_ID || '';
  }

  configureAuth() {
    this.auth = new AuthService({
      clientId: this.clientId(),
      cacheDir: path.join(app.getPath('userData'), 'auth'),
      box: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (s) => safeStorage.encryptString(s),
        decrypt: (b) => safeStorage.decryptString(b),
      },
      openBrowser: async (url) => {
        await shell.openExternal(url);
      },
      extraScopes: () => (this.store.settings.features.calendar ? CALENDAR_SCOPES : []),
    });
    this.graph = new GraphClient({ getToken: (force) => this.auth.getToken(force) });
  }

  async authStatus(): Promise<AuthStatus> {
    const account = await this.auth.account().catch(() => null);
    return {
      configured: this.auth.configured,
      signedIn: !!account,
      account: account ? { name: account.name ?? account.username, username: account.username } : undefined,
      error: this.authError,
    };
  }

  async signIn(): Promise<AuthStatus> {
    this.authError = undefined;
    try {
      await this.auth.signIn();
      this.log.info('auth.signedIn');
      void this.flushQueue();
    } catch (e) {
      this.authError = (e as Error).message;
      this.log.warn('auth.signInFailed', { error: e as Error });
    }
    const s = await this.authStatus();
    this.events.authChanged(s);
    this.events.dataChanged('todos');
    return s;
  }

  async signOut(): Promise<AuthStatus> {
    await this.auth.signOut();
    this.log.info('auth.signedOut');
    const s = await this.authStatus();
    this.events.authChanged(s);
    this.events.dataChanged('todos');
    return s;
  }

  private async signedIn() {
    return !!(await this.auth.account().catch(() => null));
  }

  private async withGraph<T>(fn: (g: GraphClient) => Promise<T>): Promise<T> {
    if (!(await this.signedIn())) throw new NotSignedInError();
    try {
      return await fn(this.graph);
    } catch (e) {
      if (e instanceof NeedsSignInError) throw new NotSignedInError();
      if (e instanceof GraphNetworkError) throw new Error("I can't reach Microsoft right now. Check your connection and try again.");
      throw e;
    }
  }

  // ---------------- to-dos and reminders ----------------

  private addReminder(title: string, at: string, todoId?: string): string {
    const r: LocalReminder = { id: randomUUID(), title, at, fired: false, todoId };
    this.store.set('reminders', [...this.store.get('reminders'), r]);
    return r.id;
  }

  private removeReminder(id: string) {
    this.store.set('reminders', this.store.get('reminders').filter((r) => r.id !== id));
  }

  private async createTodo(input: { title: string; due?: string; reminder?: string }) {
    const signedIn = await this.signedIn();
    if (signedIn) {
      try {
        const task = await this.graph.createTask(input);
        const rid = input.reminder ? this.addReminder(input.title, input.reminder, task.id) : null;
        this.events.dataChanged('todos');
        return {
          undo: async () => {
            await this.graph.deleteTask(task.listId, task.id);
            if (rid) this.removeReminder(rid);
            this.events.dataChanged('todos');
          },
        };
      } catch (e) {
        if (!(e instanceof GraphNetworkError)) {
          if (e instanceof NeedsSignInError) throw new NotSignedInError();
          throw e;
        }
        // Offline: queue locally and retry later (Section 9.4).
        const localId = randomUUID();
        this.store.set('syncQueue', [...this.store.get('syncQueue'), { localId, ...input, queuedAt: new Date().toISOString() }]);
        const rid = input.reminder ? this.addReminder(input.title, input.reminder) : null;
        this.events.dataChanged('todos');
        return {
          note: "You're offline. Saved here; it will sync to Microsoft To Do when you're back online.",
          undo: async () => {
            this.store.set('syncQueue', this.store.get('syncQueue').filter((q) => q.localId !== localId));
            if (rid) this.removeReminder(rid);
            this.events.dataChanged('todos');
          },
        };
      }
    }
    const item: TodoItem = { id: randomUUID(), listId: 'local', title: input.title, due: input.due, reminder: input.reminder, completed: false, source: 'local' };
    this.store.set('localTodos', [...this.store.get('localTodos'), item]);
    const rid = input.reminder ? this.addReminder(input.title, input.reminder, item.id) : null;
    this.events.dataChanged('todos');
    return {
      note: 'Saved on this computer. Sign in to sync with Microsoft To Do.',
      undo: async () => {
        this.store.set('localTodos', this.store.get('localTodos').filter((t) => t.id !== item.id));
        if (rid) this.removeReminder(rid);
        this.events.dataChanged('todos');
      },
    };
  }

  async listTodos(): Promise<TodoItem[]> {
    const local = this.store.get('localTodos');
    const queued: TodoItem[] = this.store.get('syncQueue').map((q) => ({
      id: q.localId, listId: 'queue', title: q.title, due: q.due, reminder: q.reminder, completed: false, source: 'local',
    }));
    let remote: TodoItem[] = [];
    if (await this.signedIn()) {
      try {
        remote = await this.graph.listTasks();
      } catch (e) {
        this.log.warn('todos.listFailed', { error: e as Error });
        if (!(e instanceof GraphNetworkError)) throw e;
      }
    }
    const all = [...remote, ...queued, ...local];
    return all.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  }

  async completeTodo(item: TodoItem) {
    if (item.source === 'graph') {
      await this.withGraph((g) => g.setTaskStatus(item.listId, item.id, true));
      this.events.dataChanged('todos');
      return {
        undo: async () => {
          await this.withGraph((g) => g.setTaskStatus(item.listId, item.id, false));
          this.events.dataChanged('todos');
        },
      };
    }
    const key = item.listId === 'queue' ? 'syncQueue' : 'localTodos';
    if (key === 'syncQueue') {
      const q = this.store.get('syncQueue');
      const removed = q.find((x) => x.localId === item.id);
      this.store.set('syncQueue', q.filter((x) => x.localId !== item.id));
      this.events.dataChanged('todos');
      return {
        undo: async () => {
          if (removed) this.store.set('syncQueue', [...this.store.get('syncQueue'), removed]);
          this.events.dataChanged('todos');
        },
      };
    }
    this.store.set('localTodos', this.store.get('localTodos').map((t) => (t.id === item.id ? { ...t, completed: true } : t)));
    this.events.dataChanged('todos');
    return {
      undo: async () => {
        this.store.set('localTodos', this.store.get('localTodos').map((t) => (t.id === item.id ? { ...t, completed: false } : t)));
        this.events.dataChanged('todos');
      },
    };
  }

  /** Fire local notifications for due reminders, including ones missed while asleep. */
  private tickReminders() {
    const now = Date.now();
    const list = this.store.get('reminders');
    let changed = false;
    for (const r of list) {
      if (!r.fired && Date.parse(r.at) <= now) {
        r.fired = true;
        changed = true;
        const late = now - Date.parse(r.at) > 5 * 60_000;
        const when = formatWhen(new Date(r.at), new Date(), this.store.settings.timeZone);
        if (Notification.isSupported()) {
          new Notification({ title: late ? `Missed reminder (${when})` : 'Reminder', body: r.title, silent: false }).show();
        }
        this.events.reminderFired(r);
      }
    }
    // Drop fired reminders older than a day.
    const kept = list.filter((r) => !r.fired || now - Date.parse(r.at) < 86400000);
    if (changed || kept.length !== list.length) this.store.set('reminders', kept);
  }

  /** Push tasks created while offline to Microsoft To Do, then delete them locally. */
  private async flushQueue() {
    const queue = this.store.get('syncQueue');
    if (!queue.length || !(await this.signedIn())) return;
    for (const q of queue) {
      try {
        const task = await this.graph.createTask({ title: q.title, due: q.due, reminder: q.reminder });
        this.store.set('syncQueue', this.store.get('syncQueue').filter((x) => x.localId !== q.localId));
        this.store.set('reminders', this.store.get('reminders').map((r) => (r.todoId == null && r.title === q.title && r.at === q.reminder ? { ...r, todoId: task.id } : r)));
        this.log.info('queue.synced');
      } catch (e) {
        if (e instanceof GraphNetworkError) return; // still offline
        this.log.warn('queue.syncFailed', { error: e as Error });
      }
    }
    this.events.dataChanged('todos');
  }

  // ---------------- mail ----------------

  listUnread(limit: number): Promise<MailItem[]> {
    return this.withGraph((g) => g.listUnread(limit));
  }

  // ---------------- commands, results and chat ----------------

  recentResults() {
    return this.recent;
  }

  chatHistory() {
    return this.chats;
  }

  clearChat() {
    this.conversation.clearHistory();
    this.chats = [];
    this.store.saveChats([]);
    this.events.dataChanged('chat');
  }

  /**
   * The provider the pipeline uses. Copilot and Azure OpenAI are their own providers (later
   * phases); otherwise questions and chat go to the conversation service in the chosen personality.
   */
  private chatProvider(): AIProvider {
    const s = this.store.settings;
    if (s.aiProvider === 'copilot' || s.aiProvider === 'azure-openai') return createProvider(s.aiProvider, () => s.timeZone);
    const base = createProvider('mock', () => this.store.settings.timeZone);
    return {
      ...base,
      id: s.aiProvider === 'openai' ? 'openai' : 'local',
      label: 'Conversation',
      capabilities: { ...base.capabilities, toolCalling: this.conversation.canCallTools },
      // The online model understands commands the rules don't; without one (or if it fails) the
      // built-in parser treats the rest as a question.
      parseIntent: async (utterance, ctx) => (await this.conversation.parseIntent(utterance, ctx)) ?? base.parseIntent(utterance, ctx),
      summarize: async (text, maxChars) => (await this.conversation.summarize(text, maxChars)) ?? base.summarize(text, maxChars),
      ask: async ({ prompt, onSentence }) => ({ text: await this.conversation.answer(prompt, { onSentence }) }),
    };
  }

  /** Give a command result the personality's voice (the spoken line; the headline stays factual). */
  styled(o: CommandOutcome): CommandOutcome {
    const s = this.store.settings;
    return styleOutcome(o, getPersonality(s.personality), { allowSwearing: s.allowSwearing, userName: s.userName });
  }

  record(outcome: CommandOutcome, utterance?: string) {
    if (outcome.status !== 'needs_confirm') {
      this.recent = [outcome, ...this.recent].slice(0, 20);
      this.events.dataChanged('results');
    }
    if (utterance) {
      const now = new Date().toISOString();
      this.chats = [...this.chats, { role: 'user' as const, text: utterance, at: now }, { role: 'assistant' as const, text: outcome.speak ?? outcome.confirmText ?? outcome.message, at: now }].slice(-200);
      this.store.saveChats(this.chats);
      this.events.dataChanged('chat');
    }
  }

  /**
   * Run a command. With `speak`, the reply is spoken through one streamed voice job opened right
   * away: a chat answer is spoken sentence by sentence while it's written, a slow answer gets a
   * short "one moment" first, and any other result is spoken when it's ready. The outcome carries
   * the job's id so the island doesn't speak it again.
   */
  async runCommand(text: string, opts: { speak?: boolean } = {}): Promise<CommandOutcome> {
    const started = Date.now();
    const s = this.store.settings;
    const replyId = randomUUID();
    const voice = opts.speak ? this.speaker?.open() ?? null : null;
    if (voice) this.events.replyStream({ id: replyId, voiceId: voice.id, text: '' });
    let said = '';
    let spoke = false;
    const filler = voice && s.thinkingSounds
      ? setTimeout(() => {
          if (spoke) return;
          spoke = true;
          voice.push(thinkingLine(getPersonality(s.personality), { allowSwearing: s.allowSwearing, userName: s.userName }));
        }, THINKING_DELAY_MS)
      : undefined;
    const onSentence = (x: string) => {
      spoke = true;
      clearTimeout(filler);
      said = said ? `${said} ${x}` : x;
      voice?.push(x);
      this.events.replyStream({ id: replyId, voiceId: voice?.id, text: said });
    };
    let outcome: CommandOutcome;
    try {
      outcome = this.styled(await this.pipeline.run(text, { onSentence }));
      if (voice) {
        if (!said) voice.push(spokenLine(outcome));
        outcome = { ...outcome, voiceId: voice.id };
      }
    } finally {
      clearTimeout(filler);
      voice?.end(); // always: an open job holds the voice queue
    }
    this.log.info('command', { intent: outcome.intentName ?? 'none', status: outcome.status, streamed: !!said, ms: Date.now() - started });
    this.record(outcome, text);
    return outcome;
  }

  // ---------------- speech ----------------

  private engine(): WhisperEngine {
    const size = this.store.settings.whisperModel;
    const info = WHISPER_MODELS[size] ?? WHISPER_MODELS['small.en'];
    if (!this.whisper || this.whisper.repo !== info.repo) {
      this.whisper?.dispose();
      this.whisper = new WhisperEngine({
        cacheDir: path.join(app.getPath('userData'), 'models'),
        model: { repo: info.repo, multilingual: info.multilingual, dtype: info.dtype },
        onProgress: (p) => {
          this.modelState = { ...this.modelState, model: size, downloading: p < 1, progress: p };
          this.events.modelProgress(this.modelState);
        },
      });
    }
    return this.whisper;
  }

  refreshModelState(): ModelStatus {
    const e = this.engine();
    this.modelState = { ...this.modelState, model: this.store.settings.whisperModel, downloaded: e.isDownloaded() };
    return this.modelState;
  }

  modelStatus(): ModelStatus {
    return this.refreshModelState();
  }

  async downloadModel(): Promise<ModelStatus> {
    const e = this.engine();
    this.modelState = { ...this.modelState, downloading: true, error: undefined, progress: 0 };
    this.events.modelProgress(this.modelState);
    try {
      await e.load();
      this.modelState = { ...this.modelState, downloading: false, downloaded: true, progress: 1 };
      this.log.info('model.ready', { model: this.store.settings.whisperModel });
    } catch (err) {
      this.modelState = { ...this.modelState, downloading: false, error: (err as Error).message };
      this.log.error('model.failed', { error: err as Error });
    }
    this.events.modelProgress(this.modelState);
    return this.modelState;
  }

  /** Names and words to hint to the speech model: the user's, then the app's own. */
  private vocabularyPrompt(): string {
    const s = this.store.settings;
    const words = [
      s.userName,
      ...(s.vocabulary ?? []),
      ...s.wordReplacements.map((r) => r.to),
      ...s.siteShortcuts.map((x) => x.name),
      ...BASE_VOCABULARY,
    ].map((w) => w?.trim()).filter((w): w is string => !!w);
    return [...new Set(words)].slice(0, 30).join(', ') + '.';
  }

  async transcribe(audio: Float32Array, mode: TranscribeMode): Promise<TranscribeResult> {
    const trimmed = trimSilence(audio);
    if (durationSeconds(trimmed) < 0.3) return { text: '', notice: "I didn't hear anything." };
    const e = this.engine();
    if (!e.isDownloaded() && !e.loaded) {
      this.log.info('model.firstRunDownload');
    }
    const started = Date.now();
    let raw: string;
    try {
      raw = await e.transcribe(trimmed, this.vocabularyPrompt());
    } catch (err) {
      this.log.error('transcribe.failed', { error: err as Error });
      return { text: '', notice: `Speech recognition failed: ${(err as Error).message}` };
    } finally {
      this.refreshModelState();
    }
    const text = cleanTranscript(raw, this.store.settings.wordReplacements);
    this.log.info('transcribed', { mode, seconds: Math.round(durationSeconds(trimmed) * 10) / 10, ms: Date.now() - started, chars: text.length });
    if (mode === 'test') return text ? { text } : { text: '', notice: "I didn't catch that." };
    if (!text) return { text: '', notice: "I didn't catch that." };
    if (mode === 'dictation') {
      const pasted = await this.platform.pasteText(text);
      return pasted ? { text, pasted } : { text, pasted, notice: 'Copied to the clipboard. Press Ctrl+V to paste.' };
    }
    const outcome = await this.runCommand(text, { speak: true });
    return { text, outcome };
  }

  settingsChanged(prev: Settings, next: Settings) {
    if (prev.clientId !== next.clientId || prev.features.calendar !== next.features.calendar) {
      this.configureAuth();
      void this.authStatus().then((s) => this.events.authChanged(s));
    }
    if (prev.whisperModel !== next.whisperModel) {
      this.refreshModelState();
      this.warmUpSpeech();
      this.events.modelProgress(this.modelState);
    }
    if (prev.aiProvider !== next.aiProvider) this.conversation.warmUp();
    if (prev.personality !== next.personality) this.conversation.clearHistory();
    if (prev.rememberChats !== next.rememberChats) this.store.saveChats(this.chats);
  }

  async deleteAllData() {
    await this.auth.signOut().catch(() => {});
    this.conversation.clearHistory();
    this.recent = [];
    this.chats = [];
    this.store.clearAll();
    this.configureAuth();
  }
}
