import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: {
    // `bun run dev` proxies the API to a running `corev serve`.
    proxy: { '/api': { target: 'http://127.0.0.1:4985', headers: { host: 'corev.localhost:4985' } } },
  },
})
