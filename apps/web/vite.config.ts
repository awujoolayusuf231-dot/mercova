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
    const sw = `
const CACHE='mercova-shell-v1';
const SHELL=['/','/manifest.webmanifest','/mercova-icon.svg'];
const firebaseParams=new URL(self.location.href).searchParams;
if(firebaseParams.get('apiKey')&&firebaseParams.get('projectId')&&firebaseParams.get('messagingSenderId')&&firebaseParams.get('appId')){
  importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js');
  firebase.initializeApp({
    apiKey:firebaseParams.get('apiKey'),
    authDomain:firebaseParams.get('authDomain'),
    projectId:firebaseParams.get('projectId'),
    storageBucket:firebaseParams.get('storageBucket'),
    messagingSenderId:firebaseParams.get('messagingSenderId'),
    appId:firebaseParams.get('appId')
  });
  const messaging=firebase.messaging();
  messaging.onBackgroundMessage(payload=>{
    const title=payload.notification?.title||'Mercova update';
    self.registration.showNotification(title,{
      body:payload.notification?.body||'You have a new notification.',
      icon:'/mercova-icon.svg',
      data:{url:payload.data?.url||'/'},
      tag:payload.data?.notificationId||'mercova-notification'
    });
  });
}
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=event.notification.data?.url||'/';
  event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(windows=>{
    for(const client of windows){if('focus'in client){client.navigate(target);return client.focus();}}
    return clients.openWindow(target);
  }));
});
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('mercova-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin||/\\/(rest|auth|functions)\\/v1\\//.test(url.pathname))return;
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put('/',copy));}
      return response;
    }).catch(()=>caches.match('/')));
    return;
  }
  if(/\\.(?:js|css|svg|png|webp|woff2?)$/.test(url.pathname)){
    event.respondWith(caches.match(request).then(hit=>hit||fetch(request).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));}
      return response;
    })));
  }
});
`;
    this.emitFile({ type: 'asset', fileName: 'mercova-icon.svg', source: icon });
    this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest) });
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), mercovaPwa()],
  server: { port: 5173, strictPort: true },
});
