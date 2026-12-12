// Chat engines for open conversation. Two kinds:
//  - LocalChatEngine: a small language model that runs on this computer with ONNX Runtime
//    (downloaded once; nothing leaves the device).
//  - OpenAICompatibleEngine: any server that speaks the OpenAI chat API: OpenAI, Azure OpenAI,
//    Groq, OpenRouter, or a local Ollama / LM Studio server. Smarter, but text is sent there.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatEngine {
  readonly kind: 'local' | 'api';
  reply(messages: ChatMessage[], opts?: { maxTokens?: number }): Promise<string>;
}

/** Make model output fit for speaking: no stage directions, markdown or emojis, at most N sentences. */
export function tidyReply(raw: string, maxSentences = 3): string {
  let t = raw
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1') // **bold** is just text
    .replace(/\([^)]{0,80}\)|\*[^*]{1,80}\*|\[[^\]]{0,80}\]/g, ' ') // (laughs) *grins* [pause]
    .replace(/[#*_`>~]+/g, '')
    .replace(/\p{Extended_Pictographic}|‍|️/gu, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,;:])(?=[,.!?])/g, '')
    .trim();
  t = t.replace(/^(parley|assistant)\s*:\s*/i, '');
  const sentences = t.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  let out = sentences.slice(0, maxSentences).join(' ');
  // A reply cut off by the token limit ends mid-sentence: drop the fragment if there's a full one.
  if (sentences.length > 0 && !/[.!?]["']?$/.test(out)) {
    const full = sentences.slice(0, maxSentences).filter((s) => /[.!?]["']?$/.test(s));
    out = full.length ? full.join(' ') : `${out}.`;
  }
  return out.trim();
}

export interface LocalModelInfo {
  repo: string;
  label: string;
  size: string;
  dtype: string;
}

interface Tok {
  apply_chat_template(m: ChatMessage[], o: Record<string, unknown>): { input_ids: { dims: number[] } } & Record<string, unknown>;
  decode(t: unknown, o: Record<string, unknown>): string;
}
interface LM {
  generate(a: Record<string, unknown>): Promise<{ dims: number[]; slice(...a: unknown[]): unknown }>;
}

export class LocalChatEngine implements ChatEngine {
  readonly kind = 'local' as const;
  private model: { tok: Tok; lm: LM } | null = null;
  private loading: Promise<{ tok: Tok; lm: LM }> | null = null;
  private busy: Promise<unknown> = Promise.resolve();

  constructor(private opts: { cacheDir: string; model: LocalModelInfo; onProgress?: (f: number) => void }) {}

  get repo() {
    return this.opts.model.repo;
  }

  get loaded() {
    return !!this.model;
  }

  isDownloaded(): boolean {
    const file = path.join(this.opts.cacheDir, ...this.opts.model.repo.split('/'), 'onnx', `model_${this.opts.model.dtype}.onnx`);
    try {
      if (!existsSync(file)) return false;
      // Big models keep their weights in a separate .onnx_data file next to a tiny graph file.
      return statSync(file).size > 10_000_000 || existsSync(`${file}_data`);
    } catch {
      return false;
    }
  }

  async load() {
    if (this.model) return this.model;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = this.opts.cacheDir;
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
      const [tok, lm] = await Promise.all([
        tf.AutoTokenizer.from_pretrained(this.opts.model.repo, { progress_callback } as never),
        tf.AutoModelForCausalLM.from_pretrained(this.opts.model.repo, { dtype: this.opts.model.dtype, device: 'cpu', progress_callback } as never),
      ]);
      this.model = { tok: tok as unknown as Tok, lm: lm as unknown as LM };
      this.opts.onProgress?.(1);
      return this.model;
    })();
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  async reply(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<string> {
    const { tok, lm } = await this.load();
    // One generation at a time: the model isn't re-entrant.
    const run = this.busy.then(async () => {
      const inputs = tok.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
      const out = await lm.generate({
        ...inputs,
        max_new_tokens: opts.maxTokens ?? 70,
        do_sample: true,
        temperature: 0.75,
        top_p: 0.9,
        repetition_penalty: 1.1,
      });
      const n = inputs.input_ids.dims[1];
      return tok.decode(out.slice(null, [n, null]), { skip_special_tokens: true });
    });
    this.busy = run.catch(() => {});
    return tidyReply(await run);
  }

  dispose() {
    this.model = null;
  }
}

export class OpenAICompatibleEngine implements ChatEngine {
  readonly kind = 'api' as const;

  constructor(private opts: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }) {}

  async reply(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<string> {
    const base = this.opts.baseUrl.replace(/\/+$/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 20_000);
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}`, 'api-key': this.opts.apiKey } : {}),
        },
        body: JSON.stringify({ model: this.opts.model, messages, max_tokens: opts.maxTokens ?? 160, temperature: 0.8 }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`The chat service answered ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
      }
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = data.choices?.[0]?.message?.content ?? '';
      if (!text.trim()) throw new Error('The chat service returned an empty reply.');
      return tidyReply(text, 4);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error('The chat service took too long to answer.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}
