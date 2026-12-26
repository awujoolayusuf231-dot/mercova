import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { addCartLine } from '../lib/cart';

type Category = { id: string; name: string; slug: string; image_url: string | null; description?: string | null };
type Product = {
  id: string; name: string; slug: string; short_description: string | null; external_image_url: string | null; price: number;
  compare_at_price: number | null; currency: string; stock_quantity: number | null; reserved_quantity: number;
  owner_id: string; owner_role: string; category_id: string | null;
  categories: { name: string; slug: string } | null;
  product_images: { storage_path: string; alt_text: string | null; sort_order: number }[];
  vendor_product_sources: { provider: string }[];
};
type Store = { owner_id: string; store_name: string; slug: string };
const PAGE_SIZE = 24;
const fallbackImage = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=900&q=85';
const categoryFallback = 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=85';

function formatPrice(amount: number, currency: string) {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0 }).format(amount); }
  catch { return amount.toLocaleString('en-NG') + ' ' + (currency || 'NGN'); }
}
function imageFor(product: Product) {
  const image = [...(product.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0];
  return image ? supabase.storage.from('product-images').getPublicUrl(image.storage_path).data.publicUrl : product.external_image_url || fallbackImage;
}

export default function MarketplaceBrowsePage({ mode }: { mode: 'shop' | 'explore' | 'category' }) {
  const pathSlug = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) ?? '');
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [stores, setStores] = useState<Record<string, Store>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [total, setTotal] = useState(0);
  const [cartMessage, setCartMessage] = useState('');
  const category = categories.find((item) => item.slug === pathSlug);
  const categoryResolved = mode !== 'category' || categoriesLoaded;

  useEffect(() => {
    let active = true;
    void supabase.from('categories').select('id,name,slug,image_url,description').eq('is_active', true).order('sort_order', { ascending: true })
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) setError(queryError.message);
        else setCategories((data ?? []) as Category[]);
        setCategoriesLoaded(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!categoryResolved) return;
    if (mode === 'explore') { setLoading(false); setProducts([]); return; }
    if (mode === 'category' && !category) { setLoading(false); setProducts([]); return; }
    let active = true;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    setProducts([]);
    const searchTerm = search.trim();
    const timer = window.setTimeout(() => {
      let query = supabase.from('products')
        .select('id,name,slug,short_description,external_image_url,price,compare_at_price,currency,stock_quantity,reserved_quantity,owner_id,owner_role,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order),vendor_product_sources(provider)', { count: 'exact' })
        .eq('status', 'published').eq('is_active', true)
        .order('published_at', { ascending: false })
        .range(0, PAGE_SIZE - 1);
      if (mode === 'category' && category) query = query.eq('category_id', category.id);
      if (searchTerm) query = query.ilike('name', '%' + searchTerm + '%');
      void query.then(async ({ data, count, error: queryError }) => {
        if (!active) return;
        if (queryError) setError(queryError.message);
        else {
          const rows = (data ?? []) as unknown as Product[];
          setProducts(rows);
          setTotal(count ?? rows.length);
          const owners = [...new Set(rows.filter((item) => item.owner_role !== 'platform').map((item) => item.owner_id))];
          if (owners.length) {
            const { data: storeRows } = await supabase.from('seller_stores').select('owner_id,store_name,slug').in('owner_id', owners).eq('status', 'published');
            if (active) setStores(Object.fromEntries((storeRows ?? []).map((item) => [item.owner_id, item as Store])));
          }
        }
        setLoading(false);
      });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [mode, category?.id, categoryResolved, search]);

  const visibleProducts = products;

  async function loadMore() {
    if (loadingMore || products.length >= total) return;
    setLoadingMore(true);
    const nextOffset = products.length;
    let query = supabase.from('products')
      .select('id,name,slug,short_description,price,compare_at_price,currency,stock_quantity,reserved_quantity,owner_id,owner_role,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order)')
      .eq('status', 'published').eq('is_active', true).order('published_at', { ascending: false })
      .range(nextOffset, nextOffset + PAGE_SIZE - 1);
    if (mode === 'category' && category) query = query.eq('category_id', category.id);
    if (search.trim()) query = query.ilike('name', '%' + search.trim() + '%');
    const { data, error: queryError } = await query;
    if (queryError) setError(queryError.message);
    else {
      const rows = (data ?? []) as unknown as Product[];
      setProducts((current) => [...current, ...rows]);
      const owners = [...new Set(rows.filter((item) => item.owner_role !== 'platform').map((item) => item.owner_id))];
      if (owners.length) {
        const { data: storeRows } = await supabase.from('seller_stores').select('owner_id,store_name,slug').in('owner_id', owners).eq('status', 'published');
        if (storeRows) setStores((current) => ({ ...current, ...Object.fromEntries(storeRows.map((item) => [item.owner_id, item as Store])) }));
      }
    }
    setLoadingMore(false);
  }

  function addToBag(product: Product) {
    addCartLine(product.id);
    setCartMessage(product.name + ' was added to your bag.');
  }
  const title = mode === 'explore' ? 'Explore every category' : mode === 'category' ? category?.name ?? 'Category' : 'Shop all products';
  const intro = mode === 'explore'
    ? 'Browse the full Mercova catalogue by category. Choose a collection to see what is available today.'
    : mode === 'category'
      ? 'Discover products in this collection from independent vendors, suppliers and Mercova.'
      : 'One place to discover published products across independent vendors, suppliers and Mercova.';
  const inStock = (item: Product) => item.stock_quantity === null || item.stock_quantity - item.reserved_quantity > 0;

  return (
    <div className="min-h-screen bg-[#f8f8f8] text-[#181818]">
      <header className="sticky top-0 z-50 border-b border-black/[.06] bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-7">
          <a href="/" className="text-xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a>
          <nav className="hidden items-center gap-6 text-xs font-bold sm:flex"><a href="/shop" className={mode === 'shop' ? 'text-[#D71920]' : 'text-[#666]'}>Shop</a><a href="/explore" className={mode === 'explore' ? 'text-[#D71920]' : 'text-[#666]'}>Explore</a><a href="/seller" className="text-[#666]">Sell on Mercova</a></nav>
          <a href="/cart" className="rounded-full bg-[#D71920] px-4 py-2.5 text-[11px] font-extrabold text-white">Shopping bag ↗</a>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 pb-20 pt-8 sm:px-7 sm:pt-12 lg:px-10">
        {error && <p role="alert" className="mb-5 rounded-xl bg-red-50 p-4 text-xs text-red-700">{error}</p>}
        <div className="rounded-[1.8rem] bg-[#191919] px-6 py-10 text-white sm:px-10 sm:py-14">
          <p className="text-[9px] font-extrabold tracking-[.22em] text-[#ff999d]">{mode === 'explore' ? 'THE MERCOVA DIRECTORY' : mode === 'category' ? 'SHOP BY CATEGORY' : 'THE COMPLETE MARKETPLACE'}</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-black tracking-[-.065em] sm:text-6xl">{title}<span className="text-[#ff777b]">.</span></h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-white/65">{intro}</p>
          {mode !== 'explore' && <label className="mt-7 flex max-w-xl items-center gap-3 rounded-full border border-white/15 bg-white/10 px-5 py-3.5 focus-within:border-[#ff777b]"><span className="text-white/55">⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={'Search ' + (mode === 'category' ? 'this category' : 'all products') + ' by name'} className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/45" /></label>}
        </div>

        {mode === 'explore' && <section className="mt-10"><div className="flex items-end justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">ALL COLLECTIONS</p><h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Find your next favourite</h2></div><a href="/shop" className="text-xs font-bold text-[#D71920]">Shop all products ↗</a></div>
          {!categoriesLoaded ? <p className="mt-6 text-sm text-[#888]">Loading categories…</p> : <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{categories.map((item) => <a key={item.id} href={'/category/' + item.slug} className="group overflow-hidden rounded-2xl border border-black/[.05] bg-white shadow-sm transition hover:-translate-y-1 hover:shadow-lg"><div className="aspect-[1.25] overflow-hidden bg-[#eee]"><img src={item.image_url || categoryFallback} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /></div><div className="p-4"><h3 className="text-sm font-extrabold">{item.name}</h3><p className="mt-1 text-[10px] text-[#999]">Browse collection ↗</p></div></a>)}</div>}
        </section>}

        {mode === 'category' && categoryResolved && !category && <div className="mt-10 rounded-2xl border border-dashed border-black/15 bg-white p-10 text-center"><h2 className="text-lg font-black">Category not found</h2><p className="mt-2 text-xs text-[#888]">This collection may have been moved or is no longer available.</p><a href="/explore" className="mt-4 inline-flex rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white">Browse all categories</a></div>}
        {mode !== 'explore' && <section className="mt-10">
          <div className="flex items-end justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">{mode === 'category' ? 'AVAILABLE IN THIS CATEGORY' : 'PUBLISHED LISTINGS'}</p><h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{mode === 'category' ? 'Products in ' + (category?.name ?? 'this category') : 'Browse the marketplace'}</h2><p className="mt-2 text-xs text-[#888]">{total.toLocaleString()} published {total === 1 ? 'product' : 'products'}</p></div><a href="/explore" className="text-xs font-bold text-[#D71920]">All categories ↗</a></div>
          {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-xs text-red-700">{error}</p>}
          {cartMessage && <p role="status" className="mt-5 rounded-xl bg-green-50 p-4 text-xs font-bold text-green-800">{cartMessage}</p>}
          {loading ? <p className="mt-8 text-sm text-[#888]">Loading available products…</p> : visibleProducts.length === 0 ? <div className="mt-7 rounded-2xl border border-dashed border-black/15 bg-white p-10 text-center"><p className="font-bold">{search ? 'No products match your search.' : 'No published products in this collection yet.'}</p><p className="mt-2 text-xs text-[#888]">Try another search or browse all categories.</p><a href="/shop" className="mt-4 inline-flex rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white">Browse all products</a></div> :
            <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">{visibleProducts.map((item) => <article key={item.id} className="group overflow-hidden rounded-2xl border border-black/[.05] bg-white p-2.5 shadow-sm sm:p-3"><a href={'/product/' + item.slug} className="block"><div className="relative aspect-[.88] overflow-hidden rounded-xl bg-[#eee]"><img src={imageFor(item)} alt={item.name} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /><span className="absolute left-2 top-2 rounded-full bg-white/95 px-2.5 py-1 text-[8px] font-extrabold text-[#D71920]">{item.owner_role === 'platform' ? 'MERCOVA' : item.owner_role === 'supplier' ? 'SUPPLIER' : 'INDEPENDENT SELLER'}</span></div><h3 className="mt-3 line-clamp-2 text-xs font-extrabold leading-5 sm:text-sm">{item.name}</h3><p className="mt-2 text-sm font-black">{formatPrice(Number(item.price), item.currency)}</p>{item.vendor_product_sources?.some((source) => source.provider === 'cjdropshipping') && <p className="mt-1 text-[9px] font-bold text-blue-700">International delivery only</p>}<p className="mt-1 truncate text-[9px] text-[#888]">{item.owner_role === 'platform' ? 'Mercova marketplace' : stores[item.owner_id]?.store_name || (item.owner_role === 'supplier' ? 'Verified supplier' : 'Independent seller')}</p></a><div className="mt-3 flex gap-2"><button type="button" onClick={() => addToBag(item)} disabled={!inStock(item)} className="min-w-0 flex-1 rounded-full bg-[#D71920] px-3 py-2.5 text-[9px] font-extrabold text-white disabled:bg-[#ddd] disabled:text-[#777]">Add to bag</button><a href={'/product/' + item.slug} className="rounded-full border border-black/10 px-3 py-2.5 text-[9px] font-bold">View</a></div></article>)}</div>}
          {!loading && products.length < total && <div className="mt-9 text-center"><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMore ? 'Loading…' : 'Load more products'}</button></div>}
        </section>}
      </main>
      <footer className="border-t border-black/[.06] bg-white px-4 py-8 text-center text-[10px] text-[#999]">© {new Date().getFullYear()} Mercova. All rights reserved. · <a href="/shop" className="font-bold text-[#555]">Shop</a> · <a href="/explore" className="font-bold text-[#555]">Explore</a></footer>
    </div>
  );
}
