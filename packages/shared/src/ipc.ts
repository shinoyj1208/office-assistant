// Typed IPC contract between the renderer (via preload) and the main process.
import type {
  AppEntry, AuthStatus, ChatMessage, Chord, CommandOutcome, HotkeyEvent, HotkeyFeature,
  AIStatus, LocalVoiceModel, ReplyStream, MailItem, ModelStatus, OnlineVoiceProvider, VoiceAudio, VoiceSpeakOptions, VoiceStatus, PowerAction, Settings, TodoItem, TranscribeMode, TranscribeResult,
} from './types';

/** Request/response channels: name -> [args tuple, result]. */
export interface InvokeMap {
  'settings:get': [[], Settings];
  'settings:set': [[Partial<Settings>], Settings];
  'auth:status': [[], AuthStatus];
  'auth:signIn': [[], AuthStatus];
  'auth:signOut': [[], AuthStatus];
  'command:run': [[text: string, source: 'typed' | 'voice'], CommandOutcome];
  'command:confirm': [[id: string, accept: boolean], CommandOutcome];
  'command:undo': [[id: string], CommandOutcome];
  'results:recent': [[], CommandOutcome[]];
  'todos:list': [[], TodoItem[]];
  'todos:complete': [[item: TodoItem], CommandOutcome];
  'mail:unread': [[limit: number], MailItem[]];
  'mail:open': [[item: MailItem], void];
  'apps:list': [[], AppEntry[]];
  'apps:open': [[appId: string], void];
  'power:run': [[action: PowerAction], void];
  'speech:transcribe': [[audio: Float32Array, mode: TranscribeMode], TranscribeResult];
  'speech:modelStatus': [[], ModelStatus];
  'speech:downloadModel': [[], ModelStatus];
  'voice:status': [[], VoiceStatus];
  'voice:download': [[model?: LocalVoiceModel], VoiceStatus];
  'voice:speak': [[text: string, opts?: VoiceSpeakOptions], { id: string }];
  'voice:setOnlineKey': [[provider: OnlineVoiceProvider, key: string], VoiceStatus];
  'voice:testOnline': [[], { ok: boolean; error?: string; ms?: number }];
  'voice:stop': [[id: string], void];
  'ai:status': [[], AIStatus];
  'ai:downloadLocal': [[], AIStatus];
  'ai:setApiKey': [[key: string], AIStatus];
  'ai:test': [[], { ok: boolean; reply?: string; error?: string; ms?: number }];
  'island:resize': [[size: { width: number; height: number }], void];
  'island:focus': [[focus: boolean], void];
  'window:openSettings': [[section?: string], void];
  'chat:history': [[], ChatMessage[]];
  'chat:clear': [[], void];
  'data:deleteAll': [[], void];
  'hotkey:record': [[feature: HotkeyFeature], Chord | null];
  'app:info': [[], { version: string; dataDir: string; platform: string }];
}

/** Events pushed from main to renderers. */
export interface EventMap {
  hotkey: HotkeyEvent;
  'settings:changed': Settings;
  'auth:changed': AuthStatus;
  'model:progress': ModelStatus;
  'voice:progress': VoiceStatus;
  'ai:progress': AIStatus;
  'voice:audio': VoiceAudio;
  'island:show': { view: 'hub' | 'control'; tab?: string };
  'island:outcome': CommandOutcome;
  'reply:stream': ReplyStream;
  'data:changed': { what: 'todos' | 'mail' | 'results' | 'chat' };
}

export type InvokeChannel = keyof InvokeMap;
export type EventChannel = keyof EventMap;

/** The API exposed on window.parley by the preload script. */
export type ParleyApi = {
  invoke<K extends InvokeChannel>(channel: K, ...args: InvokeMap[K][0]): Promise<InvokeMap[K][1]>;
  on<K extends EventChannel>(channel: K, listener: (payload: EventMap[K]) => void): () => void;
};

export const INVOKE_CHANNELS: InvokeChannel[] = [
  'settings:get', 'settings:set', 'auth:status', 'auth:signIn', 'auth:signOut',
  'command:run', 'command:confirm', 'command:undo', 'results:recent',
  'todos:list', 'todos:complete', 'mail:unread', 'mail:open', 'apps:list', 'apps:open',
  'power:run', 'speech:transcribe', 'speech:modelStatus', 'speech:downloadModel',
  'voice:status', 'voice:download', 'voice:speak', 'voice:stop', 'voice:setOnlineKey', 'voice:testOnline',
  'ai:status', 'ai:downloadLocal', 'ai:setApiKey', 'ai:test',
  'island:resize', 'island:focus', 'window:openSettings', 'chat:history', 'chat:clear',
  'data:deleteAll', 'hotkey:record', 'app:info',
];

export const EVENT_CHANNELS: EventChannel[] = [
  'hotkey', 'settings:changed', 'auth:changed', 'model:progress', 'voice:progress', 'voice:audio', 'ai:progress', 'island:show',
  'island:outcome', 'data:changed', 'reply:stream',
];
