import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import AuthDialog from '../components/AuthDialog';
import { supabase } from '../lib/supabase';
import SellerStoreSettings from './SellerStoreSettings';
import SellerPlanCenter from './SellerPlanCenter';
import SellerPaymentSettings from './SellerPaymentSettings';
import SellerCJIntegration from './SellerCJIntegration';
import SellerProductManager from './SellerProductManager';

type SellerRole = 'vendor' | 'supplier';
type Category = { id: string; name: string };
type SellerProduct = { id: string; name: string; slug: string; price: number; stock_quantity: number | null; status: string; created_at: string; categories: { name: string } | null };
type RoleApplication = { id: string; requested_role: SellerRole; business_name: string; status: string; created_at: string; admin_note?: string | null };
type SellerSubscription = { status: string; current_period_end: string | null; plan: { name: string; slug: string; max_products: number | null } | null };
type ManualVariant = { variant_label: string; option_values: Record<string, string>; price: null; stock_quantity: null; image_url: null; is_active: true; sort_order: number };
type SellerFinanceSummary = { paid_orders: number; gross_sales_ngn: number; buyer_shipping_collected_ngn: number; known_supplier_product_cost_ngn: number; supplier_shipping_quote_ngn: number; costed_item_lines: number; uncosted_item_lines: number };
type SellerLedgerEntry = { id: string; order_number: string; entry_type: 'product_sale_confirmed' | 'shipping_collected_confirmed'; amount: number; currency: string; source: string; created_at: string };



