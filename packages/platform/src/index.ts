// Platform adapters (Section 11.3): one implementation per OS keeps the rest platform-neutral.
import { execFile, spawn } from 'node:child_process';
import { clipboard, shell, systemPreferences } from 'electron';
import { UiohookKey, uIOhook } from 'uiohook-napi';
import type { AppEntry, PowerAction } from '@parley/shared';
import { bestMatch, norm } from '@parley/commands';

export interface PermissionStatus {
  microphone: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
  accessibility: boolean;
}

export interface PlatformAdapter {
  openApp(name: string): Promise<string>;
  openUrl(url: string): Promise<void>;
  /** Insert text at the cursor of the active app. Returns false if it fell back to the clipboard. */
  pasteText(text: string): Promise<boolean>;
  checkPermissions(): Promise<PermissionStatus>;
  listApps(refresh?: boolean): Promise<AppEntry[]>;
  launchAppId(appId: string): Promise<void>;
  power(action: PowerAction): Promise<void>;
}

/** Spoken names -> Start menu names (lookup table, then fuzzy matching). */
const ALIASES: Record<string, string[]> = {
  teams: ['Microsoft Teams', 'Teams', 'Microsoft Teams (work or school)'],
  'microsoft teams': ['Microsoft Teams', 'Teams'],
  outlook: ['Outlook', 'Outlook (new)', 'Microsoft Outlook', 'Outlook (classic)'],
  mail: ['Outlook', 'Outlook (new)', 'Mail'],
  word: ['Word', 'Microsoft Word'],
  excel: ['Excel', 'Microsoft Excel'],
  powerpoint: ['PowerPoint', 'Microsoft PowerPoint'],
  'power point': ['PowerPoint'],
  onenote: ['OneNote', 'OneNote for Windows 10'],
  'one note': ['OneNote'],
  edge: ['Microsoft Edge'],
  browser: ['Microsoft Edge', 'Google Chrome', 'Firefox'],
  chrome: ['Google Chrome'],
  firefox: ['Firefox'],
  calculator: ['Calculator'],
  calendar: ['Calendar', 'Outlook (new)'],
  notepad: ['Notepad'],
  explorer: ['File Explorer'],
  'file explorer': ['File Explorer'],
  files: ['File Explorer'],
  settings: ['Settings'],
  terminal: ['Terminal', 'Windows Terminal'],
  'command prompt': ['Command Prompt'],
  'to do': ['Microsoft To Do', 'To Do'],
  todo: ['Microsoft To Do', 'To Do'],
  'snipping tool': ['Snipping Tool'],
  paint: ['Paint'],
  photos: ['Photos'],
  'task manager': ['Task Manager'],
  'control panel': ['Control Panel'],
};

/** Direct launch targets for a few system apps that are not always in Get-StartApps. */
const DIRECT: Record<string, string> = {
  calculator: 'calc.exe',
  notepad: 'notepad.exe',
  'file explorer': 'explorer.exe',
  explorer: 'explorer.exe',
  'task manager': 'taskmgr.exe',
  'control panel': 'control.exe',
  paint: 'mspaint.exe',
  settings: 'ms-settings:',
};

function run(cmd: string, args: string[], timeout = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

function assertHttps(url: string) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('Only https links can be opened.');
}

let hookStarted = false;
/** Called by the hotkey service so pasting can reuse the running hook. */
export function markHookStarted() {
  hookStarted = true;
}

async function simulatePaste(modifier: number) {
  if (!hookStarted) {
    uIOhook.start();
    hookStarted = true;
  }
  uIOhook.keyTap(UiohookKey.V, [modifier]);
}

async function pasteViaClipboard(text: string, modifier: number): Promise<boolean> {
  // Save the previous clipboard entries (all formats) and restore them afterwards.
  const prev = await clipboard.read().catch(() => []);
  await clipboard.writeText(text);
  try {
    await new Promise((r) => setTimeout(r, 40));
    await simulatePaste(modifier);
  } catch {
    return false; // leave the text on the clipboard as the fallback
  }
  await new Promise((r) => setTimeout(r, 350));
  if ((await clipboard.readText().catch(() => '')) === text) {
    if (prev.length) await clipboard.write(prev).catch(() => clipboard.clear());
    else clipboard.clear();
  }
  return true;
}

export class WindowsAdapter implements PlatformAdapter {
  private apps: AppEntry[] | null = null;
  private loadingApps: Promise<AppEntry[]> | null = null;

