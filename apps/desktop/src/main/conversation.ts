// Open conversation in the chosen personality. Order of answers:
//  1. Exact facts (time, date, arithmetic, help) from the built-in answers: a small model would guess.
//  2. The chat model (local, or an OpenAI-compatible server), with the last few turns as context.
//  3. The personality's built-in small talk, then a short "download the chat model" line.
import path from 'node:path';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { app, safeStorage } from 'electron';
import {
  LocalChatEngine, MockProvider, OpenAICompatibleEngine, exampleTurns, getPersonality, offlineReply, parseIntentWithTools, SentenceStream, smallTalk, spiceParts, spiceReply,
  systemPrompt, type ChatEngine, type ChatMessage, type IntentContext,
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

  /** The saved chat key, if the chat uses this same server (so the online voice can reuse it). */
  apiKeyForServer(baseUrl: string): string {
    const norm = (u: string) => u.trim().replace(/\/+$/, '').toLowerCase();
    return norm(this.settings().apiBaseUrl) === norm(baseUrl) ? this.apiKey() : '';
  }

  private apiKey(): string {
    try {
      return existsSync(this.keyFile) ? safeStorage.decryptString(readFileSync(this.keyFile)) : '';
    } catch {
      return '';
    }
  }

  // ---------------- answering ----------------

  /** The online (OpenAI-compatible) engine, if one is set up. */
  private apiEngine(): OpenAICompatibleEngine | null {
    const s = this.settings();
    if (s.aiProvider !== 'openai' || !s.apiBaseUrl.trim() || !s.apiModel.trim()) return null;
    return new OpenAICompatibleEngine({ baseUrl: s.apiBaseUrl.trim(), apiKey: this.apiKey(), model: s.apiModel.trim() });
  }

  /** True when commands the rules don't know can be understood by a tool-calling model. */
  get canCallTools(): boolean {
    return !!this.apiEngine() && !this.toolsUnsupported;
  }

  private toolsUnsupported = false;
  private toolsCheckedFor = '';

  /**
   * Understand a command with the online model's tool calling. Returns untrusted intent data, or
   * null so the caller falls back to the built-in parser. The local model is too small for this.
   */
  async parseIntent(utterance: string, ctx: IntentContext): Promise<unknown | null> {
    const engine = this.apiEngine();
    if (!engine) return null;
    const s = this.settings();
    const server = `${s.apiBaseUrl}|${s.apiModel}`;
    if (this.toolsCheckedFor !== server) { this.toolsCheckedFor = server; this.toolsUnsupported = false; }
    if (this.toolsUnsupported) return null;
    const started = Date.now();
    try {
      const intent = await parseIntentWithTools(engine, utterance, ctx, this.history);
      this.log.info('intent.model', { ms: Date.now() - started, intent: (intent as { name?: string } | null)?.name ?? 'none' });
      return intent;
    } catch (err) {
      const msg = (err as Error).message;
      // A server or model without tool support answers 400; stop asking it until settings change.
      if (/answered 400\b/.test(msg) && /tool/i.test(msg)) this.toolsUnsupported = true;
      this.log.warn('intent.modelFailed', { ms: Date.now() - started, error: err as Error });
      return null;
    }
  }

  /** A one-sentence summary of an email with the online model, or null to use the built-in summary. */
  async summarize(text: string, maxChars = 160): Promise<string | null> {
    const engine = this.apiEngine();
    const body = text.replace(/\s+/g, ' ').trim();
    if (!engine || !body) return null;
    try {
      const out = await engine.text(
        [
          { role: 'system', content: `Summarize the email in one plain sentence of at most ${maxChars} characters: what it is about and anything the reader must do. No preamble.` },
          { role: 'user', content: body.slice(0, 4000) },
        ],
        { maxTokens: 80, timeoutMs: 12_000 },
      );
      const one = out.replace(/\s+/g, ' ').trim();
      return one.length > maxChars ? `${one.slice(0, maxChars - 1).trimEnd()}…` : one;
    } catch (err) {
      this.log.warn('mail.summaryFailed', { error: err as Error });
      return null;
    }
  }

  private engine(): ChatEngine | null {
    const s = this.settings();
    const api = this.apiEngine();
    if (api) return api;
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

  /**
   * Answer in the chosen personality. With `onSentence`, the reply is streamed: each sentence is
   * passed on as soon as it's written, so it can be spoken while the rest is still coming.
   */
  async answer(prompt: string, opts: { onSentence?: (sentence: string) => void } = {}): Promise<string> {
    const s = this.settings();
    const p = getPersonality(s.personality);
    const style = { allowSwearing: s.allowSwearing, userName: s.userName };
    const say = opts.onSentence;
    if (Date.now() - this.lastAt > IDLE_RESET_MS) this.history = [];
    this.lastAt = Date.now();

    let reply = new MockProvider(() => s.timeZone).answerFact(prompt);
    let streamed = false;
    if (!reply) {
      const engine = this.engine();
      if (engine) {
        const started = Date.now();
        const spoken: string[] = [];
        try {
          if (say) {
            reply = await this.streamReply(engine, prompt, p, style, (x) => { spoken.push(x); say(x); });
            streamed = true;
          } else {
            reply = await engine.reply(this.messages(prompt), { maxTokens: engine.kind === 'local' ? 72 : 160 });
            if (engine.kind === 'local') reply = spiceReply(reply, p, style);
          }
          this.log.info('chat.reply', { engine: engine.kind, streamed, ms: Date.now() - started, chars: reply.length });
        } catch (err) {
          this.log.warn('chat.failed', { engine: engine.kind, error: err as Error });
          // An API that fails before saying anything falls back to the local model if it's there.
          if (engine.kind === 'api' && !spoken.length && this.local.isDownloaded()) {
            reply = say
              ? await this.streamReply(this.local, prompt, p, style, say).then((x) => { streamed = true; return x; }, () => null)
              : await this.local.reply(this.messages(prompt), { maxTokens: 72 }).then((x) => spiceReply(x, p, style), () => null);
          } else if (spoken.length) {
            reply = spoken.join(' ');
            streamed = true;
          }
        }
      }
    }
    reply ||= smallTalk(prompt, p, style) ?? offlineReply(p, style);
    if (say && !streamed) say(reply);
    this.history = [...this.history, { role: 'user' as const, content: prompt }, { role: 'assistant' as const, content: reply }].slice(-HISTORY_TURNS * 2);
    return reply;
  }

  /** Stream one reply, sentence by sentence, with the local model's opener and sign-off mixed in. */
  private async streamReply(
    engine: ChatEngine, prompt: string, p: ReturnType<typeof getPersonality>, style: { allowSwearing: boolean; userName?: string },
    say: (sentence: string) => void,
  ): Promise<string> {
    const local = engine.kind === 'local';
    const spice = local ? spiceParts(p, style) : { start: '', end: '' };
    const spoken: string[] = [];
    const ctrl = new AbortController();
    const emit = (x: string) => {
      const out = !spoken.length && spice.start ? `${spice.start} ${x}` : x;
      spoken.push(out);
      say(out);
    };
    const sentences = new SentenceStream(emit, { maxSentences: local ? 3 : 4, onLimit: () => ctrl.abort() });
    try {
      await engine.stream(this.messages(prompt), (d) => sentences.push(d), { maxTokens: local ? 72 : 160, signal: ctrl.signal });
    } catch (err) {
      if (!spoken.length) throw err;
      this.log.warn('chat.streamCut', { engine: engine.kind, error: err as Error }); // keep what was said
    }
    sentences.end();
    if (!spoken.length) throw new Error('The chat model returned an empty reply.');
    if (spice.end && spoken.join(' ').length < 220) emit(spice.end);
    return spoken.join(' ');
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
