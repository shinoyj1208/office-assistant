// Island state machine: idle, hub, control centre, listening, thinking, result, confirm, error.
import { create } from 'zustand';
import { REPLY_SPEED_MS, type AuthStatus, type CommandOutcome, type HotkeyEvent, type HotkeyFeature, type ModelStatus, type Settings } from '@parley/shared';
import { api } from '../api';
import { Recorder } from '../audio/recorder';
import { isSpeaking, playStream, speak, stopSpeaking } from '../audio/tts';

export type View = 'idle' | 'hub' | 'control' | 'listening' | 'thinking' | 'result' | 'confirm' | 'error';
export type ControlTab = 'today' | 'todo' | 'mail' | 'chat' | 'apps' | 'power';

interface Listening {
  mode: HotkeyFeature;
  locked: boolean;
  handsFree: boolean;
  /** Listening for a reply right after Parley answered (no key was pressed). */
  followUp?: boolean;
}

interface IslandState {
  view: View;
  tab: ControlTab;
  listening: Listening | null;
  level: number;
  outcome: CommandOutcome | null;
  notice: string | null;
  thinkingLabel: string;
  /** A chat answer while it's being written (shown live in the thinking card). */
  partial: string | null;
  settings: Settings | null;
  auth: AuthStatus | null;
  model: ModelStatus | null;
  hoverHold: boolean;
  set(p: Partial<IslandState>): void;
}

export const useIsland = create<IslandState>((set) => ({
  view: 'idle',
  tab: 'today',
  listening: null,
  level: 0,
  outcome: null,
  notice: null,
  thinkingLabel: 'Working…',
  partial: null,
  settings: null,
  auth: null,
  model: null,
  hoverHold: false,
  set: (p) => set(p),
}));

const get = () => useIsland.getState();
const put = (p: Partial<IslandState>) => useIsland.getState().set(p);

const recorder = new Recorder();
let dismissTimer: number | undefined;
let vadTimer: number | undefined;
/** The view to go back to after a voice interaction. */
let returnView: View = 'idle';

/** Playback of streamed replies, by voice job id: resolves false if the voice failed. */
const streamed = new Map<string, Promise<boolean>>();

// A reply being written in the main process: play its voice job and show the text so far.
api.on('reply:stream', (r) => {
  const st = get();
  if (st.view === 'listening') {
    if (r.voiceId) void api.invoke('voice:stop', r.voiceId); // you're already talking again
    return;
  }
  if (r.voiceId && !streamed.has(r.voiceId)) {
    streamed.clear();
    streamed.set(r.voiceId, playStream(r.voiceId));
  }
  if (r.text && st.view === 'thinking') put({ partial: r.text });
});

function clearTimers() {
  window.clearTimeout(dismissTimer);
  window.clearInterval(vadTimer);
}

export function goIdle() {
  clearTimers();
  put({ view: 'idle', outcome: null, notice: null, listening: null, partial: null });
  void api.invoke('island:focus', false);
}

export function openView(view: 'hub' | 'control', tab?: ControlTab) {
  clearTimers();
  put({ view, ...(tab ? { tab } : {}), outcome: null, notice: null });
}

