// Electron main process: owns everything privileged (hotkeys, audio transcription, tokens,
// Graph calls, OS actions). Renderers talk to it only through the typed IPC below.
import { Menu, Tray, app, ipcMain, nativeImage, shell, type IpcMainInvokeEvent } from 'electron';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Logger, type InvokeChannel, type InvokeMap, type Settings } from '@parley/shared';
import { HotkeyService } from './hotkeys';
import { Services } from './services';
import { AppStore } from './store';
import { VoiceService } from './voice';
import { WindowManager, hardenSession } from './windows';

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('com.parley.desktop');

function resource(name: string) {
  return app.isPackaged ? path.join(process.resourcesPath, 'resources', name) : path.join(__dirname, '../../resources', name);
}

const logDir = path.join(app.getPath('userData'), 'logs');
mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, 'parley.log');
const log = new Logger((line) => {
  try {
    appendFileSync(logFile, line + '\n');
  } catch { /* ignore */ }
  if (!app.isPackaged) console.log(line);
});

let tray: Tray | null = null;
const windows = new WindowManager();
let store: AppStore;
let services: Services;
let voice: VoiceService;
let hotkeys: HotkeyService;

function handle<K extends InvokeChannel>(channel: K, fn: (e: IpcMainInvokeEvent, ...args: InvokeMap[K][0]) => Promise<InvokeMap[K][1]> | InvokeMap[K][1]) {
  ipcMain.handle(channel, async (e, ...args) => {
    const url = e.senderFrame?.url ?? '';
    if (!(url.startsWith('file://') || (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)))) {
      throw new Error('Blocked IPC from an unknown origin.');
    }
    return fn(e, ...(args as InvokeMap[K][0]));
  });
}

function applySettings(prev: Settings, next: Settings) {
  if (prev.launchAtLogin !== next.launchAtLogin && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: next.launchAtLogin });
  }
  hotkeys.enabled = next.hotkeysEnabled;
  services.settingsChanged(prev, next);
  if (prev.naturalVoice !== next.naturalVoice || prev.voiceEngine !== next.voiceEngine || prev.onlineVoiceProvider !== next.onlineVoiceProvider || prev.onlineVoiceBaseUrl !== next.onlineVoiceBaseUrl) {
    voice.warmUp();
    windows.broadcast('voice:progress', voice.status());
  }
  windows.broadcast('settings:changed', next);
  buildTrayMenu();
}

function registerIpc() {
  handle('settings:get', () => store.settings);
  handle('settings:set', (_e, patch) => {
    const prev = store.settings;
    const next = store.setSettings(patch);
    applySettings(prev, next);
    return next;
  });
  handle('auth:status', () => services.authStatus());
  handle('auth:signIn', () => services.signIn());
  handle('auth:signOut', () => services.signOut());
  handle('command:run', async (_e, text) => services.runCommand(String(text).slice(0, 1000)));
  handle('command:confirm', async (_e, id, accept) => {
    const o = services.styled(await services.pipeline.confirm(id, accept));
    services.record(o);
    return o;
  });
  handle('command:undo', async (_e, id) => {
    const o = services.styled(await services.pipeline.undo(id));
    services.record(o);
    return o;
  });
  handle('results:recent', () => services.recentResults());
  handle('todos:list', () => services.listTodos());
  handle('todos:complete', async (_e, item) => {
    const { undo } = await services.completeTodo(item);
    const id = services.pipeline.trackUndo(undo, `completed "${item.title}"`);
    return { id, status: 'done', intentName: 'complete_todo', message: `Marked "${item.title}" complete`, undoable: true, at: new Date().toISOString() };
  });
  handle('mail:unread', (_e, limit) => services.listUnread(Math.min(Math.max(1, limit), 25)));
  handle('mail:open', async (_e, item) => {
    if (item.webLink?.startsWith('https://')) await shell.openExternal(item.webLink);
  });
  handle('apps:list', () => services.platform.listApps());
  handle('apps:open', async (_e, appId) => {
    const apps = await services.platform.listApps();
    if (!apps.some((a) => a.appId === appId)) throw new Error('Unknown app.');
    await services.platform.launchAppId(appId);
  });
  handle('power:run', async (_e, action) => {
    if (!['lock', 'sleep', 'restart', 'shutdown'].includes(action)) throw new Error('Unknown action.');
    log.info('power', { action });
    await services.platform.power(action);
  });
  handle('speech:transcribe', async (_e, audio, mode) => {
    const samples = audio instanceof Float32Array ? audio : new Float32Array(audio as ArrayLike<number>);
    return services.transcribe(samples, mode === 'dictation' || mode === 'test' ? mode : 'assistant');
  });
  handle('speech:modelStatus', () => services.modelStatus());
  handle('speech:downloadModel', () => services.downloadModel());
  handle('ai:status', () => services.conversation.status());
  handle('ai:downloadLocal', () => services.conversation.downloadLocal());
  handle('ai:setApiKey', (_e, key) => services.conversation.setApiKey(String(key ?? '').slice(0, 500)));
  handle('ai:test', () => services.conversation.test());
  handle('voice:status', () => voice.status());
  handle('voice:download', (_e, model) => voice.download(model === 'supertonic' || model === 'kokoro' ? model : undefined));
  handle('voice:setOnlineKey', (_e, provider, key) => voice.setOnlineKey(provider === 'elevenlabs' ? 'elevenlabs' : 'openai', String(key ?? '').slice(0, 500)));
  handle('voice:testOnline', () => voice.testOnline());
  handle('voice:speak', (e, text, opts) => {
    if (typeof text !== 'string') throw new Error('Text required.');
    const sender = e.sender;
    const o = opts && typeof opts === 'object' ? opts : {};
    return voice.speak(text.slice(0, 2000), (a) => {
      if (!sender.isDestroyed()) sender.send('voice:audio', a);
    }, {
      voice: typeof o.voice === 'string' ? o.voice : undefined,
      speed: typeof o.speed === 'number' ? o.speed : undefined,
      engine: o.engine === 'online' || o.engine === 'natural' ? o.engine : undefined,
      personality: ['classic', 'friendly', 'chad'].includes(o.personality as string) ? o.personality : undefined,
    });
  });
  handle('voice:stop', (_e, id) => voice.stop(String(id)));
  handle('island:resize', (_e, size) => windows.resizeIsland(size));
  handle('island:focus', (_e, focus) => windows.focusIsland(focus));
  handle('window:openSettings', (_e, section) => windows.openSettings(section));
  handle('chat:history', () => services.chatHistory());
  handle('chat:clear', () => services.clearChat());
  handle('data:deleteAll', async () => {
    // Keys first: if one can't be removed, stop before anything else is wiped.
    services.conversation.setApiKey('');
    voice.clearOnlineKeys();
    await services.deleteAllData();
    log.info('data.deletedAll');
    windows.broadcast('settings:changed', store.settings);
    windows.broadcast('auth:changed', await services.authStatus());
    windows.broadcast('ai:progress', services.conversation.status());
    windows.broadcast('voice:progress', voice.status());
    windows.broadcast('data:changed', { what: 'todos' });
    windows.broadcast('data:changed', { what: 'chat' });
  });
  handle('hotkey:record', () => hotkeys.record());
  handle('app:info', () => ({ version: app.getVersion(), dataDir: app.getPath('userData'), platform: process.platform }));
}

