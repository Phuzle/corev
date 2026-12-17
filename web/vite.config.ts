import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// One page per edition (src/app/edition.ts): the Personal build leaves out src/enterprise.
// scripts/embed.ts puts the matching folder in each binary.
const enterprise = process.env.COREV_BUILD_EDITION === 'enterprise'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __COREV_ENTERPRISE__: JSON.stringify(enterprise) },
  build: { outDir: enterprise ? 'dist-enterprise' : 'dist' },
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../src/shared'),
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    // `bun run dev` proxies the API to the `corev serve` it starts (port 4995 by default).
    // The API, and corev's MCP server and its OAuth endpoints (MCP clients in dev).
    proxy: Object.fromEntries(
      ['/api', '/mcp', '/oauth', '/.well-known/oauth-'].map((p) => [
        p,
        {
          target: `http://127.0.0.1:${process.env.COREV_API_PORT ?? 4995}`,
          headers: { host: `corev.localhost:${process.env.COREV_API_PORT ?? 4995}` },
        },
      ]),
    ),
  },
})
