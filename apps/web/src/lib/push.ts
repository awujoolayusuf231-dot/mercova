import { supabase } from './supabase';

declare global {
  interface Window { firebase?: any }
}

export async function enableMercovaPush(): Promise<void> {
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
  if (Object.values(config).some((value) => typeof value !== 'string' || !value) || !vapidKey) {
    throw new Error('Firebase web configuration is not complete. Add the Firebase VITE_ settings and VAPID key to the Mercova deployment.');
  }
  if (!('serviceWorker' in navigator) || !('Notification' in window)) throw new Error('This browser does not support web push notifications.');
  if (Notification.permission === 'denied') throw new Error('Notifications are blocked in this browser. Enable them in your browser site settings.');
  const firebase = window.firebase;
  if (!firebase) throw new Error('Firebase Messaging could not load. Refresh the page and try again.');
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Allow notifications in your browser to receive Mercova alerts.');
  if (!(await firebase.messaging.isSupported())) throw new Error('This browser does not support Firebase web messaging.');

  const registrationUrl = new URLSearchParams({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    storageBucket: config.storageBucket,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  });
  // Re-register the existing root-scoped Mercova PWA worker with Firebase config.
  // This updates the same registration instead of replacing the PWA with a second worker.
  const registration = await navigator.serviceWorker.register('/sw.js?' + registrationUrl.toString(), { scope: '/' });
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(config);
  const messaging = firebase.messaging(app);
  const token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error('Firebase did not return a device token. Please try again.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Sign in before enabling notifications.');
  const { error } = await supabase.rpc('register_push_device', { p_device_token: token });
  if (error) throw new Error('Your device could not be registered for notifications: ' + error.message);
}

export async function disableMercovaPush(): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !window.firebase) return;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return;
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
  if (Object.values(config).some((value) => typeof value !== 'string' || !value) || !vapidKey) return;
  const params = new URLSearchParams();
  Object.entries(config).forEach(([key, value]) => { if (typeof value === 'string') params.set(key, value); });
  const registration = await navigator.serviceWorker.register('/sw.js?' + params.toString(), { scope: '/' });
  const firebase = window.firebase;
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(config);
  const token = await firebase.messaging(app).getToken({ vapidKey, serviceWorkerRegistration: registration });
  if (token) await supabase.from('push_devices').delete().eq('user_id', auth.user.id).eq('device_token', token);
}
