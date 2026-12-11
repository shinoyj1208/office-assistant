// Natural-sounding speech output with Kokoro, a small neural text-to-speech model (82M parameters,
// Apache 2.0). It runs locally with ONNX Runtime, like Whisper: reply text never leaves the
// device. The model is downloaded once into the app data folder.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const VOICE_REPO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const VOICE_SAMPLE_RATE = 24000;

interface KokoroAudio {
  audio: Float32Array;
  sampling_rate: number;
}
interface Kokoro {
  generate(text: string, opts: { voice: string; speed?: number }): Promise<KokoroAudio>;
}

export interface VoiceEngineOptions {
  cacheDir: string;
  onProgress?: (fraction: number) => void;
}

/** Small fixes so the voice reads app text naturally. */
export function prepareForSpeech(text: string): string {
  return text
    .replace(/\b(\d{1,2}):00(?=\s*[AaPp]\.?\s?[Mm]\b)/g, '$1') // 4:00 PM -> 4 PM
    .replace(/\bto-do\b/gi, 'to do')
    .replace(/\be-?mails?\b/gi, (m) => m.toLowerCase().replace('-', ''))
    .replace(/\bURL\b/g, 'link')
    .replace(/https?:\/\/\S+/g, 'the link');
}

/** Split a reply into sentence-sized pieces so playback can start after the first one. */
export function splitForSpeech(text: string, maxLen = 220): string[] {
  const clean = text
    .replace(/[*_`#>]+/g, ' ') // markdown-ish symbols read badly
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-•]|\d+[.)])\s+/, '').trim()) // list markers
    .filter(Boolean)
    .map((l, i, all) => (i < all.length - 1 && !/[.!?:;,]$/.test(l) ? `${l}.` : l)) // a line break is a pause
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    if (s.length <= maxLen) {
      out.push(s);
      continue;
    }
    // Long sentence: break at commas or semicolons, then at spaces.
    let cur = '';
    for (const part of s.split(/(?<=[,;:])\s+/)) {
      if ((cur + ' ' + part).trim().length > maxLen && cur) {
        out.push(cur.trim());
        cur = '';
      }
      cur += ' ' + part;
      while (cur.trim().length > maxLen) {
        const cut = cur.lastIndexOf(' ', maxLen);
        out.push(cur.slice(0, cut > 0 ? cut : maxLen).trim());
        cur = cur.slice(cut > 0 ? cut : maxLen);
      }
    }
    if (cur.trim()) out.push(cur.trim());
  }
  // Merge only fragments too short to say on their own ("Ok.") into the next piece. "Done." stays
  // separate: it synthesizes in a fraction of a second, so the reply starts sooner.
  const merged: string[] = [];
  for (const s of out) {
    const last = merged[merged.length - 1];
    if (last && last.length < 4 && last.length + s.length < maxLen) merged[merged.length - 1] = `${last} ${s}`;
    else merged.push(s);
  }
  return merged;
}

export class VoiceEngine {
  private tts: Kokoro | null = null;
  private loading: Promise<Kokoro> | null = null;

  constructor(private opts: VoiceEngineOptions) {}

  isDownloaded(): boolean {
    const dir = path.join(this.opts.cacheDir, ...VOICE_REPO.split('/'), 'onnx');
    try {
      return existsSync(dir) && readdirSync(dir).includes('model.onnx');
    } catch {
      return false;
    }
  }

  get loaded() {
    return !!this.tts;
  }

  async load(): Promise<Kokoro> {
    if (this.tts) return this.tts;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = this.opts.cacheDir;
      tf.env.allowRemoteModels = true;
      const { KokoroTTS } = await import('kokoro-js');
      const files = new Map<string, { loaded: number; total: number }>();
      const tts = await KokoroTTS.from_pretrained(VOICE_REPO, {
        dtype: 'fp32', // as fast as the quantised files on desktop CPUs, and the cleanest sound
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
      this.tts = tts as unknown as Kokoro;
      // Warm up so the first real reply isn't slow.
      await this.tts.generate('Ready.', { voice: 'af_heart' }).catch(() => {});
      this.opts.onProgress?.(1);
      return this.tts;
    })();
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  /** Synthesize one piece of text. Returns mono samples at VOICE_SAMPLE_RATE. */
  async synthesize(text: string, voice: string, speed = 1): Promise<Float32Array> {
    const tts = await this.load();
    const out = await tts.generate(text, { voice, speed });
    return out.audio;
  }

  dispose() {
    this.tts = null;
  }
}
