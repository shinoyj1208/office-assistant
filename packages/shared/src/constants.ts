import type { Settings } from './types';

export const APP_NAME = 'Parley';

/** uiohook keycodes we care about (from uiohook-napi's UiohookKey). */
export const KEY = {
  Ctrl: 29, CtrlRight: 3613,
  Shift: 42, ShiftRight: 54,
  Alt: 56, AltRight: 3640,
  Meta: 3675, MetaRight: 3676,
  Space: 57, V: 47,
} as const;

export const DEFAULT_SETTINGS: Settings = {
  userName: '',
  personality: 'professional',
  launchAtLogin: false,
  hotkeysEnabled: true,
  hotkeys: {
    dictation: { keys: [KEY.Ctrl, KEY.Meta], label: 'Ctrl + Win' },
    assistant: { keys: [KEY.Meta, KEY.Alt], label: 'Win + Alt' },
  },
  micDeviceId: 'default',
  whisperModel: 'base.en',
  replySpeed: 'balanced',
  speakReplies: true,
  voiceName: '',
  autoCloseAfterAnswer: true,
  searchEngine: 'bing',
  siteShortcuts: [],
  wordReplacements: [],
  confirmLevel: 'sensitive',
  features: { mail: true, todos: true, apps: true, web: true, ask: true, calendar: false },
  aiProvider: 'mock',
  clientId: '',
  rememberChats: false,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  onboardingDone: false,
};

/** Silence after speech before answering, in hands-free (tap to wake) mode. */
export const REPLY_SPEED_MS: Record<Settings['replySpeed'], number> = {
  patient: 1400,
  balanced: 900,
  snappy: 550,
};

export const WHISPER_MODELS: Record<Settings['whisperModel'], { repo: string; label: string; size: string }> = {
  'base.en': { repo: 'Xenova/whisper-base.en', label: 'Base (English, fast)', size: 'about 140 MB' },
  'small.en': { repo: 'Xenova/whisper-small.en', label: 'Small (English, more accurate)', size: 'about 460 MB' },
};

export const CHAT_RETENTION_DAYS = 30;
