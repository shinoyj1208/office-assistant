// Spoken replies with the local natural voice. A reply is split into sentences; each one is
// synthesized and sent to the window that asked as soon as it's ready, so playback starts after
// the first sentence instead of after the whole reply.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import { VOICE_SAMPLE_RATE, VoiceEngine, prepareForSpeech, splitForSpeech } from '@parley/speech';
import type { Logger, Settings, VoiceAudio, VoiceStatus } from '@parley/shared';

export class VoiceService {
  private engine: VoiceEngine;
  private state: VoiceStatus = { downloaded: false, downloading: false, progress: 0 };
  /** Synthesis jobs that are still allowed to send audio. */
  private live = new Set<string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private settings: () => Settings,
    private log: Logger,
    private onProgress: (s: VoiceStatus) => void,
  ) {
    this.engine = new VoiceEngine({
      cacheDir: path.join(app.getPath('userData'), 'models'),
      onProgress: (p) => {
        this.state = { ...this.state, downloading: p < 1, progress: p };
        this.onProgress(this.state);
      },
    });
    this.state.downloaded = this.engine.isDownloaded();
  }

  status(): VoiceStatus {
    this.state = { ...this.state, downloaded: this.engine.isDownloaded() || this.engine.loaded };
    return this.state;
  }

  async download(): Promise<VoiceStatus> {
    this.state = { ...this.state, downloading: true, error: undefined, progress: 0 };
    this.onProgress(this.state);
    try {
      await this.engine.load();
      this.state = { downloaded: true, downloading: false, progress: 1 };
      this.log.info('voice.ready');
    } catch (err) {
      this.state = { ...this.state, downloading: false, error: (err as Error).message };
      this.log.error('voice.failed', { error: err as Error });
    }
    this.onProgress(this.state);
    return this.state;
  }

  /** Load the model in the background if it's already on disk, so the first reply is quick. */
  warmUp() {
    const s = this.settings();
    if (s.speakReplies && s.voiceEngine === 'natural' && this.engine.isDownloaded()) {
      void this.engine.load().catch((err) => this.log.warn('voice.warmup', { error: err as Error }));
    }
  }

  /**
   * Start speaking `text`. Audio pieces are delivered through `send`. Only one reply plays at a
   * time: starting a new one cancels the previous.
   */
  speak(text: string, send: (a: VoiceAudio) => void, opts: { voice?: string; speed?: number } = {}): { id: string } {
    const id = randomUUID();
    this.live.clear();
    this.live.add(id);
    const s = this.settings();
    const voice = opts.voice ?? s.naturalVoice ?? 'af_heart';
    const speed = Math.min(1.3, Math.max(0.8, opts.speed ?? s.voiceSpeed ?? 1));
    const pieces = splitForSpeech(prepareForSpeech(text));
    this.queue = this.queue.then(async () => {
      if (!this.live.has(id)) return;
      if (!pieces.length) {
        send({ id, seq: 0, sampleRate: VOICE_SAMPLE_RATE, last: true });
        return;
      }
      const started = Date.now();
      try {
        for (let i = 0; i < pieces.length; i++) {
          if (!this.live.has(id)) return;
          const samples = await this.engine.synthesize(pieces[i], voice, speed);
          if (!this.live.has(id)) return;
          if (i === 0) this.log.info('voice.firstAudio', { ms: Date.now() - started, pieces: pieces.length });
          send({ id, seq: i, samples, sampleRate: VOICE_SAMPLE_RATE, last: i === pieces.length - 1 });
        }
      } catch (err) {
        this.log.error('voice.synthesize', { error: err as Error });
        send({ id, seq: -1, sampleRate: VOICE_SAMPLE_RATE, last: true, error: (err as Error).message });
      } finally {
        this.live.delete(id);
      }
    });
    return { id };
  }

  stop(id: string) {
    this.live.delete(id);
  }
}
