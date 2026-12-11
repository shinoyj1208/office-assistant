// Spoken replies. The natural voice (Kokoro, synthesized locally in the main process) is used
// when it's downloaded; otherwise, or if it fails, the Windows voices are used.
import type { Settings, VoiceAudio } from '@parley/shared';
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
    // A short pause between sentences sounds more natural than butting them together.
    const gap = j.sources.length ? 0.12 : 0;
    const at = Math.max(ctx.currentTime + 0.02, j.endAt + gap);
    src.start(at);
    j.endAt = at + buf.duration;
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

async function speakNatural(text: string, opts: { voice?: string; speed?: number }): Promise<void> {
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

let naturalReady: boolean | null = null;
api.on('voice:progress', (v) => {
  naturalReady = v.downloaded;
});

/**
 * Speak a reply with the user's chosen voice. Resolves when playback ends or is stopped.
 * Falls back to the Windows voice when the natural voice isn't available.
 */
export async function speak(text: string, s?: Pick<Settings, 'voiceEngine' | 'naturalVoice' | 'voiceSpeed' | 'voiceName'> | null, override?: { voice?: string; speed?: number }): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  const wantNatural = (s?.voiceEngine ?? 'natural') === 'natural' || !!override?.voice;
  if (wantNatural) {
    if (naturalReady === null) naturalReady = (await api.invoke('voice:status').catch(() => null))?.downloaded ?? false;
    if (naturalReady) {
      try {
        await speakNatural(text, { voice: override?.voice ?? s?.naturalVoice, speed: override?.speed ?? s?.voiceSpeed });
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
