// Spoken replies. Every reply is a job whose text can arrive in pieces (a chat answer is spoken
// while the model is still writing it). Engines:
//  - Kokoro or Supertonic, neural voices that run on this computer. Each sentence is synthesized
//    as soon as it arrives, its edges are trimmed, and pauses are set from its punctuation.
//  - An online voice (OpenAI-compatible or ElevenLabs). Text queued so far goes in one request and
//    the audio is streamed back. If it fails before any audio arrives, the local voice takes over.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { app, safeStorage } from 'electron';
import {
  ONLINE_SAMPLE_RATE, SupertonicEngine, VOICE_SAMPLE_RATE, VoiceEngine, pauseAfter, prepareForSpeech, splitForSpeech, streamOnlineSpeech,
  tidyEdges,
} from '@parley/speech';
import { getPersonality, personaVoice } from '@parley/ai';
import {
  voiceModel, type LocalVoiceModel, type Logger, type OnlineVoiceProvider, type Settings, type VoiceAudio, type VoiceModelState,
  type VoiceSpeakOptions, type VoiceStatus,
} from '@parley/shared';

interface LocalEngine {
  isDownloaded(): boolean;
  readonly loaded: boolean;
  load(): Promise<unknown>;
  synthesize(text: string, voice: string, speed: number): Promise<{ samples: Float32Array; sampleRate: number }>;
}

export interface SpeechStream {
  id: string;
  /** More reply text (any length: it is split into sentences). */
  push(text: string): void;
  /** No more text: finish speaking what's queued. */
  end(): void;
}

/** Text waiting to be spoken, handed out in batches as the speaker gets to it. */
class PieceQueue {
  private items: string[] = [];
  private closed = false;
  private wake: (() => void) | null = null;

  push(...pieces: string[]) {
    if (this.closed || !pieces.length) return;
    this.items.push(...pieces);
    this.wake?.();
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  /** Everything queued, waiting for at least one piece; null once closed and empty, or aborted. */
  async takeAll(signal: AbortSignal): Promise<string[] | null> {
    while (!this.items.length) {
      if (this.closed || signal.aborted) return null;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      this.wake = null;
    }
    return this.items.splice(0);
  }
}

export class VoiceService {
  private engines: Record<LocalVoiceModel, LocalEngine>;
  private states: Record<LocalVoiceModel, VoiceModelState> = {
    kokoro: { downloaded: false, downloading: false, progress: 0 },
    supertonic: { downloaded: false, downloading: false, progress: 0 },
  };
  private onlineError: string | undefined;
  /** Jobs that are still allowed to send audio, with a way to cancel their network request. */
  private live = new Map<string, AbortController>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private settings: () => Settings,
    private log: Logger,
    private onProgress: (s: VoiceStatus) => void,
    /** The chat API key, when the chat uses the same OpenAI-compatible server. */
    private chatKeyFor: (baseUrl: string) => string = () => '',
  ) {
    const cacheDir = path.join(app.getPath('userData'), 'models');
    const progress = (m: LocalVoiceModel) => (p: number) => {
      this.states[m] = { ...this.states[m], downloading: p < 1, progress: p };
      this.onProgress(this.status());
    };
    const kokoro = new VoiceEngine({ cacheDir, onProgress: progress('kokoro') });
    this.engines = {
      kokoro: {
        isDownloaded: () => kokoro.isDownloaded(),
        get loaded() { return kokoro.loaded; },
        load: () => kokoro.load(),
        synthesize: async (t, v, s) => ({ samples: await kokoro.synthesize(t, v, s), sampleRate: VOICE_SAMPLE_RATE }),
      },
      supertonic: new SupertonicEngine({ cacheDir, onProgress: progress('supertonic') }),
    };
  }

  // ---------------- status and downloads ----------------

  private keyFile(p: OnlineVoiceProvider) {
    return path.join(app.getPath('userData'), `voice-key-${p}.bin`);
  }

  private onlineKey(s: Settings): string {
    try {
      const f = this.keyFile(s.onlineVoiceProvider);
      if (existsSync(f)) return safeStorage.decryptString(readFileSync(f));
    } catch {
      /* unreadable: treat as not set */
    }
    return s.onlineVoiceProvider === 'openai' ? this.chatKeyFor(s.onlineVoiceBaseUrl) : '';
  }