  async listApps(refresh = false): Promise<AppEntry[]> {
    if (this.apps && !refresh) return this.apps;
    if (this.loadingApps) return this.loadingApps;
    this.loadingApps = (async () => {
      try {
        const out = await run('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
          '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress',
        ]);
        const parsed = JSON.parse(out.trim() || '[]') as { Name: string; AppID: string }[] | { Name: string; AppID: string };
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const seen = new Set<string>();
        this.apps = arr
          .filter((a) => a.Name && a.AppID && !/uninstall|readme|help|documentation|release notes|website/i.test(a.Name))
          .filter((a) => (seen.has(a.Name) ? false : (seen.add(a.Name), true)))
          .map((a) => ({ name: a.Name, appId: a.AppID }))
          .sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        this.apps = [];
      }
      return this.apps;
    })();
    try {
      return await this.loadingApps;
    } finally {
      this.loadingApps = null;
    }
  }

  async launchAppId(appId: string): Promise<void> {
    // Launch through the shell's AppsFolder so both desktop and Store apps work.
    const child = spawn('explorer.exe', [`shell:AppsFolder\\${appId}`], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  }

  async openApp(name: string): Promise<string> {
    const key = norm(name);
    const apps = await this.listApps();
    const candidates = ALIASES[key] ?? [];
    for (const c of candidates) {
      const hit = apps.find((a) => norm(a.name) === norm(c));
      if (hit) {
        await this.launchAppId(hit.appId);
        return hit.name;
      }
    }
    const fuzzy = bestMatch(name, apps, (a) => a.name, 0.62);
    if (fuzzy) {
      await this.launchAppId(fuzzy.appId);
      return fuzzy.name;
    }
    const direct = DIRECT[key];
    if (direct) {
      if (direct.endsWith(':')) await shell.openExternal(direct);
      else spawn(direct, [], { detached: true, stdio: 'ignore' }).unref();
      return name.replace(/\b\w/g, (c) => c.toUpperCase());
    }
    throw new Error(`I couldn't find an app called "${name}".`);
  }

  async openUrl(url: string): Promise<void> {
    assertHttps(url);
    await shell.openExternal(url);
  }

  pasteText(text: string): Promise<boolean> {
    return pasteViaClipboard(text, UiohookKey.Ctrl);
  }

  async checkPermissions(): Promise<PermissionStatus> {
    const mic = systemPreferences.getMediaAccessStatus('microphone') as PermissionStatus['microphone'];
    return { microphone: mic ?? 'unknown', accessibility: true };
  }

  async power(action: PowerAction): Promise<void> {
    switch (action) {
      case 'lock':
        await run('rundll32.exe', ['user32.dll,LockWorkStation']);
        return;
      case 'sleep':
        await run('powershell.exe', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"]);
        return;
      case 'restart':
        await run('shutdown.exe', ['/r', '/t', '5']);
        return;
      case 'shutdown':
        await run('shutdown.exe', ['/s', '/t', '5']);
        return;
    }
  }
}

/** macOS adapter: kept small for now; the Windows build is the MVP target. */
export class MacAdapter implements PlatformAdapter {
  async listApps(): Promise<AppEntry[]> {
    try {
      const out = await run('ls', ['/Applications']);
      return out.split('\n').filter((f) => f.endsWith('.app')).map((f) => ({ name: f.replace(/\.app$/, ''), appId: f.replace(/\.app$/, '') }));
    } catch {
      return [];
    }
  }
  async launchAppId(appId: string) {
    await run('open', ['-a', appId]);
  }
  async openApp(name: string) {
    const apps = await this.listApps();
    const hit = bestMatch(name, apps, (a) => a.name, 0.6);
    await run('open', ['-a', hit?.appId ?? name]);
    return hit?.name ?? name;
  }
  async openUrl(url: string) {
    assertHttps(url);
    await shell.openExternal(url);
  }
  pasteText(text: string) {
    return pasteViaClipboard(text, UiohookKey.Meta);
  }
  async checkPermissions(): Promise<PermissionStatus> {
    return {
      microphone: systemPreferences.getMediaAccessStatus('microphone') as PermissionStatus['microphone'],
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    };
  }
  async power(action: PowerAction) {
    if (action === 'lock') await run('pmset', ['displaysleepnow']);
    else if (action === 'sleep') await run('pmset', ['sleepnow']);
    else throw new Error('Restart and shut down are not available on macOS in this version.');
  }
}

export function createPlatformAdapter(): PlatformAdapter {
  return process.platform === 'darwin' ? new MacAdapter() : new WindowsAdapter();
}
