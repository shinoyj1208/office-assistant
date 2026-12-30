// Chat engines for open conversation. Two kinds:
//  - LocalChatEngine: a small language model that runs on this computer with ONNX Runtime
//    (downloaded once; nothing leaves the device).
//  - OpenAICompatibleEngine: any server that speaks the OpenAI chat API: OpenAI, Azure OpenAI,
//    Groq, OpenRouter, or a local Ollama / LM Studio server. Smarter, but text is sent there.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ToolSpec } from './provider';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamOptions {
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ChatEngine {
  readonly kind: 'local' | 'api';
  reply(messages: ChatMessage[], opts?: { maxTokens?: number }): Promise<string>;
  /** Generate a reply, calling `onDelta` with each new piece of raw text. Resolves with the raw text. */
  stream(messages: ChatMessage[], onDelta: (text: string) => void, opts?: StreamOptions): Promise<string>;
}

/** Clean model text for speaking: no stage directions, markdown or emojis. Keeps every sentence. */
export function tidyText(raw: string): string {
  return raw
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
    .trim()
    .replace(/^(parley|assistant)\s*:\s*/i, '');
}

/** Make model output fit for speaking: no stage directions, markdown or emojis, at most N sentences. */
export function tidyReply(raw: string, maxSentences = 3): string {
  const t = tidyText(raw);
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

  async stream(messages: ChatMessage[], onDelta: (text: string) => void, opts: StreamOptions = {}): Promise<string> {
    const { tok, lm } = await this.load();
    const tf = await import('@huggingface/transformers');
    const run = this.busy.then(async () => {
      if (opts.signal?.aborted) return '';
      const inputs = tok.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
      let text = '';
      const streamer = new tf.TextStreamer(tok as never, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (piece: string) => {
          if (opts.signal?.aborted || !piece) return;
          text += piece;
          onDelta(piece);
        },
      });
      await lm.generate({
        ...inputs,
        max_new_tokens: opts.maxTokens ?? 70,
        do_sample: true,
        temperature: 0.75,
        top_p: 0.9,
        repetition_penalty: 1.1,
        streamer,
      });
      return text;
    });
    this.busy = run.catch(() => {});
    return run;
  }

  dispose() {
    this.model = null;
  }
}

/** What a tool-calling request came back with: one function call, or plain text. */
export type ToolChoice = { tool: string; args: unknown } | { text: string };

interface CompletionMessage {
  content?: string | null;
  tool_calls?: { type?: string; function?: { name?: string; arguments?: string } }[];
}

export class OpenAICompatibleEngine implements ChatEngine {
  readonly kind = 'api' as const;

  constructor(private opts: { baseUrl: string; apiKey: string; model: string; timeoutMs?: number }) {}

  private async complete(body: Record<string, unknown>, timeoutMs = this.opts.timeoutMs ?? 20_000): Promise<CompletionMessage> {
    const base = this.opts.baseUrl.replace(/\/+$/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}`, 'api-key': this.opts.apiKey } : {}),
        },
        body: JSON.stringify({ model: this.opts.model, ...body }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`The chat service answered ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`);
      }
      const data = (await res.json()) as { choices?: { message?: CompletionMessage }[] };
      return data.choices?.[0]?.message ?? {};
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new Error('The chat service took too long to answer.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async reply(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<string> {
    const msg = await this.complete({ messages, max_tokens: opts.maxTokens ?? 160, temperature: 0.8 });
    const text = msg.content ?? '';
    if (!text.trim()) throw new Error('The chat service returned an empty reply.');
    return tidyReply(text, 4);
  }

  async stream(messages: ChatMessage[], onDelta: (text: string) => void, opts: StreamOptions = {}): Promise<string> {
    const base = this.opts.baseUrl.replace(/\/+$/, '');
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', abort, { once: true });
    // Time out only while waiting for the first token; after that the stream sets the pace.
    let timer = setTimeout(abort, this.opts.timeoutMs ?? 20_000);
    let text = '';
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}`, 'api-key': this.opts.apiKey } : {}),
        },
        body: JSON.stringify({ model: this.opts.model, messages, max_tokens: opts.maxTokens ?? 160, temperature: 0.8, stream: true }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => '');
        throw new Error(`The chat service answered ${res.status}${body ? `: ${body.slice(0, 160)}` : ''}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return text;
          let piece = '';
          try {
            const j = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[] };
            piece = j.choices?.[0]?.delta?.content ?? '';
          } catch {
            continue; // a keep-alive or a line we don't understand
          }
          if (!piece) continue;
          if (!text) { clearTimeout(timer); timer = setTimeout(abort, 60_000); }
          text += piece;
          onDelta(piece);
        }
      }
      return text;
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        if (opts.signal?.aborted) return text; // stopped on purpose
        throw new Error('The chat service took too long to answer.');
      }
      throw e;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', abort);
    }
  }

  /** Plain completion without the spoken-reply tidying (for summaries and other text work). */
  async text(messages: ChatMessage[], opts: { maxTokens?: number; timeoutMs?: number } = {}): Promise<string> {
    const msg = await this.complete({ messages, max_tokens: opts.maxTokens ?? 200, temperature: 0.2 }, opts.timeoutMs);
    const text = (msg.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    if (!text) throw new Error('The chat service returned an empty reply.');
    return text;
  }

  /**
   * Ask the model to pick one of `tools`, or answer in text. The arguments are untrusted: the
   * caller must validate them. Throws if the server rejects tools (some local servers do).
   */
  async callTool(messages: ChatMessage[], tools: ToolSpec[], opts: { timeoutMs?: number } = {}): Promise<ToolChoice> {
    const msg = await this.complete(
      {
        messages,
        tools: tools.map((t) => ({ type: 'function', function: t })),
        tool_choice: 'auto',
        temperature: 0,
        max_tokens: 300,
      },
      opts.timeoutMs ?? 10_000,
    );
    const call = msg.tool_calls?.find((c) => c.function?.name);
    if (call?.function?.name) {
      let args: unknown = {};
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        throw new Error('The chat service returned a malformed command.');
      }
      return { tool: call.function.name, args };
    }
    return { text: (msg.content ?? '').trim() };
  }
}
