// Builds corev's public site (web/site.html, web/src/site) into ../site/dist as plain static files:
// one index.html per route with its own title and canonical address, 404.html, sitemap.xml and the
// install scripts. site/Dockerfile serves the folder with nginx.
//   bun run build:site     (COREV_BUILD_SITE_URL sets the address; default https://corev.phuzle.com)
//   bun run dev:site
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = path.resolve(import.meta.dirname, '..')
const out = path.join(root, 'site', 'dist')
const site = (process.env.COREV_BUILD_SITE_URL || 'https://corev.phuzle.com').replace(/\/+$/, '')

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Every page, with what goes in its <head>. Mirrors web/src/site/content.ts. */
function pages(): { path: string; title: string; description?: string }[] {
  const list: { path: string; title: string; description?: string }[] = [{ path: '/', title: 'corev: AI code review you run yourself' }]
  const docs = path.join(root, 'docs')
  for (const f of readdirSync(docs).filter((f) => f.endsWith('.md')).sort()) {
    const text = readFileSync(path.join(docs, f), 'utf8')
    const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? f
    const para = text
      .replace(/^#\s+.+\n/m, '')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p && !/^[#>|`]/.test(p))
      ?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[`*_]/g, '')
      .replace(/\s+/g, ' ')
    const slug = f === 'README.md' ? '' : `${f.slice(0, -3)}/`
    list.push({ path: `/docs/${slug}`, title: `${title} · corev docs`, description: para })
  }
  list.push({ path: '/skills/', title: 'Built-in skills · corev' })
  // Phuzle's skills in the corev-skills release (skills.lock).
  const skills = path.join(root, 'src', 'skills', 'builtin', 'skills', 'phuzle')
  for (const name of readdirSync(skills, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    const text = readFileSync(path.join(skills, name, 'SKILL.md'), 'utf8')
    const description = text.match(/^description:\s*(.+)$/m)?.[1].replace(/^["']|["']$/g, '')
    list.push({ path: `/skills/${name}/`, title: `${name} skill · corev`, description })
  }
  return list
}

function staticPages(): Plugin {
  return {
    name: 'corev-site-pages',
    apply: 'build',
    writeBundle() {
      const shell = readFileSync(path.join(out, 'site.html'), 'utf8')
      const page = (p: { path: string; title: string; description?: string }) => {
        let html = shell.replace(/<title>[^<]*<\/title>/, `<title>${escape(p.title)}</title>`).replaceAll('__SITE_URL__', site)
        html = html.replace(/(<meta property="og:title" content=")[^"]*/, `$1${escape(p.title)}`)
        if (p.description) html = html.replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, `$1${escape(p.description)}`)
        return html.replace(/__PAGE_PATH__/g, p.path)
      }
      for (const p of pages()) {
        const dir = path.join(out, p.path)
        mkdirSync(dir, { recursive: true })
        writeFileSync(path.join(dir, 'index.html'), page(p))
      }
      writeFileSync(path.join(out, '404.html'), page({ path: '/', title: 'Not found · corev' }).replace(/<link rel="canonical"[^>]*>\s*/, ''))
      rmSync(path.join(out, 'site.html'))
      writeFileSync(
        path.join(out, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages()
          .map((p) => `  <url><loc>${site}${p.path}</loc></url>`)
          .join('\n')}\n</urlset>\n`,
      )
      writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`)
      // The install scripts name the address they're served from; the site serves them with this build's address.
      for (const f of ['install.sh', 'install.ps1']) writeFileSync(path.join(out, f), readFileSync(path.join(root, f), 'utf8').replaceAll('https://corev.phuzle.com', site))
      copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE.txt'))
    },
  }
}

/** `bun run dev:site`: every page path serves site.html, like the built folder does. */
function devPages(): Plugin {
  return {
    name: 'corev-site-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? '/'
        if (req.headers.accept?.includes('text/html') && !/\.[a-z0-9]+(\?|$)/i.test(url.split('#')[0])) req.url = '/site.html'
        next()
      })
    },
    transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', site).replace(/__PAGE_PATH__/g, '/'),
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), staticPages(), devPages()],
  resolve: {
    alias: {
      '@shared': path.resolve(import.meta.dirname, '../src/shared'),
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  define: {
    __BUILD_YEAR__: JSON.stringify(String(new Date().getFullYear())),
    __SITE_URL__: JSON.stringify(site),
  },
  publicDir: path.join(root, 'site', 'public'),
  build: {
    outDir: out,
    emptyOutDir: true,
    rollupOptions: { input: path.join(import.meta.dirname, 'site.html') },
  },
  server: { fs: { allow: [root] } },
})
