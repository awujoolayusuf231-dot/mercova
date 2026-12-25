import { useEffect, useState, type ReactNode } from 'react';
import { supabase } from './lib/supabase';

const IDLE_LIMIT_MS = 30 * 60 * 1000;
const ACTIVITY_KEY = 'mercova:last-activity';
const SPLASH_KEY = 'mercova:launch-seen';

function MercovaMark({ className = '' }: { className?: string }) {
  return <svg viewBox="0 0 64 64" role="img" aria-label="Mercova" className={className}>
    <defs><linearGradient id="mercovaMarkGradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff5258"/><stop offset="1" stopColor="#b80f18"/></linearGradient></defs>
    <rect x="2" y="2" width="60" height="60" rx="18" fill="url(#mercovaMarkGradient)"/>
    <path d="M14 43V21l11 10 7-7 7 7 11-10v22" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M20 15h24" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".72"/>
  </svg>;
}

function LaunchSplash() {
  const [visible, setVisible] = useState(() => {
    try { return !sessionStorage.getItem(SPLASH_KEY); } catch { return true; }
  });
  useEffect(() => {
    if (!visible) return;
    try { sessionStorage.setItem(SPLASH_KEY, '1'); } catch { /* private browsing */ }
    const timer = window.setTimeout(() => setVisible(false), 1750);
    return () => window.clearTimeout(timer);
  }, [visible]);
  if (!visible) return null;
  return <div className="mercova-launch" role="status" aria-label="Opening Mercova">
    <div className="mercova-launch-brand"><MercovaMark className="mercova-launch-mark"/><span className="mercova-launch-cart" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M4 6h3l3.2 14.2a2 2 0 0 0 2 1.6h11.4a2 2 0 0 0 1.9-1.4L28 11H9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/><circle cx="13" cy="27" r="1.8" fill="currentColor"/><circle cx="24" cy="27" r="1.8" fill="currentColor"/></svg></span></div>
    <div className="mercova-launch-wordmark">mercova<span>.</span></div>
    <p>Shop. Sell. Source. Grow.</p>
    <div className="mercova-launch-track"><i/></div>
  </div>;
}

function IdleSessionGuard() {
  useEffect(() => {
    let active = true;
    let signedIn = false;
    let signingOut = false;
    const now = () => Date.now();
    const markActivity = () => {
      if (!signedIn) return;
      try { localStorage.setItem(ACTIVITY_KEY, String(now())); } catch { /* storage may be unavailable */ }
    };
    const checkIdle = async () => {
      if (!active || !signedIn || signingOut) return;
      let last = now();
      try { last = Number(localStorage.getItem(ACTIVITY_KEY)) || now(); } catch { /* use local clock */ }
      if (now() - last >= IDLE_LIMIT_MS) {
        signingOut = true;
        await supabase.auth.signOut();
        try { localStorage.removeItem(ACTIVITY_KEY); } catch { /* ignore */ }
      }
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown','keydown','touchstart','scroll','wheel','mousemove'];
    const onActivity = () => markActivity();
    events.forEach((event) => window.addEventListener(event, onActivity, { passive: true }));
    const onVisibility = () => { if (document.visibilityState === 'visible') void checkIdle(); };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => void checkIdle(), 15000);
    void supabase.auth.getSession().then(({ data }) => {
      signedIn = Boolean(data.session?.user);
      if (signedIn) {
        let last = 0;
        try { last = Number(localStorage.getItem(ACTIVITY_KEY)) || 0; } catch { /* ignore */ }
        if (!last) markActivity();
        else void checkIdle();
      }
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      signedIn = Boolean(session?.user);
      signingOut = false;
      if (event === 'SIGNED_IN' && signedIn) markActivity();
      if (!signedIn) { try { localStorage.removeItem(ACTIVITY_KEY); } catch { /* ignore */ } }
    });
    return () => {
      active = false;
      window.clearInterval(interval);
      events.forEach((event) => window.removeEventListener(event, onActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      authListener.subscription.unsubscribe();
    };
  }, []);
  return null;
}

export default function AppExperience({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const config = {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    };
    const hasFirebaseConfig = Object.values(config).every((value) => typeof value === 'string' && value);
    const workerParams = new URLSearchParams();
    Object.entries(config).forEach(([key, value]) => { if (typeof value === 'string') workerParams.set(key, value); });
    const workerUrl = hasFirebaseConfig ? '/sw.js?' + workerParams.toString() : '/sw.js';
    const register = () => navigator.serviceWorker.register(workerUrl, { scope: '/' })
      .catch(() => navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined));
    if (document.readyState === 'complete') void register();
    else window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);
  return <><IdleSessionGuard/><LaunchSplash/>{children}</>;
}
