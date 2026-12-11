// Global hold-to-talk hotkeys via uiohook-napi (Electron's globalShortcut cannot detect a held key).
// Emits: down (chord pressed: start recording now), up (released after a hold), tap (short press),
// cancel (another key joined the chord: it was a different shortcut), lock (dictation double-tap).
import { uIOhook, type UiohookKeyboardEvent } from 'uiohook-napi';
import { KEY, type Chord, type HotkeyEvent, type HotkeyFeature } from '@parley/shared';
import { markHookStarted } from '@parley/platform';

const CANON: Record<number, number> = {
  [KEY.CtrlRight]: KEY.Ctrl,
  [KEY.ShiftRight]: KEY.Shift,
  [KEY.AltRight]: KEY.Alt,
  [KEY.MetaRight]: KEY.Meta,
};
const canon = (k: number) => CANON[k] ?? k;

const NAMES: Record<number, string> = { [KEY.Ctrl]: 'Ctrl', [KEY.Shift]: 'Shift', [KEY.Alt]: 'Alt', [KEY.Meta]: 'Win', [KEY.Space]: 'Space' };
const ORDER = [KEY.Ctrl, KEY.Meta, KEY.Alt, KEY.Shift];

export function chordLabel(keys: number[], keyName: (k: number) => string = (k) => NAMES[k] ?? `Key ${k}`): string {
  return [...keys].sort((a, b) => (ORDER.indexOf(a as never) + 1 || 99) - (ORDER.indexOf(b as never) + 1 || 99)).map(keyName).join(' + ');
}

const TAP_MS = 260;
const DOUBLE_TAP_MS = 420;

export class HotkeyService {
  private pressed = new Set<number>();
  private active: { feature: HotkeyFeature; downAt: number } | null = null;
  private dirty = false; // a non-chord key was pressed during the chord
  private lastTap: { feature: HotkeyFeature; at: number } | null = null;
  private dictationLocked = false;
  private started = false;
  private recording: { resolve: (c: Chord | null) => void; keys: Set<number>; timer: NodeJS.Timeout } | null = null;
  enabled = true;

  constructor(
    private getChords: () => Record<HotkeyFeature, Chord | null>,
    private emit: (e: HotkeyEvent) => void,
  ) {}

  start() {
    if (this.started) return;
    uIOhook.on('keydown', (e) => this.onDown(e));
    uIOhook.on('keyup', (e) => this.onUp(e));
    uIOhook.start();
    markHookStarted();
    this.started = true;
  }

  stop() {
    if (!this.started) return;
    uIOhook.stop();
    this.started = false;
  }

  /** Capture the next chord the user presses (for Settings > Shortcuts). */
  record(): Promise<Chord | null> {
    this.recording?.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finishRecording(), 8000);
      this.recording = { resolve, keys: new Set(), timer };
    });
  }

  private finishRecording() {
    const r = this.recording;
    if (!r) return;
    clearTimeout(r.timer);
    this.recording = null;
    const keys = [...r.keys];
    r.resolve(keys.length ? { keys, label: chordLabel(keys) } : null);
  }

  private matchChord(): HotkeyFeature | null {
    const chords = this.getChords();
    for (const f of ['dictation', 'assistant'] as HotkeyFeature[]) {
      const c = chords[f];
      if (c && c.keys.length && c.keys.length === this.pressed.size && c.keys.every((k) => this.pressed.has(canon(k)))) return f;
    }
    return null;
  }

  private onDown(e: UiohookKeyboardEvent) {
    const k = canon(e.keycode);
    if (this.pressed.has(k)) return; // auto-repeat
    this.pressed.add(k);
    if (this.recording) {
      this.recording.keys.add(k);
      return;
    }
    if (!this.enabled) return;
    if (this.active) {
      // Another key joined: this is some other shortcut (e.g. Ctrl+Win+D), so stand down.
      this.dirty = true;
      this.emit({ feature: this.active.feature, phase: 'cancel' });
      this.active = null;
      return;
    }
    const f = this.matchChord();
    if (f) {
      this.active = { feature: f, downAt: Date.now() };
      this.dirty = false;
      if (f === 'dictation' && this.dictationLocked) return; // the next tap ends the lock
      this.emit({ feature: f, phase: 'down' });
    }
  }

  private onUp(e: UiohookKeyboardEvent) {
    const k = canon(e.keycode);
    this.pressed.delete(k);
    if (this.recording) {
      if (this.pressed.size === 0) this.finishRecording();
      return;
    }
    if (!this.active) return;
    const { feature, downAt } = this.active;
    this.active = null;
    if (this.dirty) return;
    const held = Date.now() - downAt;
    if (feature === 'dictation' && this.dictationLocked) {
      this.dictationLocked = false;
      this.emit({ feature, phase: 'up' });
      return;
    }
    if (held >= TAP_MS) {
      this.emit({ feature, phase: 'up' });
      return;
    }
    const now = Date.now();
    if (feature === 'dictation' && this.lastTap?.feature === 'dictation' && now - this.lastTap.at < DOUBLE_TAP_MS) {
      this.lastTap = null;
      this.dictationLocked = true;
      this.emit({ feature, phase: 'lock' });
      return;
    }
    this.lastTap = { feature, at: now };
    this.emit({ feature, phase: 'tap' });
  }

  /** Reset lock state (for example when the renderer stops a locked dictation itself). */
  unlock() {
    this.dictationLocked = false;
  }
}