/** Show a result, error or confirm card and schedule auto-dismiss where it makes sense. */
export function showOutcome(o: CommandOutcome, opts: { speakIt?: boolean } = {}) {
  clearTimers();
  const view: View = o.status === 'needs_confirm' ? 'confirm' : o.status === 'error' ? 'error' : 'result';
  put({ view, outcome: o, notice: null, listening: null, partial: null });
  const s = get().settings;
  const text = o.status === 'needs_confirm' ? `Please confirm. ${o.confirmText ?? ''}` : o.speak ?? o.message;
  if (opts.speakIt && s?.speakReplies && text) {
    // Already spoken (or still being spoken) by a streamed voice job: wait for it instead. If that
    // voice failed, say it with the Windows voice.
    const job = o.voiceId ? streamed.get(o.voiceId) : undefined;
    const playback = o.voiceId ? (job ?? Promise.resolve(true)).then((ok) => (ok ? undefined : speak(text, s))) : speak(text, s);
    void playback.then(() => {
      const now = get();
      if (now.view !== view || now.outcome?.id !== o.id) return; // something else happened meanwhile
      // Conversation: after answering a spoken question, listen for a reply without a key press.
      if (s.followUp && o.intentName === 'ask' && o.status === 'done') {
        void startListening('assistant', true, true);
        return;
      }
      if (s.autoCloseAfterAnswer && view === 'result') scheduleDismiss(2500);
    });
    if (view !== 'result' || !s.autoCloseAfterAnswer) scheduleDismiss(o.lines?.length ? 20000 : 9000);
  } else if (view !== 'confirm') {
    scheduleDismiss(o.lines?.length || o.undoable ? 12000 : 6000);
  }
}

export function showNotice(text: string, ms = 3500) {
  clearTimers();
  put({ view: 'result', outcome: null, notice: text, listening: null });
  scheduleDismiss(ms);
}

function scheduleDismiss(ms: number) {
  window.clearTimeout(dismissTimer);
  dismissTimer = window.setTimeout(function tick() {
    if (get().hoverHold) {
      dismissTimer = window.setTimeout(tick, 1000);
      return;
    }
    const v = get().view;
    if (v === 'result' || v === 'error') put({ view: returnView === 'control' || returnView === 'hub' ? returnView : 'idle', outcome: null, notice: null });
  }, ms);
}

export async function runTyped(text: string, opts: { speakIt?: boolean } = {}) {
  const t = text.trim();
  if (!t) return;
  returnView = get().view === 'control' ? 'control' : 'idle';
  put({ view: 'thinking', thinkingLabel: 'Working…', partial: null });
  try {
    const o = await api.invoke('command:run', t, 'typed');
    showOutcome(o, opts);
  } catch (e) {
    showOutcome({ id: 'x', status: 'error', message: (e as Error).message, at: new Date().toISOString() });
  }
}

export async function confirmOutcome(accept: boolean) {
  const o = get().outcome;
  if (!o) return goIdle();
  put({ view: 'thinking', thinkingLabel: accept ? 'Working…' : 'Cancelling…' });
  showOutcome(await api.invoke('command:confirm', o.id, accept));
}

export async function undoOutcome() {
  const o = get().outcome;
  if (!o) return;
  put({ view: 'thinking', thinkingLabel: 'Undoing…' });
  showOutcome(await api.invoke('command:undo', o.id));
}

// ---------------- voice ----------------

async function startListening(mode: HotkeyFeature, handsFree = false, followUp = false) {
  clearTimers();
  if (isSpeaking()) stopSpeaking(); // interrupt by talking
  if (recorder.active) recorder.cancel();
  const v = get().view;
  returnView = v === 'control' || v === 'hub' ? v : 'idle';
  put({ view: 'listening', listening: { mode, locked: false, handsFree, followUp }, level: 0, outcome: null, notice: null });
  try {
    const s = get().settings;
    recorder.keepReadyMs = s?.keepMicReady === false ? 0 : 90_000;
    await recorder.start({ deviceId: s?.micDeviceId, noiseFilter: s?.noiseFilter, onLevel: (level) => put({ level }) });
  } catch (e) {
    put({ listening: null });
    showOutcome({ id: 'mic', status: 'error', message: `Microphone unavailable: ${(e as Error).message}`, at: new Date().toISOString() });
    return;
  }
  if (handsFree) startVad();
}

/**
 * Hands-free mode: stop after the reply-speed silence once speech has started. "Silence" is
 * measured against the room's own noise floor, so quiet speakers aren't cut off mid-sentence and
 * a noisy room doesn't keep the microphone open forever.
 */
