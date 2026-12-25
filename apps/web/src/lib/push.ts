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
  if (!(await firebase.messaging.isSupported())) throw new Error('This browser does not support Firebase web messaging.');

  const registrationUrl = new URLSearchParams({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    storageBucket: config.storageBucket,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  });
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js?' + registrationUrl.toString(), { scope: '/' });
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Allow notifications in your browser to receive Mercova alerts.');
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(config);
  const messaging = firebase.messaging(app);
  const token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error('Firebase did not return a device token. Please try again.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('Sign in before enabling notifications.');
  const { error } = await supabase.from('push_devices').upsert({
    user_id: auth.user.id,
    device_token: token,
    platform: 'web',
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,device_token' });
  if (error) throw new Error('Your device could not be registered for notifications: ' + error.message);
}
