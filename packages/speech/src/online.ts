// Online voices: OpenAI-compatible speech servers (/audio/speech) and ElevenLabs. Both return raw
// 16-bit PCM at 24 kHz, which is streamed to the player as it arrives so speech starts within a
// fraction of a second. Only the reply text (and a short speaking-style note) is sent.

export const ONLINE_SAMPLE_RATE = 24000;

export interface OnlineSpeechRequest {
  provider: 'openai' | 'elevenlabs';
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1. Ignored for ElevenLabs. */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** OpenAI voice name or ElevenLabs voice ID. */
  voice: string;
  text: string;
  /** How to speak (OpenAI gpt-4o-mini-tts only), e.g. "warm and upbeat". */
  instructions?: string;
  signal?: AbortSignal;
  /** Give up if no audio arrives within this time. */
  timeoutMs?: number;
}

/** Turn little-endian 16-bit PCM into float samples. `carry` holds an odd byte between chunks. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const n = Math.floor(bytes.length / 2);
  const out = new Float32Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

function request(r: OnlineSpeechRequest): { url: string; init: RequestInit } {
  if (r.provider === 'elevenlabs') {
    return {
      url: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(r.voice)}/stream?output_format=pcm_24000`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'xi-api-key': r.apiKey },
        body: JSON.stringify({ text: r.text, model_id: r.model || 'eleven_flash_v2_5' }),
      },
    };
  }
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (r.apiKey) {
    headers.authorization = `Bearer ${r.apiKey}`;
    headers['api-key'] = r.apiKey; // Azure OpenAI
  }
  const body: Record<string, unknown> = { model: r.model || 'gpt-4o-mini-tts', voice: r.voice, input: r.text, response_format: 'pcm' };
  if (r.instructions && /gpt-4o/.test(r.model)) body.instructions = r.instructions;
  return { url: `${r.baseUrl.replace(/\/+$/, '')}/audio/speech`, init: { method: 'POST', headers, body: JSON.stringify(body) } };
}

/** Explain an HTTP error in plain words. */
async function describe(res: Response): Promise<string> {
  let detail = '';
  try {
    const j = (await res.json()) as { error?: { message?: string } | string; detail?: { message?: string } | string };
    const e = j.error ?? j.detail;
    detail = typeof e === 'string' ? e : e?.message ?? '';
  } catch {
    /* not JSON */
  }
  if (res.status === 401 || res.status === 403) return `The voice service didn't accept the API key${detail ? `: ${detail}` : '.'}`;
  if (res.status === 404) return `The voice service doesn't know that voice or model${detail ? `: ${detail}` : '.'}`;
  if (res.status === 429) return `The voice service says you're over its limit${detail ? `: ${detail}` : '.'}`;
  return `The voice service returned an error (HTTP ${res.status})${detail ? `: ${detail}` : '.'}`;
}

/**
 * Stream speech for `text`. `onAudio` gets float samples at ONLINE_SAMPLE_RATE in pieces of about
 * `chunkSeconds`. Resolves with the total number of samples once the stream ends.
 */
export async function streamOnlineSpeech(r: OnlineSpeechRequest, onAudio: (samples: Float32Array) => void, chunkSeconds = 0.4): Promise<number> {
  const { url, init } = request(r);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), r.timeoutMs ?? 10_000);
  const signal = r.signal ? AbortSignal.any([r.signal, timeout.signal]) : timeout.signal;
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal });
  } catch (err) {
    clearTimeout(timer);
    if (r.signal?.aborted) throw err;
    throw new Error(timeout.signal.aborted ? 'The voice service took too long to answer.' : "Couldn't reach the voice service.");
  }
  if (!res.ok || !res.body) {
    clearTimeout(timer);
    throw new Error(await describe(res));
  }
  const chunkBytes = Math.round(ONLINE_SAMPLE_RATE * chunkSeconds) * 2;
  const firstBytes = Math.round(ONLINE_SAMPLE_RATE * 0.25) * 2; // start playing quickly
  let pending = new Uint8Array(0);
  let total = 0;
  const flush = (all: boolean) => {
    const want = total === 0 ? firstBytes : chunkBytes;
    while (pending.length >= want || (all && pending.length >= 2)) {
      const take = all && pending.length < want ? pending.length - (pending.length % 2) : want;
      const samples = pcm16ToFloat(pending.subarray(0, take));
      pending = pending.slice(take);
      total += samples.length;
      onAudio(samples);
      if (!all) break;
    }
  };
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer); // audio is flowing; the stream can take as long as the speech
      const next = new Uint8Array(pending.length + value.length);
      next.set(pending);
      next.set(value, pending.length);
      pending = next;
      flush(false);
      flush(false);
    }
    flush(true);
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  if (!total) throw new Error('The voice service sent no audio.');
  return total;
}
