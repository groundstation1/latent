import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

/**
 * Writes a service worker that precaches exactly this build, for offline use.
 * Only touches its own caches: on GitHub Pages other projects share the same origin.
 */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.startsWith('lab'))
      const extra = ['./', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png']
      const id = createHash('sha256').update(files.join()).update(String(Date.now())).digest('hex').slice(0, 12)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const C='latent-${id}',F=${JSON.stringify([...extra, ...files])}
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('latent-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())))
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return
e.respondWith(caches.open(C).then(c=>c.match(e.request,{ignoreSearch:true,ignoreVary:true})).then(r=>r||fetch(e.request)))})`,
      })
    },
  }
}

export default defineConfig({
  root: at('./web'),
  base: './',
  plugins: [svelte(), offline()],
  worker: { format: 'es' },
  server: { port: 5173, fs: { allow: [at('.')] } },
  build: {
    outDir: at('./dist'),
    emptyOutDir: true,
    target: 'es2023',
    rollupOptions: { input: { index: at('./web/index.html'), lab: at('./web/lab.html') } },
  },
})
