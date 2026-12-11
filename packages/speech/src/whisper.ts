// Local Whisper transcription. Runs the Whisper model with ONNX Runtime through
// transformers.js inside the main process: no audio leaves the device. Models are cached in
// the app data folder and downloaded once.
//
// The model is driven directly (not through the pipeline helper) so a vocabulary prompt can be
// given: Whisper reads it as "what was said just before", which makes it much more likely to
// spell names, app names and jargon the way the user does.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { SAMPLE_RATE, rms } from './audio';

export interface WhisperModelSpec {
  repo: string;
  /** English-only models (.en) use a shorter start sequence. */
  multilingual: boolean;
  dtype: { encoder_model: string; decoder_model_merged: string };
}

export interface WhisperOptions {
  cacheDir: string;
  model: WhisperModelSpec;
  onProgress?: (fraction: number) => void;
}

interface Loaded {
  processor: (audio: Float32Array) => Promise<Record<string, unknown>>;
  tokenizer: {
    encode(text: string, opts: { add_special_tokens: boolean }): number[];
    decode(ids: number[], opts: { skip_special_tokens: boolean }): string;
    convert_tokens_to_ids(t: string): number;
  };
  model: { generate(args: Record<string, unknown>): Promise<{ tolist(): (number | bigint)[][] }> };
}

/** Phrases Whisper tends to invent on silence or breath noise. */
const HALLUCINATIONS = /^(thanks for watching[.!]?|thank you for watching[.!]?|please subscribe[.!]?|you\.?|\.+|\[[^\]]*\]|\([^)]*\))$/i;

const MAX_WINDOW_S = 28;

/** Split long audio at the quietest point near each 28 s boundary. */
export function splitLongAudio(samples: Float32Array, rate = SAMPLE_RATE): Float32Array[] {
  const max = MAX_WINDOW_S * rate;
  if (samples.length <= max) return [samples];
  const parts: Float32Array[] = [];
  let start = 0;
  const win = Math.round(rate * 0.05);
  while (samples.length - start > max) {
    // Look for the quietest 50 ms window in the last 6 s of this piece.
    let best = start + max;
    let bestE = Infinity;
    for (let i = start + max - 6 * rate; i + win <= start + max; i += win) {
      const e = rms(samples, i, i + win);
      if (e < bestE) {
        bestE = e;
        best = i + Math.round(win / 2);
      }
    }
    parts.push(samples.subarray(start, best));
    start = best;
  }
  parts.push(samples.subarray(start));
  return parts;
}

export class WhisperEngine {
  private loadedModel: Loaded | null = null;
  private loading: Promise<Loaded> | null = null;

  constructor(private opts: WhisperOptions) {}

  get repo() {
    return this.opts.model.repo;
  }

  /** True once the model files for this precision exist in the cache folder. */
  isDownloaded(): boolean {
    const dir = path.join(this.opts.cacheDir, ...this.opts.model.repo.split('/'), 'onnx');
    const suffix = (d: string) => (d === 'fp32' ? '' : d === 'q8' ? '_quantized' : `_${d}`);
    const { encoder_model: enc, decoder_model_merged: dec } = this.opts.model.dtype;
    try {
      if (!existsSync(dir)) return false;
      const files = readdirSync(dir);
      return files.includes(`encoder_model${suffix(enc)}.onnx`) && files.includes(`decoder_model_merged${suffix(dec)}.onnx`);
    } catch {
      return false;
    }
  }

  get loaded() {
    return !!this.loadedModel;
  }

  /** Load (and if needed, download) the model. */
  async load(): Promise<Loaded> {
    if (this.loadedModel) return this.loadedModel;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = this.opts.cacheDir;
      tf.env.allowLocalModels = true;
      tf.env.allowRemoteModels = true;
      const files = new Map<string, { loaded: number; total: number }>();
      const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) {
          files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
          let l = 0;
          let t = 0;
          for (const f of files.values()) { l += f.loaded; t += f.total; }
          this.opts.onProgress?.(t ? l / t : 0);
        }
      };
      const { repo, dtype } = this.opts.model;
      const [processor, tokenizer, model] = await Promise.all([
        tf.AutoProcessor.from_pretrained(repo, { progress_callback } as never),
        tf.AutoTokenizer.from_pretrained(repo, { progress_callback } as never),
        tf.WhisperForConditionalGeneration.from_pretrained(repo, { dtype, device: 'cpu', progress_callback } as never),
      ]);
      this.loadedModel = { processor, tokenizer, model } as unknown as Loaded;
      this.opts.onProgress?.(1);
      return this.loadedModel;
    })();
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  private startTokens(m: Loaded, prompt: string): number[] {
    const id = (t: string) => m.tokenizer.convert_tokens_to_ids(t);
    const start = this.opts.model.multilingual
      ? [id('<|startoftranscript|>'), id('<|en|>'), id('<|transcribe|>'), id('<|notimestamps|>')]
      : [id('<|startoftranscript|>'), id('<|notimestamps|>')];
    const p = prompt.trim();
    if (!p) return start;
    // Whisper allows up to 224 tokens of context; keep the hint short so it can't dominate.
    const promptIds = m.tokenizer.encode(' ' + p, { add_special_tokens: false }).slice(-60);
    return [id('<|startofprev|>'), ...promptIds, ...start];
  }

  private async transcribeWindow(m: Loaded, samples: Float32Array, prompt: string): Promise<string> {
    const inputs = await m.processor(samples);
    const ids = this.startTokens(m, prompt);
    const seconds = samples.length / SAMPLE_RATE;
    const out = await m.model.generate({
      ...inputs,
      decoder_input_ids: ids,
      // Normal speech is under 5 tokens a second; the cap stops runaway repetition.
      max_new_tokens: Math.min(440 - ids.length, Math.round(12 + seconds * 7)),
    });
    const seq = out.tolist()[0].map(Number).slice(ids.length);
    return m.tokenizer.decode(seq, { skip_special_tokens: true }).trim();
  }

  /**
   * Transcribe 16 kHz mono audio. `prompt` is a short list of words and names to expect.
   */
  async transcribe(samples: Float32Array, prompt = ''): Promise<string> {
    const m = await this.load();
    const parts: string[] = [];
    for (const piece of splitLongAudio(samples)) {
      // Each window gets the vocabulary plus the end of the previous window as context.
      const context = [prompt, parts.join(' ').split(/\s+/).slice(-20).join(' ')].filter(Boolean).join(' ');
      const text = await this.transcribeWindow(m, piece, context);
      if (text && !HALLUCINATIONS.test(text)) parts.push(text);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  dispose() {
    this.loadedModel = null;
  }
}
