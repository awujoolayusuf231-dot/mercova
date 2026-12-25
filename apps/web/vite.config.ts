import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const mercovaPwa = (): Plugin => ({
  name: 'mercova-pwa-assets',
  generateBundle() {
    const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ff5258"/><stop offset="1" stop-color="#b80f18"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="18" fill="url(#g)"/><path d="M14 43V21l11 10 7-7 7 7 11-10v22M20 15h24" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const manifest = {
      id: '/', name: 'Mercova — Shop. Sell. Source. Grow.', short_name: 'Mercova',
      description: 'Discover products, shop independent sellers and grow your business.',
      start_url: '/', scope: '/', display: 'standalone', display_override: ['standalone','minimal-ui'],
      background_color: '#ffffff', theme_color: '#D71920', orientation: 'portrait-primary',
      icons: [{ src: '/mercova-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      categories: ['shopping','business']
    };
    const sw = `const CACHE='mercova-shell-v1';const SHELL=['/','/manifest.webmanifest','/mercova-icon.svg'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('mercova-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);if(u.origin!==self.location.origin||/\\/(rest|auth|functions)\\/v1\\//.test(u.pathname))return;if(r.mode==='navigate'){e.respondWith(fetch(r).then(res=>{if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put('/',copy));}return res;}).catch(()=>caches.match('/')));return;}if(/\\.(?:js|css|svg|png|webp|woff2?)$/.test(u.pathname)){e.respondWith(caches.match(r).then(hit=>hit||fetch(r).then(res=>{if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(r,copy));}return res;})));}});`;
    this.emitFile({ type: 'asset', fileName: 'mercova-icon.svg', source: icon });
    this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest) });
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), mercovaPwa()],
  server: { port: 5173, strictPort: true },
});
