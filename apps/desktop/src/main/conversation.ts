// Open conversation in the chosen personality. Order of answers:
//  1. Exact facts (time, date, arithmetic, help) from the built-in answers: a small model would guess.
//  2. The chat model (local, or an OpenAI-compatible server), with the last few turns as context.
//  3. The personality's built-in small talk, then a short "download the chat model" line.
import path from 'node:path';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { app, safeStorage } from 'electron';
import {
  LocalChatEngine, MockProvider, OpenAICompatibleEngine, exampleTurns, getPersonality, offlineReply, smallTalk, spiceReply, systemPrompt,
  type ChatEngine, type ChatMessage,
} from '@parley/ai';
import { LOCAL_CHAT_MODEL, type AIStatus, type Logger, type Settings } from '@parley/shared';

const HISTORY_TURNS = 6; // user+assistant pairs kept as context
const IDLE_RESET_MS = 15 * 60_000;

export class Conversation {
  private local: LocalChatEngine;
  private localState = { downloading: false, progress: 0, error: undefined as string | undefined };
  private history: ChatMessage[] = [];
  private lastAt = 0;
  private keyFile = path.join(app.getPath('userData'), 'chat-api-key.bin');

  constructor(
    private settings: () => Settings,
    private log: Logger,
    private onProgress: (s: AIStatus) => void,
  ) {
    this.local = new LocalChatEngine({
      cacheDir: path.join(app.getPath('userData'), 'models'),
      model: LOCAL_CHAT_MODEL,
      onProgress: (p) => {
        this.localState = { ...this.localState, downloading: p < 1, progress: p };
        this.onProgress(this.status());
      },
    });
  }

  status(): AIStatus {
    return {
      local: {
        label: LOCAL_CHAT_MODEL.label,
        size: LOCAL_CHAT_MODEL.size,
        downloaded: this.local.loaded || this.local.isDownloaded(),
        ...this.localState,
      },
      apiKeySet: existsSync(this.keyFile),
    };
  }

  async downloadLocal(): Promise<AIStatus> {
    this.localState = { downloading: true, progress: 0, error: undefined };
    this.onProgress(this.status());
    try {
      await this.local.load();
      this.localState = { downloading: false, progress: 1, error: undefined };
      this.log.info('chat.localReady');
    } catch (err) {
      this.localState = { downloading: false, progress: 0, error: (err as Error).message };
      this.log.error('chat.localFailed', { error: err as Error });
    }
    const s = this.status();
    this.onProgress(s);
    return s;
  }

  /** Load the local model in the background if it's on disk and in use. */
  warmUp() {
    if (this.settings().aiProvider === 'local' && this.local.isDownloaded() && !this.local.loaded) {
      const started = Date.now();
      void this.local.load().then(
        () => this.log.info('chat.warm', { ms: Date.now() - started }),
        (err) => this.log.warn('chat.warmFailed', { error: err as Error }),
      );
    }
  }

  // ---------------- API key (encrypted at rest) ----------------

  setApiKey(key: string): AIStatus {
    const k = key.trim();
    if (!k) {
      rmSync(this.keyFile, { force: true });
    } else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't encrypt the key on this account, so it wasn't saved.");
      writeFileSync(this.keyFile, safeStorage.encryptString(k));
    }
    return this.status();
  }

  private apiKey(): string {
    try {
      return existsSync(this.keyFile) ? safeStorage.decryptString(readFileSync(this.keyFile)) : '';
    } catch {
      return '';
    }
  }

  // ---------------- answering ----------------

  private engine(): ChatEngine | null {
    const s = this.settings();
    if (s.aiProvider === 'openai' && s.apiBaseUrl.trim() && s.apiModel.trim()) {
      return new OpenAICompatibleEngine({ baseUrl: s.apiBaseUrl.trim(), apiKey: this.apiKey(), model: s.apiModel.trim() });
    }
    if ((s.aiProvider === 'local' || s.aiProvider === 'openai') && (this.local.loaded || this.local.isDownloaded())) return this.local;
    return null;
  }

  private messages(prompt: string): ChatMessage[] {
    const s = this.settings();
    const p = getPersonality(s.personality);
    const opts = { allowSwearing: s.allowSwearing, userName: s.userName };
    const now = new Intl.DateTimeFormat('en-US', { timeZone: s.timeZone, weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date());
    return [
      { role: 'system', content: systemPrompt(p, { ...opts, now }) },
      ...exampleTurns(p, opts),
      ...this.history,
      { role: 'user', content: prompt },
    ];
  }

  async answer(prompt: string): Promise<string> {
    const s = this.settings();
    const p = getPersonality(s.personality);
    const opts = { allowSwearing: s.allowSwearing, userName: s.userName };
    if (Date.now() - this.lastAt > IDLE_RESET_MS) this.history = [];
    this.lastAt = Date.now();

    const fact = new MockProvider(() => s.timeZone).answerFact(prompt);
    let reply = fact;
    if (!reply) {
      const engine = this.engine();
      if (engine) {
        const started = Date.now();
        try {
          reply = await engine.reply(this.messages(prompt), { maxTokens: engine.kind === 'local' ? 72 : 160 });
          if (engine.kind === 'local') reply = spiceReply(reply, p, opts);
          this.log.info('chat.reply', { engine: engine.kind, ms: Date.now() - started, chars: reply.length });
        } catch (err) {
          this.log.warn('chat.failed', { engine: engine.kind, error: err as Error });
          // An API that fails falls back to the local model if it's there.
          if (engine.kind === 'api' && this.local.isDownloaded()) {
            reply = await this.local.reply(this.messages(prompt), { maxTokens: 72 }).then((x) => spiceReply(x, p, opts), () => null);
          }
        }
      }
    }
    reply ||= smallTalk(prompt, p, opts) ?? offlineReply(p, opts);
    this.history = [...this.history, { role: 'user' as const, content: prompt }, { role: 'assistant' as const, content: reply }].slice(-HISTORY_TURNS * 2);
    return reply;
  }

  /** Settings > "Test": one short exchange with the configured engine. */
  async test(): Promise<{ ok: boolean; reply?: string; error?: string; ms?: number }> {
    const engine = this.engine();
    if (!engine) return { ok: false, error: 'No chat model is set up yet.' };
    const started = Date.now();
    try {
      const reply = await engine.reply(this.messages('Say hi and introduce yourself in one sentence.'), { maxTokens: 50 });
      return { ok: true, reply, ms: Date.now() - started };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  clearHistory() {
    this.history = [];
  }
}
