import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

type Plan = {
  id: string; slug: string; name: string; description: string; monthly_price: number | null;
  currency: string; max_products: number | null; features: string[]; sort_order: number;
};
type Subscription = {
  status: string; current_period_end: string | null;
  plan: { id: string; slug: string; name: string; max_products: number | null; monthly_price: number | null; currency: string } | null;
};
type ChangeRequest = { id: string; status: string; created_at: string; seller_note: string | null; plan: { name: string; slug: string } | null };

type SellerPlanCenterProps = { ownerId: string; listingCount: number };

const money = (amount: number, currency = 'NGN') => new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);

export default function SellerPlanCenter({ ownerId, listingCount }: SellerPlanCenterProps) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [requests, setRequests] = useState<ChangeRequest[]>([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    const [planResult, subResult, requestResult] = await Promise.all([
      supabase.from('subscription_plans').select('id,slug,name,description,monthly_price,currency,max_products,features,sort_order').eq('is_active', true).order('sort_order'),
      supabase.from('seller_subscriptions').select('status,current_period_end,plan:subscription_plans(id,slug,name,max_products,monthly_price,currency)').eq('owner_id', ownerId).maybeSingle(),
      supabase.from('subscription_change_requests').select('id,status,created_at,seller_note,plan:subscription_plans(name,slug)').eq('owner_id', ownerId).order('created_at', { ascending: false }).limit(5),
    ]);
    const failed = [planResult, subResult, requestResult].find((result) => result.error);
    if (failed?.error) setError(failed.error.message);
    else {
      setPlans((planResult.data ?? []) as unknown as Plan[]);
      setSubscription((subResult.data ?? null) as unknown as Subscription | null);
      setRequests((requestResult.data ?? []) as unknown as ChangeRequest[]);
    }
    setLoading(false);
  }

  useEffect(() => { void load(); }, [ownerId]);

  const currentPlan = subscription?.plan ?? null;
  const subscriptionExpired = Boolean(subscription && subscription.status !== 'active') || Boolean(subscription?.current_period_end && new Date(subscription.current_period_end).getTime() <= Date.now());
  const subscriptionIsActive = Boolean(currentPlan && subscription?.status === 'active' && !subscriptionExpired);
  const pending = useMemo(() => requests.find((request) => request.status === 'pending'), [requests]);
  const limit = currentPlan ? currentPlan.max_products : 0;
  const atLimit = limit !== null && listingCount >= limit;

  async function requestUpgrade(plan: Plan) {
    setError('');
    setNotice('');
    if (plan.slug === 'freemium' || (plan.id === currentPlan?.id && subscriptionIsActive)) return;
    if (plan.monthly_price === null) {
      setError('Mercova has not published the monthly price for this plan yet.');
      return;
    }
    setBusyPlan(plan.id);
    const { error: insertError } = await supabase.from('subscription_change_requests').insert({
      owner_id: ownerId,
      requested_plan_id: plan.id,
      status: 'pending',
      seller_note: note.trim() || null,
    });
    if (insertError) setError(insertError.message.includes('subscription_change_requests_one_pending_per_owner') ? 'You already have a plan request awaiting review.' : insertError.message);
    else {
      setNote('');
      setNotice('Your plan request has been sent to Mercova. The current plan remains active until an administrator reviews the request.');
      await load();
    }
    setBusyPlan('');
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading plans and subscription…</div>;

  return (
    <div className="mt-8 space-y-7">
      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{notice}</p>}
      <section className="rounded-2xl bg-[#181818] p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#ff9296]">YOUR CURRENT PLAN</p><h2 className="mt-2 text-3xl font-black tracking-tight">{currentPlan?.name ?? 'Plan not assigned'}</h2><p className="mt-2 text-xs text-white/60">{subscriptionIsActive ? 'Your seller subscription is active.' : subscription ? 'Your seller subscription has expired or needs attention.' : 'No seller subscription has been assigned yet.'}</p></div>
          <span className="rounded-full border border-white/20 px-3 py-2 text-[9px] font-extrabold tracking-wider">{subscriptionIsActive ? 'ACTIVE' : subscriptionExpired ? 'EXPIRED' : (subscription?.status ?? 'UNAVAILABLE').toUpperCase()}</span>
        </div>
        <div className="mt-7 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl bg-white/10 p-4"><p className="text-[10px] font-bold text-white/55">LISTING USAGE</p><p className="mt-2 text-3xl font-black">{listingCount}<span className="ml-1 text-base font-semibold text-white/50">/ {limit === null ? 'Unlimited' : limit}</span></p><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#ff9296]" style={{ width: limit === null ? '100%' : Math.min(100, (listingCount / limit) * 100) + '%' }} /></div></div>
          <div className="rounded-xl bg-white/10 p-4"><p className="text-[10px] font-bold text-white/55">RENEWAL / EXPIRY</p><p className="mt-2 text-lg font-extrabold">{subscription?.current_period_end ? new Date(subscription.current_period_end).toLocaleDateString() : currentPlan?.slug === 'freemium' ? 'No expiry' : 'Not set'}</p><p className="mt-1 text-[10px] text-white/50">Monthly plans run for one billing period at a time.</p></div>
        </div>
        {atLimit && <p className="mt-5 rounded-xl border border-[#ff9296]/30 bg-[#D71920]/20 px-4 py-3 text-xs text-white">You have reached your {limit}-listing allowance. Archive a listing or request a higher plan to add more products.</p>}
      </section>

      <section>
        <div className="mb-5"><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">CHOOSE YOUR GROWTH LEVEL</p><h2 className="mt-2 text-2xl font-black tracking-tight">Mercova seller plans</h2><p className="mt-2 text-xs leading-6 text-[#777]">Every seller starts with Freemium. Upgrade requests are reviewed by Mercova before your plan changes.</p></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => {
            const isCurrent = currentPlan?.id === plan.id && subscriptionIsActive;
            const isRenewal = currentPlan?.id === plan.id && !subscriptionIsActive;
            const isFreemium = plan.slug === 'freemium';
            const features = Array.isArray(plan.features) ? plan.features : [];
            return <article key={plan.id} className={'relative flex flex-col rounded-2xl border bg-white p-5 shadow-sm ' + (isCurrent ? 'border-[#D71920] ring-1 ring-[#D71920]' : 'border-black/[.07]')}>
              {isCurrent && <span className="absolute right-4 top-4 rounded-full bg-red-50 px-2.5 py-1 text-[8px] font-extrabold text-[#D71920]">CURRENT</span>}
              <p className="text-[10px] font-extrabold tracking-[.16em] text-[#D71920]">{plan.name.toUpperCase()}</p>
              <p className="mt-3 text-2xl font-black">{plan.monthly_price === null ? 'Pricing pending' : plan.monthly_price === 0 ? 'Free' : money(Number(plan.monthly_price), plan.currency)}{plan.monthly_price !== null && plan.monthly_price > 0 && <span className="ml-1 text-[10px] font-semibold text-[#999]">/ month</span>}</p>
              <p className="mt-2 min-h-[44px] text-xs leading-5 text-[#777]">{plan.description}</p>
              <p className="mt-4 rounded-xl bg-[#f7f7f7] px-3 py-3 text-xs font-extrabold">{plan.max_products === null ? 'Unlimited product listings' : 'Up to ' + plan.max_products + ' product listings'}</p>
              <ul className="mt-4 flex-1 space-y-2">{features.map((feature) => <li key={feature} className="flex gap-2 text-[10px] leading-5 text-[#666]"><span className="font-black text-[#D71920]">✓</span>{feature}</li>)}</ul>
              <button disabled={isCurrent || isFreemium || plan.monthly_price === null || Boolean(pending) || Boolean(busyPlan)} onClick={() => { void requestUpgrade(plan); }} type="button" className={'mt-5 w-full rounded-full px-4 py-3 text-[10px] font-extrabold disabled:cursor-not-allowed disabled:opacity-45 ' + (isCurrent ? 'bg-[#f2f2f2] text-[#777]' : 'bg-[#D71920] text-white hover:bg-[#b9141b]')}>{isCurrent ? 'Your current plan' : isFreemium ? 'Included by default' : plan.monthly_price === null ? 'Price not published yet' : pending ? 'Request under review' : busyPlan === plan.id ? 'Sending…' : isRenewal ? 'Request renewal' : 'Request upgrade'}</button>
            </article>;
          })}
        </div>
      </section>

      <section className="rounded-2xl border border-black/[.06] bg-white p-5 sm:p-7">
        <h3 className="text-lg font-black">Request a plan change</h3>
        <p className="mt-2 text-xs leading-5 text-[#777]">Tell the Mercova team what you need. Only one request can be pending at a time.</p>
        <form onSubmit={(event) => event.preventDefault()} className="mt-4">
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={500} placeholder="Optional note for the Mercova team…" className="w-full rounded-xl border border-black/10 px-4 py-3 text-xs outline-none focus:border-[#D71920]" />
          {pending && <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">Your {pending.plan?.name ?? 'plan'} request is awaiting Mercova review.</p>}
          {requests.length > 0 && <div className="mt-4 space-y-2">{requests.slice(0, 3).map((request) => <div key={request.id} className="flex items-center justify-between gap-3 rounded-xl bg-[#f8f8f8] px-4 py-3"><div><p className="text-xs font-bold">{request.plan?.name ?? 'Plan request'}</p><p className="mt-1 text-[9px] text-[#999]">{new Date(request.created_at).toLocaleDateString()}</p></div><span className={'rounded-full px-3 py-1.5 text-[9px] font-extrabold ' + (request.status === 'approved' ? 'bg-green-50 text-green-700' : request.status === 'pending' ? 'bg-amber-50 text-amber-800' : 'bg-[#eee] text-[#666]')}>{request.status.toUpperCase()}</span></div>)}</div>}
        </form>
        <p className="mt-4 text-[10px] leading-5 text-[#999]">Online recurring billing is not connected in this phase. Paid-plan activation is handled by Mercova after payment is verified; the website will not charge you automatically.</p>
      </section>
    </div>
  );
}
