import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { addCartLine } from '../lib/cart';
import MarketplaceProductCard from '../components/MarketplaceProductCard';

type Category = { id: string; name: string; slug: string; image_url: string | null; description?: string | null };
type Product = {
  id: string; name: string; slug: string; short_description: string | null; external_image_url: string | null; price: number;
  compare_at_price: number | null; currency: string; stock_quantity: number | null; reserved_quantity: number;
  owner_id: string; owner_role: string; category_id: string | null;
  categories: { name: string; slug: string } | null;
  product_images: { storage_path: string; alt_text: string | null; sort_order: number }[];
  source_provider: string | null;
  product_variants?: { id: string; is_active: boolean }[];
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
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [sort, setSort] = useState<'newest' | 'price-asc' | 'price-desc'>('newest');
  const [ratings, setRatings] = useState<Record<string, { average_rating: number; review_count: number }>>({});
  const category = categories.find((item) => item.slug === pathSlug);
  const categoryResolved = mode !== 'category' || categoriesLoaded;
  const activeCategoryId = mode === 'category' ? (category?.id ?? '') : selectedCategoryId;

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
        .select('id,name,slug,short_description,external_image_url,price,compare_at_price,currency,stock_quantity,reserved_quantity,owner_id,owner_role,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order),product_variants(id,is_active),source_provider', { count: 'exact' })
        .eq('status', 'published').eq('is_active', true);
      if (sort === 'price-asc') query = query.order('price', { ascending: true });
      else if (sort === 'price-desc') query = query.order('price', { ascending: false });
      else query = query.order('published_at', { ascending: false });
      query = query.range(0, PAGE_SIZE - 1);
      if (activeCategoryId) query = query.eq('category_id', activeCategoryId);
      if (searchTerm) query = query.ilike('name', '%' + searchTerm + '%');
      void query.then(async ({ data, count, error: queryError }) => {
        if (!active) return;
        if (queryError) setError(queryError.message);
        else {
          const rows = (data ?? []) as unknown as Product[];
          setProducts(rows);
          setTotal(count ?? rows.length);
          if (rows.length) {
            const { data: ratingRows } = await supabase.from('product_review_summaries').select('product_id,average_rating,review_count').in('product_id', rows.map((item) => item.id));
            if (active && ratingRows) setRatings(Object.fromEntries(ratingRows.map((row) => [row.product_id, { average_rating: Number(row.average_rating), review_count: Number(row.review_count) }])));
          }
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
  }, [mode, category?.id, categoryResolved, activeCategoryId, search, sort]);

  const visibleProducts = products;

  async function loadMore() {
    if (loadingMore || products.length >= total) return;
    setLoadingMore(true);
    const nextOffset = products.length;
    let query = supabase.from('products')
      .select('id,name,slug,short_description,external_image_url,price,compare_at_price,currency,stock_quantity,reserved_quantity,owner_id,owner_role,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order),product_variants(id,is_active),source_provider')
      .eq('status', 'published').eq('is_active', true);
    if (sort === 'price-asc') query = query.order('price', { ascending: true });
    else if (sort === 'price-desc') query = query.order('price', { ascending: false });
    else query = query.order('published_at', { ascending: false });
    query = query.range(nextOffset, nextOffset + PAGE_SIZE - 1);
    if (activeCategoryId) query = query.eq('category_id', activeCategoryId);
    if (search.trim()) query = query.ilike('name', '%' + search.trim() + '%');
    const { data, error: queryError } = await query;
    if (queryError) setError(queryError.message);
    else {
      const rows = (data ?? []) as unknown as Product[];
      setProducts((current) => [...current, ...rows]);
      if (rows.length) {
        const { data: ratingRows } = await supabase.from('product_review_summaries').select('product_id,average_rating,review_count').in('product_id', rows.map((item) => item.id));
        if (ratingRows) setRatings((current) => ({ ...current, ...Object.fromEntries(ratingRows.map((row) => [row.product_id, { average_rating: Number(row.average_rating), review_count: Number(row.review_count) }])) }));
      }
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
  const sellerLabel = (item: Product) => item.owner_role === 'platform' ? 'Sold by Mercova' : stores[item.owner_id]?.store_name || (item.owner_role === 'supplier' ? 'Verified supplier' : 'Independent seller');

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
          <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">{mode === 'category' ? 'AVAILABLE IN THIS CATEGORY' : 'PUBLISHED LISTINGS'}</p><h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{mode === 'category' ? 'Products in ' + (category?.name ?? 'this category') : 'Browse the marketplace'}</h2><p className="mt-2 text-xs text-[#888]">{total.toLocaleString()} published {total === 1 ? 'product' : 'products'}</p></div><div className="flex w-full flex-wrap gap-2 sm:w-auto"><label className="min-w-0 flex-1 sm:flex-none"><span className="sr-only">Filter by category</span><select aria-label="Filter by category" value={activeCategoryId} onChange={(event) => { setSelectedCategoryId(event.target.value); }} className="w-full rounded-full border border-black/10 bg-white px-4 py-2.5 text-[10px] font-bold text-[#444] outline-none focus:border-[#D71920] sm:w-44"><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label><span className="sr-only">Sort products</span><select aria-label="Sort products" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)} className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-[10px] font-bold text-[#444] outline-none focus:border-[#D71920]"><option value="newest">Newest first</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option></select></label><a href="/explore" className="inline-flex items-center rounded-full border border-black/10 bg-white px-4 py-2.5 text-[10px] font-bold text-[#D71920]">Categories ↗</a></div></div>
          {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-xs text-red-700">{error}</p>}
          {cartMessage && <p role="status" className="mt-5 rounded-xl bg-green-50 p-4 text-xs font-bold text-green-800">{cartMessage}</p>}
          {loading ? <p className="mt-8 text-sm text-[#888]">Loading available products…</p> : visibleProducts.length === 0 ? <div className="mt-7 rounded-2xl border border-dashed border-black/15 bg-white p-10 text-center"><p className="font-bold">{search ? 'No products match your search.' : 'No published products in this collection yet.'}</p><p className="mt-2 text-xs text-[#888]">Try another search or browse all categories.</p><a href="/shop" className="mt-4 inline-flex rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white">Browse all products</a></div> :
            <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4 xl:grid-cols-5">{visibleProducts.map((item) => <MarketplaceProductCard key={item.id} product={item} rating={ratings[item.id] ?? null} sellerLabel={sellerLabel(item)} onAddToBag={() => addToBag(item)} />)}</div>}
          {!loading && products.length < total && <div className="mt-9 text-center"><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold disabled:opacity-50">{loadingMore ? 'Loading…' : 'Load more products'}</button></div>}
        </section>}
      </main>
      <footer className="border-t border-black/[.06] bg-white px-4 py-8 text-center text-[10px] text-[#999]">© {new Date().getFullYear()} Mercova. All rights reserved. · <a href="/shop" className="font-bold text-[#555]">Shop</a> · <a href="/explore" className="font-bold text-[#555]">Explore</a></footer>
    </div>
  );
}
