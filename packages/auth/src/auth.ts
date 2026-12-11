// MSAL wrapper (Section 4.1): system-browser sign-in with auth code + PKCE, loopback
// redirect http://localhost, silent refresh, encrypted token cache, sign-out clears the cache.
import { InteractionRequiredAuthError, PublicClientApplication, type AccountInfo, type ICachePlugin, type TokenCacheContext } from '@azure/msal-node';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const MVP_SCOPES = ['User.Read', 'Mail.ReadWrite', 'Tasks.ReadWrite'];
export const CALENDAR_SCOPES = ['Calendars.ReadWrite'];

export interface SecretBox {
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
  available(): boolean;
}

export class NeedsSignInError extends Error {
  constructor() {
    super('Sign in to your Microsoft account first (Settings > Account).');
  }
}

function encryptedCachePlugin(file: string, box: SecretBox): ICachePlugin {
  return {
    async beforeCacheAccess(ctx: TokenCacheContext) {
      try {
        const data = await fs.readFile(file);
        ctx.tokenCache.deserialize(box.decrypt(data));
      } catch {
        /* no cache yet, or unreadable: start empty */
      }
    },
    async afterCacheAccess(ctx: TokenCacheContext) {
      if (!ctx.cacheHasChanged) return;
      if (!box.available()) return; // never write tokens in plain text
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, box.encrypt(ctx.tokenCache.serialize()));
    },
  };
}

const SUCCESS_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Signed in</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;background:#0f1417;color:#e8eef0;display:grid;place-items:center;height:100vh;margin:0}
.c{text-align:center}.d{width:14px;height:14px;border-radius:50%;background:#3cc8b4;display:inline-block;margin-bottom:12px}</style></head>
<body><div class="c"><div class="d"></div><h2>You're signed in to Parley</h2><p>You can close this tab.</p></div></body></html>`;
const ERROR_HTML = `<!doctype html><html><body style="font-family:Segoe UI,sans-serif;padding:40px"><h2>Sign-in didn't complete</h2><p>Return to Parley and try again.</p></body></html>`;

export class AuthService {
  private pca: PublicClientApplication | null = null;
  private cacheFile: string;

  constructor(
    private opts: {
      clientId: string;
      cacheDir: string;
      box: SecretBox;
      openBrowser: (url: string) => Promise<void>;
      extraScopes?: () => string[];
    },
  ) {
    this.cacheFile = path.join(opts.cacheDir, 'msal-cache.bin');
    if (opts.clientId) {
      this.pca = new PublicClientApplication({
        auth: { clientId: opts.clientId, authority: 'https://login.microsoftonline.com/common' },
        cache: { cachePlugin: encryptedCachePlugin(this.cacheFile, opts.box) },
      });
    }
  }

  get configured() {
    return !!this.pca;
  }

  private scopes() {
    return [...MVP_SCOPES, ...(this.opts.extraScopes?.() ?? [])];
  }

  async account(): Promise<AccountInfo | null> {
    if (!this.pca) return null;
    const accounts = await this.pca.getTokenCache().getAllAccounts();
    return accounts[0] ?? null;
  }

  async signIn(): Promise<AccountInfo> {
    if (!this.pca) throw new Error('No app registration client ID is set. Add it in Settings > Account.');
    const r = await this.pca.acquireTokenInteractive({
      scopes: this.scopes(),
      openBrowser: this.opts.openBrowser,
      successTemplate: SUCCESS_HTML,
      errorTemplate: ERROR_HTML,
      prompt: 'select_account',
    });
    if (!r?.account) throw new Error('Sign-in returned no account.');
    return r.account;
  }

  async getToken(forceRefresh = false): Promise<string> {
    const account = await this.account();
    if (!this.pca || !account) throw new NeedsSignInError();
    try {
      const r = await this.pca.acquireTokenSilent({ account, scopes: this.scopes(), forceRefresh });
      if (!r?.accessToken) throw new NeedsSignInError();
      return r.accessToken;
    } catch (e) {
      if (e instanceof InteractionRequiredAuthError) throw new NeedsSignInError();
      throw e;
    }
  }

  async signOut(): Promise<void> {
    if (this.pca) {
      const cache = this.pca.getTokenCache();
      for (const a of await cache.getAllAccounts()) await cache.removeAccount(a);
    }
    await fs.rm(this.cacheFile, { force: true });
  }
}
