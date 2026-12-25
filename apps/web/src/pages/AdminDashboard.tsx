import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

type Application = {
  id: string;
  user_id: string;
  requested_role: 'vendor' | 'supplier';
  business_name: string;
  business_description: string | null;
  contact_phone: string | null;
  created_at: string;
  profiles?: { full_name: string | null } | null;
};
type Product = { id: string; name: string; price: number; owner_role: string; status: string; created_at: string; short_description: string | null; description: string | null; external_image_url: string | null; product_images: { storage_path: string; sort_order: number }[] };

const money = (value: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(value);

export default function AdminDashboard() {
  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [email, setEmail] = useState('');
  const [section, setSection] = useState<'overview' | 'applications' | 'products' | 'users'>('overview');
  const [stats, setStats] = useState({ users: 0, vendors: 0, suppliers: 0, products: 0, pendingProducts: 0, applications: 0 });
  const [applications, setApplications] = useState<Application[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setError('');
    const [users, vendors, suppliers, productCount, pendingProducts, pendingApplications, appRows, productRows] = await Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase.from('user_roles').select('id', { count: 'exact', head: true }).eq('role', 'vendor').eq('status', 'active'),
      supabase.from('user_roles').select('id', { count: 'exact', head: true }).eq('role', 'supplier').eq('status', 'active'),
      supabase.from('products').select('id', { count: 'exact', head: true }),
      supabase.from('products').select('id', { count: 'exact', head: true }).eq('status', 'pending_review'),
      supabase.from('role_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('role_applications').select('id,user_id,requested_role,business_name,business_description,contact_phone,created_at,profiles:profiles!role_applications_user_id_fkey(full_name)').eq('status', 'pending').order('created_at', { ascending: true }).limit(50),
      supabase.from('products').select('id,name,price,owner_role,status,created_at,short_description,description,external_image_url,product_images(storage_path,sort_order)').eq('status', 'pending_review').order('created_at', { ascending: true }).limit(50),
    ]);
    const failed = [users, vendors, suppliers, productCount, pendingProducts, pendingApplications, appRows, productRows].find((result) => result.error);
    if (failed?.error) { setError(failed.error.message); return; }
    setStats({ users: users.count ?? 0, vendors: vendors.count ?? 0, suppliers: suppliers.count ?? 0, products: productCount.count ?? 0, pendingProducts: pendingProducts.count ?? 0, applications: pendingApplications.count ?? 0 });
    setApplications((appRows.data ?? []) as unknown as Application[]);
    setProducts((productRows.data ?? []) as Product[]);
  }, []);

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
    });
    return () => { active = false; };
  }, []);

  useEffect(() => { if (authorized) void loadDashboard(); }, [authorized, loadDashboard]);

  async function reviewApplication(application: Application, approve: boolean) {
    setBusyId(application.id); setNotice(''); setError('');
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) { setError('Your session has expired. Please sign in again.'); setBusyId(''); return; }
    if (approve) {
      const { error: roleError } = await supabase.from('user_roles').upsert({ user_id: application.user_id, role: application.requested_role, status: 'active' }, { onConflict: 'user_id,role' });
      if (roleError) { setError(roleError.message); setBusyId(''); return; }
    }
    const { error: updateError } = await supabase.from('role_applications').update({ status: approve ? 'approved' : 'rejected', reviewed_by: userData.user.id, reviewed_at: new Date().toISOString() }).eq('id', application.id);
    if (updateError) setError(updateError.message);
    else { setNotice(approve ? 'Application approved and role activated.' : 'Application rejected.'); await loadDashboard(); }
    setBusyId('');
  }

  async function reviewProduct(product: Product, approve: boolean) {
    setBusyId(product.id); setNotice(''); setError('');
    const reason = rejectionReasons[product.id]?.trim() || '';
    if (!approve && reason.length < 8) { setError('Please provide a rejection reason of at least 8 characters.'); setBusyId(''); return; }
    const { error: updateError } = await supabase.from('products').update({ status: approve ? 'published' : 'rejected', is_active: approve, published_at: approve ? new Date().toISOString() : null, rejection_reason: approve ? null : reason }).eq('id', product.id);
    if (updateError) setError(updateError.message);
    else { setNotice(approve ? 'Product approved and published.' : 'Product rejected.'); await loadDashboard(); }
    setBusyId('');
  }

  async function signOut() { await supabase.auth.signOut(); window.location.href = '/'; }

  if (checking) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Checking administrator access…</div>;
  if (!authorized) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] p-5"><div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-sm"><div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-red-50 text-2xl text-[#D71920]">!</div><h1 className="mt-5 text-2xl font-black tracking-tight">Admin access required</h1><p className="mt-2 text-sm leading-6 text-[#777]">Sign in with an account that has an active Mercova administrator role to continue.</p><a href="/" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-sm font-bold text-white">Return to Mercova</a></div></div>;

  const nav = [{ id: 'overview', label: 'Overview', icon: '▦' }, { id: 'applications', label: 'Seller applications', icon: '♙', count: stats.applications }, { id: 'products', label: 'Product review', icon: '▣', count: stats.pendingProducts }, { id: 'users', label: 'Users & roles', icon: '◎' }] as const;
  return <div className="min-h-screen bg-[#f6f6f7] text-[#191919] lg:flex">
    <aside className="bg-[#171717] px-5 py-5 text-white lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
      <a href="/" className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#D71920] text-lg font-black">M</span><span className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#ef555a]">.</span></span></a>
      <p className="mt-10 hidden text-[10px] font-bold tracking-[.2em] text-white/35 lg:block">PLATFORM MANAGEMENT</p>
      <nav className="mt-5 flex gap-2 overflow-x-auto lg:flex-col">{nav.map(item => <button key={item.id} onClick={() => setSection(item.id)} className={'flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold transition ' + (section === item.id ? 'bg-[#D71920] text-white' : 'text-white/65 hover:bg-white/10 hover:text-white')}><span>{item.icon}</span><span>{item.label}</span>{'count' in item && item.count > 0 && <span className="ml-auto rounded-full bg-white/15 px-2 py-0.5 text-[10px]">{item.count}</span>}</button>)}</nav>
      <a href="/admin/commercial" className="mt-2 flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-white/65 transition hover:bg-white/10 hover:text-white"><span>◈</span><span>Plans & storefronts</span></a>
      <a href="/admin/platform-payments" className="mt-2 flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-white/65 transition hover:bg-white/10 hover:text-white"><span>₦</span><span>Platform payments</span></a>
      <a href="/admin/orders" className="mt-2 flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-white/65 transition hover:bg-white/10 hover:text-white"><span>⚑</span><span>Order disputes</span></a>
      <div className="mt-auto hidden border-t border-white/10 pt-5 lg:block"><p className="truncate text-xs font-semibold text-white/80">{email}</p><p className="mt-1 text-[10px] font-bold tracking-wider text-[#ff777b]">PLATFORM ADMIN</p><button onClick={signOut} className="mt-5 text-xs font-semibold text-white/55 hover:text-white">Sign out ↗</button></div>
    </aside>
    <main className="min-w-0 flex-1 p-5 sm:p-8 lg:ml-64 lg:p-10">
      <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">MERCOVA CONTROL CENTRE</p><h1 className="mt-2 text-3xl font-black tracking-[-.06em] sm:text-4xl">{section === 'overview' ? 'Platform overview' : section === 'applications' ? 'Seller applications' : section === 'products' ? 'Product review' : 'Users & roles'}<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">Manage your marketplace from one place.</p></div><div className="flex items-center gap-2"><a href="/" className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">View storefront ↗</a><button onClick={() => void loadDashboard()} className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Refresh</button></div></header>
      {notice && <p role="status" className="mt-6 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</p>}{error && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {section === 'overview' && <><div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[{ label: 'Registered users', value: stats.users, hint: 'Customer accounts' }, { label: 'Active vendors', value: stats.vendors, hint: 'Approved seller accounts' }, { label: 'Active suppliers', value: stats.suppliers, hint: 'Approved supplier accounts' }, { label: 'Total products', value: stats.products, hint: 'All catalogue listings' }, { label: 'Pending applications', value: stats.applications, hint: 'Need your review' }, { label: 'Products awaiting review', value: stats.pendingProducts, hint: 'Pending publication' }].map(card => <article key={card.label} className="rounded-2xl border border-black/[.05] bg-white p-5 shadow-[0_5px_24px_rgba(0,0,0,.025)]"><p className="text-xs font-semibold text-[#888]">{card.label}</p><p className="mt-3 text-4xl font-black tracking-tight">{card.value}</p><p className="mt-2 text-[11px] text-[#999]">{card.hint}</p></article>)}</div><div className="mt-8 grid gap-4 lg:grid-cols-2"><button onClick={() => setSection('applications')} className="rounded-2xl bg-[#191919] p-6 text-left text-white transition hover:-translate-y-1"><span className="text-xs font-bold text-[#ff8b8f]">ACTION REQUIRED</span><h2 className="mt-3 text-2xl font-bold">Review seller applications</h2><p className="mt-2 text-sm text-white/60">{stats.applications} applications waiting for a decision.</p></button><button onClick={() => setSection('products')} className="rounded-2xl bg-white p-6 text-left shadow-sm transition hover:-translate-y-1"><span className="text-xs font-bold text-[#D71920]">CATALOGUE</span><h2 className="mt-3 text-2xl font-bold">Review submitted products</h2><p className="mt-2 text-sm text-[#777]">{stats.pendingProducts} products awaiting publication.</p></button></div></>}
      {section === 'applications' && <div className="mt-8 space-y-4">{applications.length === 0 ? <div className="rounded-2xl bg-white p-10 text-center text-sm text-[#888]">No seller or supplier applications are waiting for review.</div> : applications.map(app => <article key={app.id} className="rounded-2xl border border-black/5 bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><span className="rounded-full bg-red-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#D71920]">{app.requested_role}</span><h3 className="mt-3 text-lg font-bold">{app.business_name}</h3><p className="mt-1 text-xs text-[#777]">{app.profiles?.full_name || 'Applicant'} · {app.contact_phone || 'No phone supplied'}</p></div><span className="text-[10px] text-[#999]">{new Date(app.created_at).toLocaleDateString()}</span></div>{app.business_description && <p className="mt-4 text-sm leading-6 text-[#666]">{app.business_description}</p>}<div className="mt-5 flex gap-2"><button disabled={busyId === app.id} onClick={() => void reviewApplication(app, true)} className="rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">{busyId === app.id ? 'Processing…' : 'Approve application'}</button><button disabled={busyId === app.id} onClick={() => void reviewApplication(app, false)} className="rounded-full border border-black/10 px-5 py-2.5 text-xs font-bold disabled:opacity-50">Reject</button></div></article>)}</div>}
      {section === 'products' && <div className="mt-8 space-y-4">{products.length === 0 ? <div className="rounded-2xl bg-white p-10 text-center text-sm text-[#888]">No products are waiting for review.</div> : products.map(product => {
        const cover = product.product_images?.slice().sort((a,b) => a.sort_order-b.sort_order)[0];
        const imageUrl = cover ? supabase.storage.from('product-images').getPublicUrl(cover.storage_path).data.publicUrl : product.external_image_url;
        return <article key={product.id} className="grid gap-4 rounded-2xl border border-black/5 bg-white p-5 sm:grid-cols-[112px_minmax(0,1fr)]">
          {imageUrl ? <img src={imageUrl} alt={product.name} className="h-28 w-28 rounded-xl bg-gray-100 object-cover" /> : <div className="grid h-28 w-28 place-items-center rounded-xl bg-gray-100 text-[10px] text-gray-400">No image</div>}
          <div className="min-w-0"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-wider text-[#D71920]">{product.owner_role} listing · {money(Number(product.price))}</p><h3 className="mt-1 text-lg font-black">{product.name}</h3><p className="mt-1 text-[10px] text-[#999]">Submitted {new Date(product.created_at).toLocaleDateString()}</p></div><span className="rounded-full bg-amber-50 px-3 py-1.5 text-[10px] font-bold text-amber-800">Pending review</span></div>
          <p className="mt-3 whitespace-pre-wrap text-xs leading-5 text-[#666]">{product.short_description || product.description || 'No product description supplied.'}</p>
          <label className="mt-3 block text-[10px] font-bold">Rejection reason (required when rejecting)<textarea rows={2} maxLength={1000} value={rejectionReasons[product.id] ?? ''} onChange={(event) => setRejectionReasons((current) => ({ ...current, [product.id]: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-2.5 text-xs font-normal" placeholder="Explain what the vendor must correct." /></label>
          <div className="mt-3 flex flex-wrap gap-2"><button disabled={busyId === product.id} onClick={() => void reviewProduct(product, true)} className="rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50">Approve and publish</button><button disabled={busyId === product.id} onClick={() => void reviewProduct(product, false)} className="rounded-full border border-red-200 px-5 py-2.5 text-xs font-bold text-[#D71920] disabled:opacity-50">Reject listing</button></div></div>
        </article>;
      })}</div>}
      {section === 'users' && <div className="mt-8 rounded-2xl bg-white p-6"><h2 className="text-lg font-bold">Role summary</h2><p className="mt-2 text-sm leading-6 text-[#777]">Mercova uses one account per person. Customer access is created automatically; vendor and supplier access is activated after an administrator approves an application.</p><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-[#f7f7f7] p-4"><p className="text-xs text-[#777]">Customers / profiles</p><p className="mt-2 text-2xl font-black">{stats.users}</p></div><div className="rounded-xl bg-[#f7f7f7] p-4"><p className="text-xs text-[#777]">Active vendors</p><p className="mt-2 text-2xl font-black">{stats.vendors}</p></div><div className="rounded-xl bg-[#f7f7f7] p-4"><p className="text-xs text-[#777]">Active suppliers</p><p className="mt-2 text-2xl font-black">{stats.suppliers}</p></div></div></div>}
    </main>
  </div>;
}
