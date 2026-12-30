// Local storage (Section 13): settings via electron-store; small app-data records alongside.
// No audio and no mail content is persisted.
import Store from 'electron-store';
import { CHAT_RETENTION_DAYS, DEFAULT_SETTINGS, type ChatMessage, type Settings, type TodoItem } from '@parley/shared';

export interface LocalReminder {
  id: string;
  title: string;
  at: string;
  fired: boolean;
  todoId?: string;
}

export interface QueuedTask {
  localId: string;
  title: string;
  due?: string;
  reminder?: string;
  queuedAt: string;
}

interface DataShape {
  localTodos: TodoItem[];
  reminders: LocalReminder[];
  syncQueue: QueuedTask[];
  chats: ChatMessage[];
}

function mergeSettings(saved: Partial<Settings> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(saved ?? {}) } as Settings;
  s.features = { ...DEFAULT_SETTINGS.features, ...(saved?.features ?? {}) };
  s.hotkeys = { ...DEFAULT_SETTINGS.hotkeys, ...(saved?.hotkeys ?? {}) };
  // Older versions had a single "professional" personality and an offline-only provider.
  if (!['classic', 'friendly', 'chad'].includes(s.personality)) s.personality = 'classic';
  if (s.aiProvider === 'mock') s.aiProvider = 'local';
  if (!['natural', 'online', 'system'].includes(s.voiceEngine)) s.voiceEngine = 'natural';
  if (!['openai', 'elevenlabs'].includes(s.onlineVoiceProvider)) s.onlineVoiceProvider = 'openai';
  return s;
}

export class AppStore {
  private settingsStore = new Store<{ settings: Partial<Settings> }>({ name: 'settings' });
  private dataStore = new Store<DataShape>({
    name: 'data',
    defaults: { localTodos: [], reminders: [], syncQueue: [], chats: [] },
  });
  private cached: Settings = mergeSettings(this.settingsStore.get('settings'));

  get settings(): Settings {
    return this.cached;
  }

  setSettings(patch: Partial<Settings>): Settings {
    this.cached = mergeSettings({ ...this.cached, ...patch });
    this.settingsStore.set('settings', this.cached);
    return this.cached;
  }

  get<K extends keyof DataShape>(key: K): DataShape[K] {
    return this.dataStore.get(key);
  }

  set<K extends keyof DataShape>(key: K, value: DataShape[K]) {
    this.dataStore.set(key, value);
  }

  loadChats(): ChatMessage[] {
    if (!this.cached.rememberChats) return [];
    const cutoff = Date.now() - CHAT_RETENTION_DAYS * 86400000;
    return this.get('chats').filter((c) => Date.parse(c.at) >= cutoff);
  }

  saveChats(chats: ChatMessage[]) {
    this.set('chats', this.cached.rememberChats ? chats : []);
  }

  clearAll() {
    this.settingsStore.clear();
    this.dataStore.clear();
    this.cached = mergeSettings(undefined);
  }

  get dataDir() {
    return this.dataStore.path.replace(/[\\/][^\\/]+$/, '');
  }
}
