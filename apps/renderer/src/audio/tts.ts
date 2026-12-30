// Spoken replies. The main process makes the audio: with a neural voice on this computer (Kokoro or
// Supertonic) or an online voice, which falls back to the local one. If neither works, the Windows
// voices are used.
import type { Settings, VoiceAudio, VoiceSpeakOptions, VoiceStatus } from '@parley/shared';
import { api } from '../api';

export function listVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const v = speechSynthesis.getVoices();
    if (v.length) return resolve(v);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

function speakSystem(text: string, voiceName?: string): Promise<void> {
  return new Promise((resolve) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices();
    const v = voices.find((x) => x.name === voiceName) ?? voices.find((x) => x.default && x.lang.startsWith('en')) ?? voices.find((x) => x.lang.startsWith('en'));
    if (v) u.voice = v;
    u.rate = 1.03;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

// ---------------- natural voice player ----------------

interface Job {
  id: string;
  sources: AudioBufferSourceNode[];
  /** When the last scheduled piece ends, in AudioContext time. */
  endAt: number;
  gotLast: boolean;
  expected: number;
  /** Pause asked for after the last scheduled piece (from its punctuation). */
  lastPause?: number;
  resolve: () => void;
  failed: (msg: string) => void;
}

let ctx: AudioContext | null = null;
let job: Job | null = null;
let endTimer = 0;
let unsubscribe: (() => void) | null = null;

function ensureListener() {
  if (unsubscribe) return;
  unsubscribe = api.on('voice:audio', onAudio);
}

function onAudio(a: VoiceAudio) {
  const j = job;
  if (!j || a.id !== j.id) return; // not ours (another window, or a reply we already stopped)
  if (a.error) {
    j.failed(a.error);
    return;
  }
  if (a.samples && a.samples.length) {
    if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
    const samples = a.samples instanceof Float32Array ? a.samples : new Float32Array(a.samples as ArrayLike<number>);
    const buf = ctx.createBuffer(1, samples.length, a.sampleRate);
    buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    // Pauses between pieces follow the punctuation (longer after a question than a comma), like
    // a person's. Streamed chunks of one request join seamlessly; the first piece gets a small
    // cushion against hiccups.
    const gap = a.join ? 0 : j.sources.length ? j.lastPause ?? 0.12 : 0;
    const lead = a.join ? 0.02 : j.sources.length ? 0.02 : 0.08;
    const at = Math.max(ctx.currentTime + lead, j.endAt + gap);
    src.start(at);
    j.endAt = at + buf.duration;
    j.lastPause = a.pause ?? 0.12;
    j.sources.push(src);
  }
  if (a.last) j.gotLast = true;
  scheduleEnd();
}

function scheduleEnd() {
  const j = job;
  if (!j || !j.gotLast) return;
  window.clearTimeout(endTimer);
  const remaining = ctx ? Math.max(0, j.endAt - ctx.currentTime) : 0;
  endTimer = window.setTimeout(() => {
    if (job === j) {
      job = null;
      j.resolve();
    }
  }, remaining * 1000 + 30);
}

async function speakNatural(text: string, opts: VoiceSpeakOptions): Promise<void> {
  ensureListener();
  if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  return new Promise<void>((resolve, reject) => {
    const pending: Job = {
      id: '',
      sources: [],
      endAt: 0,
      gotLast: false,
      expected: 0,
      resolve,
      failed: (msg) => {
        if (job === pending) job = null;
        reject(new Error(msg));
      },
    };
    job = pending;
    api.invoke('voice:speak', text, opts).then(({ id }) => {
      if (job !== pending) {
        void api.invoke('voice:stop', id); // stopped before it started
        return;
      }
      pending.id = id;
    }, (e: Error) => pending.failed(e.message));
  });
}

/**
 * Play a voice job the main process started on its own (a reply spoken while it's being written).
 * Resolves true when it finishes or is stopped, false if the voice failed.
 */
export function playStream(id: string): Promise<boolean> {
  stopSpeaking();
  ensureListener();
  if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return new Promise<boolean>((resolve) => {
    const j: Job = {
      id,
      sources: [],
      endAt: 0,
      gotLast: false,
      expected: 0,
      resolve: () => resolve(true),
      failed: () => {
        if (job === j) job = null;
        resolve(false);
      },
    };
    job = j;
  });
}

let voiceState: VoiceStatus | null = null;
api.on('voice:progress', (v) => {
  voiceState = v;
});

/**
 * Speak a reply with the user's chosen voice. Resolves when playback ends or is stopped.
 * Falls back to the Windows voice when the natural voice isn't available.
 */
export async function speak(text: string, s?: Pick<Settings, 'voiceEngine' | 'naturalVoice' | 'voiceSpeed' | 'voiceName'> | null, override?: VoiceSpeakOptions): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  const engine = override?.engine ?? (s?.voiceEngine === 'system' && !override?.voice ? 'system' : s?.voiceEngine === 'online' ? 'online' : 'natural');
  if (engine !== 'system') {
    voiceState ??= await api.invoke('voice:status').catch(() => null);
    const localReady = !!voiceState?.models[override?.voice?.startsWith('st:') ? 'supertonic' : override?.voice ? 'kokoro' : voiceState.model]?.downloaded;
    // The online voice falls back to the local one in the main process; only skip it when neither can work.
    if (localReady || (engine === 'online' && voiceState?.online.keySet)) {
      try {
        await speakNatural(text, { voice: override?.voice, speed: override?.speed ?? s?.voiceSpeed, engine, personality: override?.personality });
        return;
      } catch {
        // fall through to the Windows voice
      }
    }
  }
  await speakSystem(text, s?.voiceName);
}

export function stopSpeaking() {
  speechSynthesis.cancel();
  const j = job;
  job = null;
  window.clearTimeout(endTimer);
  if (j) {
    for (const src of j.sources) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
    if (j.id) void api.invoke('voice:stop', j.id);
    j.resolve();
  }
}

export function isSpeaking() {
  return speechSynthesis.speaking || !!job;
}
