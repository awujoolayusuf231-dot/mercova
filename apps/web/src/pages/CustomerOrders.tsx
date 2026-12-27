import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AuthDialog from '../components/AuthDialog';
import { supabase } from '../lib/supabase';

type OrderItem = {
  id: string;
  product_id: string | null;
  product_name_snapshot: string;
  product_sku_snapshot: string | null;
  product_image_path_snapshot: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  shipping_line_total: number;
  shipping_mode_snapshot: string;
  shipping_method_snapshot: string | null;
  shipping_eta_snapshot: string | null;
  variant_snapshot?: { label?: string; options?: Record<string, string> } | null;
};
type OrderEvent = { id: string; event_type: string; from_status: string | null; to_status: string | null; note: string | null; created_at: string };
type CustomerShipment = { from_country_code: string; cj_order_status: string | null; logistic_name: string | null; shipping_eta: string | null; tracking_number: string | null; tracking_provider: string | null; tracking_url: string | null; last_tracking_sync_at: string | null; delivered_at: string | null };
type MarketplaceOrder = {
  id: string;
  order_number: string;
  seller_id: string;
  seller_store_name_snapshot: string;
  currency: string;
  status: string;
  payment_status: string;
  subtotal: number;
  shipping_total: number;
  total_amount: number;
  shipping_address: Record<string, string>;
  buyer_note: string | null;
  seller_note: string | null;
  payment_instructions_snapshot: string;
  payment_contact_snapshot: string | null;
  payment_bank_name_snapshot: string | null;
  payment_account_name_snapshot: string | null;
  payment_account_number_snapshot: string | null;
  payment_methods_snapshot: string[];
  payment_method: string | null;
  payment_reference: string | null;
  tracking_carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  dispute_reason: string | null;
  cancellation_reason: string | null;
  created_at: string;
  payment_expires_at: string;
  order_items: OrderItem[];
  order_events: OrderEvent[];
  order_payment_evidence: { id: string; storage_path: string; created_at: string }[];
  seller_reviews: { id: string } | null;
  supplier_shipments: CustomerShipment[];
};

const statusLabels: Record<string, string> = {
  pending_payment: 'Awaiting payment',
  payment_reported: 'Payment reported',
  paid: 'Payment confirmed',
  processing: 'Being prepared',
  shipped: 'Shipped',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
  disputed: 'Under review',
};
const paymentLabels: Record<string, string> = {
  unpaid: 'Not reported',
  reported: 'Awaiting seller confirmation',
  confirmed: 'Confirmed by seller',
  rejected: 'Not confirmed',
  refund_pending: 'Refund awaiting confirmation',
  refunded: 'Refund confirmed',
};
const methodLabels: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  other: 'Other arrangement',
};
const money = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency.trim(), maximumFractionDigits: 2 }).format(Number(amount)); }
  catch { return Number(amount).toLocaleString('en-NG') + ' ' + currency; }
};

