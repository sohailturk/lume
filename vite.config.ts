import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const host = process.env.TAURI_DEV_HOST;
const readerThemePath = fileURLToPath(new URL('./src/styles/reader-theme.css', import.meta.url));

// `reader-theme.css` is both imported into the app stylesheet and injected as
// text into EPUB chapter documents. Vite's CSS pipeline turns CSS imports into
// side effects, so this pre-plugin provides the raw text for the `?raw` import
// in dev, build and vitest.
function readerThemeRawPlugin() {
  const virtualId = '\0lume-reader-theme-raw';
  return {
    name: 'lume-reader-theme-raw',
    enforce: 'pre' as const,
    resolveId(source: string) {
      if (source.replaceAll('\\', '/').endsWith('reader-theme.css?raw')) return virtualId;
      return null;
    },
    load(id: string) {
      if (id !== virtualId) return null;
      return `export default ${JSON.stringify(readFileSync(readerThemePath, 'utf8'))};`;
    },
  };
}

export default defineConfig({
  plugins: [readerThemeRawPlugin(), react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    passWithNoTests: true,
  },
});
