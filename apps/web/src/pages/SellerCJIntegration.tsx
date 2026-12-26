import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type CJProduct = {
  id: string;
  name: string;
  sku: string;
  imageUrl: string | null;
  sourcePrice: number | null;
  currency: string;
  category: string;
  inventory: number;
  description: string;
};

type SavedItem = {
  id: string;
  external_product_id: string;
  external_sku: string | null;
  title: string;
  image_url: string | null;
  source_currency: string;
  source_price: number | null;
  variant_data: unknown[];
  product_data?: Record<string, unknown>;
  imported_at: string;
};
type Category = { id: string; name: string };
type ExchangeRate = { rate: number; rateDate: string; fetchedAt: string; stale: boolean; autoUpdatedProducts: number };
type ShippingQuote = {
  success: boolean; destinationCountryCode: string; postalCode: string | null;
  shippingCostUSD: number; logisticName: string; shippingEta: string;
  quotedAt: string; expiresAt: string; variantQuotes: { externalVariantId: string; shippingCostUSD: number }[];
  quoteBasis: string;
};
const SHIPPING_COUNTRIES = [
  { code: 'NG', label: 'Nigeria' }, { code: 'GH', label: 'Ghana' },
  { code: 'KE', label: 'Kenya' }, { code: 'ZA', label: 'South Africa' },
  { code: 'GB', label: 'United Kingdom' }, { code: 'US', label: 'United States' },
  { code: 'CA', label: 'Canada' }, { code: 'AE', label: 'United Arab Emirates' },
];

type ConnectionStatus = {
  connected: boolean;
  connection: { provider_account_id: string | null; connected_at: string; last_checked_at: string | null } | null;
  savedCount: number;
};

const FUNCTION_NAME = 'mercova-cj-supplier';

async function invokeSupplier<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(FUNCTION_NAME, { body });
  if (error) throw new Error(error.message || 'Supplier service is temporarily unavailable.');
  if (data?.error) throw new Error(String(data.error));
  return data as T;
}

type CJRecord = Record<string, unknown>;
function record(value: unknown): CJRecord { return value && typeof value === 'object' && !Array.isArray(value) ? value as CJRecord : {}; }
function imageList(value: unknown): string[] {
  let candidate = value;
  if (typeof candidate === 'string') { try { candidate = JSON.parse(candidate); } catch { candidate = [candidate]; } }
  const values = Array.isArray(candidate) ? candidate : [candidate];
  return values.flatMap((item) => typeof item === 'string' && /^https:\/\//i.test(item.trim()) ? [item.trim()] : [])
    .filter((url, index, all) => all.indexOf(url) === index).slice(0, 20);
}
function plainDescription(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<img\b[^>]*>/gi, ' ').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(p|div|li|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/\s+/g, ' ').trim().slice(0, 5000) : '';
}

const money = (value: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(value);
const usd = (value: number | null) => value === null
  ? 'Price unavailable'
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);

