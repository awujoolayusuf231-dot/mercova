import { useEffect, useState } from 'react';
import SellerPaymentSettings from './SellerPaymentSettings';
import { supabase } from '../lib/supabase';

export default function AdminPlatformPayments() {
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function checkAccess() {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) {
        if (active) { setError('Sign in with your Mercova administrator account.'); setLoading(false); }
        return;
      }
      const { data: role, error: roleError } = await supabase.from('user_roles')
        .select('id').eq('user_id', auth.user.id).eq('role','admin').eq('status','active').maybeSingle();
      if (roleError || !role) {
        if (active) { setError('Administrator access is required.'); setLoading(false); }
        return;
      }
      if (active) { setOwnerId(auth.user.id); setLoading(false); }
    }
    void checkAccess();
    return () => { active = false; };
  }, []);

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Checking administrator access…</div>;

  return (
    <div className="min-h-screen bg-[#f7f7f8] px-4 py-8 text-[#191919] sm:px-7 sm:py-12">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <a href="/" className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a>
          <div className="flex gap-2"><a href="/admin" className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">Admin dashboard</a><a href="/admin/orders" className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Order disputes</a></div>
        </header>
        <div className="mt-10"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">PLATFORM-OWNED LISTINGS</p><h1 className="mt-2 text-4xl font-black tracking-[-.07em]">Mercova payment settings<span className="text-[#D71920]">.</span></h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#777]">These direct-payment instructions are used only for products owned by Mercova's platform administrator account. Each vendor continues to manage their own payment instructions separately.</p></div>
        {error ? <p role="alert" className="mt-8 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : ownerId ? <SellerPaymentSettings ownerId={ownerId} /> : null}
      </div>
    </div>
  );
}
