import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: 'web',
  publicDir: 'public',
  resolve: {
    alias: {
      '@talkinghead': r('./vendor/TalkingHead/modules/talkinghead.mjs'),
      '@headaudio': r('./vendor/HeadAudio/dist/headaudio.min.mjs'),
    },
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  build: { outDir: '../dist', emptyOutDir: true },
});
