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
  whisperModel: 'small.en',
  replySpeed: 'balanced',
  speakReplies: true,
  voiceEngine: 'natural',
  naturalVoice: 'af_heart',
  voiceSpeed: 1,
  voiceName: '',
  vocabulary: [],
  noiseFilter: false,
  keepMicReady: true,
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

export interface WhisperModelInfo {
  repo: string;
  label: string;
  size: string;
  multilingual: boolean;
  /** ONNX precision per part. Full precision where it fits: quantising the decoder costs accuracy. */
  dtype: { encoder_model: string; decoder_model_merged: string };
}

export const WHISPER_MODELS: Record<Settings['whisperModel'], WhisperModelInfo> = {
  'base.en': {
    repo: 'Xenova/whisper-base.en', label: 'Base: fastest, ~1 s', size: 'about 290 MB', multilingual: false,
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'fp32' },
  },
  'small.en': {
    repo: 'Xenova/whisper-small.en', label: 'Small: recommended, ~3 s', size: 'about 510 MB', multilingual: false,
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
  },
  turbo: {
    repo: 'onnx-community/whisper-large-v3-turbo', label: 'Large Turbo: accents, ~8 s', size: 'about 1.1 GB', multilingual: true,
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
  },
};

/** Words the speech model is told to expect, on top of the user's own vocabulary. */
export const BASE_VOCABULARY = ['Parley', 'to-do list', 'Outlook', 'Microsoft Teams', 'inbox'];

/** English Kokoro voices worth offering, best first. */
export const NATURAL_VOICES: { id: string; label: string }[] = [
  { id: 'af_heart', label: 'Heart (American, warm)' },
  { id: 'af_bella', label: 'Bella (American, bright)' },
  { id: 'af_nicole', label: 'Nicole (American, soft)' },
  { id: 'am_michael', label: 'Michael (American)' },
  { id: 'am_fenrir', label: 'Fenrir (American, deep)' },
  { id: 'am_puck', label: 'Puck (American, lively)' },
  { id: 'bf_emma', label: 'Emma (British)' },
  { id: 'bm_george', label: 'George (British)' },
  { id: 'bm_fable', label: 'Fable (British, calm)' },
];

export const CHAT_RETENTION_DAYS = 30;
