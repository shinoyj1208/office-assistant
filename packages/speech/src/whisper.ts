// Local Whisper transcription. Runs the Whisper model with ONNX Runtime through
// transformers.js inside the main process: no audio leaves the device. Models are cached in
// the app data folder and downloaded once.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

type Transcriber = (audio: Float32Array, opts?: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>;

export interface WhisperOptions {
  cacheDir: string;
  repo: string; // e.g. Xenova/whisper-base.en
  onProgress?: (fraction: number) => void;
}

export class WhisperEngine {
  private transcriber: Transcriber | null = null;
  private loading: Promise<Transcriber> | null = null;

  constructor(private opts: WhisperOptions) {}

  get repo() {
    return this.opts.repo;
  }

  /** True once model files exist in the cache folder. */
  isDownloaded(): boolean {
    const dir = path.join(this.opts.cacheDir, ...this.opts.repo.split('/'), 'onnx');
    try {
      return existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.onnx'));
    } catch {
      return false;
    }
  }

  get loaded() {
    return !!this.transcriber;
  }

  /** Load (and if needed, download) the model. */
  async load(): Promise<Transcriber> {
    if (this.transcriber) return this.transcriber;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = this.opts.cacheDir;
      tf.env.allowLocalModels = true;
      tf.env.allowRemoteModels = true;
      const files = new Map<string, { loaded: number; total: number }>();
      const pipe = await tf.pipeline('automatic-speech-recognition', this.opts.repo, {
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
        device: 'cpu',
        progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
          if (p.status === 'progress' && p.file && p.total) {
            files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
            let l = 0;
            let t = 0;
            for (const f of files.values()) { l += f.loaded; t += f.total; }
            this.opts.onProgress?.(t ? l / t : 0);
          }
        },
      } as never);
      this.transcriber = pipe as unknown as Transcriber;
      this.opts.onProgress?.(1);
      return this.transcriber;
    })();
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  async transcribe(samples: Float32Array): Promise<string> {
    const t = await this.load();
    const r = await t(samples, { chunk_length_s: 30, stride_length_s: 5 });
    const out = Array.isArray(r) ? r.map((x) => x.text).join(' ') : r.text;
    return out.trim();
  }

  dispose() {
    this.transcriber = null;
  }
}
