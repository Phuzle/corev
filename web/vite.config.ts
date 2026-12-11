import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../src/shared'),
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    // `bun run dev` proxies the API to the `corev serve` it starts (port 4995 by default).
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.COREV_API_PORT ?? 4995}`,
        headers: { host: `corev.localhost:${process.env.COREV_API_PORT ?? 4995}` },
      },
    },
  },
})
