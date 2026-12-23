/// <reference types="vitest/config" />
import { copyFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Normalise VITE_BASE_PATH ('LowQue', '/LowQue', '/LowQue/') to Vite's '/LowQue/' form. */
function basePath(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  if (!v || v === '/') return '/';
  return `/${v.replace(/^\/+|\/+$/g, '')}/`;
}

/**
 * GitHub Pages has no SPA fallback: a deep link like /LowQue/stats would 404. Pages serves
 * 404.html for unknown paths, so make it a copy of index.html and let the router take over.
 */
function spaFallback(): Plugin {
  let outDir = 'dist';
  return {
      name: 'lowque-spa-404',
      apply: 'build',
      configResolved(c) {
        outDir = resolve(c.root, c.build.outDir);
      },
      closeBundle() {
        const index = resolve(outDir, 'index.html');
        if (existsSync(index)) copyFileSync(index, resolve(outDir, '404.html'));
      },
    };
  }

  // API_PROXY_TARGET lets the e2e suite point the dev/preview proxy at a throwaway backend.
  const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:8787';

  export default defineConfig(({ mode }) => {
  // VITE_BASE_PATH may come from the shell/CI env or from frontend/.env*. Unit tests always run at '/'.
  const root = fileURLToPath(new URL('.', import.meta.url));
  const env = { ...loadEnv(mode, root, 'VITE_'), ...process.env };
  return {
    base: mode === 'test' ? '/' : basePath(env.VITE_BASE_PATH),
    plugins: [react(), spaFallback()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
      },
    },
    preview: {
      port: 4173,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      css: false,
    },
  };
});
