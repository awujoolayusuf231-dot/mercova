import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

type DisputeOrder = {
  id: string;
  order_number: string;
  buyer_id: string;
  seller_id: string;
  seller_store_name_snapshot: string;
  status: string;
  payment_status: string;
  total_amount: number;
  currency: string;
  dispute_reason: string | null;
  shipping_address: Record<string, string>;
  created_at: string;
  order_items: { id: string; product_name_snapshot: string; quantity: number; line_total: number }[];
  order_payment_evidence: { id: string; storage_path: string; created_at: string }[];
};

const money = (amount: number, currency: string) => {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency.trim(), maximumFractionDigits: 2 }).format(Number(amount)); }
  catch { return Number(amount).toLocaleString('en-NG') + ' ' + currency; }
};

export default function AdminOrderDesk() {
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [orders, setOrders] = useState<DisputeOrder[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setError('');
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) { setAuthorized(false); setChecking(false); return; }
    const { data: role, error: roleError } = await supabase.from('user_roles')
      .select('id').eq('user_id', auth.user.id).eq('role','admin').eq('status','active').maybeSingle();
    if (roleError || !role) { setAuthorized(false); setChecking(false); return; }
    setAuthorized(true);
    const { data, error: loadError } = await supabase.from('orders')
      .select('id,order_number,buyer_id,seller_id,seller_store_name_snapshot,status,payment_status,total_amount,currency,dispute_reason,shipping_address,created_at,order_items(id,product_name_snapshot,quantity,line_total),order_payment_evidence(id,storage_path,created_at)')
      .eq('status','disputed').order('disputed_at',{ascending:true}).limit(100);
    if (loadError) setError(loadError.message);
    else setOrders((data ?? []) as unknown as DisputeOrder[]);
    setChecking(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function openEvidence(path: string) {
    const { data, error: signedError } = await supabase.storage.from('payment-evidence').createSignedUrl(path, 300);
    if (signedError || !data?.signedUrl) { setError(signedError?.message || 'Could not open receipt evidence.'); return; }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function resolve(order: DisputeOrder, resolution: 'complete' | 'cancel') {
    setBusyId(order.id);
    setError('');
    setNotice('');
    const note = notes[order.id]?.trim() || (resolution === 'complete' ? 'Mercova reviewed the evidence and approved completion.' : 'Mercova reviewed the evidence and approved cancellation. Refund handling remains between buyer and seller.');
    const { error: resolveError } = await supabase.rpc('resolve_marketplace_dispute', {
      p_order_id: order.id, p_resolution: resolution, p_note: note,
    });
    if (resolveError) setError(resolveError.message);
    else {
      setNotice(order.order_number + ' has been resolved.');
      await load();
    }
    setBusyId('');
  }

  if (checking) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Checking Mercova administrator access…</div>;
  if (!authorized) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] px-4 text-center text-sm text-[#777]">Administrator access is required. <a href="/admin" className="ml-1 font-bold text-[#D71920]">Return to admin dashboard</a></div>;

  return (
    <div className="min-h-screen bg-[#f7f7f8] text-[#191919]">
      <header className="border-b border-black/[.06] bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-7"><a href="/" className="text-2xl font-black">mercova<span className="text-[#D71920]">.</span></a><div className="flex gap-2"><a href="/admin" className="rounded-full border border-black/10 px-4 py-2.5 text-xs font-bold">Admin dashboard</a><button onClick={() => void load()} className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Refresh</button></div></div></header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-7 sm:py-12">
        <p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">PLATFORM SUPPORT</p><h1 className="mt-2 text-4xl font-black tracking-[-.07em]">Order disputes<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">Review order context and record a resolution. Direct seller payments and refunds are not processed by Mercova.</p>
        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{notice}</p>}
        {!orders.length ? <div className="mt-8 rounded-2xl bg-white p-10 text-center"><h2 className="text-lg font-black">No open disputes.</h2><p className="mt-2 text-xs text-[#888]">New buyer disputes will appear here.</p></div> :
          <div className="mt-8 space-y-4">{orders.map((order) => <article key={order.id} className="rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.16em] text-[#D71920]">{order.seller_store_name_snapshot}</p><h2 className="mt-1 text-xl font-black">{order.order_number}</h2><p className="mt-1 text-[10px] text-[#999]">{new Date(order.created_at).toLocaleString()}</p></div><div className="text-right"><p className="text-lg font-black">{money(Number(order.total_amount),order.currency)}</p><p className="mt-1 text-[10px] text-[#888]">Payment: {order.payment_status}</p></div></div>
            <div className="mt-4 rounded-xl bg-amber-50 p-4"><p className="text-[10px] font-extrabold tracking-widest text-amber-900">BUYER'S DISPUTE</p><p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-amber-900">{order.dispute_reason}</p></div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2"><div className="rounded-xl bg-[#fafafa] p-4"><p className="text-xs font-extrabold">Order items</p>{order.order_items.map((item) => <p key={item.id} className="mt-2 text-xs text-[#666]">{item.quantity} × {item.product_name_snapshot} — {money(Number(item.line_total),order.currency)}</p>)}<p className="mt-4 text-xs font-extrabold">Payment receipt evidence</p>{(order.order_payment_evidence ?? []).length ? order.order_payment_evidence.map((evidence) => <button key={evidence.id} type="button" onClick={() => void openEvidence(evidence.storage_path)} className="mt-2 mr-2 rounded-full border border-black/10 bg-white px-3 py-2 text-[10px] font-bold">Open receipt ↗</button>) : <p className="mt-2 text-[10px] text-[#999]">No receipt uploaded.</p>}</div><div className="rounded-xl bg-[#fafafa] p-4"><p className="text-xs font-extrabold">Delivery details</p><p className="mt-2 text-xs leading-6 text-[#666]">{order.shipping_address.full_name}<br />{order.shipping_address.phone}<br />{order.shipping_address.address_line1}<br />{order.shipping_address.city}, {order.shipping_address.state}</p></div></div>
            <label className="mt-4 block text-xs font-bold">Administrator resolution note<textarea rows={3} maxLength={1000} value={notes[order.id] ?? ''} onChange={(event) => setNotes((current) => ({ ...current, [order.id]: event.target.value }))} className="mt-2 w-full rounded-xl border border-black/10 px-3 py-3 text-sm font-normal" placeholder="Summarise what was reviewed and why this resolution is fair." /></label>
            <div className="mt-4 flex flex-wrap gap-2"><button disabled={busyId === order.id} type="button" onClick={() => void resolve(order,'complete')} className="rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">Resolve — complete order</button><button disabled={busyId === order.id} type="button" onClick={() => void resolve(order,'cancel')} className="rounded-full border border-red-200 px-5 py-3 text-xs font-bold text-[#D71920] disabled:opacity-50">Resolve — cancel order</button></div>
            <p className="mt-3 text-[10px] leading-5 text-[#999]">Choosing cancellation with a confirmed seller payment changes the payment state to refund pending. The seller must send and record any refund outside Mercova.</p>
          </article>)}</div>}
      </main>
    </div>
  );
}
