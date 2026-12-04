import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

import { handset } from './tools/phone-assets.mjs'

export default defineConfig({
  plugins: [handset()],
  root: fileURLToPath(new URL('./apps/web', import.meta.url)),
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', reportCompressedSize: false, chunkSizeWarningLimit: 2200 },
  server: { host: '127.0.0.1', port: 4175, fs: { allow: [fileURLToPath(new URL('.', import.meta.url))] } },
  preview: { host: '127.0.0.1', port: 4175 },
})
