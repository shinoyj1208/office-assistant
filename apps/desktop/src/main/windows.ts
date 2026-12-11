// Windows (Section 6.4): island (frameless, transparent, always on top) and settings.
// Renderers run with context isolation, sandbox, no node integration, and a typed preload API.
import { BrowserWindow, screen, session, shell, type WebContents } from 'electron';
import path from 'node:path';
import type { EventChannel, EventMap } from '@parley/shared';

const preload = path.join(__dirname, '../preload/index.js');
const DEV_URL = process.env.ELECTRON_RENDERER_URL;

function load(win: BrowserWindow, view: string) {
  if (DEV_URL) void win.loadURL(`${DEV_URL}#${view}`);
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: view });
}

function isOwnUrl(url: string) {
  return (DEV_URL && url.startsWith(DEV_URL)) || url.startsWith('file://');
}

/** Lock down navigation, popups and permissions for every renderer. */
export function hardenSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const ok = (permission === 'media' && isOwnUrl(details.requestingUrl ?? wc.getURL())) || permission === 'clipboard-sanitized-write';
    cb(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => permission === 'media' && isOwnUrl(origin));
}

function harden(wc: WebContents) {
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!isOwnUrl(url)) e.preventDefault();
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
}

const webPreferences = {
  preload,
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  spellcheck: false,
};

export class WindowManager {
  island: BrowserWindow | null = null;
  settings: BrowserWindow | null = null;
  private islandSize = { width: 200, height: 24 };

  createIsland() {
    const win = new BrowserWindow({
      width: this.islandSize.width,
      height: this.islandSize.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      title: 'Parley',
      webPreferences: { ...webPreferences, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    harden(win.webContents);
    win.once('ready-to-show', () => {
      this.position();
      win.showInactive();
    });
    win.on('closed', () => (this.island = null));
    load(win, 'island');
    this.island = win;
    screen.on('display-metrics-changed', () => this.position());
    screen.on('display-added', () => this.position());
    screen.on('display-removed', () => this.position());
    return win;
  }

  /** Centre the island on the top edge of the display under the cursor's primary screen. */
  position() {
    const win = this.island;
    if (!win || win.isDestroyed()) return;
    const d = screen.getPrimaryDisplay();
    const { width, height } = this.islandSize;
    const x = Math.round(d.bounds.x + (d.bounds.width - width) / 2);
    win.setBounds({ x, y: d.bounds.y, width, height }, false);
  }

  resizeIsland(size: { width: number; height: number }) {
    const width = Math.max(40, Math.min(900, Math.round(size.width)));
    const height = Math.max(8, Math.min(800, Math.round(size.height)));
    if (width === this.islandSize.width && height === this.islandSize.height) return;
    this.islandSize = { width, height };
    this.position();
  }

  focusIsland(focus: boolean) {
    const win = this.island;
    if (!win) return;
    if (focus) {
      win.setFocusable(true);
      win.focus();
    } else if (win.isFocused()) {
      win.blur();
    }
  }

  openSettings(section?: string) {
    if (this.settings && !this.settings.isDestroyed()) {
      if (section) this.send(this.settings, 'island:show', { view: 'control', tab: `settings:${section}` });
      this.settings.show();
      this.settings.focus();
      return;
    }
    const win = new BrowserWindow({
      width: 920,
      height: 660,
      minWidth: 760,
      minHeight: 520,
      show: false,
      title: 'Parley Settings',
      backgroundColor: '#101417',
      autoHideMenuBar: true,
      icon: path.join(__dirname, '../../resources/icon.png'),
      webPreferences,
    });
    win.setMenuBarVisibility(false);
    harden(win.webContents);
    win.once('ready-to-show', () => win.show());
    win.on('closed', () => (this.settings = null));
    load(win, section ? `settings:${section}` : 'settings');
    this.settings = win;
  }

  send<K extends EventChannel>(win: BrowserWindow | null, channel: K, payload: EventMap[K]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  broadcast<K extends EventChannel>(channel: K, payload: EventMap[K]) {
    this.send(this.island, channel, payload);
    this.send(this.settings, channel, payload);
  }
}