export default function SellerDashboard() {
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<SellerRole | null>(null);
  const [application, setApplication] = useState<RoleApplication | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<SellerProduct[]>([]);
  const [subscription, setSubscription] = useState<SellerSubscription | null>(null);
  const [storefrontSlug, setStorefrontSlug] = useState<string | null>(null);
  const [finance, setFinance] = useState<SellerFinanceSummary | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<SellerLedgerEntry[]>([]);
  const [authOpen, setAuthOpen] = useState(false);
  const [section, setSection] = useState<'overview' | 'products' | 'add' | 'store' | 'plans' | 'payment' | 'supplier'>('overview');
  const [applicationRole, setApplicationRole] = useState<SellerRole>('vendor');
  const [businessName, setBusinessName] = useState('');
  const [businessDescription, setBusinessDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [appBusy, setAppBusy] = useState(false);
  const [appError, setAppError] = useState('');
  const [appNotice, setAppNotice] = useState('');
  const [productName, setProductName] = useState('');
  const [sku, setSku] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [price, setPrice] = useState('');
  const [compareAtPrice, setCompareAtPrice] = useState('');
  const [stock, setStock] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [variantLines, setVariantLines] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [productBusy, setProductBusy] = useState(false);
  const [productError, setProductError] = useState('');
  const [productNotice, setProductNotice] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);

  const loadProducts = useCallback(async (ownerId: string) => {
    const { data, error } = await supabase
      .from('products')
      .select('id,name,slug,price,stock_quantity,status,created_at,categories(name)')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) { setProductError(error.message); return; }
    setProducts((data ?? []) as unknown as SellerProduct[]);
  }, []);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      setUserId(null);
      setEmail('');
      setRole(null);
      setApplication(null);
      setProducts([]);
      setSubscription(null);
      setStorefrontSlug(null);
      setLoading(false);
      return;
    }

    const user = authData.user;
    setUserId(user.id);
    setEmail(user.email ?? '');
    const [roleResult, applicationResult, subscriptionResult, storefrontResult, financeResult, ledgerResult] = await Promise.all([
      supabase.from('user_roles').select('role').eq('user_id', user.id).eq('status', 'active').in('role', ['vendor', 'supplier']),
      supabase.from('role_applications').select('id,requested_role,business_name,status,created_at,admin_note').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('seller_subscriptions').select('status,current_period_end,plan:subscription_plans(name,slug,max_products)').eq('owner_id', user.id).maybeSingle(),
      supabase.from('seller_stores').select('slug,status').eq('owner_id', user.id).maybeSingle(),
      supabase.from('seller_financial_summary').select('*').maybeSingle(),
      supabase.from('seller_financial_ledger_entries').select('id,order_number,entry_type,amount,currency,source,created_at').order('created_at', { ascending: false }).limit(8),
    ]);
    if (roleResult.error) {
      setAppError(roleResult.error.message);
      setLoading(false);
      return;
    }
    const activeRole = roleResult.data?.find((item) => item.role === 'vendor' || item.role === 'supplier')?.role as SellerRole | undefined;
    setRole(activeRole ?? null);
    setApplication((applicationResult.data as RoleApplication | null) ?? null);
    setSubscription((subscriptionResult.data ?? null) as unknown as SellerSubscription | null);
    setStorefrontSlug(storefrontResult.data?.status === 'published' && storefrontResult.data.slug ? storefrontResult.data.slug : null);
    setFinance((financeResult.data ?? null) as SellerFinanceSummary | null);
    setLedgerEntries((ledgerResult.data ?? []) as SellerLedgerEntry[]);
    if (financeResult.error) setProductError(financeResult.error.message);
    if (ledgerResult.error) setProductError(ledgerResult.error.message);
    if (storefrontResult.error) setProductError(storefrontResult.error.message);
    if (subscriptionResult.error) setProductError(subscriptionResult.error.message);

    if (activeRole) {
      const [categoryResult] = await Promise.all([
        supabase.from('categories').select('id,name').eq('is_active', true).order('sort_order', { ascending: true }),
        loadProducts(user.id),
      ]);
      if (categoryResult.error) setProductError(categoryResult.error.message);
      else setCategories((categoryResult.data ?? []) as Category[]);
      const firstCategoryId = categoryResult.data?.[0]?.id;
      if (firstCategoryId) setCategoryId((current) => current || firstCategoryId);
    }
    setLoading(false);
  }, [loadProducts]);

  useEffect(() => {
    void loadWorkspace();
    const { data: listener } = supabase.auth.onAuthStateChange(() => {
      window.setTimeout(() => { void loadWorkspace(); }, 0);
    });
    return () => listener.subscription.unsubscribe();
  }, [loadWorkspace]);

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppError('');
    setAppNotice('');
    if (!userId) { setAuthOpen(true); return; }
    setAppBusy(true);
    const { data, error } = await supabase.from('role_applications').insert({
      user_id: userId,
      requested_role: applicationRole,
      business_name: businessName.trim(),
      business_description: businessDescription.trim() || null,
      contact_phone: phone.trim() || null,
      status: 'pending',
    }).select('id,requested_role,business_name,status,created_at,admin_note').single();
    if (error) setAppError(error.message);
    else {
      setApplication(data as RoleApplication);
      setAppNotice('Your application has been submitted. Mercova will review it before seller tools are unlocked.');
      setBusinessName('');
      setBusinessDescription('');
      setPhone('');
    }
    setAppBusy(false);
  }

  function choosePhotos(event: ChangeEvent<HTMLInputElement>) {
    setProductError('');
    const files = Array.from(event.target.files ?? []);
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
    if (files.length > 5) {
      setProductError('Please choose no more than five product images.');
      event.target.value = '';
      setPhotos([]);
      return;
    }
    const invalid = files.find((file) => !allowed.includes(file.type) || file.size > 10 * 1024 * 1024);
    if (invalid) {
      setProductError('Choose JPG, PNG, WebP or AVIF images no larger than 10 MB each. If your phone offers a format the browser cannot upload, choose its most compatible photo option.');
      event.target.value = '';
      setPhotos([]);
      return;
    }
    setPhotos(files);
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProductError('');
    setProductNotice('');
    if (!userId || !role) { setProductError('Your seller session is not active. Please sign in again.'); return; }
    if (!subscription || subscription.status !== 'active' || (subscription.current_period_end !== null && new Date(subscription.current_period_end).getTime() <= Date.now())) { setProductError('Your seller subscription is not active. Open Plans & Billing to review it.'); setSection('plans'); return; }
    const listingLimit = subscription.plan?.max_products ?? null;
    const activeListingCount = products.filter((item) => item.status !== 'archived').length;
    if (listingLimit !== null && activeListingCount >= listingLimit) { setProductError('Your ' + (subscription.plan?.name ?? 'current') + ' plan allows up to ' + listingLimit + ' active listings. Archive a listing or request an upgrade.'); setSection('plans'); return; }
    if (photos.length === 0) { setProductError('Add at least one clear product photo before submitting.'); return; }
    const numericPrice = Number(price);
    const numericCompare = compareAtPrice.trim() ? Number(compareAtPrice) : null;
    const numericStock = stock.trim() ? Number(stock) : null;
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) { setProductError('Enter a valid product price greater than zero.'); return; }
    if (numericCompare !== null && (!Number.isFinite(numericCompare) || numericCompare < numericPrice)) { setProductError('The previous price must be equal to or higher than the current price.'); return; }
    if (numericStock !== null && (!Number.isInteger(numericStock) || numericStock < 0)) { setProductError('Stock quantity must be a whole number of zero or more.'); return; }
    const manualVariants: ManualVariant[] = [];
    const variantLinesInput = variantLines.split('\n').map((line) => line.trim()).filter(Boolean);
    for (const [index, line] of variantLinesInput.entries()) {
      const options: Record<string, string> = {};
      for (const part of line.split('|')) {
        const separator = part.indexOf(':');
        if (separator < 1 || !part.slice(separator + 1).trim()) { setProductError('Variant format: Size: Small | Colour: Red — add one complete variant combination per line.'); return; }
        const key = part.slice(0, separator).trim().slice(0, 60);
        const value = part.slice(separator + 1).trim().slice(0, 100);
        if (!key || !value || options[key]) { setProductError('Each variant line needs unique option names and values.'); return; }
        options[key] = value;
      }
      const label = Object.entries(options).map(([key, value]) => key + ': ' + value).join(' · ');
      manualVariants.push({ variant_label: label.slice(0, 180), option_values: options, price: null, stock_quantity: null, image_url: null, is_active: true, sort_order: index });
    }
    if (manualVariants.length > 100) { setProductError('A product can have no more than 100 variant combinations.'); return; }

    setProductBusy(true);
    let createdProductId = '';
    const uploadedPaths: string[] = [];
    try {
      const slugBase = productName.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
      const slug = slugBase + '-' + crypto.randomUUID().slice(0, 8);
      const { data: created, error: createError } = await supabase.from('products').insert({
        owner_id: userId,
        created_by: userId,
        owner_role: role,
        category_id: categoryId || null,
        name: productName.trim(),
        slug,
        sku: sku.trim() || null,
        short_description: shortDescription.trim() || null,
        description: description.trim() || null,
        price: numericPrice,
        compare_at_price: numericCompare,
        currency: 'NGN',
        stock_quantity: numericStock,
        status: 'draft',
        is_active: true,
      }).select('id').single();
      if (createError) throw createError;
      createdProductId = created.id as string;
      if (manualVariants.length) {
        const { error: variantError } = await supabase.from('product_variants').insert(manualVariants.map((variant) => ({ ...variant, product_id: createdProductId })));
        if (variantError) throw new Error('The product was created, but its variants could not be saved: ' + variantError.message);
      }

      const imageRows: { product_id: string; storage_path: string; alt_text: string; sort_order: number }[] = [];
      for (const [index, file] of photos.entries()) {
        const safeName = file.name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').slice(-80);
        const path = userId + '/' + createdProductId + '/' + crypto.randomUUID() + '-' + safeName;
        const { error: uploadError } = await supabase.storage.from('product-images').upload(path, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: file.type,
        });
        if (uploadError) throw uploadError;
        uploadedPaths.push(path);
        imageRows.push({ product_id: createdProductId, storage_path: path, alt_text: productName.trim(), sort_order: index });
      }

      const { error: imageRowsError } = await supabase.from('product_images').insert(imageRows);
      if (imageRowsError) throw imageRowsError;

      const { error: submitError } = await supabase.from('products').update({ status: 'pending_review' }).eq('id', createdProductId);
      if (submitError) throw submitError;

      setProductNotice('Product submitted successfully. It will appear in the public catalogue after Mercova approves it.');
      setProductName('');
      setSku('');
      setPrice('');
      setCompareAtPrice('');
      setStock('');
      setShortDescription('');
      setDescription('');
      setVariantLines('');
      setPhotos([]);
      if (photoInput.current) photoInput.current.value = '';
      setSection('products');
      await loadProducts(userId);
    } catch (caught) {
      if (uploadedPaths.length) await supabase.storage.from('product-images').remove(uploadedPaths);
      if (createdProductId) await supabase.from('products').delete().eq('id', createdProductId);
      setProductError(caught instanceof Error ? caught.message : 'We could not save this listing. Please try again.');
    } finally {
      setProductBusy(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    window.location.href = '/';
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Preparing your Mercova seller workspace…</div>;

  if (!userId) return (
    <div className="min-h-screen bg-[#f7f7f8] px-4 py-10 sm:px-8">
      <div className="mx-auto max-w-3xl">
        <a href="/" className="inline-flex items-center gap-2 text-sm font-black tracking-tight"><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#D71920] text-white">M</span>mercova<span className="text-[#D71920]">.</span></a>
        <div className="mt-10 overflow-hidden rounded-[2rem] bg-[#181818] text-white">
          <div className="px-7 py-12 sm:px-12 sm:py-16"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#ff999d]">SELL ON MERCOVA</p><h1 className="mt-4 max-w-xl text-4xl font-semibold leading-tight tracking-[-.06em] sm:text-6xl">Put your products in front of more people.</h1><p className="mt-5 max-w-xl text-sm leading-7 text-white/65">Create your account, apply to become a vendor or supplier, and manage your product listings after approval.</p><button type="button" onClick={() => setAuthOpen(true)} className="mt-8 rounded-full bg-[#D71920] px-7 py-4 text-sm font-bold text-white">Sign in or create account</button></div>
        </div>
      </div>
      {authOpen && <AuthDialog onClose={() => { setAuthOpen(false); void loadWorkspace(); }} />}
    </div>
  );

  if (!role) return (
    <div className="min-h-screen bg-[#f7f7f8] px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl">
        <header className="flex items-center justify-between"><a href="/" className="text-xl font-black tracking-tight">mercova<span className="text-[#D71920]">.</span></a><button type="button" onClick={signOut} className="rounded-full border border-black/10 bg-white px-4 py-2 text-xs font-bold">Sign out</button></header>
        <div className="mt-8 rounded-[2rem] bg-white p-6 shadow-sm sm:p-10">
          <p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">SELLER & SUPPLIER ACCESS</p>
          <h1 className="mt-3 text-3xl font-black tracking-[-.06em] sm:text-5xl">Grow with Mercova.</h1>
          <p className="mt-3 max-w-xl text-sm leading-7 text-[#777]">Apply for a seller or supplier workspace. Your account will remain a customer account until the Mercova team reviews and approves your application.</p>
          {application?.status === 'pending' ? <div className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-5"><p className="text-sm font-extrabold text-amber-900">Application under review</p><p className="mt-2 text-xs leading-6 text-amber-800">Your request to join as a {application.requested_role} for <strong>{application.business_name}</strong> was received on {new Date(application.created_at).toLocaleDateString()}.</p><p className="mt-3 text-xs text-amber-800">Seller tools will unlock after approval.</p></div> : <form onSubmit={submitApplication} className="mt-8 space-y-5">
            {application?.status === 'rejected' && <p className="rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">Your previous application was not approved. You can submit an updated application below.</p>}
            <div className="grid gap-3 sm:grid-cols-2"><button type="button" onClick={() => setApplicationRole('vendor')} className={'rounded-2xl border p-5 text-left transition ' + (applicationRole === 'vendor' ? 'border-[#D71920] bg-red-50' : 'border-black/10')}><span className="text-xs font-extrabold">VENDOR</span><p className="mt-2 text-xs leading-5 text-[#777]">You sell products directly to customers.</p></button><button type="button" onClick={() => setApplicationRole('supplier')} className={'rounded-2xl border p-5 text-left transition ' + (applicationRole === 'supplier' ? 'border-[#D71920] bg-red-50' : 'border-black/10')}><span className="text-xs font-extrabold">SUPPLIER</span><p className="mt-2 text-xs leading-5 text-[#777]">You supply products for buyers and businesses.</p></button></div>
            <label className="block text-xs font-bold">Business name<input required maxLength={120} value={businessName} onChange={(event) => setBusinessName(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Your registered or trading name" /></label>
            <label className="block text-xs font-bold">Business description<textarea value={businessDescription} onChange={(event) => setBusinessDescription(event.target.value)} rows={4} maxLength={1200} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Tell us what you sell or supply." /></label>
            <label className="block text-xs font-bold">Contact phone (optional)<input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="+234..." /></label>
            {appError && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{appError}</p>}
            {appNotice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{appNotice}</p>}
            <button disabled={appBusy} type="submit" className="rounded-full bg-[#D71920] px-7 py-3.5 text-sm font-bold text-white disabled:opacity-60">{appBusy ? 'Submitting…' : 'Submit application'}</button>
          </form>}
        </div>
      </div>
    </div>
  );

  const counts = {
    total: products.length,
    active: products.filter((item) => item.status !== 'archived').length,
    published: products.filter((item) => item.status === 'published').length,
    pending: products.filter((item) => item.status === 'pending_review').length,
    drafts: products.filter((item) => item.status === 'draft' || item.status === 'rejected').length,
  };

  return (
    <div className="min-h-screen bg-[#f6f6f7] text-[#191919] lg:flex">
      <aside className="sticky top-0 z-50 bg-[#171717] px-5 py-4 text-white lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col lg:px-6 lg:py-6">
        <a href="/" className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#D71920] text-lg font-black">M</span><span className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#ef555a]">.</span></span></a>
        <p className="mt-3 hidden text-[10px] font-bold tracking-[.2em] text-white/40 lg:block">SELLER WORKSPACE</p>
        <nav className="mt-2 flex gap-2 overflow-x-auto lg:mt-4 lg:flex-col">{[{ id: 'overview', label: 'Overview', symbol: '▦' }, { id: 'products', label: 'My products', symbol: '▣' }, { id: 'add', label: 'Add product', symbol: '+' }, { id: 'store', label: 'My storefront', symbol: '⌂' }, { id: 'plans', label: 'Plans & billing', symbol: '◈' }, { id: 'payment', label: 'Payment settings', symbol: '₦' }, { id: 'supplier', label: 'Supplier integrations', symbol: '⇄' }].map((item) => <button key={item.id} type="button" onClick={() => setSection(item.id as 'overview' | 'products' | 'add' | 'store' | 'plans' | 'payment' | 'supplier')} className={'flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold transition ' + (section === item.id ? 'bg-[#D71920] text-white' : 'text-white/65 hover:bg-white/10 hover:text-white')}><span>{item.symbol}</span>{item.label}</button>)}</nav>
        <a href="/seller/orders" className="mt-1 flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold text-white/65 transition hover:bg-white/10 hover:text-white"><span>▤</span>Orders & fulfilment</a>
        <div className="mt-6 hidden border-t border-white/10 pt-5 lg:mt-auto lg:block"><p className="truncate text-xs font-semibold text-white/80">{email}</p><p className="mt-1 text-[10px] font-bold tracking-wider text-[#ff888c]">{role.toUpperCase()}</p><button type="button" onClick={signOut} className="mt-5 text-xs font-semibold text-white/55 hover:text-white">Sign out ↗</button></div>
      </aside>

      <main className="min-w-0 flex-1 p-4 sm:p-7 lg:ml-64 lg:p-10">
        <header className="seller-workspace-header sticky top-[174px] z-40 -mx-4 border-b border-black/[.06] bg-[#f6f6f7]/95 px-4 py-3 backdrop-blur-xl sm:-mx-7 sm:px-7 lg:sticky lg:top-0 lg:z-40 lg:mx-0 lg:border-b lg:border-black/[.06] lg:bg-[#f6f6f7]/95 lg:px-0 lg:py-4 lg:backdrop-blur-xl flex flex-wrap items-start justify-between gap-4"><div><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">MERCOVA BUSINESS</p><h1 className="mt-2 text-3xl font-black tracking-[-.06em] sm:text-4xl">{section === 'overview' ? 'Your workspace' : section === 'products' ? 'My products' : section === 'add' ? 'Add a product' : section === 'store' ? 'My storefront' : section === 'payment' ? 'Payment settings' : section === 'supplier' ? 'Supplier integrations' : 'Plans & billing'}<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">Manage your Mercova listings and submissions.</p></div><div className="flex gap-2">{storefrontSlug ? <a href={"/store/" + encodeURIComponent(storefrontSlug)} target="_blank" rel="noreferrer" className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">View storefront ↗</a> : <button type="button" onClick={() => setSection("store")} className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">Set up storefront ↗</button>}<button type="button" onClick={() => { if (userId) void loadProducts(userId); }} className="rounded-full bg-[#D71920] px-4 py-2.5 text-xs font-bold text-white">Refresh</button></div></header>

        {productError && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{productError}</p>}
        {productNotice && <p role="status" className="mt-6 rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{productNotice}</p>}
        {section === 'overview' && <><div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{ label: 'Total listings', value: counts.total, hint: 'Products in your workspace' }, { label: 'Published', value: counts.published, hint: 'Visible in the marketplace' }, { label: 'Under review', value: counts.pending, hint: 'Waiting for Mercova approval' }, { label: 'Draft / action needed', value: counts.drafts, hint: 'Not visible to customers' }, { label: 'Plan listing usage', value: counts.active + ' / ' + (subscription?.plan?.max_products ?? '∞'), hint: (subscription?.plan?.name ?? 'Plan unavailable') + ' allowance' }].map((item) => <article key={item.label} className="rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm"><p className="text-xs font-semibold text-[#888]">{item.label}</p><p className="mt-3 text-4xl font-black">{item.value}</p><p className="mt-2 text-[10px] text-[#999]">{item.hint}</p></article>)}</div><section className="mt-7 rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">SELLER FINANCIAL OVERVIEW</p><h2 className="mt-2 text-xl font-black">Paid order performance</h2><p className="mt-1 text-xs text-[#888]">Confirmed buyer payments only · NGN</p></div><a href="/seller/orders" className="rounded-full border border-black/10 px-4 py-2 text-[10px] font-bold">View orders</a></div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[{label:'Paid orders',value:Number(finance?.paid_orders ?? 0).toLocaleString('en-NG')},{label:'Product sales',value:'₦'+Number(finance?.gross_sales_ngn ?? 0).toLocaleString('en-NG',{maximumFractionDigits:2})},{label:'Shipping collected',value:'₦'+Number(finance?.buyer_shipping_collected_ngn ?? 0).toLocaleString('en-NG',{maximumFractionDigits:2})},{label:'Known product cost + freight quote',value:'₦'+(Number(finance?.known_supplier_product_cost_ngn ?? 0)+Number(finance?.supplier_shipping_quote_ngn ?? 0)).toLocaleString('en-NG',{maximumFractionDigits:2})}].map((item)=><article key={item.label} className="rounded-xl bg-[#f8f8f8] p-4"><p className="text-[10px] font-semibold text-[#888]">{item.label}</p><p className="mt-2 text-xl font-black">{item.value}</p></article>)}
          </div>
          <p className="mt-4 text-[10px] leading-5 text-[#888]">Supplier product costs are snapshots from orders placed after this phase is enabled. Manual products and older orders may not have supplier-cost data. Freight quotes are recorded when CJ orders are created; they are not proof of the final amount paid to CJ. This is an operating summary, not a payout balance: refunds, taxes, platform charges and external CJ payments are not automatically deducted.</p>
        </section>
        <section className="mt-7 overflow-hidden rounded-2xl border border-black/[.05] bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[.06] p-5 sm:p-6"><div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">FINANCIAL ACTIVITY</p><h2 className="mt-2 text-xl font-black">Confirmed order ledger</h2><p className="mt-1 text-xs text-[#888]">Immutable entries created when you or Mercova confirms a buyer's payment.</p></div><span className="rounded-full bg-[#f7f7f7] px-3 py-2 text-[9px] font-bold text-[#777]">Latest 8 entries</span></div>
          {ledgerEntries.length ? <div className="divide-y divide-black/[.05]">{ledgerEntries.map((entry) => <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6"><div className="min-w-0"><p className="text-xs font-extrabold">{entry.entry_type === 'product_sale_confirmed' ? 'Product sale confirmed' : 'Shipping collected confirmed'}</p><p className="mt-1 text-[10px] text-[#888]">Order {entry.order_number} · {new Date(entry.created_at).toLocaleString()}</p><p className="mt-1 text-[9px] text-[#aaa]">{entry.source === 'admin_payment_confirmation' ? 'Mercova admin confirmed' : 'Seller confirmed'} · Manual payment verification</p></div><p className="shrink-0 text-sm font-black">{entry.currency.trim()} {Number(entry.amount).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2})}</p></div>)}</div> : <div className="p-8 text-center"><p className="text-sm font-bold">No confirmed payment entries yet.</p><p className="mt-2 text-xs leading-5 text-[#888]">Once a buyer reports payment and you confirm receipt, the sale and shipping entries will appear here.</p></div>}
          <p className="border-t border-black/[.06] px-5 py-3 text-[10px] leading-5 text-[#888] sm:px-6">These are seller/admin-confirmed payment records, not independent bank or Paystack settlement confirmations. Refund reversals, fees, commissions and payouts are not included yet.</p>
        </section>
        <div className="mt-7 grid gap-4 xl:grid-cols-2"><button type="button" onClick={() => setSection('add')} className="rounded-2xl bg-[#181818] p-6 text-left text-white transition hover:-translate-y-1"><span className="text-xs font-bold text-[#ff9296]">GROW YOUR STORE</span><h2 className="mt-3 text-2xl font-bold">Add a new product</h2><p className="mt-2 text-sm text-white/60">Upload photos, set your price and send your listing for review.</p></button><button type="button" onClick={() => setSection('products')} className="rounded-2xl bg-white p-6 text-left shadow-sm transition hover:-translate-y-1"><span className="text-xs font-bold text-[#D71920]">YOUR CATALOGUE</span><h2 className="mt-3 text-2xl font-bold">Manage product listings</h2><p className="mt-2 text-sm text-[#777]">Check publication status and stock details for your products.</p></button></div></>}

        {section === 'store' && userId && <SellerStoreSettings ownerId={userId} defaultName={application?.business_name ?? ''} />}
        {section === 'supplier' && <SellerCJIntegration ownerRole={role} onProductCreated={() => { setSection('products'); if (userId) void loadProducts(userId); }} />}
        {section === 'plans' && userId && <SellerPlanCenter ownerId={userId} listingCount={counts.active} />}
        {section === 'payment' && userId && <SellerPaymentSettings ownerId={userId} />}

        {section === 'products' && userId && <SellerProductManager ownerId={userId} onChanged={() => { if (userId) void loadProducts(userId); }} />}

        {section === 'add' && subscription?.plan?.max_products !== null && counts.active >= (subscription?.plan?.max_products ?? 0) ? <div className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-6"><p className="text-sm font-extrabold text-amber-900">You have reached your listing limit.</p><p className="mt-2 text-xs leading-6 text-amber-800">Your {subscription?.plan?.name ?? 'current'} plan allows {subscription?.plan?.max_products ?? 0} active listings. Archive an existing listing or request an upgrade to add more.</p><button type="button" onClick={() => setSection('plans')} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white">View plans & billing</button></div> : null}
        {section === 'add' && !(subscription?.plan?.max_products !== null && counts.active >= (subscription?.plan?.max_products ?? 0)) && <form onSubmit={submitProduct} className="mt-8 rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm sm:p-8">
          <div className="mb-6"><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">NEW LISTING</p><h2 className="mt-2 text-xl font-black">Product information</h2><p className="mt-1 text-xs leading-5 text-[#888]">Listings are checked by Mercova before they become visible to customers.</p></div>
          <div className="grid gap-5 md:grid-cols-2">
            <label className="block text-xs font-bold md:col-span-2">Product name<input required minLength={2} maxLength={140} value={productName} onChange={(event) => setProductName(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="e.g. Premium leather travel bag" /></label>
            <label className="block text-xs font-bold">Category<select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-sm outline-none focus:border-[#D71920]"><option value="">Choose a category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <label className="block text-xs font-bold">SKU (optional)<input value={sku} onChange={(event) => setSku(event.target.value)} maxLength={80} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Your stock reference" /></label>
            <label className="block text-xs font-bold">Selling price (₦)<input required type="number" min="1" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="25000" /></label>
            <label className="block text-xs font-bold">Previous price (₦, optional)<input type="number" min="0" step="0.01" value={compareAtPrice} onChange={(event) => setCompareAtPrice(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="30000" /></label>
            <label className="block text-xs font-bold">Available quantity (optional)<input type="number" min="0" step="1" value={stock} onChange={(event) => setStock(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Leave blank if not tracked" /></label>
            <label className="block text-xs font-bold md:col-span-2">Short description<input maxLength={220} value={shortDescription} onChange={(event) => setShortDescription(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="A clear one-line summary of the product" /></label>
            <label className="block text-xs font-bold md:col-span-2">Full description<textarea rows={5} maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Describe materials, size, usage, condition, included items and other important details." /></label>
            <label className="block text-xs font-bold md:col-span-2">Product variants / options (optional)<textarea rows={4} maxLength={12000} value={variantLines} onChange={(event) => setVariantLines(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder={'Size: Small | Colour: Red\nSize: Medium | Colour: Red\nSize: Small | Colour: Blue'} /><span className="mt-2 block text-[10px] font-normal leading-5 text-[#888]">Add one selectable combination per line. Example: Size: Small | Colour: Red. Buyers must choose a variant before adding the product to their bag.</span></label>
            <div className="md:col-span-2"><label className="block text-xs font-bold">Product photos <span className="font-normal text-[#888]">(1–5 images, maximum 10 MB each)</span></label><div className="mt-2 rounded-2xl border border-dashed border-black/20 bg-[#fafafa] p-5"><input ref={photoInput} type="file" accept="image/*" multiple onChange={choosePhotos} className="block w-full text-xs text-[#555] file:mr-3 file:rounded-full file:border-0 file:bg-red-50 file:px-4 file:py-2.5 file:text-xs file:font-bold file:text-[#D71920]" /><p className="mt-3 text-[10px] leading-5 text-[#999]">Use clear, well-lit photos of the actual product. Choose images from your computer or your phone’s photo gallery. JPG, PNG, WebP and AVIF are supported.</p>{photos.length > 0 && <p className="mt-2 text-xs font-bold text-[#555]">{photos.length} image{photos.length > 1 ? 's' : ''} selected: {photos.map((file) => file.name).join(', ')}</p>}</div></div>
          </div>
          {productError && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{productError}</p>}
          {productNotice && <p role="status" className="mt-5 rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{productNotice}</p>}
          <div className="mt-6 flex flex-wrap gap-3"><button disabled={productBusy} type="submit" className="rounded-full bg-[#D71920] px-7 py-3.5 text-sm font-bold text-white disabled:opacity-60">{productBusy ? 'Uploading and submitting…' : 'Submit product for review'}</button><button type="button" disabled={productBusy} onClick={() => setSection('products')} className="rounded-full border border-black/10 px-6 py-3.5 text-sm font-bold">Cancel</button></div>
        </form>}
      </main>
    </div>
  );
}