function startVad() {
  const s = get().settings;
  const silenceMs = REPLY_SPEED_MS[s?.replySpeed ?? 'balanced'];
  let speechMs = 0;
  let quietSince = Date.now();
  let floor = 0.05; // running estimate of background level (0..1 scale of the level meter)
  const startedAt = Date.now();
  let last = Date.now();
  window.clearInterval(vadTimer);
  vadTimer = window.setInterval(() => {
    const now = Date.now();
    const dt = now - last;
    last = now;
    const lvl = get().level;
    // The floor follows quiet moments quickly and loud ones slowly.
    floor = lvl < floor ? floor * 0.7 + lvl * 0.3 : floor * 0.995 + lvl * 0.005;
    const speaking = lvl > Math.max(0.07, floor * 2.2);
    if (speaking) {
      speechMs += dt;
      quietSince = now;
    }
    const heard = speechMs >= 250; // ignore clicks and coughs
    if (!heard && now - startedAt > (get().listening?.followUp ? 5000 : 7000)) {
      window.clearInterval(vadTimer);
      cancelListening();
    } else if (heard && now - quietSince > silenceMs) {
      window.clearInterval(vadTimer);
      void finishListening();
    } else if (now - startedAt > 45000) {
      window.clearInterval(vadTimer);
      void finishListening();
    }
  }, 50);
}

export function cancelListening() {
  window.clearInterval(vadTimer);
  recorder.cancel();
  put({ listening: null });
  const back = returnView;
  if (back === 'hub' || back === 'control') put({ view: back });
  else goIdle();
}

export async function finishListening() {
  window.clearInterval(vadTimer);
  const l = get().listening;
  if (!l || !recorder.active) return;
  put({ listening: null, view: 'thinking', thinkingLabel: l.mode === 'dictation' ? 'Transcribing…' : 'Thinking…', partial: null });
  // Hands-free stops after a silence, so no tail is needed; a key release keeps a short tail.
  const audio = await recorder.stop(l.handsFree ? 0 : 300);
  if (l.mode === 'dictation') await api.invoke('island:focus', false);
  const m = get().model;
  if (m && !m.downloaded) put({ thinkingLabel: 'Getting the speech model ready…' });
  try {
    const r = await api.invoke('speech:transcribe', audio, l.mode);
    if (l.mode === 'dictation') {
      if (r.notice) showNotice(r.notice, 4000);
      else if (r.pasted) showNotice('Inserted', 1200);
      else goIdle();
      return;
    }
    if (r.outcome) showOutcome(r.outcome, { speakIt: true });
    else if (r.notice) showNotice(r.notice);
    else goIdle();
  } catch (e) {
    showOutcome({ id: 'tx', status: 'error', message: (e as Error).message, at: new Date().toISOString() });
  }
}

/** Start or stop a locked dictation from the hub button. */
export async function toggleDictation() {
  const l = get().listening;
  if (l?.mode === 'dictation') return finishListening();
  await api.invoke('island:focus', false); // give focus back to the app you were typing in
  await startListening('dictation');
  const cur = get().listening;
  if (cur) put({ listening: { ...cur, locked: true } });
}

export function talkHandsFree() {
  void startListening('assistant', true);
}

export function onHotkey(e: HotkeyEvent) {
  const l = get().listening;
  switch (e.phase) {
    case 'down':
      if (get().view === 'confirm') return; // never start over a pending confirmation
      if (l?.locked && l.mode === e.feature) return; // the release ends a locked dictation
      void startListening(e.feature);
      break;
    case 'up':
      if (l?.mode === e.feature) void finishListening();
      break;
    case 'cancel':
      if (l && l.mode === e.feature && !l.locked) cancelListening();
      break;
    case 'tap':
      if (!l || l.mode !== e.feature) return;
      if (l.locked) {
        void finishListening();
      } else if (e.feature === 'assistant') {
        // Tap to wake: keep listening hands-free until a pause.
        put({ listening: { ...l, handsFree: true } });
        startVad();
      } else {
        cancelListening();
      }
      break;
    case 'lock':
      if (l?.mode === 'dictation') put({ listening: { ...l, locked: true } });
      break;
  }
}
