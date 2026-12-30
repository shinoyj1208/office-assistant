// Supertonic: a fast, expressive text-to-speech model (OpenRAIL licence) that runs on this computer
// with ONNX Runtime, like Kokoro. It speaks with livelier intonation than Kokoro and still runs
// faster than real time on a laptop CPU. Downloaded once (about 260 MB) into the app data folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SUPERTONIC_REPO = 'onnx-community/Supertonic-TTS-ONNX';
export const SUPERTONIC_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
const VOICE_URL = (v: string) => `https://huggingface.co/${SUPERTONIC_REPO}/resolve/main/voices/${v}.bin`;

interface RawAudioLike {
  audio: Float32Array;
  sampling_rate: number;
}
type TtsPipeline = (text: string, opts: { speaker_embeddings: Float32Array; num_inference_steps: number; speed: number }) => Promise<RawAudioLike>;

export interface SupertonicOptions {
  cacheDir: string;
  onProgress?: (fraction: number) => void;
  /** Denoising steps: more is slightly cleaner and slower. 8 is a good balance on laptops. */
  steps?: number;
}

export class SupertonicEngine {
  private tts: TtsPipeline | null = null;
  private loading: Promise<TtsPipeline> | null = null;
  private styles = new Map<string, Float32Array>();

  constructor(private opts: SupertonicOptions) {}

  private get dir() {
    return path.join(this.opts.cacheDir, ...SUPERTONIC_REPO.split('/'));
  }

  isDownloaded(): boolean {
    try {
      const onnx = readdirSync(path.join(this.dir, 'onnx'));
      const voices = readdirSync(path.join(this.dir, 'voices'));
      return ['latent_denoiser.onnx_data', 'text_encoder.onnx_data', 'voice_decoder.onnx_data'].every((f) => onnx.includes(f)) &&
        SUPERTONIC_VOICES.every((v) => voices.includes(`${v}.bin`));
    } catch {
      return false;
    }
  }

  get loaded() {
    return !!this.tts;
  }

  /** The voice styles are small files next to the model; fetch any that are missing. */
  private async ensureVoices() {
    const dir = path.join(this.dir, 'voices');
    mkdirSync(dir, { recursive: true });
    for (const v of SUPERTONIC_VOICES) {
      const file = path.join(dir, `${v}.bin`);
      if (existsSync(file)) continue;
      const res = await fetch(VOICE_URL(v), { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Couldn't download voice ${v} (HTTP ${res.status}).`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
  }

  private style(voice: string): Float32Array {
    const v = voice.replace(/^st:/, '');
    if (!(SUPERTONIC_VOICES as readonly string[]).includes(v)) throw new Error(`Unknown Supertonic voice "${voice}".`);
    let s = this.styles.get(v);
    if (!s) {
      const buf = readFileSync(path.join(this.dir, 'voices', `${v}.bin`));
      s = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
      this.styles.set(v, s);
    }
    return s;
  }

  async load(): Promise<TtsPipeline> {
    if (this.tts) return this.tts;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = this.opts.cacheDir;
      tf.env.allowRemoteModels = true;
      const files = new Map<string, { loaded: number; total: number }>();
      const tts = await tf.pipeline('text-to-speech', SUPERTONIC_REPO, {
        device: 'cpu',
        dtype: 'fp32',
        progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
          if (p.status === 'progress' && p.file && p.total) {
            files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
            let l = 0;
            let t = 0;
            for (const f of files.values()) { l += f.loaded; t += f.total; }
            this.opts.onProgress?.(t ? (l / t) * 0.97 : 0);
          }
        },
      } as never);
      await this.ensureVoices();
      this.tts = tts as unknown as TtsPipeline;
      await this.tts('Ready.', { speaker_embeddings: this.style('F1'), num_inference_steps: 2, speed: 1 }).catch(() => {});
      this.opts.onProgress?.(1);
      return this.tts;
    })();
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  /** Synthesize one piece of text with a voice like 'st:F1'. */
  async synthesize(text: string, voice: string, speed = 1): Promise<{ samples: Float32Array; sampleRate: number }> {
    const tts = await this.load();
    // Supertonic's natural pace is a little slow; 1.05 matches Kokoro at 1.0.
    const out = await tts(text, { speaker_embeddings: this.style(voice), num_inference_steps: this.opts.steps ?? 8, speed: 1.05 * speed });
    return { samples: out.audio, sampleRate: out.sampling_rate };
  }

  dispose() {
    this.tts = null;
  }
}
