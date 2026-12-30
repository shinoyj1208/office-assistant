import type { LocalVoiceModel, OnlineVoiceProvider, Settings } from './types';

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
  personality: 'classic',
  allowSwearing: true,
  followUp: true,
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
  thinkingSounds: true,
  voiceEngine: 'natural',
  naturalVoice: 'bf_emma',
  onlineVoiceProvider: 'openai',
  onlineVoiceBaseUrl: 'https://api.openai.com/v1',
  onlineVoiceModel: 'gpt-4o-mini-tts',
  onlineVoiceName: '',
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
  aiProvider: 'local',
  apiBaseUrl: 'https://api.openai.com/v1',
  apiModel: 'gpt-4o-mini',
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
export const NATURAL_VOICES: { id: string; label: string; model: LocalVoiceModel }[] = [
  { id: 'af_heart', label: 'Heart (American, warm)', model: 'kokoro' },
  { id: 'af_bella', label: 'Bella (American, bright)', model: 'kokoro' },
  { id: 'af_nicole', label: 'Nicole (American, soft)', model: 'kokoro' },
  { id: 'am_michael', label: 'Michael (American)', model: 'kokoro' },
  { id: 'am_fenrir', label: 'Fenrir (American, deep)', model: 'kokoro' },
  { id: 'am_puck', label: 'Puck (American, lively)', model: 'kokoro' },
  { id: 'bf_emma', label: 'Emma (British)', model: 'kokoro' },
  { id: 'bm_george', label: 'George (British)', model: 'kokoro' },
  { id: 'bm_fable', label: 'Fable (British, calm)', model: 'kokoro' },
  ...(['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const).map((v) => ({
    id: `st:${v}`,
    label: `${v[0] === 'F' ? 'Female' : 'Male'} ${v[1]}`,
    model: 'supertonic' as const,
  })),
];

/** The neural voice models that run on this computer. */
export const LOCAL_VOICE_MODELS: Record<LocalVoiceModel, { label: string; size: string; desc: string }> = {
  kokoro: { label: 'Kokoro', size: 'about 330 MB', desc: 'Clear and quick (about half a second per sentence).' },
  supertonic: { label: 'Supertonic', size: 'about 260 MB', desc: 'Livelier and more expressive (about a second per sentence).' },
};

/** Which local model a voice id belongs to. */
export function voiceModel(id: string | undefined): LocalVoiceModel {
  return id?.startsWith('st:') ? 'supertonic' : 'kokoro';
}

/** Voices of the online services. OpenAI voices are names; ElevenLabs voices are IDs from your voice library. */
export const ONLINE_VOICES: Record<OnlineVoiceProvider, { id: string; label: string }[]> = {
  openai: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'].map((v) => ({ id: v, label: v[0].toUpperCase() + v.slice(1) })),
  elevenlabs: [
    { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel (calm)' },
    { id: 'EXAVITQu4vr4xnSDxsL', label: 'Sarah (soft)' },
    { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam (deep)' },
  ],
};

/** The chat model that runs on this computer (Gemma 3 1B, 4-bit). Chosen for speed on laptop CPUs. */
export const LOCAL_CHAT_MODEL = {
  repo: 'onnx-community/gemma-3-1b-it-ONNX',
  label: 'Gemma 3 1B (runs on this computer)',
  size: 'about 860 MB',
  dtype: 'q4',
};

export const CHAT_RETENTION_DAYS = 30;
