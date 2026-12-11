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
export type WhisperModelSize = 'base.en' | 'small.en';
export type ProviderId = 'mock' | 'copilot' | 'azure-openai';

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
  personality: 'professional';
  launchAtLogin: boolean;
  hotkeysEnabled: boolean;
  hotkeys: Record<HotkeyFeature, Chord | null>;
  micDeviceId: string;
  whisperModel: WhisperModelSize;
  replySpeed: ReplySpeed;
  speakReplies: boolean;
  voiceName: string;
  autoCloseAfterAnswer: boolean;
  searchEngine: SearchEngine;
  siteShortcuts: SiteShortcut[];
  wordReplacements: WordReplacement[];
  confirmLevel: ConfirmLevel;
  features: Record<FeatureKey, boolean>;
  aiProvider: ProviderId;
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
  at: string;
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

export type HotkeyPhase = 'down' | 'up' | 'tap' | 'cancel' | 'lock';

export interface HotkeyEvent {
  feature: HotkeyFeature;
  phase: HotkeyPhase;
}

export type PowerAction = 'lock' | 'sleep' | 'restart' | 'shutdown';

export type TranscribeMode = 'dictation' | 'assistant';

export interface TranscribeResult {
  text: string;
  outcome?: CommandOutcome;
  pasted?: boolean;
  notice?: string;
}