export default function SellerCJIntegration({ ownerRole, onProductCreated }: { ownerRole: 'vendor' | 'supplier'; onProductCreated?: () => void }) {
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [connectedAt, setConnectedAt] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const [apiKey, setApiKey] = useState('');
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState<CJProduct[]>([]);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [exchangeRate, setExchangeRate] = useState<ExchangeRate | null>(null);
  const [fxError, setFxError] = useState('');
  const [publishingItemId, setPublishingItemId] = useState<string | null>(null);
  const [listingCategoryId, setListingCategoryId] = useState('');
  const [marginPercent, setMarginPercent] = useState('30');
  const [autoUpdatePrice, setAutoUpdatePrice] = useState(true);
  const [manualSellingPrice, setManualSellingPrice] = useState('');
  const [shippingMode, setShippingMode] = useState<'included' | 'separate'>('separate');
  const [shippingCountryCode, setShippingCountryCode] = useState('NG');
  const [shippingPostalCode, setShippingPostalCode] = useState('');
  const [shippingQuote, setShippingQuote] = useState<ShippingQuote | null>(null);
  const [quotingShipping, setQuotingShipping] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [status, catalogue] = await Promise.all([
        invokeSupplier<ConnectionStatus>({ action: 'status' }),
        invokeSupplier<{ items: SavedItem[] }>({ action: 'list_saved' }),
      ]);
      setConnected(status.connected);
      setAccountId(status.connection?.provider_account_id ?? null);
      setConnectedAt(status.connection?.connected_at ?? null);
      setSaved(catalogue.items ?? []);
      const { data: categoryRows, error: categoryError } = await supabase.from('categories').select('id,name').eq('is_active', true).order('sort_order');
      if (categoryError) setError(categoryError.message);
      else setCategories((categoryRows ?? []) as Category[]);
      try {
        const fx = await invokeSupplier<{ exchangeRate: ExchangeRate }>({ action: 'exchange_rate' });
        setExchangeRate(fx.exchangeRate);
        setFxError(fx.exchangeRate.stale ? 'The exchange-rate provider is unavailable. Using the last saved rate.' : '');
      } catch (fxCaught) {
        setFxError(fxCaught instanceof Error ? fxCaught.message : 'Exchange rate is temporarily unavailable.');
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load supplier integration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadWorkspace(); }, [loadWorkspace]);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (apiKey.trim().length < 20) { setError('Enter the API key from your CJdropshipping account.'); return; }
    setBusy(true);
    try {
      const result = await invokeSupplier<{ connected: boolean; accountId: string | null }>({ action: 'connect', apiKey: apiKey.trim() });
      setConnected(result.connected);
      setAccountId(result.accountId);
      setConnectedAt(new Date().toISOString());
      setApiKey('');
      setNotice('Your CJdropshipping account is connected securely. Your credentials are not stored in this browser.');
      await loadWorkspace();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not connect CJdropshipping.');
    } finally {
      setBusy(false);
    }
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (keyword.trim().length < 2) { setError('Enter at least two characters to search.'); return; }
    setSearching(true);
    try {
      const result = await invokeSupplier<{ products: CJProduct[] }>({ action: 'search', keyword: keyword.trim(), page: 1 });
      setResults(result.products ?? []);
      if (!result.products?.length) setNotice('No matching products were found. Try another keyword.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'CJ product search failed.');
    } finally {
      setSearching(false);
    }
  }

  async function importProduct(product: CJProduct) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await invokeSupplier({ action: 'import', productId: product.id, title: product.name, sku: product.sku, imageUrl: product.imageUrl, sourcePrice: product.sourcePrice });
      setNotice(product.name + ' was saved to your private supplier catalogue. It has not been published on Mercova.');
      const result = await invokeSupplier<{ items: SavedItem[] }>({ action: 'list_saved' });
      setSaved(result.items ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not import this CJ product.');
    } finally {
      setBusy(false);
    }
  }

  async function calculateShipping(item: SavedItem) {
    setError('');
    setNotice('');
    setShippingQuote(null);
    if (!shippingPostalCode.trim()) { setError('Enter a destination postcode so CJ can calculate a more accurate shipping estimate.'); return; }
    setQuotingShipping(true);
    try {
      const quote = await invokeSupplier<ShippingQuote>({
        action: 'quote_product_shipping', catalogueItemId: item.id,
        destinationCountryCode: shippingCountryCode, postalCode: shippingPostalCode.trim(),
      });
      if (!quote.success || !Number.isFinite(quote.shippingCostUSD) || quote.shippingCostUSD <= 0) throw new Error('CJ did not return a valid shipping quote.');
      setShippingQuote(quote);
      setNotice('CJ shipping quote calculated for ' + shippingCountryCode + '. The quote expires in 24 hours.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not calculate CJ shipping.');
    } finally {
      setQuotingShipping(false);
    }
  }

  function estimatedSellingPrice(item: SavedItem) {
    if (!exchangeRate || !item.source_price) return 0;
    const margin = Math.max(0, Number(marginPercent) || 0);
    const landedSourceCost = Number(item.source_price) + (shippingMode === 'included' ? Number(shippingQuote?.shippingCostUSD ?? 0) : 0);
    return Math.ceil((landedSourceCost * exchangeRate.rate * (1 + margin / 100)) / 10) * 10;
  }

  async function createMercovaListing(item: SavedItem) {
    setError('');
    setNotice('');
    const margin = Number(marginPercent);
    const price = autoUpdatePrice ? estimatedSellingPrice(item) : Number(manualSellingPrice);
    if (!listingCategoryId) { setError('Choose a Mercova category for this product.'); return; }
    if (!item.source_price || Number(item.source_price) <= 0) { setError('CJ did not provide a valid supplier price for this product.'); return; }
    if (!exchangeRate || !Number.isFinite(exchangeRate.rate) || exchangeRate.rate <= 0) { setError('A current USD/NGN exchange rate is required before creating this listing.'); return; }
    if (!Number.isFinite(margin) || margin < 0 || margin > 1000) { setError('Enter a profit margin between 0 and 1000 percent.'); return; }
    if (!shippingQuote || new Date(shippingQuote.expiresAt).getTime() <= Date.now()) { setError('Calculate a fresh CJ shipping quote before creating this listing.'); return; }
    if (shippingQuote.destinationCountryCode !== shippingCountryCode) { setError('The shipping quote destination changed. Recalculate shipping.'); return; }
    if (!Number.isFinite(price) || price <= 0) { setError('Enter a valid selling price.'); return; }
    const minimumLandedCost = (Number(item.source_price) + (shippingMode === 'included' ? Number(shippingQuote.shippingCostUSD) : 0)) * exchangeRate.rate;
    if (price < minimumLandedCost) { setError('Selling price cannot be below the supplier cost' + (shippingMode === 'included' ? ' plus included shipping' : '') + '.'); return; }
    setBusy(true);
    let productId = '';
    try {
      const slugBase = item.title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'cj-product';
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) throw new Error('Your seller session has expired. Please sign in again.');
      const details = record(item.product_data);
      const detailDescription = plainDescription(details.description);
      const optionName = String(details.productKeyEn || details.productKey || 'Option').slice(0, 80);
      const variants = (item.variant_data ?? []).map((value, index) => {
        const variant = record(value);
        const label = String(variant.variantKey || variant.variantNameEn || variant.variantSku || ('Option ' + (index + 1))).slice(0, 180);
        return {
          external_variant_id: variant.vid == null ? null : String(variant.vid),
          sku: variant.variantSku == null ? null : String(variant.variantSku).slice(0, 120),
          variant_label: label,
          option_values: { [optionName]: String(variant.variantKey || label).slice(0, 120) },
          price: null,
          stock_quantity: null,
          image_url: imageList(variant.variantImage)[0] ?? null,
          is_active: true,
          sort_order: index,
        };
      });
      const images = [...new Set([
        ...imageList(details.productImageSet),
        ...imageList(details.productImage),
        ...imageList(details.bigImage),
        ...imageList(item.image_url),
        ...variants.map((variant) => variant.image_url).filter((url): url is string => Boolean(url)),
      ])].slice(0, 20);
      const { data: product, error: productError } = await supabase.from('products').insert({
        owner_id: authData.user.id,
        created_by: authData.user.id,
        owner_role: ownerRole,
        category_id: listingCategoryId,
        name: String(details.productNameEn || details.nameEn || item.title).slice(0, 200),
        slug: slugBase + '-' + crypto.randomUUID().slice(0, 8),
        sku: item.external_sku || null,
        short_description: detailDescription.slice(0, 220) || 'Imported from CJdropshipping.',
        description: detailDescription || 'Product details imported from CJdropshipping.',
        price,
        currency: 'NGN',
        stock_quantity: null,
        status: 'draft',
        is_active: true,
        external_image_url: images[0] || item.image_url,
        shipping_mode: shippingMode,
        shipping_fee: shippingMode === 'separate' ? Math.ceil((shippingQuote.shippingCostUSD * exchangeRate.rate) / 10) * 10 : 0,
        shipping_country_code: shippingCountryCode,
        shipping_method: shippingQuote.logisticName,
        shipping_eta: shippingQuote.shippingEta || null,
        shipping_quote_updated_at: shippingQuote.quotedAt,
        shipping_quote_expires_at: shippingQuote.expiresAt,
      }).select('id').single();
      if (productError || !product) throw productError ?? new Error('Mercova could not create this product draft.');
      productId = product.id;
      if (variants.length) {
        const { error: variantsError } = await supabase.from('product_variants').insert(variants.map((variant) => ({ ...variant, product_id: productId })));
        if (variantsError) throw new Error('The product draft was created, but its CJ options could not be saved: ' + variantsError.message);
      }
      const { error: sourceError } = await supabase.from('vendor_product_sources').insert({
        product_id: productId,
        owner_id: authData.user.id,
        provider: 'cjdropshipping',
        catalogue_item_id: item.id,
        external_product_id: item.external_product_id,
        source_price: item.source_price,
        source_currency: item.source_currency || 'USD',
        exchange_rate: exchangeRate.rate,
        exchange_rate_updated_at: exchangeRate.fetchedAt,
        margin_percent: margin,
        auto_update_price: autoUpdatePrice,
        variant_data: item.variant_data ?? [],
        shipping_mode: shippingMode,
        shipping_cost_usd: shippingQuote.shippingCostUSD,
        shipping_country_code: shippingCountryCode,
        shipping_method: shippingQuote.logisticName,
        shipping_eta: shippingQuote.shippingEta || null,
        shipping_quotes: shippingQuote.variantQuotes ?? [],
        shipping_postal_code: shippingQuote.postalCode,
        shipping_quote_updated_at: shippingQuote.quotedAt,
        shipping_quote_expires_at: shippingQuote.expiresAt,
      });
      if (sourceError) throw sourceError;
      let imageNotice = '';
      if (images.length) {
        try {
          const mirrored = await invokeSupplier<{ images: number }>({ action: 'mirror_images', productId, imageUrls: images });
          imageNotice = ' ' + mirrored.images + ' product images were copied into Mercova storage.';
        } catch {
          imageNotice = ' The primary CJ image remains as a fallback; some gallery images could not be copied.';
        }
      }
      setNotice(item.title + ' has been added to My Products as a draft. ' + detailDescription.length + ' description characters and ' + variants.length + ' variants were imported.' + imageNotice + ' Edit the listing and submit it for Mercova review when ready.');
      setPublishingItemId(null);
      setManualSellingPrice('');
      setShippingQuote(null);
      onProductCreated?.();
    } catch (caught) {
      if (productId) await supabase.from('products').delete().eq('id', productId);
      setError(caught instanceof Error ? caught.message : 'Could not create the Mercova product listing.');
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(item: SavedItem) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await invokeSupplier({ action: 'remove_saved', itemId: item.id });
      setSaved((current) => current.filter((row) => row.id !== item.id));
      setNotice(item.title + ' was removed from your private supplier catalogue.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not remove this supplier item.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm('Disconnect your CJdropshipping account? Your saved supplier catalogue items will remain in Mercova.')) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await invokeSupplier({ action: 'disconnect' });
      setConnected(false);
      setAccountId(null);
      setConnectedAt(null);
      setResults([]);
      setNotice('CJdropshipping has been disconnected. Your saved supplier catalogue items have been kept.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not disconnect CJdropshipping.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading supplier integration…</div>;

  return (
    <div className="mt-8 space-y-6">
      <section className="overflow-hidden rounded-2xl bg-[#171717] text-white">
        <div className="flex flex-wrap items-start justify-between gap-5 px-6 py-7 sm:px-8 sm:py-9">
          <div className="max-w-2xl">
            <p className="text-[10px] font-extrabold tracking-[.2em] text-[#ff9296]">SUPPLIER CONNECTION · PHASE 14A</p>
            <h2 className="mt-3 text-3xl font-black tracking-[-.06em] sm:text-4xl">CJdropshipping<span className="text-[#D71920]">.</span></h2>
            <p className="mt-3 text-sm leading-6 text-white/65">Connect your own CJ account, search its supplier catalogue and save products with their supplier variants for sourcing.</p>
          </div>
          <span className={'rounded-full px-4 py-2 text-[10px] font-extrabold ' + (connected ? 'bg-green-400/15 text-green-300' : 'bg-white/10 text-white/65')}>{connected ? 'CONNECTED' : 'NOT CONNECTED'}</span>
        </div>
      </section>

      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-green-50 px-4 py-3 text-xs leading-5 text-green-800">{notice}</p>}

      {!connected ? (
        <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
          <p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">CONNECT YOUR OWN ACCOUNT</p>
          <h3 className="mt-2 text-xl font-black">Add your CJ API key</h3>
          <p className="mt-2 max-w-2xl text-xs leading-6 text-[#777]">In CJdropshipping, install the API app and create an API key from the account’s API page. Mercova exchanges it for access tokens on the server and encrypts all credentials before saving them.</p>
          <a href="https://www.cjdropshipping.com/my.html#/authorize/API" target="_blank" rel="noreferrer" className="mt-3 inline-flex text-xs font-extrabold text-[#D71920] hover:underline">Open CJ API settings ↗</a>
          <form onSubmit={connect} className="mt-6 max-w-2xl">
            <label className="block text-xs font-bold">CJ API key
              <input type="password" autoComplete="off" value={apiKey} onChange={(event) => setApiKey(event.target.value)} maxLength={200} placeholder="Paste your personal CJ API key" className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" />
            </label>
            <button disabled={busy || apiKey.trim().length < 20} type="submit" className="mt-4 rounded-full bg-[#D71920] px-6 py-3 text-xs font-extrabold text-white disabled:opacity-50">{busy ? 'Connecting securely…' : 'Connect CJ account'}</button>
          </form>
          <p className="mt-5 rounded-xl bg-[#f7f7f7] p-4 text-[10px] leading-5 text-[#777]">Security: your API key and CJ access tokens are never returned to the browser. Each seller can connect only their own CJ account. A secure encryption secret must be configured for this integration in Supabase before connection can be completed.</p>
        </section>
      ) : (
        <>
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-6">
            <div><p className="text-xs font-extrabold text-[#177245]">CJ ACCOUNT CONNECTED</p><p className="mt-2 text-xs text-[#777]">Account reference: {accountId || 'Verified account'}</p><p className="mt-1 text-[10px] text-[#999]">Connected {connectedAt ? new Date(connectedAt).toLocaleDateString() : 'successfully'}</p></div>
            <button disabled={busy} type="button" onClick={() => void disconnect()} className="rounded-full border border-red-200 px-4 py-2.5 text-xs font-bold text-[#D71920] disabled:opacity-50">Disconnect account</button>
          </section>
          <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
            <p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">SUPPLIER PRODUCT SEARCH</p>
            <h3 className="mt-2 text-xl font-black">Find products on CJ</h3>
            <div className="mt-4 rounded-xl bg-[#f8f8f8] p-4"><p className="text-xs font-extrabold">Daily USD → NGN reference rate</p>{exchangeRate ? <p className="mt-1 text-sm font-black">₦{Number(exchangeRate.rate).toLocaleString('en-NG',{maximumFractionDigits:2})} per $1</p> : <p className="mt-1 text-xs text-[#777]">Loading exchange rate…</p>}<p className="mt-1 text-[10px] text-[#888]">{exchangeRate ? 'Rate date: ' + exchangeRate.rateDate + ' · Updated: ' + new Date(exchangeRate.fetchedAt).toLocaleString() + ' · ' + exchangeRate.autoUpdatedProducts + ' automatic product price(s) recalculated.' : 'The rate is refreshed at most once per day when this workspace is opened.'}</p>{fxError && <p className="mt-2 text-[10px] text-amber-800">{fxError}</p>}</div>
            <form onSubmit={search} className="mt-5 flex flex-col gap-3 sm:flex-row">
              <input value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={200} placeholder="Search by product name or SKU" className="min-w-0 flex-1 rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" />
              <button disabled={searching || keyword.trim().length < 2} type="submit" className="rounded-full bg-[#D71920] px-6 py-3 text-xs font-extrabold text-white disabled:opacity-50">{searching ? 'Searching…' : 'Search CJ'}</button>
            </form>
            {results.length > 0 && <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{results.map((product) => {
              const alreadySaved = saved.some((item) => item.external_product_id === product.id);
              return <article key={product.id} className="overflow-hidden rounded-2xl border border-black/[.07] bg-white">
                <div className="aspect-[1.2] bg-[#f5f5f5]">{product.imageUrl ? <img src={product.imageUrl} alt={product.name} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain" /> : <div className="grid h-full place-items-center text-xs text-[#aaa]">No product image</div>}</div>
                <div className="p-4"><h4 className="line-clamp-2 text-sm font-extrabold">{product.name}</h4><p className="mt-2 text-[10px] text-[#888]">SKU: {product.sku || 'Not provided'}</p><p className="mt-1 text-[10px] text-[#888]">{product.category || 'CJ catalogue'} · {product.inventory} listed stock</p><p className="mt-3 text-sm font-black">{usd(product.sourcePrice)} <span className="text-[9px] font-normal text-[#999]">supplier reference</span></p><button disabled={busy || alreadySaved} type="button" onClick={() => void importProduct(product)} className="mt-4 w-full rounded-full bg-[#D71920] px-4 py-3 text-[10px] font-extrabold text-white disabled:bg-[#eee] disabled:text-[#888]">{alreadySaved ? 'Already in your catalogue' : busy ? 'Saving…' : 'Save product & variants'}</button></div>
              </article>;
            })}</div>}
          </section>
        </>
      )}

      <section className="rounded-2xl border border-black/[.06] bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">PRIVATE SOURCING LIBRARY</p><h3 className="mt-2 text-xl font-black">Saved supplier products</h3><p className="mt-1 text-xs text-[#777]">Only you can see these imported product and variant records.</p></div><span className="rounded-full bg-[#f5f5f5] px-3 py-2 text-[10px] font-extrabold text-[#555]">{saved.length} saved</span></div>
        {saved.length === 0 ? <div className="mt-5 rounded-xl bg-[#f8f8f8] px-5 py-8 text-center text-xs text-[#888]">Your private CJ sourcing library is empty. Search and save a supplier product to begin.</div> : <div className="mt-5 space-y-3">{saved.map((item) => <article key={item.id} className="rounded-xl border border-black/[.06] p-3">
          <div className="flex flex-wrap items-center gap-4">
            {item.image_url ? <img src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-16 w-16 rounded-lg bg-[#f5f5f5] object-contain" /> : <div className="grid h-16 w-16 place-items-center rounded-lg bg-[#f5f5f5] text-[9px] text-[#aaa]">No image</div>}
            <div className="min-w-[160px] flex-1"><p className="text-xs font-extrabold">{item.title}</p><p className="mt-1 text-[10px] text-[#888]">CJ ID: {item.external_product_id} · SKU: {item.external_sku || '—'}</p><p className="mt-1 text-[10px] text-[#888]">{item.variant_data?.length ?? 0} variant record(s) · {usd(item.source_price)}</p></div>
            <div className="flex flex-wrap gap-2"><button disabled={busy || !exchangeRate || !item.source_price} type="button" onClick={() => { setPublishingItemId(publishingItemId === item.id ? null : item.id); setListingCategoryId(categories[0]?.id ?? ''); setMarginPercent('30'); setAutoUpdatePrice(true); setManualSellingPrice(''); setShippingQuote(null); setShippingMode('separate'); setShippingCountryCode('NG'); setShippingPostalCode(''); }} className="rounded-full bg-[#D71920] px-4 py-2 text-[10px] font-extrabold text-white disabled:opacity-50">{publishingItemId === item.id ? 'Close listing form' : 'Add to My Products'}</button><button disabled={busy} type="button" onClick={() => void removeItem(item)} className="rounded-full border border-black/10 px-4 py-2 text-[10px] font-bold text-[#777] disabled:opacity-50">Remove</button></div>
          </div>
          {publishingItemId === item.id && <div className="mt-4 rounded-xl bg-[#fafafa] p-4">
            <p className="text-xs font-extrabold">Create Mercova product draft</p>
            <p className="mt-1 text-[10px] text-[#777]">This creates a private draft in My Products. It will not appear publicly until you submit it and Mercova approves it.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-[10px] font-bold">Mercova category<select value={listingCategoryId} onChange={(e) => setListingCategoryId(e.target.value)} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs"><option value="">Choose category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
              <label className="text-[10px] font-bold">Profit margin (%)<input type="number" min="0" max="1000" step="0.5" value={marginPercent} onChange={(e) => setMarginPercent(e.target.value)} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs" /></label>
              <div className="rounded-lg border border-black/[.06] bg-white p-3 sm:col-span-2">
                <p className="text-xs font-extrabold">Shipping pricing</p>
                <p className="mt-1 text-[10px] leading-5 text-[#777]">Mercova calculates CJ freight for every product variant. The highest single-unit variant quote is used as a conservative per-unit shipping allowance.</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="text-[10px] font-bold">How should shipping be charged?
                    <select value={shippingMode} onChange={(e) => setShippingMode(e.target.value as 'included' | 'separate')} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs">
                      <option value="separate">Charge shipping separately at checkout</option>
                      <option value="included">Include shipping in product price</option>
                    </select>
                  </label>
                  <label className="text-[10px] font-bold">Shipping destination
                    <select value={shippingCountryCode} onChange={(e) => { setShippingCountryCode(e.target.value); setShippingQuote(null); }} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs">
                      {SHIPPING_COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}
                    </select>
                  </label>
                  <label className="text-[10px] font-bold sm:col-span-2">Destination postcode
                    <input required value={shippingPostalCode} onChange={(e) => { setShippingPostalCode(e.target.value); setShippingQuote(null); }} maxLength={20} placeholder="Enter a postcode for the destination" className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs" />
                  </label>
                </div>
                <button type="button" disabled={quotingShipping || !shippingPostalCode.trim()} onClick={() => void calculateShipping(item)} className="mt-3 rounded-full border border-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-[#D71920] disabled:opacity-50">{quotingShipping ? 'Calculating CJ shipping…' : shippingQuote ? 'Refresh shipping quote' : 'Calculate CJ shipping'}</button>
                {shippingQuote && <div className="mt-3 rounded-lg bg-[#f7f7f7] p-3 text-[10px]">
                  <p className="font-extrabold text-green-800">Shipping quote ready · {shippingQuote.destinationCountryCode}</p>
                  <p className="mt-1 text-[#666]">Maximum variant quote: {usd(shippingQuote.shippingCostUSD)} · {shippingQuote.logisticName}{shippingQuote.shippingEta ? ' · ' + shippingQuote.shippingEta : ''}</p>
                  <p className="mt-1 text-[#888]">Expires: {new Date(shippingQuote.expiresAt).toLocaleString()}</p>
                  <p className="mt-1 text-[#888]">{shippingQuote.quoteBasis}</p>
                </div>}
              </div>
              <label className="flex items-center gap-2 text-[10px] font-semibold sm:col-span-2"><input type="checkbox" checked={autoUpdatePrice} onChange={(e) => setAutoUpdatePrice(e.target.checked)} />Automatically recalculate product pricing when the daily USD/NGN rate refreshes</label>
              {!autoUpdatePrice && <label className="text-[10px] font-bold sm:col-span-2">Your selling price (₦)<input type="number" min="1" step="1" value={manualSellingPrice} onChange={(e) => setManualSellingPrice(e.target.value)} className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2.5 text-xs" placeholder="Enter your selling price" /></label>}
              <div className="rounded-lg bg-white p-3 sm:col-span-2">
                <p className="text-[10px] text-[#777]">Supplier cost: {usd(item.source_price)} · Shipping allowance: {shippingQuote ? usd(shippingQuote.shippingCostUSD) : 'Not calculated'} · Exchange rate: {exchangeRate ? '₦' + exchangeRate.rate.toFixed(2) + ' / USD' : 'Unavailable'}</p>
                <p className="mt-1 text-sm font-black">Estimated product price: {shippingQuote ? (autoUpdatePrice ? money(estimatedSellingPrice(item)) : (manualSellingPrice ? money(Number(manualSellingPrice)) : 'Enter a price')) : 'Calculate shipping first'}</p>
                <p className="mt-1 text-[10px] text-[#777]">{shippingMode === 'included' ? 'Shipping will be included in this product price.' : 'Shipping will be added separately to the order total at checkout.'}</p>
              </div>
            </div>
            <button disabled={busy || !listingCategoryId || !exchangeRate || !shippingQuote || new Date(shippingQuote.expiresAt).getTime() <= Date.now()} type="button" onClick={() => void createMercovaListing(item)} className="mt-4 rounded-full bg-[#D71920] px-5 py-3 text-[10px] font-extrabold text-white disabled:opacity-50">{busy ? 'Creating draft…' : 'Create draft in My Products'}</button>
          </div>}
        </article>)}</div>}
      </section>
      <p className="rounded-xl bg-amber-50 p-4 text-[10px] leading-5 text-amber-900">CJ products first enter your private sourcing library. Use Add to My Products to create a draft, configure its selling price and margin, then submit it for review. Public listings appear only after Mercova approval. Daily FX refreshes recalculate products where automatic pricing is enabled.</p>
    </div>
  );
}
