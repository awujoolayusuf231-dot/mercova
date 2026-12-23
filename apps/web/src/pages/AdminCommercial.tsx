import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

type Plan = { id: string; slug: string; name: string; description: string; monthly_price: number | null; currency: string; max_products: number | null; features: string[]; is_active: boolean; sort_order: number };
type Store = { id: string; owner_id: string; store_name: string; slug: string; status: string; is_featured: boolean; featured_order: number };
type ProviderPrice = { id: string; plan_id: string; provider: 'paystack' | 'stripe'; currency: string; amount_minor: number; interval: string; is_active: boolean };
type BillingPayment = { id: string; owner_id: string; provider: string; currency: string; amount_minor: number; status: string; reference: string; created_at: string; plan: { name: string } | null };
type Request = {
  id: string; owner_id: string; requested_plan_id: string; status: string; seller_note: string | null; created_at: string;
  plan: { name: string; slug: string; monthly_price: number | null; max_products: number | null } | null;
  profile: { full_name: string | null } | null;
};

const money = (amount: number, currency = 'NGN') => new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);

export default function AdminCommercial() {
  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [email, setEmail] = useState('');
  const [plans, setPlans] = useState<Plan[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [providerPrices, setProviderPrices] = useState<ProviderPrice[]>([]);
  const [payments, setPayments] = useState<BillingPayment[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { price: string; stripePrice: string; stripeCurrency: string; limit: string; description: string }>>({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setError('');
    const [planResult, storeResult, requestResult, priceResult, paymentResult] = await Promise.all([
      supabase.from('subscription_plans').select('id,slug,name,description,monthly_price,currency,max_products,features,is_active,sort_order').order('sort_order'),
      supabase.from('seller_stores').select('id,owner_id,store_name,slug,status,is_featured,featured_order').order('created_at', { ascending: false }).limit(100),
      supabase.from('subscription_change_requests').select('id,owner_id,requested_plan_id,status,seller_note,created_at,plan:subscription_plans!subscription_change_requests_requested_plan_id_fkey(name,slug,monthly_price,max_products),profile:profiles!subscription_change_requests_owner_id_fkey(full_name)').eq('status', 'pending').order('created_at', { ascending: true }).limit(100),
      supabase.from('subscription_provider_prices').select('id,plan_id,provider,currency,amount_minor,interval,is_active').eq('interval', 'monthly'),
      supabase.from('billing_payments').select('id,owner_id,provider,currency,amount_minor,status,reference,created_at,plan:subscription_plans(name)').order('created_at', { ascending: false }).limit(20),
    ]);
    const failed = [planResult, storeResult, requestResult, priceResult, paymentResult].find((result) => result.error);
    if (failed?.error) { setError(failed.error.message); return; }
    const nextPlans = (planResult.data ?? []) as unknown as Plan[];
    setPlans(nextPlans);
    setStores((storeResult.data ?? []) as Store[]);
    setRequests((requestResult.data ?? []) as unknown as Request[]);
    const nextPrices = (priceResult.data ?? []) as unknown as ProviderPrice[];
    setProviderPrices(nextPrices);
    setPayments((paymentResult.data ?? []) as unknown as BillingPayment[]);
    setDrafts(Object.fromEntries(nextPlans.map((plan) => {
      const paystack = nextPrices.find((item) => item.plan_id === plan.id && item.provider === 'paystack' && item.is_active);
      const stripe = nextPrices.find((item) => item.plan_id === plan.id && item.provider === 'stripe' && item.is_active);
      return [plan.id, {
        price: paystack ? String(Number(paystack.amount_minor) / 100) : plan.monthly_price === null ? '' : String(plan.monthly_price),
        stripePrice: stripe ? String(Number(stripe.amount_minor) / 100) : '',
        stripeCurrency: stripe?.currency?.trim() || 'USD',
        limit: plan.max_products === null ? '' : String(plan.max_products),
        description: plan.description,
      }];
    })));
  }

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(async ({ data, error: authError }) => {
      if (!active) return;
      if (authError || !data.user) { setAuthorized(false); setChecking(false); return; }
      setEmail(data.user.email ?? '');
      const { data: role, error: roleError } = await supabase.from('user_roles').select('id').eq('user_id', data.user.id).eq('role', 'admin').eq('status', 'active').maybeSingle();
      if (!active) return;
      setAuthorized(!roleError && Boolean(role));
      setChecking(false);
      if (!roleError && role) await load();
    });
    return () => { active = false; };
  }, []);

  async function savePlan(plan: Plan) {
    setError('');
    setNotice('');
    const draft = drafts[plan.id];
    if (!draft) return;
    const price = plan.slug === 'freemium' ? 0 : draft.price.trim() === '' ? null : Number(draft.price);
    const stripePrice = draft.stripePrice.trim() === '' ? null : Number(draft.stripePrice);
    const limit = plan.slug === 'freemium' ? 5 : draft.limit.trim() === '' ? null : Number(draft.limit);
    if (price !== null && (!Number.isFinite(price) || price < 0)) { setError('Enter a valid monthly price.'); return; }
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) { setError('Product limits must be whole numbers greater than zero, or blank for unlimited.'); return; }
    if (stripePrice !== null && (!Number.isFinite(stripePrice) || stripePrice <= 0)) { setError('Enter a valid Stripe price, or leave it blank to disable Stripe.'); return; }
    setBusyId(plan.id);
    const { error: updateError } = await supabase.from('subscription_plans').update({
      monthly_price: price,
      max_products: limit,
      description: draft.description.trim(),
    }).eq('id', plan.id);
    if (updateError) { setError(updateError.message); setBusyId(''); return; }
    if (plan.slug !== 'freemium') {
      await supabase.from('subscription_provider_prices').update({ is_active: false }).eq('plan_id', plan.id).eq('provider', 'paystack');
      if (price !== null && price > 0) {
        const { error: paystackError } = await supabase.from('subscription_provider_prices').upsert({ plan_id: plan.id, provider: 'paystack', currency: 'NGN', amount_minor: Math.round(price * 100), interval: 'monthly', provider_plan_id: null, is_active: true }, { onConflict: 'plan_id,provider,currency,interval' });
        if (paystackError) { setError(paystackError.message); setBusyId(''); return; }
      }
      await supabase.from('subscription_provider_prices').update({ is_active: false }).eq('plan_id', plan.id).eq('provider', 'stripe');
      if (stripePrice !== null && stripePrice > 0) {
        const currency = draft.stripeCurrency.trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) { setError('Enter a valid three-letter Stripe currency code.'); setBusyId(''); return; }
        const { error: stripeError } = await supabase.from('subscription_provider_prices').upsert({ plan_id: plan.id, provider: 'stripe', currency, amount_minor: Math.round(stripePrice * 100), interval: 'monthly', is_active: true }, { onConflict: 'plan_id,provider,currency,interval' });
        if (stripeError) { setError(stripeError.message); setBusyId(''); return; }
      }
    }
    setNotice(plan.name + ' package and provider prices saved.');
    await load();
    setBusyId('');
  }

  async function activateRequest(request: Request) {
    setError('');
    setNotice('');
    const plan = plans.find((item) => item.id === request.requested_plan_id);
    if (!plan) { setError('The selected plan is no longer available.'); return; }
    if (plan.monthly_price === null) { setError('Set this plan’s monthly price before approving upgrade requests.'); return; }

    setBusyId(request.id);
    const { count, error: countError } = await supabase.from('products').select('id', { count: 'exact', head: true }).eq('owner_id', request.owner_id).neq('status', 'archived');
    if (countError) { setError(countError.message); setBusyId(''); return; }
    if (plan.max_products !== null && (count ?? 0) > plan.max_products) {
      setError('This seller currently has ' + (count ?? 0) + ' active listings, more than the ' + plan.max_products + ' allowed by ' + plan.name + '. Ask the seller to archive listings first.');
      setBusyId('');
      return;
    }

    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + 1);
    const { error: subError } = await supabase.from('seller_subscriptions').upsert({
      owner_id: request.owner_id,
      plan_id: plan.id,
      status: 'active',
      current_period_start: start.toISOString(),
      current_period_end: plan.slug === 'freemium' || plan.monthly_price === 0 ? null : end.toISOString(),
      admin_note: 'Activated by Mercova administrator after payment review.',
    }, { onConflict: 'owner_id' });
    if (subError) { setError(subError.message); setBusyId(''); return; }

    const { data: userData } = await supabase.auth.getUser();
    const { error: reviewError } = await supabase.from('subscription_change_requests').update({
      status: 'approved',
      reviewed_by: userData.user?.id ?? null,
      reviewed_at: new Date().toISOString(),
    }).eq('id', request.id).eq('status', 'pending');
    if (reviewError) setError(reviewError.message);
    else { setNotice((request.profile?.full_name || 'Seller') + ' has been moved to the ' + plan.name + ' plan.'); await load(); }
    setBusyId('');
  }

  async function rejectRequest(request: Request) {
    setBusyId(request.id);
    setError('');
    const { data: userData } = await supabase.auth.getUser();
    const { error: updateError } = await supabase.from('subscription_change_requests').update({
      status: 'rejected',
      reviewed_by: userData.user?.id ?? null,
      reviewed_at: new Date().toISOString(),
    }).eq('id', request.id).eq('status', 'pending');
    if (updateError) setError(updateError.message);
    else { setNotice('Plan request rejected.'); await load(); }
    setBusyId('');
  }

  async function toggleFeatured(store: Store) {
    if (store.status !== 'published' && !store.is_featured) {
      setError('Publish the seller storefront before featuring it on the Mercova homepage.');
      return;
    }
    setBusyId(store.id);
    setError('');
    const { error: updateError } = await supabase.from('seller_stores').update({ is_featured: !store.is_featured }).eq('id', store.id);
    if (updateError) setError(updateError.message);
    else { setNotice(store.store_name + (store.is_featured ? ' removed from homepage features.' : ' featured on the Mercova homepage.')); await load(); }
    setBusyId('');
  }

  async function changeStoreStatus(store: Store, status: 'published' | 'suspended' | 'draft') {
    setBusyId(store.id);
    setError('');
    const { error: updateError } = await supabase.from('seller_stores').update({ status, ...(status === 'suspended' ? { is_featured: false } : {}) }).eq('id', store.id);
    if (updateError) setError(updateError.message);
    else { setNotice(store.store_name + ' storefront status updated.'); await load(); }
    setBusyId('');
  }

  async function signOut() { await supabase.auth.signOut(); window.location.href = '/'; }

  if (checking) return <div className="grid min-h-screen place-items-center bg-[#f6f6f7] text-sm text-[#777]">Checking platform administrator access…</div>;
  if (!authorized) return <div className="grid min-h-screen place-items-center bg-[#f6f6f7] p-5"><div className="max-w-md rounded-3xl bg-white p-8 text-center"><h1 className="text-2xl font-black">Admin access required</h1><p className="mt-2 text-sm text-[#777]">Sign in with an active Mercova administrator account.</p><a href="/admin" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white">Return to Admin</a></div></div>;

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-[#191919]">
      <header className="sticky top-0 z-30 border-b border-black/[.06] bg-white/95 px-4 py-4 backdrop-blur sm:px-8">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3"><div><a href="/admin" className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">MERCOVA ADMIN / COMMERCIAL</a><h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Plans & storefronts<span className="text-[#D71920]">.</span></h1><p className="mt-1 hidden text-xs text-[#888] sm:block">Configure seller packages, review upgrade requests and curate independent stores.</p><p className="mt-1 text-[9px] text-[#aaa]">Signed in: {email}</p></div><div className="flex items-center gap-2"><a href="/admin" className="rounded-full border border-black/10 px-4 py-2.5 text-[10px] font-bold">Admin home</a><button onClick={signOut} className="rounded-full bg-[#181818] px-4 py-2.5 text-[10px] font-bold text-white">Sign out</button></div></div>
      </header>
      <main className="mx-auto max-w-[1440px] space-y-8 px-4 py-7 sm:px-8 sm:py-10">
        {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{notice}</p>}

        <section>
          <div className="mb-4"><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">PACKAGE CONFIGURATION</p><h2 className="mt-1 text-xl font-black">Seller subscription plans</h2><p className="mt-1 text-xs text-[#777]">Freemium is fixed at five product listings. Paid plan prices can be entered here; blank prices stay unavailable for upgrade.</p></div>
          <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
            {plans.map((plan) => {
              const draft = drafts[plan.id] ?? { price: '', stripePrice: '', stripeCurrency: 'USD', limit: '', description: plan.description };
              const paystackPrice = providerPrices.find((item) => item.plan_id === plan.id && item.provider === 'paystack' && item.is_active);
              const stripePriceRow = providerPrices.find((item) => item.plan_id === plan.id && item.provider === 'stripe' && item.is_active);
              return <article key={plan.id} className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between gap-2"><div><p className="text-[9px] font-extrabold tracking-widest text-[#D71920]">{plan.slug.toUpperCase()}</p><h3 className="mt-1 text-xl font-black">{plan.name}</h3></div><span className="rounded-full bg-[#f5f5f5] px-2.5 py-1 text-[8px] font-extrabold text-[#777]">{plan.slug === 'freemium' ? 'FREE' : plan.is_active ? 'ACTIVE' : 'HIDDEN'}</span></div>
                {plan.slug !== 'freemium' && <>
                  <label className="mt-5 block text-[10px] font-bold">Paystack monthly price (₦)<input type="number" min="1" step="0.01" value={draft.price} onChange={(event) => setDrafts((current) => ({ ...current, [plan.id]: { ...draft, price: event.target.value } }))} placeholder="Leave blank to disable" className="mt-2 w-full rounded-xl border border-black/10 px-3 py-3 text-xs outline-none focus:border-[#D71920]" /></label>
                  <label className="mt-4 block text-[10px] font-bold">Stripe monthly price<input type="number" min="1" step="0.01" value={draft.stripePrice} onChange={(event) => setDrafts((current) => ({ ...current, [plan.id]: { ...draft, stripePrice: event.target.value } }))} placeholder="Leave blank to disable" className="mt-2 w-full rounded-xl border border-black/10 px-3 py-3 text-xs outline-none focus:border-[#D71920]" /></label>
                  <label className="mt-3 block text-[10px] font-bold">Stripe currency<select value={draft.stripeCurrency} onChange={(event) => setDrafts((current) => ({ ...current, [plan.id]: { ...draft, stripeCurrency: event.target.value } }))} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-3 py-3 text-xs outline-none focus:border-[#D71920]">{['USD','GBP','EUR','CAD','AUD','GHS','KES','ZAR'].map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>
                </>}
                <label className="mt-4 block text-[10px] font-bold">Maximum active listings<input disabled={plan.slug === 'freemium'} type="number" min="1" step="1" value={plan.slug === 'freemium' ? '5' : draft.limit} onChange={(event) => setDrafts((current) => ({ ...current, [plan.id]: { ...draft, limit: event.target.value } }))} placeholder="Blank = unlimited" className="mt-2 w-full rounded-xl border border-black/10 px-3 py-3 text-xs outline-none focus:border-[#D71920] disabled:bg-[#f5f5f5]" /></label>
                <label className="mt-4 block text-[10px] font-bold">Plan description<textarea rows={3} value={draft.description} onChange={(event) => setDrafts((current) => ({ ...current, [plan.id]: { ...draft, description: event.target.value } }))} className="mt-2 w-full resize-none rounded-xl border border-black/10 px-3 py-3 text-xs outline-none focus:border-[#D71920]" /></label>
                <div className="mt-3 space-y-1 text-[9px] leading-4 text-[#999]"><p>{plan.max_products === null ? 'Current limit: unlimited' : 'Current limit: ' + plan.max_products + ' listings'}</p><p>Paystack: {paystackPrice ? money(Number(paystackPrice.amount_minor) / 100, paystackPrice.currency.trim()) + ' / month' : 'Not configured'}</p><p>Stripe: {stripePriceRow ? money(Number(stripePriceRow.amount_minor) / 100, stripePriceRow.currency.trim()) + ' / month' : 'Not configured'}</p></div>
                <button disabled={busyId === plan.id} onClick={() => void savePlan(plan)} className="mt-4 w-full rounded-full bg-[#181818] px-4 py-3 text-[10px] font-extrabold text-white disabled:opacity-50">{busyId === plan.id ? 'Saving…' : 'Save package & provider prices'}</button>
              </article>;
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-5"><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">UPGRADE QUEUE</p><h2 className="mt-1 text-xl font-black">Seller plan requests</h2><p className="mt-1 text-xs text-[#777]">Verify payment outside Mercova before activating a paid plan. No automatic charge is made by this phase.</p></div>
          {requests.length === 0 ? <p className="rounded-xl bg-[#f7f7f7] p-6 text-center text-xs text-[#888]">No pending plan requests.</p> : <div className="space-y-3">{requests.map((request) => <article key={request.id} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-black/[.06] p-4">
            <div className="min-w-[220px] flex-1"><p className="text-[9px] font-extrabold tracking-wider text-[#D71920]">{request.plan?.name ?? 'Plan request'}</p><h3 className="mt-1 text-sm font-extrabold">{request.profile?.full_name || 'Seller'} · {request.owner_id.slice(0, 8)}</h3><p className="mt-1 text-[10px] text-[#999]">Requested {new Date(request.created_at).toLocaleDateString()} · {request.plan?.max_products === null ? 'Unlimited listings' : request.plan?.max_products + ' listings'} · {request.plan?.monthly_price === null ? 'Price unset' : money(Number(request.plan?.monthly_price ?? 0)) + ' / month'}</p>{request.seller_note && <p className="mt-3 text-xs leading-5 text-[#777]">“{request.seller_note}”</p>}</div>
            <div className="flex gap-2"><button disabled={busyId === request.id} onClick={() => void activateRequest(request)} className="rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-white disabled:opacity-50">{busyId === request.id ? 'Processing…' : 'Activate after payment check'}</button><button disabled={busyId === request.id} onClick={() => void rejectRequest(request)} className="rounded-full border border-black/10 px-4 py-2.5 text-[10px] font-bold disabled:opacity-50">Reject</button></div>
          </article>)}</div>}
        </section>

        <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-5"><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">PAYMENT LEDGER</p><h2 className="mt-1 text-xl font-black">Recent subscription payments</h2><p className="mt-1 text-xs text-[#777]">Payment status is updated by verified provider webhooks, not by the customer's return from checkout.</p></div>
          {payments.length === 0 ? <p className="rounded-xl bg-[#f7f7f7] p-6 text-center text-xs text-[#888]">No subscription payments recorded yet.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-xs"><thead><tr className="border-b border-black/10 text-[9px] uppercase tracking-wider text-[#999]"><th className="py-3 pr-4">Seller / reference</th><th className="py-3 pr-4">Plan</th><th className="py-3 pr-4">Provider</th><th className="py-3 pr-4">Amount</th><th className="py-3 pr-4">Status</th><th className="py-3">Date</th></tr></thead><tbody>{payments.map((payment) => <tr key={payment.id} className="border-b border-black/[.05]"><td className="py-3 pr-4"><p className="font-bold">{payment.owner_id.slice(0, 8)}…</p><p className="mt-1 font-mono text-[9px] text-[#999]">{payment.reference}</p></td><td className="py-3 pr-4">{payment.plan?.name ?? 'Seller plan'}</td><td className="py-3 pr-4 font-bold uppercase">{payment.provider}</td><td className="py-3 pr-4 font-bold">{money(Number(payment.amount_minor) / 100, payment.currency.trim())}</td><td className="py-3 pr-4"><span className={'rounded-full px-2.5 py-1 text-[9px] font-extrabold ' + (payment.status === 'succeeded' ? 'bg-green-50 text-green-700' : payment.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')}>{payment.status.toUpperCase()}</span></td><td className="py-3 text-[#888]">{new Date(payment.created_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
        </section>

        <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-5"><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">HOMEPAGE CURATION</p><h2 className="mt-1 text-xl font-black">Independent seller storefronts</h2><p className="mt-1 text-xs text-[#777]">Seller pages remain separate. Feature a store here to show only its store card on the Mercova homepage.</p></div>
          {stores.length === 0 ? <p className="rounded-xl bg-[#f7f7f7] p-6 text-center text-xs text-[#888]">No seller storefronts have been created yet.</p> : <div className="space-y-3">{stores.map((store) => <article key={store.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[.06] p-4">
            <div><h3 className="text-sm font-extrabold">{store.store_name}</h3><p className="mt-1 text-[10px] text-[#999]">/store/{store.slug} · {store.status.toUpperCase()}</p>{store.is_featured && <span className="mt-2 inline-flex rounded-full bg-green-50 px-2.5 py-1 text-[8px] font-extrabold text-green-700">FEATURED ON HOMEPAGE</span>}</div>
            <div className="flex flex-wrap gap-2">{store.status !== 'published' && <button disabled={busyId === store.id} onClick={() => void changeStoreStatus(store, 'published')} className="rounded-full border border-black/10 px-3 py-2 text-[9px] font-bold">Publish</button>}{store.status === 'published' && <button disabled={busyId === store.id} onClick={() => void changeStoreStatus(store, 'suspended')} className="rounded-full border border-black/10 px-3 py-2 text-[9px] font-bold">Suspend</button>}<button disabled={busyId === store.id || (store.status !== 'published' && !store.is_featured)} onClick={() => void toggleFeatured(store)} className={'rounded-full px-3 py-2 text-[9px] font-extrabold disabled:opacity-40 ' + (store.is_featured ? 'bg-[#181818] text-white' : 'bg-red-50 text-[#D71920]')}>{store.is_featured ? 'Remove feature' : 'Feature on homepage'}</button><a href={'/store/' + store.slug} target="_blank" rel="noreferrer" className="rounded-full border border-black/10 px-3 py-2 text-[9px] font-bold">Preview ↗</a></div>
          </article>)}</div>}
        </section>
        <p className="pb-6 text-[10px] leading-5 text-[#999]">Storefront featuring and subscription activation are recorded in Mercova. Paid plan collection is not yet automated; record activation only after the payment has been verified.</p>
      </main>
    </div>
  );
}
