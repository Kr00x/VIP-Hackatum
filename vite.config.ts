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
    host: '127.0.0.1',
    port: Number(process.env.VITE_PORT || 5173),
    strictPort: true,
    fs: { allow: ['..'] },
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT || 8787}` },
  },
  build: { outDir: '../dist', emptyOutDir: true },
});
