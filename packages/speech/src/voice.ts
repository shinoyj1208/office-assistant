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

/** Small fixes so the voice reads text the way a person would say it. */
export function prepareForSpeech(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/\b(\d{1,2}):00(?=\s*[AaPp]\.?\s?[Mm]\b)/g, '$1') // 4:00 PM -> 4 PM
    .replace(/\bto-do\b/gi, 'to do')
    .replace(/\be-?mails?\b/gi, (m) => m.toLowerCase().replace('-', ''))
    .replace(/\bURL\b/g, 'link')
    .replace(/\be\.g\.,?/gi, 'for example,')
    .replace(/\bi\.e\.,?/gi, 'that is,')
    .replace(/,?\s*\betc\.(?=\s|$)/gi, ', and so on.')
    .replace(/\s+vs\.?\s+/gi, ' versus ')
    .replace(/\bapprox\.\s*/gi, 'about ')
    .replace(/~\s?(?=\d)/g, 'about ')
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\s&\s/g, ' and ')
    .replace(/\bOK\b/g, 'okay')
    .replace(/\s*(?:—|–|\s-\s)\s*/g, ', ') // a dash is a short pause
    .replace(/\.{3,}|…/g, '... ') // a trailing-off pause, kept for the voice
    .replace(/\s*\(([^)]{1,60})\)/g, ', $1,') // a short aside is said with pauses around it
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * How long to pause after a piece of speech, in seconds, from how it ends. People pause longer
 * after a question than after a comma; a fixed gap is one of the things that sounds robotic.
 */
export function pauseAfter(piece: string): number {
  const t = piece.trim();
  if (/\?["')]*$/.test(t)) return 0.34;
  if (/!["')]*$/.test(t)) return 0.28;
  if (/(\.\.\.|…)$/.test(t)) return 0.4;
  if (/[.]["')]*$/.test(t)) return 0.24;
  if (/[:;]$/.test(t)) return 0.18;
  if (/,$/.test(t)) return 0.1;
  return 0.06; // a clause cut mid-sentence: keep it flowing
}

/**
 * Trim the silence a voice model leaves before and after a clip (it varies from clip to clip),
 * keeping a little breathing room, and fade the edges so pieces don't click when they're joined.
 * Pauses between pieces are then set by `pauseAfter`, so they sound deliberate and even.
 */
export function tidyEdges(samples: Float32Array, sampleRate: number, opts: { leadMs?: number; tailMs?: number; fadeMs?: number } = {}): Float32Array {
  const win = Math.max(1, Math.round(sampleRate * 0.01));
  const th = 0.006;
  const loud = (i: number) => {
    let sum = 0;
    const end = Math.min(samples.length, i + win);
    for (let k = i; k < end; k++) sum += samples[k] * samples[k];
    return Math.sqrt(sum / Math.max(1, end - i)) > th;
  };
  let first = -1;
  for (let i = 0; i < samples.length; i += win) if (loud(i)) { first = i; break; }
  if (first < 0) return samples; // all quiet: leave it alone
  let last = samples.length;
  for (let i = Math.floor((samples.length - 1) / win) * win; i >= 0; i -= win) if (loud(i)) { last = Math.min(samples.length, i + win); break; }
  const lead = Math.round((sampleRate * (opts.leadMs ?? 25)) / 1000);
  const tail = Math.round((sampleRate * (opts.tailMs ?? 90)) / 1000); // soft endings ("...s", "...th") trail off
  const out = samples.slice(Math.max(0, first - lead), Math.min(samples.length, last + tail));
  const fade = Math.min(Math.floor(out.length / 4), Math.round((sampleRate * (opts.fadeMs ?? 8)) / 1000));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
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
