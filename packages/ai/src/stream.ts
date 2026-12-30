// Turns a stream of model tokens into speakable sentences as soon as each one is complete, so the
// voice can start on the first sentence while the model is still writing the rest.
import { tidyText } from './chat';

/** Words whose trailing dot doesn't end a sentence. */
const ABBREV = /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|approx|no|fig|inc|ltd|e\.g|i\.e|a\.m|p\.m|u\.s)\.$/i;

export interface SentenceStreamOptions {
  /** Stop after this many sentences (spoken replies should be short). */
  maxSentences?: number;
  /**
   * A first sentence longer than this is split at its first comma after it, so the voice can
   * start sooner. 0 turns this off.
   */
  earlyClauseChars?: number;
  /** Called once when `maxSentences` is reached, to stop generating. */
  onLimit?: () => void;
}

export class SentenceStream {
  private buf = '';
  private sentences: string[] = [];
  private stopped = false;

  constructor(private onSentence: (sentence: string) => void, private opts: SentenceStreamOptions = {}) {}

  /** Everything emitted so far, as one string. */
  get text(): string {
    return this.sentences.join(' ');
  }

  get count(): number {
    return this.sentences.length;
  }

  push(delta: string) {
    if (this.stopped) return;
    this.buf += delta;
    this.drain(false);
  }

  /** The model finished: emit whatever is left. Returns the full spoken text. */
  end(): string {
    if (!this.stopped) this.drain(true);
    this.stopped = true;
    return this.text;
  }

  private emit(raw: string) {
    const s = tidyText(raw);
    if (!/[\p{L}\p{N}]/u.test(s)) return; // only punctuation or a stage direction
    this.sentences.push(s);
    this.onSentence(s);
    const max = this.opts.maxSentences ?? 4;
    if (this.sentences.length >= max) {
      this.stopped = true;
      this.opts.onLimit?.();
    }
  }

  private drain(final: boolean) {
    // Hold everything while the model is "thinking" out loud; it's dropped by tidyText.
    for (;;) {
      if (this.stopped) return;
      this.buf = this.buf.replace(/<think>[\s\S]*?<\/think>\s*/g, '');
      const open = this.buf.indexOf('<think>');
      if (open >= 0 && this.buf.indexOf('</think>', open) < 0) {
        if (!final) return;
        this.buf = this.buf.slice(0, open);
      }
      const cut = this.boundary(final);
      if (cut < 0) break;
      const piece = this.buf.slice(0, cut);
      this.buf = this.buf.slice(cut);
      this.emit(piece);
    }
    if (final && this.buf.trim()) {
      const rest = tidyText(this.buf);
      this.buf = '';
      if (rest) this.emit(/[.!?]["']?$/.test(rest) ? rest : `${rest}.`);
    }
  }

  /** Index just after the next complete sentence in the buffer, or -1. */
  private boundary(final: boolean): number {
    const b = this.buf;
    const re = /([.!?]+["')\]]*)(\s+|$)|\n+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b))) {
      const end = m.index + m[0].length;
      if (m[0].startsWith('\n')) {
        if (b.slice(0, m.index).trim()) return end;
        continue;
      }
      // At the very end of the buffer we can't tell "3." from "3.5" or "Dr." from "Dr. Lee" yet.
      if (!m[2] && !final) return -1;
      const before = b.slice(0, m.index + m[1].length);
      if (m[1] === '.' && ABBREV.test(before)) continue;
      if (m[1] === '.' && /(?:^|\s)[A-Z]\.$/.test(before)) continue; // initials: "J. R. R. Tolkien"
      return end;
    }
    // A long first sentence: start speaking at a clause break instead of waiting for the full stop.
    const early = this.opts.earlyClauseChars ?? 90;
    if (early > 0 && this.sentences.length === 0 && b.length > early) {
      const comma = b.slice(early).search(/[,;:—–]\s/);
      if (comma >= 0) return early + comma + 2;
    }
    return -1;
  }
}
