import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type OrderItem = { id: string; product_name_snapshot: string; product_sku_snapshot: string | null; quantity: number; unit_price: number; line_total: number; variant_snapshot?: { label?: string; options?: Record<string, string> } | null; products?: { vendor_product_sources?: { provider: string }[] | null } | null };
type CJFulfillment = { id: string; provider: string; status: string; from_country_code: string; cj_order_number: string | null; cj_order_status: string | null; logistic_name: string | null; shipping_cost_usd: number | null; shipping_eta: string | null; last_error: string | null; attempt_count: number; submitted_at: string | null };
type OrderEvent = { id: string; event_type: string; note: string | null; created_at: string };
type SellerOrder = {
  id: string;
  order_number: string;
  buyer_id: string;
  seller_store_name_snapshot: string;
  currency: string;
  status: string;
  payment_status: string;
  subtotal: number;
  total_amount: number;
  shipping_address: Record<string, string>;
  buyer_note: string | null;
  payment_method: string | null;
  payment_reference: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  cancellation_reason: string | null;
  created_at: string;
  order_items: OrderItem[];
  order_events: OrderEvent[];
  order_payment_evidence: { id: string; storage_path: string; created_at: string }[];
  supplier_order_fulfillments?: CJFulfillment[];
};

const statusLabels: Record<string, string> = {
  pending_payment: 'Awaiting payment',
  payment_reported: 'Payment reported',
  paid: 'Paid — ready to prepare',
  processing: 'Being prepared',
  shipped: 'Shipped',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
  disputed: 'Under dispute',
};
const methods: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  cash_on_delivery: 'Cash on delivery',
  cash_pickup: 'Cash on pickup',
  other: 'Other arrangement',
};
const money = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency.trim(), maximumFractionDigits: 2 }).format(Number(amount)); }
  catch { return Number(amount).toLocaleString('en-NG') + ' ' + currency; }
};