function ReviewForm({ order, onDone }: { order: MarketplaceOrder; onDone: () => void }) {
  const [sellerRating, setSellerRating] = useState(5);
  const [sellerComment, setSellerComment] = useState('');
  const [ratings, setRatings] = useState<Record<string, number>>(() => Object.fromEntries(order.order_items.map((item) => [item.id, 5])));
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    const { error: submitError } = await supabase.rpc('submit_marketplace_reviews', {
      p_order_id: order.id,
      p_seller_rating: sellerRating,
      p_seller_comment: sellerComment.trim() || null,
      p_product_reviews: order.order_items.map((item) => ({
        order_item_id: item.id,
        rating: ratings[item.id] ?? 5,
        title: null,
        comment: comments[item.id]?.trim() || null,
      })),
    });
    if (submitError) setError(submitError.message);
    else {
      setNotice('Thank you. Your verified reviews have been submitted.');
      onDone();
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="mt-5 rounded-2xl border border-black/[.06] bg-[#fafafa] p-4 sm:p-5">
      <p className="text-[10px] font-extrabold tracking-[.16em] text-[#D71920]">VERIFIED PURCHASE REVIEW</p>
      <h3 className="mt-2 text-lg font-black">How was your experience?</h3>
      <label className="mt-4 block text-xs font-bold">Rate the seller
        <select value={sellerRating} onChange={(event) => setSellerRating(Number(event.target.value))} className="mt-2 w-full max-w-xs rounded-xl border border-black/10 bg-white px-3 py-3 text-sm">
          {[5,4,3,2,1].map((value) => <option key={value} value={value}>{value} star{value === 1 ? '' : 's'}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-xs font-bold">Your seller feedback (optional)<textarea value={sellerComment} onChange={(event) => setSellerComment(event.target.value)} maxLength={1200} rows={2} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-3 py-3 text-sm font-normal outline-none focus:border-[#D71920]" placeholder="Share your experience with this seller." /></label>
      <div className="mt-5 space-y-3">
        {order.order_items.map((item) => <div key={item.id} className="rounded-xl bg-white p-3">
          <p className="text-xs font-extrabold">{item.product_name_snapshot}</p>{item.variant_snapshot?.label && <p className="mt-1 text-[10px] font-bold text-[#D71920]">Option: {item.variant_snapshot.label}</p>}
          <div className="mt-2 grid gap-2 sm:grid-cols-[150px_1fr]">
            <label className="text-[10px] font-bold text-[#666]">Product rating<select value={ratings[item.id] ?? 5} onChange={(event) => setRatings((current) => ({ ...current, [item.id]: Number(event.target.value) }))} className="mt-1.5 w-full rounded-lg border border-black/10 bg-white px-2 py-2 text-xs">{[5,4,3,2,1].map((value) => <option key={value} value={value}>{value} star{value === 1 ? '' : 's'}</option>)}</select></label>
            <label className="text-[10px] font-bold text-[#666]">Product feedback (optional)<input value={comments[item.id] ?? ''} onChange={(event) => setComments((current) => ({ ...current, [item.id]: event.target.value }))} maxLength={1200} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2 text-xs font-normal" placeholder="What should other buyers know?" /></label>
          </div>
        </div>)}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-xs text-green-800">{notice}</p>}
      <button disabled={busy} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{busy ? 'Submitting review…' : 'Submit verified review'}</button>
    </form>
  );
}

export default function CustomerOrders() {
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authOpen, setAuthOpen] = useState(false);
  const [orders, setOrders] = useState<MarketplaceOrder[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [paymentMethods, setPaymentMethods] = useState<Record<string, string>>({});
  const [paymentReferences, setPaymentReferences] = useState<Record<string, string>>({});
  const [paymentNotes, setPaymentNotes] = useState<Record<string, string>>({});
  const [paymentProofFiles, setPaymentProofFiles] = useState<Record<string, File | undefined>>({});
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});
  const [disputeReasons, setDisputeReasons] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const loadOrders = useCallback(async () => {
    setError('');
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      setUserId(null);
      setOrders([]);
      setLoading(false);
      return;
    }
    setUserId(auth.user.id);
    const { data, error: loadError, count } = await supabase
      .from('orders')
      .select('*,order_items(*),order_events(id,event_type,from_status,to_status,note,created_at),order_payment_evidence(id,storage_path,created_at),seller_reviews(id)', { count: 'exact' })
      .eq('buyer_id', auth.user.id)
      .order('created_at', { ascending: false })
      .range(0, 19);
    if (loadError) setError(loadError.message);
    else {
      const baseRows = (data ?? []) as unknown as MarketplaceOrder[];
      const shipmentResult = baseRows.length
        ? await supabase.rpc('get_customer_order_shipments', { p_order_ids: baseRows.map((order) => order.id) })
        : { data: [], error: null };
      if (shipmentResult.error) setError('Order details loaded, but CJ tracking could not be retrieved: ' + shipmentResult.error.message);
      const byOrder = new Map<string, CustomerShipment[]>();
      for (const shipment of (shipmentResult.data ?? []) as (CustomerShipment & { order_id: string })[]) {
        const rowsForOrder = byOrder.get(shipment.order_id) ?? [];
        rowsForOrder.push(shipment);
        byOrder.set(shipment.order_id, rowsForOrder);
      }
      const rows = baseRows.map((order) => ({ ...order, supplier_shipments: byOrder.get(order.id) ?? [] }));
      setOrders(rows);
      setTotalOrders(count ?? rows.length);
      setPaymentMethods((current) => {
        const next = { ...current };
        for (const order of rows) next[order.id] ??= order.payment_methods_snapshot?.[0] ?? 'bank_transfer';
        return next;
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  async function loadMoreOrders() {
    if (loadingMoreOrders || orders.length >= totalOrders) return;
    setLoadingMoreOrders(true);
    const from = orders.length;
    const { data, error: queryError } = await supabase.from('orders')
      .select('*,order_items(*),order_events(id,event_type,from_status,to_status,note,created_at),seller_reviews(id)')
      .eq('buyer_id', userId)
      .order('created_at', { ascending: false }).range(from, from + 19);
    if (queryError) setError(queryError.message);
    else {
      const baseRows = (data ?? []) as unknown as MarketplaceOrder[];
      const shipmentResult = baseRows.length
        ? await supabase.rpc('get_customer_order_shipments', { p_order_ids: baseRows.map((order) => order.id) })
        : { data: [], error: null };
      const byOrder = new Map<string, CustomerShipment[]>();
      for (const shipment of (shipmentResult.data ?? []) as (CustomerShipment & { order_id: string })[]) {
        const rowsForOrder = byOrder.get(shipment.order_id) ?? [];
        rowsForOrder.push(shipment);
        byOrder.set(shipment.order_id, rowsForOrder);
      }
      setOrders((current) => [...current, ...baseRows.map((order) => ({ ...order, supplier_shipments: byOrder.get(order.id) ?? [] }))]);
    }
    setLoadingMoreOrders(false);
  }

  async function runAction(orderId: string, action: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusyId(orderId);
    setError('');
    const result = await action();
    if (result.error) setError(result.error.message);
    else await loadOrders();
    setBusyId('');
  }

  async function openPaymentEvidence(path: string) {
    const { data, error: signedError } = await supabase.storage.from('payment-evidence').createSignedUrl(path, 300);
    if (signedError || !data?.signedUrl) { setError(signedError?.message || 'The receipt could not be opened.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function reportPayment(event: FormEvent<HTMLFormElement>, order: MarketplaceOrder) {
    event.preventDefault();
    const method = paymentMethods[order.id] ?? order.payment_methods_snapshot[0];
    const file = paymentProofFiles[order.id];
    if (method === 'bank_transfer' && !file) { setError('Upload your bank transfer receipt before reporting payment.'); return; }
    setBusyId(order.id); setError('');
    let uploadedPath: string | null = null;
    if (file) {
      const extension = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1];
      uploadedPath = `${order.id}/${userId}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from('payment-evidence').upload(uploadedPath, file, {
        cacheControl: '3600', upsert: false, contentType: file.type,
      });
      if (uploadError) { setError(uploadError.message); setBusyId(''); return; }
    }
    const { error: reportError } = await supabase.rpc('report_marketplace_order_payment', {
      p_order_id: order.id,
      p_payment_method: method,
      p_payment_reference: paymentReferences[order.id]?.trim() || null,
      p_note: paymentNotes[order.id]?.trim() || null,
      p_payment_proof_path: uploadedPath,
    });
    if (reportError) {
      // Keep the private upload on an uncertain RPC outcome; the server may have committed
      // the evidence row even if the client lost the response. Unlinked files remain private.
      setError(reportError.message);
    } else {
      setPaymentProofFiles((current) => ({ ...current, [order.id]: undefined }));
      await loadOrders();
    }
    setBusyId('');
  }

  async function cancelOrder(event: FormEvent<HTMLFormElement>, order: MarketplaceOrder) {
    event.preventDefault();
    await runAction(order.id, async () => await supabase.rpc('cancel_marketplace_order', {
      p_order_id: order.id,
      p_reason: cancelReasons[order.id]?.trim() || 'Customer requested cancellation before payment.',
    }));
  }

  async function disputeOrder(event: FormEvent<HTMLFormElement>, order: MarketplaceOrder) {
    event.preventDefault();
    await runAction(order.id, async () => await supabase.rpc('dispute_marketplace_order', {
      p_order_id: order.id,
      p_reason: disputeReasons[order.id]?.trim() || '',
    }));
  }

  async function confirmReceived(order: MarketplaceOrder) {
    await runAction(order.id, async () => await supabase.rpc('advance_marketplace_order', {
      p_order_id: order.id, p_action: 'confirm_received',
    }));
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading your Mercova orders…</div>;

  if (!userId) return (
    <div className="min-h-screen bg-[#f7f7f8] px-4 py-10">
      <div className="mx-auto max-w-2xl rounded-[2rem] bg-white p-8 text-center shadow-sm sm:p-12">
        <a href="/" className="text-2xl font-black">mercova<span className="text-[#D71920]">.</span></a>
        <h1 className="mt-8 text-3xl font-black tracking-tight">Your orders, all in one place.</h1>
        <p className="mt-3 text-sm text-[#777]">Sign in to see payment instructions, shipment updates and your order history.</p>
        <button type="button" onClick={() => setAuthOpen(true)} className="mt-6 rounded-full bg-[#D71920] px-7 py-3.5 text-sm font-bold text-white">Sign in to continue</button>
        {authOpen && <AuthDialog onClose={() => { setAuthOpen(false); void loadOrders(); }} />}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7f7f8] text-[#191919]">
      <header className="border-b border-black/[.06] bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-7"><a href="/" className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a><div className="flex gap-2"><a href="/cart" className="rounded-full border border-black/10 px-4 py-2.5 text-xs font-bold">Cart</a><button onClick={() => void loadOrders()} className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Refresh</button></div></div></header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-7 sm:py-12">
        <div className="mb-8"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">CUSTOMER ACCOUNT</p><h1 className="mt-2 text-4xl font-black tracking-[-.07em] sm:text-5xl">My orders<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">Follow each seller's payment confirmation and delivery progress.</p></div>
        {error && <p role="alert" className="mb-5 rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
        {!orders.length ? <div className="rounded-[2rem] bg-white p-12 text-center"><h2 className="text-xl font-black">No orders yet.</h2><p className="mt-2 text-sm text-[#888]">Your orders will appear here after checkout.</p><a href="/" className="mt-5 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white">Discover Mercova</a></div> :
          <div className="space-y-5">{orders.map((order) => {
            const busy = busyId === order.id;
            const canReport = order.status === 'pending_payment' && ['unpaid','rejected'].includes(order.payment_status);
            const canCancel = canReport;
            const canDispute = ['payment_reported','paid','processing','shipped','delivered'].includes(order.status) || (order.status === 'pending_payment' && order.payment_status === 'rejected');
            const reviewed = Boolean(order.seller_reviews?.id);
            return <article key={order.id} className="overflow-hidden rounded-[1.6rem] border border-black/[.05] bg-white shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[.05] p-5 sm:p-6">
                <div><p className="text-[9px] font-extrabold tracking-[.18em] text-[#D71920]">{order.seller_store_name_snapshot}</p><h2 className="mt-1 text-xl font-black">{order.order_number}</h2><p className="mt-1 text-[10px] text-[#999]">Placed {new Date(order.created_at).toLocaleString()}</p></div>
                <div className="flex flex-wrap gap-2"><span className="rounded-full bg-[#f3f3f3] px-3 py-2 text-[10px] font-bold">{statusLabels[order.status] ?? order.status}</span><span className={'rounded-full px-3 py-2 text-[10px] font-bold ' + (order.payment_status === 'confirmed' ? 'bg-green-50 text-green-700' : order.payment_status === 'refund_pending' ? 'bg-amber-50 text-amber-800' : 'bg-[#fff5e8] text-[#95621b]')}>{paymentLabels[order.payment_status] ?? order.payment_status}</span></div>
              </div>
              <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_300px]">
                <div className="min-w-0">
                  <div className="space-y-3">{order.order_items.map((item) => <div key={item.id} className="flex items-center gap-3 rounded-xl bg-[#fafafa] p-3">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[#eee]">{item.product_image_path_snapshot && <img src={supabase.storage.from('product-images').getPublicUrl(item.product_image_path_snapshot).data.publicUrl} alt="" className="h-full w-full object-cover" />}</div>
                    <div className="min-w-0 flex-1"><p className="truncate text-xs font-extrabold">{item.product_name_snapshot}</p><p className="mt-1 text-[10px] text-[#888]">Qty {item.quantity} · {money(Number(item.unit_price), order.currency)}</p>{Number(item.shipping_line_total ?? 0) > 0 && <p className="mt-1 text-[10px] text-[#777]">Shipping · {money(Number(item.shipping_line_total), order.currency)}</p>}{item.shipping_method_snapshot && <p className="mt-1 text-[10px] text-[#777]">Delivery service · {item.shipping_method_snapshot}</p>}{item.shipping_eta_snapshot && <p className="mt-1 text-[10px] text-[#777]">CJ transit estimate · {item.shipping_eta_snapshot}</p>}{item.variant_snapshot?.label && <p className="mt-1 text-[10px] font-bold text-[#D71920]">Option: {item.variant_snapshot.label}</p>}</div><p className="shrink-0 text-xs font-black">{money(Number(item.line_total), order.currency)}</p>
                  </div>)}</div>
                  <div className="mt-4 space-y-2 border-t border-black/[.06] pt-4"><div className="flex items-center justify-between"><span className="text-xs text-[#777]">Items subtotal</span><span className="text-xs font-bold">{money(Number(order.subtotal), order.currency)}</span></div><div className="flex items-center justify-between"><span className="text-xs text-[#777]">Shipping</span><span className="text-xs font-bold">{money(Number(order.shipping_total ?? 0), order.currency)}</span></div><div className="flex items-center justify-between pt-1"><span className="text-xs font-bold text-[#777]">Order total</span><strong className="text-xl font-black">{money(Number(order.total_amount), order.currency)}</strong></div></div>
                  <button type="button" onClick={() => setExpanded((current) => ({ ...current, [order.id]: !current[order.id] }))} className="mt-3 text-[10px] font-extrabold text-[#D71920]">{expanded[order.id] ? 'Hide order details ↑' : 'View order details ↓'}</button>
                  {expanded[order.id] && <div className="mt-3 grid gap-3 rounded-xl bg-[#fafafa] p-4 text-xs sm:grid-cols-2">
                    <div><p className="font-extrabold">Delivery address</p><p className="mt-1 leading-6 text-[#666]">{order.shipping_address.full_name}<br />{order.shipping_address.phone}<br />{order.shipping_address.address_line1}{order.shipping_address.address_line2 ? ', ' + order.shipping_address.address_line2 : ''}<br />{order.shipping_address.city}, {order.shipping_address.state}<br />{order.shipping_address.country}</p></div>
                    <div><p className="font-extrabold">Order activity</p><div className="mt-2 space-y-2">{(order.order_events ?? []).map((item) => <div key={item.id} className="border-l-2 border-[#D71920]/30 pl-3"><p className="font-bold">{item.event_type.replace(/_/g,' ')}</p><p className="mt-0.5 text-[10px] text-[#999]">{new Date(item.created_at).toLocaleString()}</p>{item.note && <p className="mt-1 text-[10px] leading-5 text-[#777]">{item.note}</p>}</div>)}</div></div>
                  </div>}
                  {order.tracking_carrier && <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4 text-xs"><p className="font-extrabold text-blue-900">Shipment tracking</p><p className="mt-1 text-blue-800">{order.tracking_carrier} · {order.tracking_number}</p>{order.tracking_url && <a className="mt-2 inline-block font-bold text-blue-900 underline" href={order.tracking_url} target="_blank" rel="noreferrer">Open tracking page ↗</a>}</div>}
                  {(order.supplier_shipments ?? []).length > 0 && <div className="mt-4 space-y-2">{order.supplier_shipments.map((shipment, index) => <div key={shipment.from_country_code + '-' + index} className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-xs"><p className="font-extrabold text-blue-900">CJ shipment · {shipment.from_country_code}</p><p className="mt-1 text-blue-800">Status: {shipment.cj_order_status || 'Awaiting update'} · {shipment.logistic_name || 'CJ logistics'}{shipment.shipping_eta ? ' · ETA ' + shipment.shipping_eta : ''}</p>{shipment.tracking_number && <p className="mt-2 break-all font-bold text-blue-900">Tracking number: {shipment.tracking_number}</p>}{shipment.tracking_provider && <p className="mt-1 text-blue-800">Carrier: {shipment.tracking_provider}</p>}{shipment.tracking_url && <a className="mt-2 inline-block font-bold text-blue-900 underline" href={shipment.tracking_url} target="_blank" rel="noreferrer">Track package ↗</a>}{shipment.last_tracking_sync_at && <p className="mt-2 text-[10px] text-blue-700">Updated {new Date(shipment.last_tracking_sync_at).toLocaleString()}</p>}</div>)}</div>}
                  {order.payment_status === 'rejected' && <div className="mt-4 rounded-xl border border-red-100 bg-red-50 p-4 text-xs leading-5 text-red-900"><p className="font-extrabold">Seller could not verify this payment</p><p className="mt-1">{order.seller_note || 'Please check your transfer details and contact the seller if you believe the payment was received.'}</p>{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="mt-2 mr-2 rounded-full border border-red-200 bg-white px-3 py-2 text-[10px] font-bold">View previous receipt ↗</button>)}</div>}
                  {canReport && <form onSubmit={(event) => void reportPayment(event, order)} className="mt-5 rounded-2xl border border-black/[.06] p-4">
                    <p className="text-[10px] font-extrabold tracking-[.15em] text-[#D71920]">PAY THE SELLER DIRECTLY</p><p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-[#555]">{order.payment_instructions_snapshot}</p>
                    <p className="mt-2 text-[10px] font-bold text-[#95621b]">Payment window closes: {new Date(order.payment_expires_at).toLocaleString()}</p>
                    {order.payment_contact_snapshot && <p className="mt-2 text-xs font-bold">Seller payment contact: {order.payment_contact_snapshot}</p>}
                    <label className="mt-4 block text-xs font-bold">Payment method<select value={paymentMethods[order.id] ?? order.payment_methods_snapshot[0]} onChange={(event) => setPaymentMethods((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-2 w-full max-w-sm rounded-xl border border-black/10 bg-white px-3 py-3 text-sm">{order.payment_methods_snapshot.map((method) => <option key={method} value={method}>{methodLabels[method] ?? method}</option>)}</select></label>
                    {(paymentMethods[order.id] ?? order.payment_methods_snapshot[0]) === 'bank_transfer' && <label className="mt-3 block text-xs font-bold">Bank transfer reference<input required minLength={3} maxLength={120} value={paymentReferences[order.id] ?? ''} onChange={(event) => setPaymentReferences((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-2 w-full max-w-sm rounded-xl border border-black/10 px-3 py-3 text-sm" placeholder="Enter the bank transfer narration/reference" /></label>}
                    <label className="mt-3 block text-xs font-bold">Payment receipt {((paymentMethods[order.id] ?? order.payment_methods_snapshot[0]) === 'bank_transfer') ? '(required)' : '(optional)'}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required={(paymentMethods[order.id] ?? order.payment_methods_snapshot[0]) === 'bank_transfer'} onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type) || file.size > 8 * 1024 * 1024) { setError('Receipt must be JPG, PNG, WebP or PDF and no larger than 8 MB.'); event.target.value = ''; return; } setPaymentProofFiles((current) => ({ ...current, [order.id]: file })); setError(''); }} className="mt-2 block w-full text-xs" /><span className="mt-1 block text-[10px] font-normal text-[#888]">Accepted: JPG, PNG, WebP or PDF. Maximum 8 MB.</span>{paymentProofFiles[order.id] && <span className="mt-1 block text-[10px] text-green-700">{paymentProofFiles[order.id]?.name}</span>}</label>
                    <label className="mt-3 block text-xs font-bold">Note to seller (optional)<textarea value={paymentNotes[order.id] ?? ''} onChange={(event) => setPaymentNotes((current) => ({ ...current, [order.id]: event.target.value }))} maxLength={1000} rows={2} className="mt-2 w-full rounded-xl border border-black/10 px-3 py-3 text-sm font-normal" placeholder="Any information that helps the seller verify your payment." /></label>
                    <p className="mt-3 text-[10px] leading-5 text-[#999]">Only report payment after you have actually paid. The seller must verify receipt before fulfilment can begin.</p>
                    <button disabled={busy} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'I have paid this seller'}</button>
                  </form>}
                  {order.status === 'payment_reported' && <div className="mt-4 rounded-xl bg-amber-50 p-4 text-xs leading-6 text-amber-900"><p className="font-bold">Your payment report has been sent. The seller must confirm receipt before preparing your order.</p><p className="mt-1">Reported method: {methodLabels[order.payment_method ?? ''] ?? order.payment_method}.</p>{(order.order_payment_evidence ?? []).map((evidence) => <button key={evidence.id} type="button" onClick={() => void openPaymentEvidence(evidence.storage_path)} className="mt-2 mr-2 rounded-full border border-amber-300 bg-white px-3 py-2 text-[10px] font-bold">View uploaded receipt ↗</button>)}</div>}
                  {['paid','processing','shipped','delivered'].includes(order.status) && <div className="mt-4 rounded-xl bg-green-50 p-4 text-xs leading-6 text-green-900">{order.status === 'shipped' || order.status === 'delivered' ? 'Your order is on its way. Confirm receipt only after you have received the goods.' : 'The seller has confirmed payment and can now prepare your order.'}</div>}
                  {canCancel && <form onSubmit={(event) => void cancelOrder(event, order)} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-[200px] flex-1 text-[10px] font-bold text-[#777]">Cancellation reason<input value={cancelReasons[order.id] ?? ''} onChange={(event) => setCancelReasons((current) => ({ ...current, [order.id]: event.target.value }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="Reason (optional)" /></label><button disabled={busy} className="rounded-full border border-red-200 px-4 py-2.5 text-[10px] font-bold text-[#D71920] disabled:opacity-50">Cancel unpaid order</button></form>}
                  {['shipped','delivered'].includes(order.status) && <button type="button" disabled={busy} onClick={() => void confirmReceived(order)} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">I have received this order</button>}
                  {canDispute && <form onSubmit={(event) => void disputeOrder(event, order)} className="mt-4 flex flex-wrap items-end gap-2"><label className="min-w-[200px] flex-1 text-[10px] font-bold text-[#777]">Report an issue<input required minLength={8} value={disputeReasons[order.id] ?? ''} onChange={(event) => setDisputeReasons((current) => ({ ...current, [order.id]: event.target.value }))} maxLength={1000} className="mt-1.5 w-full rounded-lg border border-black/10 px-3 py-2.5 text-xs" placeholder="Describe the issue (at least 8 characters)" /></label><button disabled={busy} className="rounded-full border border-amber-300 px-4 py-2.5 text-[10px] font-bold text-amber-800 disabled:opacity-50">Open dispute</button></form>}
                  {order.status === 'disputed' && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">Your issue is under Mercova review: {order.dispute_reason}</p>}
                  {order.status === 'cancelled' && <p className="mt-4 rounded-xl bg-[#f5f5f5] p-3 text-xs leading-5 text-[#777]">Order cancelled. {order.payment_status === 'refund_pending' ? 'The seller must send the direct refund and record its reference.' : order.cancellation_reason}</p>}
                  {order.payment_status === 'refund_pending' && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">Refund is awaiting confirmation from the seller. Mercova does not process this direct seller-to-buyer refund.</p>}
                  {order.status === 'completed' && !reviewed && <ReviewForm order={order} onDone={() => void loadOrders()} />}
                  {order.status === 'completed' && reviewed && <p className="mt-4 rounded-xl bg-green-50 p-3 text-xs font-bold text-green-800">You have reviewed this seller for this order.</p>}
                </div>
                <aside className="rounded-xl bg-[#fafafa] p-4 text-xs">
                  <p className="font-extrabold">Order summary</p><div className="mt-3 flex justify-between gap-3 text-[#777]"><span>Items</span><span>{order.order_items.reduce((sum, item) => sum + item.quantity, 0)}</span></div><div className="mt-2 flex justify-between gap-3 text-[#777]"><span>Payment</span><span className="text-right">{paymentLabels[order.payment_status] ?? order.payment_status}</span></div><div className="mt-2 flex justify-between gap-3 text-[#777]"><span>Seller</span><span className="text-right font-bold text-[#333]">{order.seller_store_name_snapshot}</span></div><div className="mt-4 border-t border-black/[.07] pt-3"><p className="text-[10px] leading-5 text-[#999]">This is a direct transaction between you and the seller. Mercova records the order and status but does not receive the product payment.</p></div>
                </aside>
              </div>
            </article>;
          })}</div>}
        {orders.length < totalOrders && <div className="mt-8 text-center"><button type="button" onClick={() => void loadMoreOrders()} disabled={loadingMoreOrders} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMoreOrders ? 'Loading orders…' : 'Load more orders'}</button><p className="mt-2 text-[10px] text-[#999]">Showing {orders.length} of {totalOrders} orders</p></div>}
      </main>
    </div>
  );
}
