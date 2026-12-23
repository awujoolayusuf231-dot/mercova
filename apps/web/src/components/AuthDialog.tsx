import { useState, type FormEvent } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

type AuthDialogProps = { onClose: () => void };

export default function AuthDialog({ onClose }: AuthDialogProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!isSupabaseConfigured) {
      setError('Account services are being configured. Please try again shortly.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signup') {
        const { data, error: authError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName.trim() } },
        });
        if (authError) throw authError;
        if (data.session) onClose();
        else setMessage('Account created. Check your email for the confirmation link before signing in.');
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        onClose();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'We could not complete that request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    setError('');
    setMessage('');
    if (!isSupabaseConfigured) {
      setError('Account services are being configured. Please try again shortly.');
      return;
    }
    setBusy(true);
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (authError) {
      setError(authError.message);
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="auth-title" className="relative w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl sm:p-8">
        <button type="button" onClick={onClose} aria-label="Close sign in" className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full bg-[#f5f5f5] text-xl text-[#555] hover:bg-[#eee]">×</button>
        <div className="mb-6 flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#D71920] text-sm font-black text-white">M</span><span className="text-xl font-black tracking-[-0.06em]">mercova<span className="text-[#D71920]">.</span></span></div>
        <p className="text-[10px] font-bold tracking-[0.2em] text-[#D71920]">{mode === 'signin' ? 'WELCOME BACK' : 'JOIN THE MARKETPLACE'}</p>
        <h2 id="auth-title" className="mt-2 text-3xl font-semibold tracking-[-0.06em]">{mode === 'signin' ? 'Sign in to Mercova' : 'Create your account'}</h2>
        <p className="mt-2 text-sm leading-6 text-[#777]">{mode === 'signin' ? 'Continue shopping and manage your Mercova account.' : 'One account to shop, sell and source on Mercova.'}</p>
        <button type="button" onClick={continueWithGoogle} disabled={busy} className="mt-6 flex w-full items-center justify-center gap-3 rounded-xl border border-[#ddd] px-4 py-3.5 text-sm font-bold transition hover:bg-[#fafafa] disabled:opacity-60"><svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.09-1.92 3.27-4.74 3.27-8.1Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.84 14.11A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.11V7.05H2.15A11 11 0 0 0 1 12c0 1.78.43 3.46 1.15 4.95l3.69-2.84Z"/><path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1a11 11 0 0 0-9.85 6.05l3.69 2.84C6.71 7.29 9.14 5.36 12 5.36Z"/></svg>Continue with Google</button>
        <div className="my-5 flex items-center gap-3 text-[10px] font-semibold tracking-[0.12em] text-[#aaa]"><span className="h-px flex-1 bg-[#eee]"/>OR USE EMAIL<span className="h-px flex-1 bg-[#eee]"/></div>
        <form onSubmit={submit} className="space-y-3">
          {mode === 'signup' && <label className="block text-xs font-semibold text-[#444]">Full name<input required autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-2 w-full rounded-xl border border-[#ddd] px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Your full name"/></label>}
          <label className="block text-xs font-semibold text-[#444]">Email address<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 w-full rounded-xl border border-[#ddd] px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="you@example.com"/></label>
          <label className="block text-xs font-semibold text-[#444]">Password<input required minLength={8} type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-[#ddd] px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="At least 8 characters"/></label>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs leading-5 text-red-700">{error}</p>}
          {message && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-xs leading-5 text-green-700">{message}</p>}
          <button disabled={busy} type="submit" className="w-full rounded-xl bg-[#D71920] px-4 py-3.5 text-sm font-bold text-white transition hover:bg-[#b9141b] disabled:opacity-60">{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}</button>
        </form>
        <p className="mt-5 text-center text-xs text-[#777]">{mode === 'signin' ? 'New to Mercova?' : 'Already have an account?'} <button type="button" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setMessage(''); }} className="font-bold text-[#D71920] hover:underline">{mode === 'signin' ? 'Create an account' : 'Sign in'}</button></p>
        <p className="mt-5 text-center text-[10px] leading-5 text-[#aaa]">By continuing, you agree to Mercova’s Terms of Service and Privacy Policy.</p>
      </section>
    </div>
  );
}
