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
      const entry = Object.values(bundle).find((f) => f.type === 'chunk' && f.isEntry && f.name === 'index')!.fileName
      const id = createHash('sha256').update(files.join()).update(String(Date.now())).digest('hex').slice(0, 12)
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        // Install skips the browser's own cache: it can still hold the previous page, which asks for files that are gone.
        // The previous version's files stay for one more update, for pages that are still open.
        source: `const C='latent-${id}',F=${JSON.stringify([...extra, ...files])},ENTRY=${JSON.stringify(entry)}
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(f=>new Request(f,{cache:'reload'}))).then(()=>c.match('./')).then(r=>r.text()).then(t=>{if(!t.includes(ENTRY))throw Error('Page and files are from different versions')})).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('latent-')&&x!==C).slice(0,-1).map(x=>caches.delete(x)))).then(()=>self.clients.claim())))
const O={ignoreSearch:true,ignoreVary:true}
async function answer(q){const r=await(await caches.open(C)).match(q,O);if(r)return r
for(const k of await caches.keys())if(k.startsWith('latent-')){const p=await(await caches.open(k)).match(q,O);if(p)return p}
return fetch(q)}
self.addEventListener('fetch',e=>{if(e.request.method==='GET'&&new URL(e.request.url).origin===location.origin)e.respondWith(answer(e.request))})`,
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