  status(): VoiceStatus {
    const s = this.settings();
    for (const m of ['kokoro', 'supertonic'] as const) {
      this.states[m] = { ...this.states[m], downloaded: this.engines[m].isDownloaded() || this.engines[m].loaded };
    }
    const model = voiceModel(s.naturalVoice);
    const localServer = s.onlineVoiceProvider === 'openai' && /^http:\/\/(localhost|127\.0\.0\.1)/.test(s.onlineVoiceBaseUrl);
    return {
      ...this.states[model],
      model,
      models: { ...this.states },
      online: { provider: s.onlineVoiceProvider, keySet: localServer || !!this.onlineKey(s), error: this.onlineError },
    };
  }

  async download(model: LocalVoiceModel = voiceModel(this.settings().naturalVoice)): Promise<VoiceStatus> {
    this.states[model] = { ...this.states[model], downloading: true, error: undefined, progress: 0 };
    this.onProgress(this.status());
    try {
      await this.engines[model].load();
      this.states[model] = { downloaded: true, downloading: false, progress: 1 };
      this.log.info('voice.ready', { model });
    } catch (err) {
      this.states[model] = { ...this.states[model], downloading: false, error: (err as Error).message };
      this.log.error('voice.failed', { model, error: err as Error });
    }
    const st = this.status();
    this.onProgress(st);
    return st;
  }

  /** Load the chosen local model in the background if it's on disk, so the first reply is quick. */
  warmUp() {
    const s = this.settings();
    const m = voiceModel(s.naturalVoice);
    if (s.speakReplies && s.voiceEngine !== 'system' && this.engines[m].isDownloaded()) {
      void this.engines[m].load().catch((err) => this.log.warn('voice.warmup', { error: err as Error }));
    }
  }