export default function SellerOrders() {
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [orderOwnerId, setOrderOwnerId] = useState('');
  const [email, setEmail] = useState('');
  const [orders, setOrders] = useState<SellerOrder[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [shipping, setShipping] = useState<Record<string, { carrier: string; tracking: string; url: string; note: string }>>({});
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});
  const [refundReferences, setRefundReferences] = useState<Record<string, string>>({});
  const [paymentDecisionNotes, setPaymentDecisionNotes] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const loadOrders = useCallback(async () => {
    setError('');
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      setAuthorized(false);
      setOrders([]);
      setLoading(false);
      return;
    }
    setEmail(auth.user.email ?? '');
    setOrderOwnerId(auth.user.id);
    const { data: roles, error: roleError } = await supabase.from('user_roles')
      .select('role').eq('user_id', auth.user.id).eq('status', 'active').in('role', ['vendor','supplier']);
    if (roleError) {
      setError(roleError.message);
      setAuthorized(false);
      setLoading(false);
      return;
    }
    if (!roles?.length) {
      setAuthorized(false);
      setOrders([]);
      setLoading(false);
      return;
    }
    setAuthorized(true);
    const { data, error: loadError, count } = await supabase.from('orders')
      .select('*,order_items(*,products(vendor_product_sources(provider))),order_events(id,event_type,note,created_at),order_payment_evidence(id,storage_path,created_at),supplier_order_fulfillments(id,provider,status,from_country_code,cj_order_number,cj_order_status,logistic_name,shipping_cost_usd,shipping_eta,last_error,attempt_count,submitted_at)', { count: 'exact' })
      .eq('seller_id', auth.user.id)
      .order('created_at', { ascending: false })
      .range(0, 19);
    if (loadError) setError(loadError.message);
    else { setOrders((data ?? []) as unknown as SellerOrder[]); setTotalOrders(count ?? data?.length ?? 0); }
    setLoading(false);
  }, []);

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  async function loadMoreOrders() {
    if (loadingMoreOrders || orders.length >= totalOrders) return;
    setLoadingMoreOrders(true);
    const from = orders.length;
    const { data, error: queryError } = await supabase.from('orders')
      .select('*,order_items(*,products(vendor_product_sources(provider))),order_events(id,event_type,note,created_at),supplier_order_fulfillments(id,provider,status,from_country_code,cj_order_number,cj_order_status,logistic_name,shipping_cost_usd,shipping_eta,last_error,attempt_count,submitted_at)')
      .eq('seller_id', orderOwnerId)
      .order('created_at', { ascending: false }).range(from, from + 19);
    if (queryError) setError(queryError.message);
    else setOrders((current) => [...current, ...((data ?? []) as unknown as SellerOrder[])]);
    setLoadingMoreOrders(false);
  }

  async function run(orderId: string, action: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusyId(orderId);
    setError('');
    setNotice('');
    const result = await action();
    if (result.error) setError(result.error.message);
    else {
      setNotice('Order updated successfully.');
      await loadOrders();
    }
    setBusyId('');
  }

  async function openPaymentEvidence(path: string) {
    const { data, error: signedError } = await supabase.storage.from('payment-evidence').createSignedUrl(path, 300);
    if (signedError || !data?.signedUrl) { setError(signedError?.message || 'The receipt could not be opened.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  function hasCJProducts(order: SellerOrder) {
    return (order.order_items ?? []).some((item) =>
      item.products?.vendor_product_sources?.some((source) => source.provider === 'cjdropshipping')
    );
  }

  async function submitCJOrder(order: SellerOrder) {
    const { data, error: invokeError } = await supabase.functions.invoke('mercova-cj-supplier', {
      body: { action: 'sync_paid_order', orderId: order.id },
    });
    if (invokeError) throw new Error(invokeError.message || 'CJ fulfillment service is unavailable.');
    if (data?.error) throw new Error(String(data.error));
    const submitted = Array.isArray(data?.orders) ? data.orders.filter((item: { status?: string }) => item.status === 'submitted') : [];
    const references = submitted.map((item: { cjOrderNumber?: string }) => item.cjOrderNumber).filter(Boolean);
    return references.length
      ? 'CJ order created: ' + references.join(', ') + '. Open your CJ account to review the shipping cost, add the order to cart, confirm and pay. Mercova has not charged your CJ balance.'
      : 'CJ order submission is already in progress. Refresh this order in a moment.';
  }

  async function respondPayment(order: SellerOrder, confirm: boolean) {
    const suppliedNote = paymentDecisionNotes[order.id]?.trim() || '';
    if (!confirm && suppliedNote.length < 8) { setError('Enter a clear reason of at least 8 characters before rejecting this payment.'); return; }
    const note = suppliedNote || 'Seller confirmed receipt of the buyer payment.';
    setBusyId(order.id);
    setError('');
    setNotice('');
    const { error: paymentError } = await supabase.rpc('respond_marketplace_payment', {
      p_order_id: order.id, p_confirm: confirm, p_note: note,
    });
    if (paymentError) {
      setError(paymentError.message);
    } else if (confirm && hasCJProducts(order)) {
      try {
        setNotice(await submitCJOrder(order));
      } catch (caught) {
        setError('Payment was confirmed, but CJ did not accept the fulfillment submission: ' + (caught instanceof Error ? caught.message : 'Unknown CJ error') + ' You can retry from the CJ fulfillment panel below.');
      }
    } else {
      setNotice(confirm ? 'Payment confirmed. The order is ready for preparation.' : 'The payment report was rejected. The buyer can review the reason and report payment again.');
    }
    await loadOrders();
    setBusyId('');
  }

  async function syncCJOrder(order: SellerOrder) {
    if (order.payment_status !== 'confirmed' || !['paid', 'processing'].includes(order.status)) {
      setError('Only confirmed, unshipped orders can be sent to CJ.');
      return;
    }
    setBusyId(order.id);
    setError('');
    setNotice('');
    try {
      setNotice(await submitCJOrder(order));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'CJ fulfillment submission failed. Please retry.');
    }
    await loadOrders();
    setBusyId('');
  }

  async function startProcessing(order: SellerOrder) {
    await run(order.id, async () => await supabase.rpc('advance_marketplace_order', {
      p_order_id: order.id, p_action: 'start_processing', p_note: 'Seller started preparing the order.',
    }));
  }

  async function shipOrder(event: FormEvent<HTMLFormElement>, order: SellerOrder) {
    event.preventDefault();
    const form = shipping[order.id] ?? { carrier: '', tracking: '', url: '', note: '' };
    await run(order.id, async () => await supabase.rpc('advance_marketplace_order', {
      p_order_id: order.id,
      p_action: 'mark_shipped',
      p_tracking_carrier: form.carrier.trim(),
      p_tracking_number: form.tracking.trim(),
      p_tracking_url: form.url.trim() || null,
      p_note: form.note.trim() || null,
    }));
  }

  async function markDelivered(order: SellerOrder) {
    await run(order.id, async () => await supabase.rpc('advance_marketplace_order', {
      p_order_id: order.id, p_action: 'mark_delivered', p_note: 'Seller marked the order as delivered.',
    }));
  }

  async function cancelOrder(event: FormEvent<HTMLFormElement>, order: SellerOrder) {
    event.preventDefault();
    await run(order.id, async () => await supabase.rpc('cancel_marketplace_order', {
      p_order_id: order.id,
      p_reason: cancelReasons[order.id]?.trim() || 'Seller cancelled before dispatch.',
    }));
  }

  async function confirmRefund(event: FormEvent<HTMLFormElement>, order: SellerOrder) {
    event.preventDefault();
    await run(order.id, async () => await supabase.rpc('confirm_marketplace_refund', {
      p_order_id: order.id,
      p_refund_reference: refundReferences[order.id]?.trim() || '',
      p_note: 'Seller confirmed the direct refund to the customer.',
    }));
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading seller orders…</div>;

  if (!authorized) return (
    <div className="min-h-screen bg-[#f7f7f8] px-4 py-12">
      <div className="mx-auto max-w-xl rounded-[2rem] bg-white p-8 text-center shadow-sm sm:p-12">
        <a href="/" className="text-2xl font-black">mercova<span className="text-[#D71920]">.</span></a>
        <h1 className="mt-8 text-3xl font-black">Seller order workspace</h1>
        <p className="mt-3 text-sm leading-6 text-[#777]">Sign in with an approved vendor or supplier account to manage orders.</p>
        <a href="/seller" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white">Open seller workspace</a>
      </div>
    </div>
  );

  const newOrders = orders.filter((order) => order.status === 'payment_reported').length;
  const preparing = orders.filter((order) => ['paid','processing'].includes(order.status)).length;
  const completed = orders.filter((order) => order.status === 'completed').length;

  return (
    <div className="min-h-screen bg-[#f7f7f8] text-[#191919]">
      <header className="border-b border-black/[.06] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-7">
          <a href="/" className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a>
          <div className="flex items-center gap-2"><a href="/seller" className="rounded-full border border-black/10 px-4 py-2.5 text-xs font-bold">Seller workspace</a><button onClick={() => void loadOrders()} className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Refresh</button></div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-7 sm:py-12">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">SELLER OPERATIONS</p><h1 className="mt-2 text-4xl font-black tracking-[-.07em] sm:text-5xl">Order management<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">{email} · Handle payment reports, dispatch and delivery.</p></div><a href="/seller" className="rounded-full border border-black/10 bg-white px-5 py-3 text-xs font-bold">Back to dashboard</a></div>
        <div className="mt-7 grid gap-3 sm:grid-cols-3"><article className="rounded-2xl bg-white p-5"><p className="text-xs text-[#888]">Payment reports</p><p className="mt-2 text-3xl font-black">{newOrders}</p><p className="mt-1 text-[10px] text-[#999]">Need your verification</p></article><article className="rounded-2xl bg-white p-5"><p className="text-xs text-[#888]">In progress</p><p className="mt-2 text-3xl font-black">{preparing}</p><p className="mt-1 text-[10px] text-[#999]">Paid or being prepared</p></article><article className="rounded-2xl bg-white p-5"><p className="text-xs text-[#888]">Completed</p><p className="mt-2 text-3xl font-black">{completed}</p><p className="mt-1 text-[10px] text-[#999]">Customer confirmed receipt</p></article></div>
        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{notice}</p>}
        {!orders.length ? <div className="mt-7 rounded-[2rem] bg-white p-12 text-center"><h2 className="text-xl font-black">No orders yet.</h2><p className="mt-2 text-sm text-[#888]">New customer orders will appear here after checkout.</p><a href="/seller" className="mt-5 inline-flex rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white">Set up payment instructions</a></div> :
          <div className="mt-7 space-y-4">{orders.map((order) => {
            const busy = busyId === order.id;
            const shippingForm = shipping[order.id] ?? { carrier: '', tracking: '', url: '', note: '' };
            const canCancel = ['paid','processing'].includes(order.status) && order.payment_status === 'confirmed';
            return <article key={order.id} className="overflow-hidden rounded-[1.5rem] border border-black/[.05] bg-white shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[.05] p-5 sm:p-6">
                <div><p className="text-[9px] font-extrabold tracking-[.18em] text-[#D71920]">{order.seller_store_name_snapshot}</p><h2 className="mt-1 text-xl font-black">{order.order_number}</h2><p className="mt-1 text-[10px] text-[#999]">Placed {new Date(order.created_at).toLocaleString()}</p></div>
                <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-[#f2f2f2] px-3 py-2 text-[10px] font-bold">{statusLabels[order.status] ?? order.status}</span><strong className="text-lg font-black">{money(Number(order.total_amount), order.currency)}</strong></div>
              </div>
              <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_300px]">
                <div className="min-w-0">
                  <div className="space-y-2">{order.order_items.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl bg-[#fafafa] p-3"><div className="min-w-0"><p className="truncate text-xs font-extrabold">{item.product_name_snapshot}</p><p className="mt-1 text-[10px] text-[#888]">Qty {item.quantity}{item.product_sku_snapshot ? ' · SKU ' + item.product_sku_snapshot : ''}</p>{item.variant_snapshot?.label && <p className="mt-1 text-[10px] font-bold text-[#D71920]">Option: {item.variant_snapshot.label}</p>}</div><p className="shrink-0 text-xs font-bold">{money(Number(item.line_total), order.currency)}</p></div>)}</div>
                  {(hasCJProducts(order) || (order.supplier_order_fulfillments?.length ?? 0) > 0) && <section className="mt-4 rounded-xl border border-[#d71920]/20 bg-[#fffafa] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><p className="text-[10px] font-extrabold tracking-[.15em] text-[#D71920]">CJ DROPSHIPPING FULFILLMENT</p><p className="mt-1 text-xs leading-5 text-[#666]">Payment-confirmed CJ products are sent to the connected product-owner CJ account. The CJ order is created unpaid for the owner to review and process.</p></div>
                      {order.payment_status === 'confirmed' && ['paid','processing'].includes(order.status) && <button disabled={busy} type="button" onClick={() => void syncCJOrder(order)} className="rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-white disabled:opacity-50">{busy ? 'Sending…' : (order.supplier_order_fulfillments?.some((item) => item.status === 'failed') ? 'Retry CJ submission' : 'Send order to CJ')}</button>}
                    </div>
                    {(order.supplier_order_fulfillments ?? []).map((fulfillment) => <div key={fulfillment.id} className="mt-3 rounded-lg border border-black/[.06] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-extrabold">{fulfillment.cj_order_number || 'CJ order · ' + fulfillment.from_country_code}</p><span className="rounded-full bg-[#f4f4f4] px-2.5 py-1 text-[9px] font-bold">{fulfillment.status === 'submitted' ? 'Created in CJ' : fulfillment.status === 'failed' ? 'Submission failed' : 'Submission in progress'}</span></div>
                      {fulfillment.status === 'submitted' && <p className="mt-2 text-[10px] leading-5 text-[#666]">CJ status: {fulfillment.cj_order_status || 'CREATED'} · Shipping: {fulfillment.logistic_name || 'Selected by CJ'}{fulfillment.shipping_cost_usd != null ? ' · Freight USD ' + Number(fulfillment.shipping_cost_usd).toFixed(2) : ''}{fulfillment.shipping_eta ? ' · ETA ' + fulfillment.shipping_eta : ''}</p>}
                      {fulfillment.status === 'failed' && fulfillment.last_error && <p className="mt-2 text-[10px] leading-5 text-red-700">{fulfillment.last_error}</p>}
                    </div>)}
                    {['shipped','delivered','completed'].includes(order.status) && !(order.supplier_order_fulfillments?.length) && <p className="mt-3 text-[10px] leading-5 text-amber-800">This Mercova order is already marked as shipped. It was not automatically submitted to CJ to avoid creating a duplicate shipment. Check the CJ account before taking further action.</p>}
                    <p className="mt-3 text-[10px] leading-5 text-[#888]">Important: CJ orders created by Mercova are not paid automatically. The owner must review the freight charge, add the order to cart, confirm and pay in CJ before CJ begins fulfillment.</p>
                  </section>}
                  {order.status === 'payment_reported' && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-[10px] font-extrabold tracking-[.15em] text-amber-900">VERIFY BUYER PAYMENT</p><p className="mt-2 text-xs text-amber-900">Method: {methods[order.payment_method ?? ''] ?? order.payment_method}</p><p className="mt-1 break-all text-xs text-amber-900">Reference: {order.payment_reference || 'Not supplied'}</p><div className="mt-3 flex flex-wrap gap-2">{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="rounded-full border border-amber-300 bg-white px-3 py-2 text-[10px] font-bold text-amber-900">View buyer receipt ↗</button>)}</div><label className="mt-3 block text-[10px] font-bold text-amber-900">Verification note / rejection reason<textarea rows={2} maxLength={1000} value={paymentDecisionNotes[order.id] ?? ''} onChange={(event) => setPaymentDecisionNotes((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-xs font-normal" placeholder="Explain if you cannot verify the transfer." /></label><div className="mt-4 flex flex-wrap gap-2"><button disabled={busy} type="button" onClick={() => void respondPayment(order,true)} className="rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Confirm payment received</button><button disabled={busy} type="button" onClick={() => void respondPayment(order,false)} className="rounded-full border border-amber-300 bg-white px-5 py-3 text-xs font-bold text-amber-900 disabled:opacity-50">Cannot verify payment</button></div><p className="mt-3 text-[10px] leading-5 text-amber-800">Only confirm after checking your actual bank account or payment channel. Mercova does not verify a transfer automatically.</p></div>}
                  {order.status === 'paid' && <button disabled={busy} type="button" onClick={() => void startProcessing(order)} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Start preparing order</button>}
                  {order.status === 'processing' && <form onSubmit={(event) => void shipOrder(event,order)} className="mt-4 rounded-xl border border-black/[.06] p-4"><p className="text-xs font-extrabold">Dispatch and tracking</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-[10px] font-bold">Delivery company<input required minLength={2} maxLength={100} value={shippingForm.carrier} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, carrier: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="e.g. GIG Logistics" /></label><label className="text-[10px] font-bold">Tracking number<input required minLength={3} maxLength={120} value={shippingForm.tracking} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, tracking: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" /></label><label className="text-[10px] font-bold sm:col-span-2">Tracking URL (optional)<input type="url" value={shippingForm.url} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, url: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="https://..." /></label><label className="text-[10px] font-bold sm:col-span-2">Note to buyer (optional)<input value={shippingForm.note} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, note: event.target.value } }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" /></label></div><button disabled={busy} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Mark order as shipped'}</button></form>}
                  {order.status === 'shipped' && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-blue-50 p-4"><div className="min-w-0 flex-1"><p className="text-xs font-extrabold text-blue-900">Shipment is in transit</p><p className="mt-1 text-[10px] text-blue-800">{order.tracking_carrier} · {order.tracking_number}</p></div><button disabled={busy} type="button" onClick={() => void markDelivered(order)} className="rounded-full bg-[#D71920] px-4 py-3 text-[10px] font-bold text-white disabled:opacity-50">Mark delivered</button></div>}
                  {order.status === 'delivered' && <p className="mt-4 rounded-xl bg-green-50 p-4 text-xs leading-5 text-green-900">Marked delivered. The buyer must confirm receipt to complete the order and unlock verified reviews.</p>}
                  {order.status === 'completed' && <p className="mt-4 rounded-xl bg-green-50 p-4 text-xs font-bold text-green-800">Completed — the buyer confirmed receipt.</p>}
                  {order.status === 'disputed' && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-xs leading-5 text-amber-900"><p>This order has been escalated to Mercova support. Do not continue fulfilment until the dispute is resolved.</p>{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="mt-2 mr-2 rounded-full border border-amber-300 bg-white px-3 py-2 text-[10px] font-bold">Review buyer receipt ↗</button>)}</div>}
                  {order.status === 'cancelled' && <p className="mt-4 rounded-xl bg-[#f5f5f5] p-4 text-xs text-[#666]">Cancelled: {order.cancellation_reason || 'No reason supplied.'} · Payment state: {order.payment_status}</p>}
                  {canCancel && <form onSubmit={(event) => void cancelOrder(event,order)} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-[200px] flex-1 text-[10px] font-bold text-[#777]">Cancellation reason<input value={cancelReasons[order.id] ?? ''} onChange={(event) => setCancelReasons((current) => ({ ...current, [order.id]: event.target.value }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="Reason for cancelling" /></label><button disabled={busy} className="rounded-full border border-red-200 px-4 py-2.5 text-[10px] font-bold text-[#D71920] disabled:opacity-50">Cancel and arrange refund</button></form>}
                  {order.payment_status === 'refund_pending' && <form onSubmit={(event) => void confirmRefund(event,order)} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-extrabold text-amber-900">Confirm direct refund</p><p className="mt-1 text-[10px] leading-5 text-amber-800">Send the refund to the buyer outside Mercova, then record the bank or payment reference here.</p><label className="mt-3 block text-[10px] font-bold">Refund reference<input required minLength={3} maxLength={120} value={refundReferences[order.id] ?? ''} onChange={(event) => setRefundReferences((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-xs" /></label><button disabled={busy} className="mt-3 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Confirm refund sent</button></form>}
                  <button type="button" onClick={() => setExpanded((current) => ({ ...current, [order.id]: !current[order.id] }))} className="mt-4 text-[10px] font-extrabold text-[#D71920]">{expanded[order.id] ? 'Hide details ↑' : 'View customer and activity details ↓'}</button>
                  {expanded[order.id] && <div className="mt-3 grid gap-4 rounded-xl bg-[#fafafa] p-4 sm:grid-cols-2">
                    <div><p className="text-xs font-extrabold">Delivery address</p><p className="mt-2 text-xs leading-6 text-[#666]">{order.shipping_address.full_name}<br />{order.shipping_address.phone}<br />{order.shipping_address.address_line1}<br />{order.shipping_address.address_line2}<br />{order.shipping_address.city}, {order.shipping_address.state}<br />{order.shipping_address.country}</p></div>
                    <div><p className="text-xs font-extrabold">Order activity</p><div className="mt-2 space-y-2">{(order.order_events ?? []).map((event) => <div key={event.id} className="border-l-2 border-[#D71920]/30 pl-3"><p className="text-[10px] font-bold">{event.event_type.replace(/_/g,' ')}</p><p className="text-[9px] text-[#999]">{new Date(event.created_at).toLocaleString()}</p>{event.note && <p className="mt-1 text-[10px] leading-5 text-[#777]">{event.note}</p>}</div>)}</div></div>
                  </div>}
                </div>
                <aside className="h-fit rounded-xl bg-[#fafafa] p-4 text-xs"><p className="font-extrabold">Buyer details</p><p className="mt-3 font-bold">{order.shipping_address.full_name}</p><p className="mt-1 text-[#777]">{order.shipping_address.phone}</p><p className="mt-3 leading-6 text-[#777]">{order.shipping_address.address_line1}<br />{order.shipping_address.address_line2}<br />{order.shipping_address.city}, {order.shipping_address.state}<br />{order.shipping_address.country}</p>{order.buyer_note && <div className="mt-4 border-t border-black/[.07] pt-3"><p className="font-extrabold">Buyer note</p><p className="mt-1 leading-5 text-[#777]">{order.buyer_note}</p></div>}</aside>
              </div>
            </article>;
          })}</div>}
        {orders.length < totalOrders && <div className="mt-8 text-center"><button type="button" onClick={() => void loadMoreOrders()} disabled={loadingMoreOrders} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMoreOrders ? 'Loading orders…' : 'Load more orders'}</button><p className="mt-2 text-[10px] text-[#999]">Showing {orders.length} of {totalOrders} orders</p></div>}
      </main>
    </div>
  );
}
 + Number(fulfillment.shipping_cost_usd).toFixed(2) : ''}{fulfillment.shipping_eta ? ' · ETA ' + fulfillment.shipping_eta : ''}</p>}
                      {fulfillment.status === 'failed' && fulfillment.last_error && <p className="mt-2 text-[10px] leading-5 text-red-700">{fulfillment.last_error}</p>}
                    </div>)}
                    {['shipped','delivered','completed'].includes(order.status) && !(order.supplier_order_fulfillments?.length) && <p className="mt-3 text-[10px] leading-5 text-amber-800">This Mercova order is already marked as shipped. It was not automatically submitted to CJ to avoid creating a duplicate shipment. Check the CJ account before taking further action.</p>}
                    <p className="mt-3 text-[10px] leading-5 text-[#888]">Important: CJ orders created by Mercova are not paid automatically. The owner must review the freight charge, add the order to cart, confirm and pay in CJ before CJ begins fulfillment.</p>
                  </section>}
                  {order.status === 'payment_reported' && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-[10px] font-extrabold tracking-[.15em] text-amber-900">VERIFY BUYER PAYMENT</p><p className="mt-2 text-xs text-amber-900">Method: {methods[order.payment_method ?? ''] ?? order.payment_method}</p><p className="mt-1 break-all text-xs text-amber-900">Reference: {order.payment_reference || 'Not supplied'}</p><div className="mt-3 flex flex-wrap gap-2">{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="rounded-full border border-amber-300 bg-white px-3 py-2 text-[10px] font-bold text-amber-900">View buyer receipt ↗</button>)}</div><label className="mt-3 block text-[10px] font-bold text-amber-900">Verification note / rejection reason<textarea rows={2} maxLength={1000} value={paymentDecisionNotes[order.id] ?? ''} onChange={(event) => setPaymentDecisionNotes((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-xs font-normal" placeholder="Explain if you cannot verify the transfer." /></label><div className="mt-4 flex flex-wrap gap-2"><button disabled={busy} type="button" onClick={() => void respondPayment(order,true)} className="rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Confirm payment received</button><button disabled={busy} type="button" onClick={() => void respondPayment(order,false)} className="rounded-full border border-amber-300 bg-white px-5 py-3 text-xs font-bold text-amber-900 disabled:opacity-50">Cannot verify payment</button></div><p className="mt-3 text-[10px] leading-5 text-amber-800">Only confirm after checking your actual bank account or payment channel. Mercova does not verify a transfer automatically.</p></div>}
                  {order.status === 'paid' && <button disabled={busy} type="button" onClick={() => void startProcessing(order)} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Start preparing order</button>}
                  {order.status === 'processing' && <form onSubmit={(event) => void shipOrder(event,order)} className="mt-4 rounded-xl border border-black/[.06] p-4"><p className="text-xs font-extrabold">Dispatch and tracking</p><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-[10px] font-bold">Delivery company<input required minLength={2} maxLength={100} value={shippingForm.carrier} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, carrier: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="e.g. GIG Logistics" /></label><label className="text-[10px] font-bold">Tracking number<input required minLength={3} maxLength={120} value={shippingForm.tracking} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, tracking: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" /></label><label className="text-[10px] font-bold sm:col-span-2">Tracking URL (optional)<input type="url" value={shippingForm.url} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, url: event.target.value } }))} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="https://..." /></label><label className="text-[10px] font-bold sm:col-span-2">Note to buyer (optional)<input value={shippingForm.note} onChange={(event) => setShipping((current) => ({ ...current, [order.id]: { ...shippingForm, note: event.target.value } }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" /></label></div><button disabled={busy} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Mark order as shipped'}</button></form>}
                  {order.status === 'shipped' && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-blue-50 p-4"><div className="min-w-0 flex-1"><p className="text-xs font-extrabold text-blue-900">Shipment is in transit</p><p className="mt-1 text-[10px] text-blue-800">{order.tracking_carrier} · {order.tracking_number}</p></div><button disabled={busy} type="button" onClick={() => void markDelivered(order)} className="rounded-full bg-[#D71920] px-4 py-3 text-[10px] font-bold text-white disabled:opacity-50">Mark delivered</button></div>}
                  {order.status === 'delivered' && <p className="mt-4 rounded-xl bg-green-50 p-4 text-xs leading-5 text-green-900">Marked delivered. The buyer must confirm receipt to complete the order and unlock verified reviews.</p>}
                  {order.status === 'completed' && <p className="mt-4 rounded-xl bg-green-50 p-4 text-xs font-bold text-green-800">Completed — the buyer confirmed receipt.</p>}
                  {order.status === 'disputed' && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-xs leading-5 text-amber-900"><p>This order has been escalated to Mercova support. Do not continue fulfilment until the dispute is resolved.</p>{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="mt-2 mr-2 rounded-full border border-amber-300 bg-white px-3 py-2 text-[10px] font-bold">Review buyer receipt ↗</button>)}</div>}
                  {order.status === 'cancelled' && <p className="mt-4 rounded-xl bg-[#f5f5f5] p-4 text-xs text-[#666]">Cancelled: {order.cancellation_reason || 'No reason supplied.'} · Payment state: {order.payment_status}</p>}
                  {canCancel && <form onSubmit={(event) => void cancelOrder(event,order)} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-[200px] flex-1 text-[10px] font-bold text-[#777]">Cancellation reason<input value={cancelReasons[order.id] ?? ''} onChange={(event) => setCancelReasons((current) => ({ ...current, [order.id]: event.target.value }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="Reason for cancelling" /></label><button disabled={busy} className="rounded-full border border-red-200 px-4 py-2.5 text-[10px] font-bold text-[#D71920] disabled:opacity-50">Cancel and arrange refund</button></form>}
                  {order.payment_status === 'refund_pending' && <form onSubmit={(event) => void confirmRefund(event,order)} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-extrabold text-amber-900">Confirm direct refund</p><p className="mt-1 text-[10px] leading-5 text-amber-800">Send the refund to the buyer outside Mercova, then record the bank or payment reference here.</p><label className="mt-3 block text-[10px] font-bold">Refund reference<input required minLength={3} maxLength={120} value={refundReferences[order.id] ?? ''} onChange={(event) => setRefundReferences((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-2.5 text-xs" /></label><button disabled={busy} className="mt-3 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Confirm refund sent</button></form>}
                  <button type="button" onClick={() => setExpanded((current) => ({ ...current, [order.id]: !current[order.id] }))} className="mt-4 text-[10px] font-extrabold text-[#D71920]">{expanded[order.id] ? 'Hide details ↑' : 'View customer and activity details ↓'}</button>
                  {expanded[order.id] && <div className="mt-3 grid gap-4 rounded-xl bg-[#fafafa] p-4 sm:grid-cols-2">
                    <div><p className="text-xs font-extrabold">Delivery address</p><p className="mt-2 text-xs leading-6 text-[#666]">{order.shipping_address.full_name}<br />{order.shipping_address.phone}<br />{order.shipping_address.address_line1}<br />{order.shipping_address.address_line2}<br />{order.shipping_address.city}, {order.shipping_address.state}<br />{order.shipping_address.country}</p></div>
                    <div><p className="text-xs font-extrabold">Order activity</p><div className="mt-2 space-y-2">{(order.order_events ?? []).map((event) => <div key={event.id} className="border-l-2 border-[#D71920]/30 pl-3"><p className="text-[10px] font-bold">{event.event_type.replace(/_/g,' ')}</p><p className="text-[9px] text-[#999]">{new Date(event.created_at).toLocaleString()}</p>{event.note && <p className="mt-1 text-[10px] leading-5 text-[#777]">{event.note}</p>}</div>)}</div></div>
                  </div>}
                </div>
                <aside className="h-fit rounded-xl bg-[#fafafa] p-4 text-xs"><p className="font-extrabold">Buyer details</p><p className="mt-3 font-bold">{order.shipping_address.full_name}</p><p className="mt-1 text-[#777]">{order.shipping_address.phone}</p><p className="mt-3 leading-6 text-[#777]">{order.shipping_address.address_line1}<br />{order.shipping_address.address_line2}<br />{order.shipping_address.city}, {order.shipping_address.state}<br />{order.shipping_address.country}</p>{order.buyer_note && <div className="mt-4 border-t border-black/[.07] pt-3"><p className="font-extrabold">Buyer note</p><p className="mt-1 leading-5 text-[#777]">{order.buyer_note}</p></div>}</aside>
              </div>
            </article>;
          })}</div>}
        {orders.length < totalOrders && <div className="mt-8 text-center"><button type="button" onClick={() => void loadMoreOrders()} disabled={loadingMoreOrders} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMoreOrders ? 'Loading orders…' : 'Load more orders'}</button><p className="mt-2 text-[10px] text-[#999]">Showing {orders.length} of {totalOrders} orders</p></div>}
      </main>
    </div>
  );
}
