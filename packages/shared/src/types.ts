// Shared types used by the main process, the preload bridge and the renderer.

export type FeatureKey = 'mail' | 'todos' | 'apps' | 'web' | 'ask' | 'calendar';

/** A key chord, as uiohook keycodes (left/right variants normalised). */
export interface Chord {
  keys: number[];
  label: string;
}

export type HotkeyFeature = 'dictation' | 'assistant';

export type ReplySpeed = 'patient' | 'balanced' | 'snappy';
export type ConfirmLevel = 'sensitive' | 'all';
export type SearchEngine = 'bing' | 'google' | 'duckduckgo';
export type WhisperModelSize = 'base.en' | 'small.en' | 'turbo';
/** 'natural' = neural voice on this computer; 'online' = online voice service; 'system' = Windows voices. */
export type VoiceEngineId = 'natural' | 'online' | 'system';
/** The neural voice models that run on this computer. */
export type LocalVoiceModel = 'kokoro' | 'supertonic';
export type OnlineVoiceProvider = 'openai' | 'elevenlabs';
/** 'local' = chat model on this computer (default); 'openai' = any OpenAI-compatible server. 'mock' is the old offline-only choice. */
export type ProviderId = 'local' | 'openai' | 'mock' | 'copilot' | 'azure-openai';
export type PersonalityId = 'classic' | 'friendly' | 'chad';

export interface SiteShortcut {
  name: string;
  url: string;
}

export interface WordReplacement {
  from: string;
  to: string;
}

export interface Settings {
  userName: string;
  personality: PersonalityId;
  /** Lets the Chad personality swear. */
  allowSwearing: boolean;
  /** After answering a spoken question, keep listening for a reply so you can just talk. */
  followUp: boolean;
  launchAtLogin: boolean;
  hotkeysEnabled: boolean;
  hotkeys: Record<HotkeyFeature, Chord | null>;
  micDeviceId: string;
  whisperModel: WhisperModelSize;
  replySpeed: ReplySpeed;
  speakReplies: boolean;
  /** Say a short "one moment" in the personality's voice when an answer is slow to come. */
  thinkingSounds: boolean;
  voiceEngine: VoiceEngineId;
  /** Voice on this computer. Kokoro ids look like 'af_heart'; Supertonic ids like 'st:F1'. */
  naturalVoice: string;
  /** Online voice service, used when voiceEngine is 'online'. Falls back to the voice on this computer. */
  onlineVoiceProvider: OnlineVoiceProvider;
  /** OpenAI-compatible server for speech, e.g. https://api.openai.com/v1. */
  onlineVoiceBaseUrl: string;
  /** e.g. gpt-4o-mini-tts (OpenAI) or eleven_flash_v2_5 (ElevenLabs). */
  onlineVoiceModel: string;
  /** Voice name (OpenAI) or voice ID (ElevenLabs). Empty = the personality's own voice. */
  onlineVoiceName: string;
  /** Speaking rate for the natural voice, 0.8 to 1.3. */
  voiceSpeed: number;
  /** Windows voice name, used when voiceEngine is 'system' or the natural voice isn't ready. */
  voiceName: string;
  /** Words and names Parley should expect to hear (sent to the speech model as a hint). */
  vocabulary: string[];
  /** Browser noise suppression on the microphone. Off by default: it can blur quiet words. */
  noiseFilter: boolean;
  /** Keep the microphone open for a short while after each use so the first word isn't cut off. */
  keepMicReady: boolean;
  autoCloseAfterAnswer: boolean;
  searchEngine: SearchEngine;
  siteShortcuts: SiteShortcut[];
  wordReplacements: WordReplacement[];
  confirmLevel: ConfirmLevel;
  features: Record<FeatureKey, boolean>;
  aiProvider: ProviderId;
  /** OpenAI-compatible chat server, e.g. https://api.openai.com/v1 or http://localhost:11434/v1 (Ollama). */
  apiBaseUrl: string;
  apiModel: string;
  clientId: string;
  rememberChats: boolean;
  timeZone: string;
  onboardingDone: boolean;
}