  setOnlineKey(provider: OnlineVoiceProvider, key: string): VoiceStatus {
    const k = key.trim();
    const f = this.keyFile(provider);
    if (!k) {
      if (existsSync(f)) unlinkSync(f);
    } else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't encrypt the key on this account, so it wasn't saved.");
      writeFileSync(f, safeStorage.encryptString(k));
    }
    this.onlineError = undefined;
    return this.status();
  }

  /** Remove the saved keys of every online voice service. */
  clearOnlineKeys() {
    for (const p of ['openai', 'elevenlabs'] as const) this.setOnlineKey(p, '');
  }

  /** Speak a short line with the online voice (without playing it) and report how long the first audio took. */
  async testOnline(): Promise<{ ok: boolean; error?: string; ms?: number }> {
    const started = Date.now();
    let first = 0;
    try {
      await streamOnlineSpeech(this.onlineRequest('Testing, one, two.', this.settings()), () => {
        first ||= Date.now() - started;
      });
      this.onlineError = undefined;
      return { ok: true, ms: first };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  // ---------------- speaking ----------------

  private onlineRequest(text: string, s: Settings, personality?: string, signal?: AbortSignal) {
    const p = getPersonality(personality ?? s.personality);
    const provider = s.onlineVoiceProvider;
    return {
      provider,
      baseUrl: s.onlineVoiceBaseUrl,
      apiKey: this.onlineKey(s),
      model: s.onlineVoiceModel.trim() || (provider === 'openai' ? 'gpt-4o-mini-tts' : 'eleven_flash_v2_5'),
      // A personality preview uses that personality's voice; otherwise the chosen voice wins.
      voice: (personality ? '' : s.onlineVoiceName.trim()) || p.voices[provider],
      text,
      instructions: p.style,
      signal,
    };
  }

  /**
   * Start speaking `text`. Audio pieces are delivered through `send`. Only one reply plays at a
   * time: starting a new one cancels the previous.
   */
  speak(text: string, send: (a: VoiceAudio) => void, opts: VoiceSpeakOptions = {}): { id: string } {
    const job = this.openStream(send, opts);
    job.push(text);
    job.end();
    return { id: job.id };
  }

  /** Whether a reply can be spoken by a streamed job (a local voice is ready, or an online voice is set up). */
  canStream(): boolean {
    const s = this.settings();
    if (!s.speakReplies || s.voiceEngine === 'system') return false;
    const st = this.status();
    return st.models[voiceModel(s.naturalVoice)].downloaded || (s.voiceEngine === 'online' && st.online.keySet);
  }

  /**
   * Start a reply whose text arrives in pieces (a chat answer being written). Each pushed piece is
   * spoken as soon as it can be, in order; `end()` says no more text is coming. Starting a new job
   * cancels the previous one.
   */
  openStream(send: (a: VoiceAudio) => void, opts: VoiceSpeakOptions = {}): SpeechStream {
    const id = randomUUID();
    for (const c of this.live.values()) c.abort();
    this.live.clear();
    const abort = new AbortController();
    this.live.set(id, abort);
    const s = this.settings();
    const engine = opts.engine ?? (s.voiceEngine === 'online' ? 'online' : 'natural');
    const chosen = opts.voice ?? s.naturalVoice ?? 'af_heart';
    // A personality preview speaks in that personality's voice for the chosen model.
    const voice = opts.personality && !opts.voice ? personaVoice(getPersonality(opts.personality), voiceModel(chosen)) : chosen;
    const speed = Math.min(1.3, Math.max(0.8, opts.speed ?? s.voiceSpeed ?? 1));
    const alive = () => this.live.has(id);
    const pending = new PieceQueue();
    let seq = 0;

    this.queue = this.queue.then(async () => {
      if (!alive()) return;
      const started = Date.now();
      let onlineOk = engine === 'online';
      let sampleRate = VOICE_SAMPLE_RATE;
      try {
        for (;;) {
          const batch = await pending.takeAll(abort.signal);
          if (!batch || !alive()) break;
          if (onlineOk) {
            // Everything queued so far goes in one request: one request per sentence sounds choppier.
            const pause = pauseAfter(batch[batch.length - 1]);
            let first = true;
            try {
              await streamOnlineSpeech(this.onlineRequest(batch.join(' '), s, opts.personality, abort.signal), (samples) => {
                if (!alive()) return;
                if (seq === 0) this.log.info('voice.firstAudio', { engine: 'online', ms: Date.now() - started });
                sampleRate = ONLINE_SAMPLE_RATE;
                send({ id, seq: seq++, samples, sampleRate, join: !first, pause, last: false });
                first = false;
              });
              this.onlineError = undefined;
              continue;
            } catch (err) {
              if (!alive()) return;
              this.onlineError = (err as Error).message;
              this.log.warn('voice.online.failed', { error: err as Error, sent: seq });
              this.onProgress(this.status());
              if (seq > 0) break; // half-spoken: stop there rather than switch voices mid-reply
              onlineOk = false; // nothing played yet: say it with the voice on this computer instead
            }
          }
          const model = voiceModel(voice);
          const eng = this.engines[model];
          if (!eng.isDownloaded() && !eng.loaded) throw new Error(`The ${model} voice isn't downloaded.`);
          for (const piece of batch) {
            if (!alive()) return;
            const out = await eng.synthesize(piece, voice, speed);
            if (!alive()) return;
            if (seq === 0) this.log.info('voice.firstAudio', { engine: model, ms: Date.now() - started });
            sampleRate = out.sampleRate;
            send({ id, seq: seq++, samples: tidyEdges(out.samples, out.sampleRate), sampleRate, pause: pauseAfter(piece), last: false });
          }
        }
        if (alive()) send({ id, seq: seq++, sampleRate, last: true });
      } catch (err) {
        this.log.error('voice.synthesize', { error: err as Error });
        send({ id, seq: -1, sampleRate, last: true, error: (err as Error).message });
      } finally {
        this.live.delete(id);
      }
    });

    return {
      id,
      push: (text: string) => {
        if (alive()) pending.push(...splitForSpeech(prepareForSpeech(text)));
      },
      end: () => pending.close(),
    };
  }

  stop(id: string) {
    this.live.get(id)?.abort();
    this.live.delete(id);
  }
}
