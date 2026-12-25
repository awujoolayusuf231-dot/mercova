import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { addCartLine } from '../lib/cart';

type Store = {
  id: string; owner_id: string; store_name: string; slug: string; description: string;
  logo_url: string | null; banner_url: string | null; contact_phone: string | null; status: string;
};
type Product = {
  id: string; name: string; slug: string; short_description: string | null; external_image_url: string | null;
  price: number; currency: string; stock_quantity: number | null; reserved_quantity: number;
  categories: { name: string } | null;
  product_images: { storage_path: string; alt_text: string | null; sort_order: number }[];
};

const fallbackImage = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=900&q=85';
const formatPrice = (price: number, currency: string) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0 }).format(price);

function imageFor(product: Product) {
  const first = [...(product.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0];
  return first ? supabase.storage.from('product-images').getPublicUrl(first.storage_path).data.publicUrl : product.external_image_url || fallbackImage;
}

export default function SellerStorefront() {
  const slug = decodeURIComponent(window.location.pathname.replace(/\/+$/, '').split('/').filter(Boolean).at(-1) ?? '');
  const [store, setStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sellerRating, setSellerRating] = useState<{ average_rating: number; review_count: number } | null>(null);
  const [productRatings, setProductRatings] = useState<Record<string, { average_rating: number; review_count: number }>>({});
  const [cartMessage, setCartMessage] = useState('');

  useEffect(() => {
    let active = true;
    let hasCachedStorefront = false;
    try {
      const cached = sessionStorage.getItem('mercova:storefront:' + slug);
      if (cached) {
        const snapshot = JSON.parse(cached) as { savedAt?: number; store?: Store; products?: Product[]; total?: number; sellerRating?: { average_rating: number; review_count: number } | null; productRatings?: Record<string, { average_rating: number; review_count: number }> };
        if (snapshot.store && Array.isArray(snapshot.products)) {
          hasCachedStorefront = true;
          setStore(snapshot.store);
          setProducts(snapshot.products);
          setTotal(snapshot.total ?? snapshot.products.length);
          setSellerRating(snapshot.sellerRating ?? null);
          setProductRatings(snapshot.productRatings ?? {});
          setLoading(false);
          if (Date.now() - Number(snapshot.savedAt ?? 0) < 60000) return () => { active = false; };
        }
      }
    } catch { /* ignore an invalid or unavailable cache */ }
    async function loadStorefront() {
      if (!hasCachedStorefront) setLoading(true);
      setError('');
      const { data: storeData, error: storeError } = await supabase.from('seller_stores')
        .select('id,owner_id,store_name,slug,description,logo_url,banner_url,contact_phone,status')
        .eq('slug', slug).eq('status', 'published').maybeSingle();
      if (!active) return;
      if (storeError) {
        setError(storeError.message);
        setLoading(false);
        return;
      }
      if (!storeData) {
        setStore(null);
        setProducts([]);
        setLoading(false);
        return;
      }
      setStore(storeData as Store);
      const { data: productData, error: productError, count: productCount } = await supabase.from('products')
        .select('id,name,slug,short_description,external_image_url,price,currency,stock_quantity,reserved_quantity,categories(name),product_images(storage_path,alt_text,sort_order)', { count: 'exact' })
        .eq('owner_id', storeData.owner_id)
        .eq('status', 'published')
        .eq('is_active', true)
        .order('published_at', { ascending: false })
        .range(0, 23);
      if (!active) return;
      if (productError) setError(productError.message);
      else {
        const rows = (productData ?? []) as unknown as Product[];
        setProducts(rows);
        setTotal(productCount ?? rows.length);
        const [sellerRatingResult, productRatingResult] = await Promise.all([
          supabase.from('seller_review_summaries').select('seller_id,average_rating,review_count').eq('seller_id', storeData.owner_id).maybeSingle(),
          rows.length ? supabase.from('product_review_summaries').select('product_id,average_rating,review_count').in('product_id', rows.map((item) => item.id)) : Promise.resolve({ data: [], error: null }),
        ]);
        const nextSellerRating = !sellerRatingResult.error && sellerRatingResult.data ? { average_rating: Number(sellerRatingResult.data.average_rating), review_count: Number(sellerRatingResult.data.review_count) } : null;
        const nextProductRatings = !productRatingResult.error ? Object.fromEntries((productRatingResult.data ?? []).map((row) => [row.product_id, { average_rating: Number(row.average_rating), review_count: Number(row.review_count) }])) : {};
        setSellerRating(nextSellerRating);
        setProductRatings(nextProductRatings);
        try { sessionStorage.setItem('mercova:storefront:' + slug, JSON.stringify({ savedAt: Date.now(), store: storeData, products: rows, total: productCount ?? rows.length, sellerRating: nextSellerRating, productRatings: nextProductRatings })); } catch { /* cache is an enhancement only */ }
      }
      setLoading(false);
    }
    void loadStorefront();
    return () => { active = false; };
  }, [slug]);

  async function loadMore() {
    if (!store || loadingMore || products.length >= total) return;
    setLoadingMore(true);
    const from = products.length;
    const { data, error: queryError } = await supabase.from('products')
      .select('id,name,slug,short_description,external_image_url,price,currency,stock_quantity,reserved_quantity,categories(name),product_images(storage_path,alt_text,sort_order)')
      .eq('owner_id', store.owner_id).eq('status', 'published').eq('is_active', true)
      .order('published_at', { ascending: false }).range(from, from + 23);
    if (queryError) setError(queryError.message);
    else {
      const rows = (data ?? []) as unknown as Product[];
      setProducts((current) => [...current, ...rows]);
      const { data: ratings } = rows.length ? await supabase.from('product_review_summaries').select('product_id,average_rating,review_count').in('product_id', rows.map((item) => item.id)) : { data: [] };
      if (ratings) setProductRatings((current) => ({ ...current, ...Object.fromEntries(ratings.map((row) => [row.product_id, { average_rating: Number(row.average_rating), review_count: Number(row.review_count) }])) }));
    }
    setLoadingMore(false);
  }

  const visibleProducts = useMemo(() => products.filter((product) =>
    (product.name + ' ' + (product.categories?.name ?? '') + ' ' + (product.short_description ?? '')).toLowerCase().includes(search.trim().toLowerCase())
  ), [products, search]);

  function addToBag(productId: string) {
    addCartLine(productId);
    setCartMessage('Added to your bag.');
    window.setTimeout(() => setCartMessage(''), 2200);
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f7f6f4] text-sm text-[#777]">Opening this seller’s store…</div>;
  if (!store) return (
    <div className="grid min-h-screen place-items-center bg-[#f7f6f4] p-5 text-center">
      <div className="max-w-md rounded-3xl bg-white p-8 shadow-sm"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">MERCOVA STOREFRONT</p><h1 className="mt-3 text-2xl font-black">This store is not available.</h1><p className="mt-2 text-sm leading-6 text-[#777]">The seller may not have published this storefront yet, or the link may have changed.</p><a href="/" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white">Return to Mercova</a></div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f7f6f4] text-[#1c1b1a]">
      <header className="sticky top-0 z-50 border-b border-black/[.06] bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <a href="/" aria-label="Mercova marketplace" className="shrink-0 text-lg font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a>
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            {store.logo_url ? <img src={store.logo_url} alt="" className="h-9 w-9 shrink-0 rounded-xl border border-black/[.06] bg-white object-cover sm:h-10 sm:w-10" /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-red-50 text-sm font-black text-[#D71920] sm:h-10 sm:w-10">{store.store_name.slice(0,1).toUpperCase()}</span>}
            <div className="min-w-0"><p className="truncate text-xs font-extrabold sm:text-sm">{store.store_name}</p><p className="hidden text-[9px] font-bold tracking-[.14em] text-[#999] sm:block">INDEPENDENT STORE</p></div>
          </div>
          <div className="flex shrink-0 items-center gap-2"><a href="#products" className="hidden rounded-full border border-black/10 px-4 py-2.5 text-[10px] font-bold sm:inline-flex">Products</a><a href="/cart" className="rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-bold text-white">Bag ↗</a></div>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] px-4 pb-16 sm:px-8">
        <section className="relative mt-5 min-h-[260px] overflow-hidden rounded-[1.8rem] bg-[#24211f] sm:mt-8 sm:min-h-[350px]">
          {store.banner_url ? <img src={store.banner_url} alt="" className="absolute inset-0 h-full w-full object-cover" /> : <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(215,25,32,.36),transparent_35%),linear-gradient(135deg,#191716,#49413e)]" />}
          <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/45 to-black/20" />
          <div className="relative z-10 flex min-h-[260px] flex-col justify-end p-6 text-white sm:min-h-[350px] sm:p-10">
            <span className="mb-4 w-fit rounded-full border border-white/30 bg-black/15 px-3 py-2 text-[9px] font-extrabold tracking-[.18em] backdrop-blur">INDEPENDENT MERCOVA STORE</span>
            <div className="flex items-end gap-4">
              {store.logo_url && <img src={store.logo_url} alt="" className="h-14 w-14 rounded-2xl border border-white/30 bg-white object-cover shadow-xl sm:h-20 sm:w-20" />}
              <div><p className="text-[9px] font-bold tracking-[.2em] text-white/60">WELCOME TO</p><h1 className="mt-1 text-4xl font-black tracking-[-.07em] sm:text-6xl">{store.store_name}<span className="text-[#ff8e92]">.</span></h1></div>
            </div>
            {store.description && <p className="mt-4 max-w-2xl text-xs leading-6 text-white/75 sm:text-sm">{store.description}</p>}
            {store.contact_phone && <p className="mt-3 text-[10px] font-semibold text-white/65">Store contact: {store.contact_phone}</p>}{sellerRating && <p className="mt-3 text-xs font-bold text-amber-200">★ {sellerRating.average_rating.toFixed(1)} <span className="font-normal text-white/65">· {sellerRating.review_count} verified buyer reviews</span></p>}
          </div>
        </section>

        <section id="products" className="scroll-mt-24 mt-9 sm:mt-12">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">THE STORE COLLECTION</p><h2 className="mt-2 text-3xl font-black tracking-[-.06em] sm:text-4xl">Products from {store.store_name}<span className="text-[#D71920]">.</span></h2><p className="mt-2 text-xs text-[#888]">{total} published {total === 1 ? 'product' : 'products'}</p>{sellerRating && <p className="mt-1 text-[10px] font-bold text-[#95621b]">★ {sellerRating.average_rating.toFixed(1)} · {sellerRating.review_count} verified seller reviews</p>}</div>
            <label className="flex w-full items-center gap-2 rounded-full border border-black/10 bg-white px-4 py-3 sm:max-w-[300px]"><span className="text-sm text-[#999]">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search this store" className="min-w-0 flex-1 bg-transparent text-xs outline-none" /></label>
          </div>

          {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
          {cartMessage && <p role="status" className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-xs font-bold text-green-800">{cartMessage}</p>}{visibleProducts.length ? <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
            {visibleProducts.map((product) => <article key={product.id} className="overflow-hidden rounded-2xl border border-black/[.05] bg-white p-2.5 shadow-[0_5px_24px_rgba(0,0,0,.025)] sm:p-3">
              <div className="aspect-[.88] overflow-hidden rounded-xl bg-[#eee]"><a href={'/product/' + product.slug} className="block h-full w-full"><img src={imageFor(product)} alt={product.product_images?.[0]?.alt_text || product.name} loading="lazy" className="h-full w-full object-cover transition duration-500 hover:scale-105" /></a></div>
              <p className="mt-3 text-[8px] font-extrabold tracking-[.14em] text-[#D71920]">{product.categories?.name ?? 'PRODUCT'}</p>
              <h3 className="mt-1 line-clamp-2 text-xs font-extrabold leading-5 sm:text-sm"><a href={'/product/' + product.slug} className="transition hover:text-[#D71920]">{product.name}</a></h3>
              {product.short_description && <p className="mt-1 line-clamp-2 text-[9px] leading-4 text-[#888]">{product.short_description}</p>}
              <p className="mt-3 text-sm font-black">{formatPrice(Number(product.price), product.currency)}</p>
              {productRatings[product.id] && <p className="mt-1 text-[9px] font-bold text-[#95621b]">★ {productRatings[product.id].average_rating.toFixed(1)} · {productRatings[product.id].review_count} reviews</p>}
              {product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity <= 0 && <p className="mt-1 text-[9px] font-bold text-[#D71920]">Currently out of stock</p>}
              <button type="button" disabled={product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity <= 0} onClick={() => addToBag(product.id)} className="mt-3 w-full rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-white disabled:cursor-not-allowed disabled:bg-[#ddd] disabled:text-[#777]">Add to bag</button>
            </article>)}
          </div> : <div className="mt-7 rounded-2xl border border-dashed border-black/15 bg-white p-10 text-center"><p className="text-sm font-bold">{search ? 'No matching products in this store.' : 'This store is getting ready.'}</p><p className="mt-2 text-xs text-[#888]">{search ? 'Try another product name or category.' : 'The seller has published the storefront but has not published any products yet.'}</p></div>}
          {products.length < total && <div className="mt-8 text-center"><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMore ? 'Loading products…' : 'Load more products'}</button><p className="mt-2 text-[10px] text-[#999]">Showing {products.length} of {total} products</p></div>}
        </section>
      </main>

      <footer className="border-t border-black/[.06] bg-white px-4 py-7 text-center text-[10px] text-[#999]"><p>© {new Date().getFullYear()} {store.store_name}. All rights reserved.</p><a href="/" className="mt-2 inline-flex font-extrabold tracking-wider text-[#181818]">Powered by <span className="ml-1 text-[#D71920]">MERCOVA.</span></a></footer>
    </div>
  );
}