function showIsland(view: 'hub' | 'control', tab?: string) {
  if (!windows.island) windows.createIsland();
  windows.island?.showInactive();
  windows.send(windows.island, 'island:show', { view, tab });
}

function buildTrayMenu() {
  if (!tray) return;
  const s = store.settings;
  void services.authStatus().then((auth) => {
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Parley', click: () => showIsland('hub') },
        { label: 'Control Centre', click: () => showIsland('control', 'today') },
        { label: 'Settings…', click: () => windows.openSettings() },
        { type: 'separator' },
        {
          label: 'Pause shortcuts',
          type: 'checkbox',
          checked: !s.hotkeysEnabled,
          click: (item) => {
            const prev = store.settings;
            applySettings(prev, store.setSettings({ hotkeysEnabled: !item.checked }));
          },
        },
        auth.signedIn
          ? { label: `Sign out (${auth.account?.username ?? ''})`, click: () => void services.signOut().then(buildTrayMenu) }
          : { label: 'Sign in to Microsoft…', enabled: auth.configured, click: () => void services.signIn().then(buildTrayMenu) },
        { type: 'separator' },
        { label: 'Quit Parley', click: () => app.quit() },
      ]),
    );
  });
}

function createTray() {
  const img = nativeImage.createFromPath(resource('tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('Parley');
  tray.on('click', () => showIsland('hub'));
  buildTrayMenu();
}

app.on('second-instance', () => showIsland('hub'));
app.on('window-all-closed', () => {
  /* keep running in the tray */
});

app.whenReady().then(() => {
  store = new AppStore();
  hardenSession();
  services = new Services(store, log, {
    authChanged: (s) => {
      windows.broadcast('auth:changed', s);
      buildTrayMenu();
    },
    modelProgress: (s) => windows.broadcast('model:progress', s),
    aiProgress: (s) => windows.broadcast('ai:progress', s),
    dataChanged: (what) => windows.broadcast('data:changed', { what }),
    reminderFired: () => windows.broadcast('data:changed', { what: 'todos' }),
    replyStream: (r) => windows.send(windows.island, 'reply:stream', r),
  });
  voice = new VoiceService(() => store.settings, log, (s) => windows.broadcast('voice:progress', s), (url) => services.conversation.apiKeyForServer(url));
  // Spoken replies stream to the island, which plays them.
  services.speaker = {
    open: () => (voice.canStream() ? voice.openStream((a) => windows.send(windows.island, 'voice:audio', a)) : null),
  };
  hotkeys = new HotkeyService(() => store.settings.hotkeys, (e) => windows.send(windows.island, 'hotkey', e));
  hotkeys.enabled = store.settings.hotkeysEnabled;
  registerIpc();
  windows.createIsland();
  createTray();
  services.start();
  voice.warmUp();
  try {
    hotkeys.start();
  } catch (e) {
    log.error('hotkeys.startFailed', { error: e as Error });
  }
  if (!store.settings.onboardingDone) windows.openSettings('welcome');
  log.info('ready', { version: app.getVersion() });
});

app.on('before-quit', () => {
  hotkeys?.stop();
  services?.stop();
});
