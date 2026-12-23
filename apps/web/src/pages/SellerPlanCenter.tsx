import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

type Plan = {
  id: string; slug: string; name: string; description: string; monthly_price: number | null;
  currency: string; max_products: number | null; features: string[]; sort_order: number;
};
type Subscription = {
  status: string; current_period_end: string | null; payment_provider: string | null; cancel_at_period_end?: boolean;
  plan: { id: string; slug: string; name: string; max_products: number | null; monthly_price: number | null; currency: string } | null;
};
type ProviderPrice = { id: string; plan_id: string; provider: 'paystack' | 'stripe'; currency: string; amount_minor: number; interval: string; is_active: boolean };
type Payment = { id: string; provider: string; currency: string; amount_minor: number; status: string; reference: string; created_at: string; paid_at: string | null };

type Props = { ownerId: string; listingCount: number };
const money = (amount: number, currency = 'NGN') => new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);

export default function SellerPlanCenter({ ownerId, listingCount }: Props) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [providerPrices, setProviderPrices] = useState<ProviderPrice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    const [planResult, subResult, priceResult, paymentResult] = await Promise.all([
      supabase.from('subscription_plans').select('id,slug,name,description,monthly_price,currency,max_products,features,sort_order').eq('is_active', true).order('sort_order'),
      supabase.from('seller_subscriptions').select('status,current_period_end,payment_provider,cancel_at_period_end,plan:subscription_plans(id,slug,name,max_products,monthly_price,currency)').eq('owner_id', ownerId).maybeSingle(),
      supabase.from('subscription_provider_prices').select('id,plan_id,provider,currency,amount_minor,interval,is_active').eq('is_active', true).eq('interval', 'monthly'),
      supabase.from('billing_payments').select('id,provider,currency,amount_minor,status,reference,created_at,paid_at').eq('owner_id', ownerId).order('created_at', { ascending: false }).limit(10),
    ]);
    const failed = [planResult, subResult, priceResult, paymentResult].find((result) => result.error);
    if (failed?.error) setError(failed.error.message);
    else {
      setPlans((planResult.data ?? []) as unknown as Plan[]);
      setSubscription((subResult.data ?? null) as unknown as Subscription | null);
      setProviderPrices((priceResult.data ?? []) as ProviderPrice[]);
      setPayments((paymentResult.data ?? []) as Payment[]);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'success' || params.get('billing') === 'return') {
      setNotice('We are confirming your payment with the provider. Your plan changes only after Mercova receives and verifies the payment webhook. Refresh this page in a moment to see the updated status.');
    } else if (params.get('billing') === 'cancelled') {
      setNotice('Checkout was cancelled. Your current seller plan has not changed.');
    }
  }, [ownerId]);

  const currentPlan = subscription?.plan ?? null;
  const isExpired = Boolean(subscription && subscription.status !== 'active') ||
    Boolean(subscription?.current_period_end && new Date(subscription.current_period_end).getTime() <= Date.now());
  const isActive = Boolean(currentPlan && subscription?.status === 'active' && !isExpired);
  const currentLimit = currentPlan?.max_products ?? 0;
  const atLimit = currentLimit !== null && listingCount >= currentLimit;
  const paidActive = isActive && currentPlan?.slug !== 'freemium';
  const activePrice = useMemo(() => providerPrices.filter((price) => price.is_active), [providerPrices]);

  async function checkout(plan: Plan, provider: 'paystack' | 'stripe') {
    setError('');
    setNotice('');
    setBusy(plan.id + ':' + provider);
    const { data, error: invokeError } = await supabase.functions.invoke('mercova-billing', {
      body: { planId: plan.id, provider },
      headers: { 'x-mercova-action': 'checkout' },
    });
    if (invokeError || !data?.url) {
      setError(data?.error ?? invokeError?.message ?? 'Could not start secure checkout. Please try again.');
      setBusy('');
      return;
    }
    window.location.assign(data.url);
  }

  async function cancelSubscription() {
    if (!window.confirm('Cancel your paid Mercova subscription? Stripe cancellations take effect at the end of the current billing period. Paystack cancellation stops future recurring charges.')) return;
    setError('');
    setNotice('');
    setBusy('cancel');
    const { data, error: invokeError } = await supabase.functions.invoke('mercova-billing', {
      body: {},
      headers: { 'x-mercova-action': 'cancel' },
    });
    if (invokeError || !data?.cancelled) setError(data?.error ?? invokeError?.message ?? 'Could not cancel the subscription.');
    else {
      setNotice(data.atPeriodEnd ? 'Your Stripe subscription is set to cancel at the end of the current paid period.' : 'Your Paystack subscription has been cancelled.');
      await load();
    }
    setBusy('');
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading plans and billing history…</div>;

  return (
    <div className="mt-8 space-y-7">
      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{notice}</p>}
      <section className="rounded-2xl bg-[#181818] p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#ff9296]">YOUR CURRENT PLAN</p><h2 className="mt-2 text-3xl font-black tracking-tight">{currentPlan?.name ?? 'Plan not assigned'}</h2><p className="mt-2 text-xs text-white/60">{isActive ? 'Your seller subscription is active.' : subscription ? 'Your seller subscription has expired or needs attention.' : 'No seller subscription has been assigned yet.'}</p></div>
          <span className="rounded-full border border-white/20 px-3 py-2 text-[9px] font-extrabold tracking-wider">{isActive ? 'ACTIVE' : isExpired ? 'EXPIRED / PAST DUE' : (subscription?.status ?? 'UNAVAILABLE').toUpperCase()}</span>
        </div>
        <div className="mt-7 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl bg-white/10 p-4"><p className="text-[10px] font-bold text-white/55">LISTING USAGE</p><p className="mt-2 text-3xl font-black">{listingCount}<span className="ml-1 text-base font-semibold text-white/50">/ {currentLimit === null ? 'Unlimited' : currentLimit}</span></p><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#ff9296]" style={{ width: currentLimit === null ? '100%' : Math.min(100, (listingCount / Math.max(currentLimit, 1)) * 100) + '%' }} /></div></div>
          <div className="rounded-xl bg-white/10 p-4"><p className="text-[10px] font-bold text-white/55">BILLING PERIOD</p><p className="mt-2 text-lg font-extrabold">{subscription?.current_period_end ? new Date(subscription.current_period_end).toLocaleDateString() : currentPlan?.slug === 'freemium' ? 'No expiry' : 'Not set'}</p><p className="mt-1 text-[10px] text-white/50">{subscription?.payment_provider ? 'Provider: ' + subscription.payment_provider.toUpperCase() : 'No paid provider subscription'}</p></div>
        </div>
        {atLimit && <p className="mt-5 rounded-xl border border-[#ff9296]/30 bg-[#D71920]/20 px-4 py-3 text-xs text-white">You have reached your {currentLimit}-listing allowance. Archive a listing or upgrade to add more products.</p>}
        {paidActive && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/15 px-4 py-3"><p className="text-xs text-white/70">{subscription?.cancel_at_period_end ? 'Your subscription is scheduled to cancel at the end of this billing period.' : 'Manage your recurring subscription.'}</p>{!subscription?.cancel_at_period_end && <button disabled={busy === 'cancel'} onClick={() => void cancelSubscription()} className="rounded-full border border-white/25 px-4 py-2.5 text-[10px] font-bold text-white disabled:opacity-50">{busy === 'cancel' ? 'Processing…' : 'Cancel subscription'}</button>}</div>}
      </section>

      <section>
        <div className="mb-5"><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">CHOOSE YOUR GROWTH LEVEL</p><h2 className="mt-2 text-2xl font-black tracking-tight">Mercova seller plans</h2><p className="mt-2 text-xs leading-6 text-[#777]">Every approved seller starts with Freemium. Choose Paystack for Nigerian naira payments or Stripe where your merchant account supports it.</p></div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => {
            const isCurrent = currentPlan?.id === plan.id && isActive;
            const isFree = plan.slug === 'freemium';
            const options = activePrice.filter((price) => price.plan_id === plan.id);
            const paystack = options.find((price) => price.provider === 'paystack');
            const stripe = options.find((price) => price.provider === 'stripe');
            return <article key={plan.id} className={'relative flex flex-col rounded-2xl border bg-white p-5 shadow-sm ' + (isCurrent ? 'border-[#D71920] ring-1 ring-[#D71920]' : 'border-black/[.07]')}>
              {isCurrent && <span className="absolute right-4 top-4 rounded-full bg-red-50 px-2.5 py-1 text-[8px] font-extrabold text-[#D71920]">CURRENT</span>}
              <p className="text-[10px] font-extrabold tracking-[.16em] text-[#D71920]">{plan.name.toUpperCase()}</p>
              <p className="mt-3 text-2xl font-black">{isFree ? 'Free' : paystack ? money(Number(paystack.amount_minor) / 100, paystack.currency.trim()) : stripe ? money(Number(stripe.amount_minor) / 100, stripe.currency.trim()) : 'Pricing pending'}{!isFree && (paystack || stripe) && <span className="ml-1 text-[10px] font-semibold text-[#999]">/ month</span>}</p>
              <p className="mt-2 min-h-[44px] text-xs leading-5 text-[#777]">{plan.description}</p>
              <p className="mt-4 rounded-xl bg-[#f7f7f7] px-3 py-3 text-xs font-extrabold">{plan.max_products === null ? 'Unlimited product listings' : 'Up to ' + plan.max_products + ' product listings'}</p>
              <ul className="mt-4 flex-1 space-y-2">{(Array.isArray(plan.features) ? plan.features : []).map((feature) => <li key={feature} className="flex gap-2 text-[10px] leading-5 text-[#666]"><span className="font-black text-[#D71920]">✓</span>{feature}</li>)}</ul>
              {isFree ? <p className="mt-5 rounded-full bg-[#f2f2f2] px-4 py-3 text-center text-[10px] font-extrabold text-[#777]">{isCurrent ? 'Your current plan' : 'Included by default'}</p> : <div className="mt-5 space-y-2">
                {paystack && <button disabled={isCurrent || Boolean(busy)} onClick={() => void checkout(plan, 'paystack')} className="w-full rounded-full bg-[#D71920] px-4 py-3 text-[10px] font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-45">{busy === plan.id + ':paystack' ? 'Connecting…' : 'Pay with Paystack · ' + money(Number(paystack.amount_minor) / 100, paystack.currency.trim())}</button>}
                {stripe && <button disabled={isCurrent || Boolean(busy)} onClick={() => void checkout(plan, 'stripe')} className="w-full rounded-full border border-black/15 bg-white px-4 py-3 text-[10px] font-extrabold text-[#222] disabled:cursor-not-allowed disabled:opacity-45">{busy === plan.id + ':stripe' ? 'Connecting…' : 'Pay with Stripe · ' + money(Number(stripe.amount_minor) / 100, stripe.currency.trim())}</button>}
                {!paystack && !stripe && <p className="rounded-full bg-[#f2f2f2] px-4 py-3 text-center text-[10px] font-bold text-[#999]">Checkout not yet available</p>}
                {isCurrent && <p className="text-center text-[9px] font-bold text-[#D71920]">Your current plan</p>}
              </div>}
            </article>;
          })}
        </div>
      </section>

      <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
        <div className="mb-5"><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">PAYMENT HISTORY</p><h3 className="mt-1 text-lg font-black">Your subscription payments</h3></div>
        {payments.length === 0 ? <p className="rounded-xl bg-[#f7f7f7] p-6 text-center text-xs text-[#888]">No payments yet. Your payment receipts and status will appear here after checkout.</p> : <div className="space-y-2">{payments.map((payment) => <div key={payment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[.05] px-4 py-3"><div><p className="text-xs font-bold">{money(Number(payment.amount_minor) / 100, payment.currency.trim())} · {payment.provider.toUpperCase()}</p><p className="mt-1 font-mono text-[9px] text-[#999]">{payment.reference} · {new Date(payment.created_at).toLocaleDateString()}</p></div><span className={'rounded-full px-3 py-1.5 text-[9px] font-extrabold ' + (payment.status === 'succeeded' ? 'bg-green-50 text-green-700' : payment.status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')}>{payment.status.toUpperCase()}</span></div>)}</div>}
        <p className="mt-4 text-[10px] leading-5 text-[#999]">Your plan activates only after the payment provider's signed webhook is verified by Mercova. A browser redirect alone never grants paid listing capacity.</p>
      </section>
    </div>
  );
}
