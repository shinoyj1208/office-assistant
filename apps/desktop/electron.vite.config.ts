import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

const repoRoot = resolve(__dirname, '../..');

/** Strict Content Security Policy for packaged builds (dev needs inline scripts for HMR). */
function cspPlugin(): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "media-src 'self' blob: mediastream:",
    "connect-src 'self'",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'parley-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, 'PARLEY_');
  return {
    main: {
      build: { externalizeDeps: true },
      define: { __PARLEY_CLIENT_ID__: JSON.stringify(env.PARLEY_CLIENT_ID ?? '') },
    },
    preload: {
      build: { externalizeDeps: false },
    },
    renderer: {
      root: resolve(__dirname, '../renderer'),
      plugins: [react(), cspPlugin()],
      build: {
        outDir: resolve(__dirname, 'out/renderer'),
        rollupOptions: { input: resolve(__dirname, '../renderer/index.html') },
      },
    },
  };
});
