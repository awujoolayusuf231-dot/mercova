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
  imported_at: string;
};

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

const usd = (value: number | null) => value === null
  ? 'Price unavailable'
  : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);

export default function SellerCJIntegration() {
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
        {saved.length === 0 ? <div className="mt-5 rounded-xl bg-[#f8f8f8] px-5 py-8 text-center text-xs text-[#888]">Your private CJ sourcing library is empty. Search and save a supplier product to begin.</div> : <div className="mt-5 space-y-3">{saved.map((item) => <article key={item.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-black/[.06] p-3">
          {item.image_url ? <img src={item.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-16 w-16 rounded-lg bg-[#f5f5f5] object-contain" /> : <div className="grid h-16 w-16 place-items-center rounded-lg bg-[#f5f5f5] text-[9px] text-[#aaa]">No image</div>}
          <div className="min-w-[160px] flex-1"><p className="text-xs font-extrabold">{item.title}</p><p className="mt-1 text-[10px] text-[#888]">CJ ID: {item.external_product_id} · SKU: {item.external_sku || '—'}</p><p className="mt-1 text-[10px] text-[#888]">{item.variant_data?.length ?? 0} variant record(s) · {usd(item.source_price)}</p></div>
          <button disabled={busy} type="button" onClick={() => void removeItem(item)} className="rounded-full border border-black/10 px-4 py-2 text-[10px] font-bold text-[#777] disabled:opacity-50">Remove</button>
        </article>)}</div>}
      </section>
      <p className="rounded-xl bg-amber-50 p-4 text-[10px] leading-5 text-amber-900">Important: saving a CJ product does not publish it, change your public listings, reserve supplier stock, place an order or charge your CJ balance. Imported records remain private until the next controlled listing and pricing stage.</p>
    </div>
  );
}