export interface AuthStatus {
  configured: boolean;
  signedIn: boolean;
  account?: { name: string; username: string };
  error?: string;
}

export interface TodoItem {
  id: string;
  listId: string;
  title: string;
  due?: string;
  reminder?: string;
  completed: boolean;
  source: 'graph' | 'local';
}

export interface MailItem {
  id: string;
  from: string;
  fromAddress: string;
  subject: string;
  preview: string;
  received: string;
  webLink?: string;
}

export interface AppEntry {
  name: string;
  appId: string;
}

export type OutcomeStatus = 'done' | 'needs_confirm' | 'error' | 'unknown' | 'disabled';

export interface CommandOutcome {
  id: string;
  status: OutcomeStatus;
  intentName?: string;
  /** One-line headline for the island. */
  message: string;
  /** Extra lines (mail digest, task list...). */
  lines?: string[];
  /** Text the assistant should speak (conversation mode). */
  speak?: string;
  undoable?: boolean;
  /** For needs_confirm: what will happen, shown verbatim. */
  confirmText?: string;
  utterance?: string;
  /** Set when the reply was already spoken through a streamed voice job with this id. */
  voiceId?: string;
  at: string;
}

/** A reply while it is being written and spoken (open conversation streams sentence by sentence). */
export interface ReplyStream {
  /** One per command. */
  id: string;
  /** The voice job playing this reply. Sent first, before any audio, so the island can play it. */
  voiceId?: string;
  /** The reply so far. */
  text: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

export interface ModelStatus {
  model: WhisperModelSize;
  downloaded: boolean;
  downloading: boolean;
  progress: number; // 0..1
  error?: string;
}

export interface VoiceModelState {
  downloaded: boolean;
  downloading: boolean;
  progress: number; // 0..1
  error?: string;
}

/** The top-level fields describe the model of the chosen local voice. */
export interface VoiceStatus extends VoiceModelState {
  model: LocalVoiceModel;
  models: Record<LocalVoiceModel, VoiceModelState>;
  online: {
    provider: OnlineVoiceProvider;
    /** A key is saved for this provider (or the chat key is reused for the same OpenAI server). */
    keySet: boolean;
    /** The last online reply failed and Parley used the local voice instead. */
    error?: string;
  };
}

export interface VoiceSpeakOptions {
  voice?: string;
  speed?: number;
  /** Force an engine, e.g. for Play buttons in Settings. */
  engine?: 'natural' | 'online';
  /** Speak as this personality (its online voice and style) instead of the chosen one. */
  personality?: PersonalityId;
}

/** One synthesized piece of a reply, pushed from main to the renderer that asked for it. */
export interface VoiceAudio {
  id: string;
  seq: number;
  samples?: Float32Array;
  sampleRate: number;
  /** Continues the previous piece without a pause (streamed audio from an online voice). */
  join?: boolean;
  /** Seconds of silence to leave after this piece (set from its punctuation). */
  pause?: number;
  last: boolean;
  error?: string;
}

export interface AIStatus {
  /** The local chat model. */
  local: { label: string; size: string; downloaded: boolean; downloading: boolean; progress: number; error?: string };
  /** An API key is saved (encrypted) for the OpenAI-compatible server. */
  apiKeySet: boolean;
}

export type HotkeyPhase = 'down' | 'up' | 'tap' | 'cancel' | 'lock';

export interface HotkeyEvent {
  feature: HotkeyFeature;
  phase: HotkeyPhase;
}

export type PowerAction = 'lock' | 'sleep' | 'restart' | 'shutdown';

/** 'test' only returns the text (the microphone check in Settings). */
export type TranscribeMode = 'dictation' | 'assistant' | 'test';

export interface TranscribeResult {
  text: string;
  outcome?: CommandOutcome;
  pasted?: boolean;
  notice?: string;
}
