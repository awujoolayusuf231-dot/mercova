import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type ImageRow = { id: string; storage_path: string; alt_text: string | null; sort_order: number };
type SourceRow = {
  id: string; source_price: number; source_currency: string; exchange_rate: number;
  exchange_rate_updated_at: string; margin_percent: number; auto_update_price: boolean;
  variant_data: unknown[]; external_product_id: string; catalogue_item_id: string | null;
  shipping_mode: 'seller_arranged' | 'included' | 'separate'; shipping_cost_usd: number;
  shipping_country_code: string | null; shipping_postal_code: string | null;
  shipping_quote_updated_at: string | null; shipping_quote_expires_at: string | null;
  shipping_method: string | null; shipping_eta: string | null;
};
type ProductRow = {
  id: string; name: string; slug: string; sku: string | null; category_id: string | null;
  short_description: string | null; description: string | null; price: number;
  compare_at_price: number | null; currency: string; stock_quantity: number | null;
  status: string; created_at: string; external_image_url: string | null;
  product_images: ImageRow[]; vendor_product_sources: SourceRow[];
};
type Category = { id: string; name: string };

const money = (value: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(value);
const statusStyle: Record<string, string> = {
  published: 'bg-green-50 text-green-700',
  pending_review: 'bg-amber-50 text-amber-800',
  rejected: 'bg-red-50 text-red-700',
  archived: 'bg-gray-100 text-gray-600',
  draft: 'bg-gray-100 text-gray-600',
};

export default function SellerProductManager({ ownerId, onChanged }: {
  ownerId: string; onChanged?: () => void;
}) {
  const [items, setItems] = useState<ProductRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refreshingShipping, setRefreshingShipping] = useState(false);
  const [shippingMode, setShippingMode] = useState<'included' | 'separate'>('separate');
  const [shippingCountryCode, setShippingCountryCode] = useState('NG');
  const [shippingPostalCode, setShippingPostalCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [price, setPrice] = useState('');
  const [compareAt, setCompareAt] = useState('');
  const [stock, setStock] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [externalImage, setExternalImage] = useState('');
  const [newPhotos, setNewPhotos] = useState<File[]>([]);
  const [margin, setMargin] = useState('30');
  const [autoPrice, setAutoPrice] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const [productsResult, categoriesResult] = await Promise.all([
      supabase.from('products')
        .select('id,name,slug,sku,category_id,short_description,description,price,compare_at_price,currency,stock_quantity,status,created_at,external_image_url,product_images(id,storage_path,alt_text,sort_order),vendor_product_sources(id,source_price,source_currency,exchange_rate,exchange_rate_updated_at,margin_percent,auto_update_price,variant_data,external_product_id,shipping_mode,shipping_cost_usd,catalogue_item_id,shipping_country_code,shipping_postal_code,shipping_quote_updated_at,shipping_quote_expires_at,shipping_method,shipping_eta)', { count: 'exact' })
        .eq('owner_id', ownerId).order('created_at', { ascending: false }).range(0, 23),
      supabase.from('categories').select('id,name').eq('is_active', true).order('sort_order'),
    ]);
    if (productsResult.error) setError(productsResult.error.message);
    else { setItems((productsResult.data ?? []) as unknown as ProductRow[]); setTotal(productsResult.count ?? productsResult.data?.length ?? 0); }
    if (categoriesResult.error) setError(categoriesResult.error.message);
    else setCategories((categoriesResult.data ?? []) as Category[]);
    setLoading(false);
  }, [ownerId]);

  useEffect(() => { void load(); }, [load]);

  async function loadMore() {
    if (loadingMore || items.length >= total) return;
    setLoadingMore(true);
    const from = items.length;
    const { data, error: queryError } = await supabase.from('products')
      .select('id,name,slug,sku,category_id,short_description,description,price,compare_at_price,currency,stock_quantity,status,created_at,external_image_url,product_images(id,storage_path,alt_text,sort_order),vendor_product_sources(id,source_price,source_currency,exchange_rate,exchange_rate_updated_at,margin_percent,auto_update_price,variant_data,external_product_id,shipping_mode,shipping_cost_usd,catalogue_item_id,shipping_country_code,shipping_postal_code,shipping_quote_updated_at,shipping_quote_expires_at,shipping_method,shipping_eta)')
      .eq('owner_id', ownerId).order('created_at', { ascending: false }).range(from, from + 23);
    if (queryError) setError(queryError.message);
    else setItems((current) => [...current, ...((data ?? []) as unknown as ProductRow[])]);
    setLoadingMore(false);
  }

  function startEdit(item: ProductRow) {
    const source = item.vendor_product_sources?.[0];
    setEditing(item);
    setName(item.name);
    setSku(item.sku ?? '');
    setCategoryId(item.category_id ?? '');
    setPrice(String(item.price));
    setCompareAt(item.compare_at_price == null ? '' : String(item.compare_at_price));
    setStock(item.stock_quantity == null ? '' : String(item.stock_quantity));
    setShortDescription(item.short_description ?? '');
    setDescription(item.description ?? '');
    setExternalImage(item.external_image_url ?? '');
    setMargin(String(source?.margin_percent ?? 30));
    setAutoPrice(Boolean(source?.auto_update_price));
    setShippingMode(source?.shipping_mode === 'included' ? 'included' : 'separate');
    setShippingCountryCode(source?.shipping_country_code || 'NG');
    setShippingPostalCode(source?.shipping_postal_code || '');
    setNewPhotos([]);
    setError('');
    setNotice('');
  }

  async function refreshCJShippingQuote() {
    if (!editing) return;
    const source = editing.vendor_product_sources?.[0];
    if (!source?.catalogue_item_id) {
      setError('This listing has no saved CJ catalogue link. Re-import it from the CJ supplier workspace to enable shipping quotes.');
      return;
    }
    if (!shippingPostalCode.trim()) {
      setError('Enter the destination postcode before refreshing the CJ shipping quote.');
      return;
    }
    setRefreshingShipping(true);
    setError('');
    setNotice('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('mercova-cj-supplier', {
        body: {
          action: 'quote_product_shipping',
          catalogueItemId: source.catalogue_item_id,
          destinationCountryCode: shippingCountryCode,
          postalCode: shippingPostalCode.trim(),
        },
      });
      if (invokeError) throw new Error(invokeError.message || 'CJ shipping quote service is unavailable.');
      if (data?.error) throw new Error(String(data.error));
      const quote = data as {
        shippingCostUSD: number; logisticName: string; shippingEta?: string;
        quotedAt: string; expiresAt: string; postalCode?: string | null;
        variantQuotes?: unknown[];
      };
      if (!Number.isFinite(Number(quote.shippingCostUSD)) || Number(quote.shippingCostUSD) <= 0 || !quote.expiresAt) {
        throw new Error('CJ did not return a valid shipping quote.');
      }
      const shippingFee = shippingMode === 'separate'
        ? Math.ceil((Number(quote.shippingCostUSD) * Number(source.exchange_rate)) / 10) * 10 : 0;
      const minimumManualPrice = (Number(source.source_price) + (shippingMode === 'included' ? Number(quote.shippingCostUSD) : 0)) * Number(source.exchange_rate);
      if (!source.auto_update_price && shippingMode === 'included' && Number(editing.price) < minimumManualPrice) {
        throw new Error('The refreshed included-shipping quote is higher than this manual selling price. Increase the product price, then refresh shipping again.');
      }
      const nextPrice = source.auto_update_price
        ? Math.ceil(((Number(source.source_price) + (shippingMode === 'included' ? Number(quote.shippingCostUSD) : 0)) * Number(source.exchange_rate) * (1 + Number(source.margin_percent) / 100)) / 10) * 10
        : editing.price;
      const { error: productError } = await supabase.from('products').update({
        price: nextPrice, shipping_mode: shippingMode, shipping_fee: shippingFee, shipping_country_code: shippingCountryCode, shipping_method: quote.logisticName,
        shipping_eta: quote.shippingEta || null, shipping_quote_updated_at: quote.quotedAt,
        shipping_quote_expires_at: quote.expiresAt,
      }).eq('id', editing.id).eq('owner_id', ownerId);
      if (productError) throw new Error('The CJ quote was calculated, but the product shipping details could not be updated: ' + productError.message);
      const { error: sourceError } = await supabase.from('vendor_product_sources').update({
        shipping_mode: shippingMode, shipping_cost_usd: quote.shippingCostUSD, shipping_country_code: shippingCountryCode, shipping_method: quote.logisticName,
        shipping_eta: quote.shippingEta || null, shipping_quotes: quote.variantQuotes ?? [],
        shipping_postal_code: quote.postalCode || source.shipping_postal_code,
        shipping_quote_updated_at: quote.quotedAt, shipping_quote_expires_at: quote.expiresAt,
      }).eq('id', source.id).eq('owner_id', ownerId);
      if (sourceError) throw new Error('Product shipping was refreshed, but the supplier quote record could not be updated: ' + sourceError.message);
      setNotice('CJ shipping quote refreshed. The updated product price and checkout shipping fee are saved.');
      await load();
      onChanged?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not refresh the CJ shipping quote.');
    } finally {
      setRefreshingShipping(false);
    }
  }

  function choosePhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.some((file) => !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type) || file.size > 10 * 1024 * 1024)) {
      setError('Images must be JPG, PNG, WebP or AVIF and no larger than 10 MB each.');
      event.target.value = '';
      return;
    }
    if ((editing?.product_images?.length ?? 0) + files.length > 5) {
      setError('A product can have no more than five images in total. Remove an existing image first.');
      event.target.value = '';
      return;
    }
    setNewPhotos(files);
    setError('');
  }

  async function removeImage(image: ImageRow) {
    if (!editing) return;
    setBusy(true);
    setError('');
    const { error: rowError } = await supabase.from('product_images').delete().eq('id', image.id).eq('product_id', editing.id);
    if (rowError) setError(rowError.message);
    else {
      await supabase.storage.from('product-images').remove([image.storage_path]);
      setEditing({ ...editing, product_images: editing.product_images.filter((row) => row.id !== image.id) });
      await load();
    }
    setBusy(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setError('');
    setNotice('');
    const numericPrice = Number(price);
    const numericCompare = compareAt.trim() ? Number(compareAt) : null;
    const numericStock = stock.trim() ? Number(stock) : null;
    const numericMargin = Number(margin);
    if (!name.trim() || name.trim().length < 2) { setError('Enter a product name with at least two characters.'); return; }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) { setError('Enter a valid selling price greater than zero.'); return; }
    if (numericCompare !== null && (!Number.isFinite(numericCompare) || numericCompare < numericPrice)) { setError('Previous price must be equal to or higher than the selling price.'); return; }
    if (numericStock !== null && (!Number.isInteger(numericStock) || numericStock < 0)) { setError('Stock must be a whole number of zero or more.'); return; }
    const source = editing.vendor_product_sources?.[0];
    if (source && (!Number.isFinite(numericMargin) || numericMargin < 0 || numericMargin > 1000)) { setError('Margin must be between 0 and 1000 percent.'); return; }
    if (source && !autoPrice) {
      const minimumCost = (Number(source.source_price) + (source.shipping_mode === 'included' ? Number(source.shipping_cost_usd ?? 0) : 0)) * Number(source.exchange_rate);
      if (numericPrice < minimumCost) { setError('Your manual selling price cannot be lower than supplier cost' + (source.shipping_mode === 'included' ? ' plus included shipping' : '') + '.'); return; }
    }
    setBusy(true);
    const finalPrice = source && autoPrice
      ? Math.ceil(((Number(source.source_price) + (source.shipping_mode === 'included' ? Number(source.shipping_cost_usd ?? 0) : 0)) * Number(source.exchange_rate) * (1 + numericMargin / 100)) / 10) * 10
      : numericPrice;
    if (numericCompare !== null && numericCompare < finalPrice) { setError('Previous price must be equal to or higher than the final selling price.'); return; }
    const { error: updateError } = await supabase.from('products').update({
      name: name.trim(), sku: sku.trim() || null, category_id: categoryId || null,
      short_description: shortDescription.trim() || null, description: description.trim() || null,
      price: finalPrice, compare_at_price: numericCompare, stock_quantity: numericStock,
      external_image_url: externalImage.trim() || null,
    }).eq('id', editing.id).eq('owner_id', ownerId);
    if (updateError) { setError(updateError.message); setBusy(false); return; }

    if (source) {
      const { error: sourceError } = await supabase.from('vendor_product_sources').update({
        margin_percent: numericMargin, auto_update_price: autoPrice,
      }).eq('id', source.id).eq('owner_id', ownerId);
      if (sourceError) { setError('Product details were saved, but supplier pricing settings could not be saved: ' + sourceError.message); setBusy(false); await load(); return; }
    }

    const uploaded: string[] = [];
    try {
      const imageRows: { product_id: string; storage_path: string; alt_text: string; sort_order: number }[] = [];
      for (const [index, file] of newPhotos.entries()) {
        const safeName = file.name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').slice(-80);
        const path = ownerId + '/' + editing.id + '/' + crypto.randomUUID() + '-' + safeName;
        const { error: uploadError } = await supabase.storage.from('product-images').upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type });
        if (uploadError) throw uploadError;
        uploaded.push(path);
        imageRows.push({ product_id: editing.id, storage_path: path, alt_text: name.trim(), sort_order: editing.product_images.length + index });
      }
      if (imageRows.length) {
        const { error: imageError } = await supabase.from('product_images').insert(imageRows);
        if (imageError) throw imageError;
      }
    } catch (caught) {
      if (uploaded.length) await supabase.storage.from('product-images').remove(uploaded);
      setError(caught instanceof Error ? caught.message : 'Product images could not be uploaded.');
      setBusy(false);
      await load();
      return;
    }

    setNotice(editing.status === 'published'
      ? 'Product changes saved and submitted for admin review. The listing will be hidden until it is approved again.'
      : 'Product changes saved. Its current publication status has been preserved.');
    setEditing(null);
    setNewPhotos([]);
    await load();
    onChanged?.();
    setBusy(false);
  }

  async function submitForReview(item: ProductRow) {
    if (!window.confirm('Submit this product to Mercova for review? It will become public only after approval.')) return;
    setBusy(true);
    setError('');
    const { error: submitError } = await supabase.from('products').update({ status: 'pending_review' }).eq('id', item.id).eq('owner_id', ownerId);
    if (submitError) setError(submitError.message);
    else setNotice(item.name + ' has been submitted for review. It will appear publicly after approval.');
    await load();
    onChanged?.();
    setBusy(false);
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading your product inventory…</div>;

  return (
    <div className="mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">YOUR MERCOVA INVENTORY</p><p className="mt-1 text-xs text-[#777]">Manual listings and CJ imports are managed together here. New listings and material edits require Mercova approval before appearing publicly.</p></div><button type="button" onClick={() => void load()} className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">Refresh inventory</button></div>
      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{notice}</p>}
      {editing && <form onSubmit={save} className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">EDIT PRODUCT</p><h2 className="mt-2 text-xl font-black">{editing.name}</h2><p className="mt-1 text-[10px] text-[#777]">Status: {editing.status.replace('_', ' ')} · Changes preserve the current publication status.</p></div><button type="button" onClick={() => setEditing(null)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-bold">Close editor</button></div>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <label className="text-xs font-bold md:col-span-2">Product name<input required value={name} onChange={(e) => setName(e.target.value)} maxLength={140} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold">Category<select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-2 w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-sm"><option value="">Choose category</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="text-xs font-bold">SKU<input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={80} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold">Selling price (₦)<input required type="number" min="1" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} disabled={Boolean(editing.vendor_product_sources?.[0] && autoPrice)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm disabled:bg-gray-50" /></label>
          <label className="text-xs font-bold">Previous price (₦)<input type="number" min="0" step="0.01" value={compareAt} onChange={(e) => setCompareAt(e.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold">Stock quantity<input type="number" min="0" step="1" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="Blank = not tracked" className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold md:col-span-2">Short description<input value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} maxLength={220} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold md:col-span-2">Full description<textarea rows={5} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          <label className="text-xs font-bold md:col-span-2">External product image URL<input type="url" value={externalImage} onChange={(e) => setExternalImage(e.target.value)} placeholder="CJ image URL (optional)" className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label>
          {editing.vendor_product_sources?.[0] && <div className="rounded-xl bg-[#f8f8f8] p-4 md:col-span-2"><p className="text-xs font-extrabold">CJ supplier pricing</p><p className="mt-2 text-[11px] text-[#666]">Supplier cost: {Number(editing.vendor_product_sources[0].source_price).toFixed(2)} {editing.vendor_product_sources[0].source_currency} · Rate: ₦{Number(editing.vendor_product_sources[0].exchange_rate).toFixed(2)} per USD · Updated {new Date(editing.vendor_product_sources[0].exchange_rate_updated_at).toLocaleString()}</p><label className="mt-3 block text-xs font-bold">Profit margin (%)<input type="number" min="0" max="1000" step="0.5" value={margin} onChange={(e) => setMargin(e.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm" /></label><label className="mt-3 flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={autoPrice} onChange={(e) => setAutoPrice(e.target.checked)} />Automatically recalculate selling price when the daily exchange rate refreshes</label><p className="mt-2 text-[10px] text-[#888]">Turn this off to keep your own manual selling price. Daily updates are applied when the seller supplier workspace refreshes its rate.</p><p className="mt-2 text-[10px] text-[#666]">Shipping: {editing.vendor_product_sources[0].shipping_mode === 'included' ? 'Included in product price' : editing.vendor_product_sources[0].shipping_mode === 'separate' ? 'Charged separately at checkout' : 'Seller arranged'} · Quote expires {editing.vendor_product_sources[0].shipping_quote_expires_at ? new Date(editing.vendor_product_sources[0].shipping_quote_expires_at).toLocaleString() : 'not available'}</p><button type="button" disabled={refreshingShipping || busy || !editing.vendor_product_sources[0].catalogue_item_id} onClick={() => void refreshCJShippingQuote()} className="mt-3 rounded-full border border-[#D71920] px-4 py-2 text-[10px] font-extrabold text-[#D71920] disabled:opacity-50">{refreshingShipping ? 'Refreshing CJ shipping…' : 'Refresh CJ shipping quote'}</button><div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="text-[10px] font-bold">Shipping pricing<select value={shippingMode} onChange={(e) => setShippingMode(e.target.value as 'included' | 'separate')} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs"><option value="included">Include in product price</option><option value="separate">Charge separately at checkout</option></select></label>
              <label className="text-[10px] font-bold">Destination country<select value={shippingCountryCode} onChange={(e) => setShippingCountryCode(e.target.value)} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs"><option value="NG">Nigeria</option><option value="GH">Ghana</option><option value="KE">Kenya</option><option value="ZA">South Africa</option><option value="GB">United Kingdom</option><option value="US">United States</option><option value="CA">Canada</option><option value="AE">United Arab Emirates</option></select></label>
              <label className="text-[10px] font-bold sm:col-span-2">Quote postcode<input value={shippingPostalCode} onChange={(e) => setShippingPostalCode(e.target.value)} maxLength={20} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs" placeholder="Enter a destination postcode" /></label>
            </div>
            <p className="mt-2 text-[10px] text-[#666]">Shipping: {editing.vendor_product_sources[0].shipping_mode === 'included' ? 'Included in product price' : editing.vendor_product_sources[0].shipping_mode === 'separate' ? 'Charged separately at checkout' : 'Seller arranged'} · {Number(editing.vendor_product_sources[0].shipping_cost_usd ?? 0).toFixed(2)} USD allowance</p><p className="mt-2 text-xs font-bold">Estimated price: {money(Math.ceil(((Number(editing.vendor_product_sources[0].source_price) + (editing.vendor_product_sources[0].shipping_mode === 'included' ? Number(editing.vendor_product_sources[0].shipping_cost_usd ?? 0) : 0)) * Number(editing.vendor_product_sources[0].exchange_rate) * (1 + (Number(margin) || 0) / 100)) / 10) * 10)}</p></div>}
          <div className="md:col-span-2"><p className="text-xs font-bold">Current product photos</p><div className="mt-2 flex flex-wrap gap-3">{editing.product_images.map((image) => <div key={image.id} className="relative"><img src={supabase.storage.from('product-images').getPublicUrl(image.storage_path).data.publicUrl} alt={image.alt_text ?? name} className="h-20 w-20 rounded-lg bg-gray-100 object-cover" /><button type="button" disabled={busy} onClick={() => void removeImage(image)} className="mt-1 text-[10px] font-bold text-red-600">Remove</button></div>)}{editing.external_image_url && <img src={editing.external_image_url} alt="" className="h-20 w-20 rounded-lg bg-gray-100 object-cover" />}</div><label className="mt-4 block text-xs font-bold">Add photos<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/avif" onChange={choosePhotos} className="mt-2 block w-full text-xs" /></label>{newPhotos.length > 0 && <p className="mt-2 text-[10px] text-[#777]">{newPhotos.length} new photo(s) selected.</p>}</div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
        <div className="mt-6 flex flex-wrap gap-3"><button disabled={busy} type="submit" className="rounded-full bg-[#D71920] px-6 py-3 text-xs font-extrabold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save product changes'}</button><button type="button" disabled={busy} onClick={() => setEditing(null)} className="rounded-full border border-black/10 px-6 py-3 text-xs font-bold">Cancel</button></div>
      </form>}
      {items.length === 0 ? <div className="rounded-2xl bg-white p-10 text-center"><p className="text-sm font-bold">You have not added any products yet.</p><p className="mt-2 text-xs text-[#888]">Manual products and CJ imports you convert into listings will appear here.</p></div> : items.map((item) => {
        const image = item.product_images?.slice().sort((a,b) => a.sort_order-b.sort_order)[0];
        const imageUrl = image ? supabase.storage.from('product-images').getPublicUrl(image.storage_path).data.publicUrl : item.external_image_url;
        const source = item.vendor_product_sources?.[0];
        return <article key={item.id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-black/[.05] bg-white p-4 shadow-sm">
          {imageUrl ? <img src={imageUrl} alt="" className="h-20 w-20 rounded-xl bg-gray-100 object-cover" /> : <div className="grid h-20 w-20 place-items-center rounded-xl bg-gray-100 text-[10px] text-gray-400">No image</div>}
          <div className="min-w-[180px] flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-[9px] font-extrabold uppercase tracking-wider text-[#D71920]">{categories.find((c) => c.id === item.category_id)?.name ?? 'Uncategorised'}</span>{source && <span className="rounded-full bg-blue-50 px-2 py-1 text-[9px] font-bold text-blue-700">CJ IMPORT</span>}</div><h3 className="mt-1 text-sm font-extrabold">{item.name}</h3><p className="mt-1 text-xs font-bold">{money(Number(item.price))} · {item.stock_quantity == null ? 'Stock not tracked' : item.stock_quantity + ' in stock'}</p>{source && <p className="mt-1 text-[10px] text-[#888]">Supplier cost {Number(source.source_price).toFixed(2)} {source.source_currency} · {source.auto_update_price ? 'Daily FX auto-pricing on' : 'Manual price'}</p>}<p className="mt-1 text-[10px] text-[#999]">Added {new Date(item.created_at).toLocaleDateString()}</p>{item.status === 'published' && <a href={'/product/' + item.slug} className="mt-1 inline-flex text-[10px] font-bold text-[#D71920]">View live product ↗</a>}</div>
          <span className={'rounded-full px-3 py-2 text-[10px] font-extrabold ' + (statusStyle[item.status] ?? statusStyle.draft)}>{item.status.replace('_',' ')}</span>
          <div className="flex flex-wrap gap-2"><button type="button" onClick={() => startEdit(item)} className="rounded-full border border-black/10 px-4 py-2.5 text-[10px] font-bold">Edit product</button>{['draft','rejected'].includes(item.status) && <button type="button" disabled={busy} onClick={() => void submitForReview(item)} className="rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-white disabled:opacity-50">Submit for review</button>}</div>
        </article>;
      })}
      {items.length < total && <div className="pt-4 text-center"><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMore ? 'Loading products…' : 'Load more products'}</button><p className="mt-2 text-[10px] text-[#999]">Showing {items.length} of {total} listings</p></div>}
    </div>
  );
}
