import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import AuthDialog from './components/AuthDialog';
import NotificationBell from './components/NotificationBell';
import RouteErrorBoundary from './components/RouteErrorBoundary';
import { disableMercovaPush } from './lib/push';
import { addCartLine, readCart } from './lib/cart';
import { supabase } from './lib/supabase';
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminCommercial = lazy(() => import('./pages/AdminCommercial'));
const SellerDashboard = lazy(() => import('./pages/SellerDashboard'));
const SellerStorefront = lazy(() => import('./pages/SellerStorefront'));
const SellerOrders = lazy(() => import('./pages/SellerOrders'));
const CartPage = lazy(() => import('./pages/CartPage'));
const CustomerOrders = lazy(() => import('./pages/CustomerOrders'));
const AdminOrderDesk = lazy(() => import('./pages/AdminOrderDesk'));
const AdminPlatformPayments = lazy(() => import('./pages/AdminPlatformPayments'));
const MarketplaceBrowsePage = lazy(() => import('./pages/MarketplaceBrowsePage'));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage'));
const MessagingPage = lazy(() => import('./pages/MessagingPage'));

type IconName = 'search' | 'user' | 'menu' | 'close' | 'heart' | 'arrow' | 'left' | 'right' | 'home' | 'grid' | 'sparkle';
type Category = { id: string; name: string; slug: string; image_url: string | null };
type FeaturedStore = { id: string; store_name: string; slug: string; description: string; logo_url: string | null; banner_url: string | null };
type Product = {
  id: string; name: string; slug: string; short_description: string | null; external_image_url?: string | null; description: string | null;
  price: number; compare_at_price: number | null; currency: string; stock_quantity: number | null; reserved_quantity: number;
  category_id: string | null; categories: { name: string; slug?: string } | null;
  product_images: { storage_path: string; alt_text: string | null; sort_order: number }[];
};

const slides = [
  { eyebrow: 'THE EVERYDAY EDIT', title: 'Find more of what you love.', accent: 'Little discoveries. Big delight.', copy: 'Fresh finds, standout essentials and independent brands — all in one place.', image: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=1800&q=90', mobile: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1100&q=90', action: 'Explore the collection' },
  { eyebrow: 'A BETTER WAY TO SHOP', title: 'Good things. Great discoveries.', accent: 'Your next favourite is waiting.', copy: 'From everyday essentials to thoughtful upgrades, find something worth bringing home.', image: 'https://images.unsplash.com/photo-1490312278390-ab64016e0aa9?auto=format&fit=crop&w=1800&q=90', mobile: 'https://images.unsplash.com/photo-1490312278390-ab64016e0aa9?auto=format&fit=crop&w=1100&q=90', action: 'See what is new' },
  { eyebrow: 'MADE FOR MORE', title: 'Shop local. Think bigger.', accent: 'Meet the people behind the products.', copy: 'Discover a growing marketplace connecting customers, independent sellers and suppliers.', image: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1800&q=90', mobile: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1100&q=90', action: 'Discover Mercova' },
];

const categoryArtwork: Record<string, string> = {
  'fashion-style': 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=700&q=85',
  'home-living': 'https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=700&q=85',
  'phones-electronics': 'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=700&q=85',
  'beauty-personal-care': 'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=700&q=85',
  'health-wellness': 'https://images.unsplash.com/photo-1540555700478-4be289fbe-ce?auto=format&fit=crop&w=700&q=85',
  'sports-outdoors': 'https://images.unsplash.com/photo-1517836357463-d25dfeac3438?auto=format&fit=crop&w=700&q=85',
  'food-groceries': 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=700&q=85',
  'office-stationery': 'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=700&q=85',
  automotive: 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=700&q=85',
  'baby-kids': 'https://images.unsplash.com/photo-1519689680058-324335c77eba?auto=format&fit=crop&w=700&q=85',
};
const fallbackArtwork = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=800&q=85';
function formatProductPrice(amount: number, currency: string) {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0 }).format(amount); }
  catch { return amount.toLocaleString('en-NG') + ' ' + (currency || 'NGN'); }
}

function productImage(product: Product) {
  const firstImage = [...(product.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order)[0];
  return firstImage ? supabase.storage.from('product-images').getPublicUrl(firstImage.storage_path).data.publicUrl : product.external_image_url || fallbackArtwork;
}

function Icon({ name, className = 'h-5 w-5' }: { name: IconName; className?: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const paths: Record<IconName, ReactNode> = {
    search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m16 16 4.2 4.2" /></>,
    user: <><circle cx="12" cy="8" r="3.3" /><path d="M5.2 20a6.8 6.8 0 0 1 13.6 0" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    heart: <path d="M20.5 8.8c0 5-8.5 10-8.5 10s-8.5-5-8.5-10A4.5 4.5 0 0 1 12 6.4a4.5 4.5 0 0 1 8.5 2.4Z" />,
    arrow: <><path d="M4 12h15M13 5l7 7-7 7" /></>,
    left: <path d="m15 18-6-6 6-6" />,
    right: <path d="m9 18 6-6-6-6" />,
    home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1Z" /></>,
    grid: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    sparkle: <><path d="m12 3 1.4 5.6L19 10l-5.6 1.4L12 17l-1.4-5.6L5 10l5.6-1.4Z" /><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7Z" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className={className} {...common}>{paths[name]}</svg>;
}

function Brand({ light = false }: { light?: boolean }) {
  return <a href="#top" aria-label="Mercova home" className="inline-flex items-center gap-2.5"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#D71920] text-white shadow-lg shadow-red-900/15"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none"><path d="M4 18V6l8 7 8-7v12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span><span className={'text-[25px] font-black tracking-[-0.075em] ' + (light ? 'text-white' : 'text-[#181818]')}>mercova<span className="text-[#D71920]">.</span></span></a>;
}

export default function App() {
  const [activeSlide, setActiveSlide] = useState(0);
  const [authOpen, setAuthOpen] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [hasSellerRole, setHasSellerRole] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [saved, setSaved] = useState<string[]>([]);
  const [cartCount, setCartCount] = useState(() => readCart().reduce((sum, item) => sum + item.quantity, 0));
  const [productRatings, setProductRatings] = useState<Record<string, { average_rating: number; review_count: number }>>({});
  const [showSaved, setShowSaved] = useState(false);
  const [catalogueCategories, setCatalogueCategories] = useState<Category[]>([]);
  const [catalogueProducts, setCatalogueProducts] = useState<Product[]>([]);
  const [catalogueTotal, setCatalogueTotal] = useState(0);
  const [catalogueLoadingMore, setCatalogueLoadingMore] = useState(false);
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueError, setCatalogueError] = useState('');
  const [featuredStores, setFeaturedStores] = useState<FeaturedStore[]>([]);
  const productRail = useRef<HTMLDivElement>(null);
  const currentPath = window.location.pathname.replace(/\/+$/, '');
  const isAdminRoute = currentPath === '/admin';
  const isAdminCommercialRoute = currentPath === '/admin/commercial';
  const isAdminOrdersRoute = currentPath === '/admin/orders';
  const isAdminPlatformPaymentsRoute = currentPath === '/admin/platform-payments';
  const isSellerOrdersRoute = currentPath === '/seller/orders';
  const isCartRoute = currentPath === '/cart';
  const isCustomerOrdersRoute = currentPath === '/orders';
  const isSellerRoute = currentPath === '/seller' || currentPath === '/supplier';
  const isSellerStorefrontRoute = /^\/store\/[^/]+$/.test(currentPath);
  const isShopRoute = currentPath === '/shop';
  const isExploreRoute = currentPath === '/explore';
  const isCategoryRoute = /^\/category\/[^/]+$/.test(currentPath);
  const isProductRoute = /^\/product\/[^/]+$/.test(currentPath);
  const isMessagesRoute = currentPath === '/messages';

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setActiveSlide((current) => (current + 1) % slides.length), 6200);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const syncSession = async (user: { id: string; email?: string | null } | null) => {
      if (!alive) return;
      setAccountEmail(user?.email ?? null);
      if (!user) { setIsAdmin(false); setHasSellerRole(false); return; }
      const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).eq('status', 'active').in('role', ['admin', 'vendor', 'supplier']);
      if (alive) {
        setIsAdmin(Boolean(data?.some((row) => row.role === 'admin')));
        setHasSellerRole(Boolean(data?.some((row) => row.role === 'vendor' || row.role === 'supplier')));
      }
    };
    void supabase.auth.getSession().then(({ data }) => syncSession(data.session?.user ?? null));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => { void syncSession(session?.user ?? null); });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadCatalogue() {
      if (isSellerStorefrontRoute) return;
      setCatalogueLoading(true);
      setCatalogueError('');
      const [categoryResult, productResult, storesResult, ratingsResult] = await Promise.all([
        supabase.from('categories').select('id,name,slug,image_url').eq('is_active', true).order('sort_order', { ascending: true }),
        supabase.from('products').select('id,name,slug,short_description,external_image_url,description,price,compare_at_price,currency,stock_quantity,reserved_quantity,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order)', { count: 'exact' }).eq('status', 'published').eq('is_active', true).order('published_at', { ascending: false }).range(0, 23),
        supabase.from('seller_stores').select('id,store_name,slug,description,logo_url,banner_url').eq('status', 'published').eq('is_featured', true).order('featured_order', { ascending: true }).limit(8),
        supabase.from('product_review_summaries').select('product_id,average_rating,review_count'),
      ]);
      if (!active) return;
      if (categoryResult.error || productResult.error) setCatalogueError(categoryResult.error?.message ?? productResult.error?.message ?? 'We could not load the catalogue.');
      else {
        setCatalogueCategories((categoryResult.data ?? []) as Category[]);
        setCatalogueProducts((productResult.data ?? []) as unknown as Product[]);
        setCatalogueTotal(productResult.count ?? productResult.data?.length ?? 0);
      }
      if (!storesResult.error) setFeaturedStores((storesResult.data ?? []) as FeaturedStore[]);
      if (!ratingsResult.error) {
        const summaries = Object.fromEntries((ratingsResult.data ?? []).map((row) => [row.product_id, { average_rating: Number(row.average_rating), review_count: Number(row.review_count) }]));
        setProductRatings(summaries);
      }
      setCatalogueLoading(false);
    }
    void loadCatalogue();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const nodes = document.querySelectorAll<HTMLElement>('.reveal-on-scroll');
    if (!('IntersectionObserver' in window)) { nodes.forEach((node) => node.classList.add('is-visible')); return; }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  const visibleProducts = useMemo(() => catalogueProducts.filter((product) => {
    const categoryMatches = selectedCategory === 'All' || product.category_id === selectedCategory;
    const savedMatches = !showSaved || saved.includes(product.id);
    const queryMatches = (product.name + ' ' + (product.categories?.name ?? '') + ' ' + (product.short_description ?? '')).toLowerCase().includes(search.trim().toLowerCase());
    return categoryMatches && savedMatches && queryMatches;
  }), [catalogueProducts, selectedCategory, showSaved, saved, search]);

  async function signOut() { try { await disableMercovaPush(); } catch { /* keep sign-out available if push cleanup is unavailable */ } await supabase.auth.signOut(); setAccountMenuOpen(false); setMobileMenuOpen(false); }
  function openAccount() { if (accountEmail) setAccountMenuOpen((open) => !open); else setAuthOpen(true); }
  function toggleSaved(id: string) { setSaved((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]); }
  function addProductToCart(productId: string) {
    const next = addCartLine(productId);
    setCartCount(next.reduce((sum, item) => sum + item.quantity, 0));
  }
  async function loadMoreHomeProducts() {
    if (catalogueLoadingMore || catalogueProducts.length >= catalogueTotal) return;
    setCatalogueLoadingMore(true);
    const from = catalogueProducts.length;
    const { data, error } = await supabase.from('products')
      .select('id,name,slug,short_description,external_image_url,description,price,compare_at_price,currency,stock_quantity,reserved_quantity,category_id,categories(name,slug),product_images(storage_path,alt_text,sort_order)')
      .eq('status', 'published').eq('is_active', true).order('published_at', { ascending: false }).range(from, from + 23);
    if (error) setCatalogueError(error.message);
    else setCatalogueProducts((current) => [...current, ...((data ?? []) as unknown as Product[])]);
    setCatalogueLoadingMore(false);
  }
  function scrollProducts(direction: 'left' | 'right') { productRail.current?.scrollBy({ left: direction === 'left' ? -310 : 310, behavior: 'smooth' }); }
  function runSearch() { document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' }); }

  if (isAdminPlatformPaymentsRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading platform payment settings…</div>}><AdminPlatformPayments /></Suspense>;
  if (isAdminOrdersRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading order support desk…</div>}><AdminOrderDesk /></Suspense>;
  if (isAdminRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading secure admin workspace…</div>}><AdminDashboard /></Suspense>;
  if (isAdminCommercialRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading plan management…</div>}><AdminCommercial /></Suspense>;
  if (isSellerOrdersRoute) return <RouteErrorBoundary title="Seller orders could not be displayed"><Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading seller orders…</div>}><SellerOrders /></Suspense></RouteErrorBoundary>;
  if (isCartRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Opening your cart…</div>}><CartPage /></Suspense>;
  if (isCustomerOrdersRoute) return <RouteErrorBoundary title="Your orders could not be displayed"><Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading your orders…</div>}><CustomerOrders /></Suspense></RouteErrorBoundary>;
  if (isSellerRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f7f8] text-sm text-[#777]">Loading seller workspace…</div>}><SellerDashboard /></Suspense>;
  if (isSellerStorefrontRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f7f6f4] text-sm text-[#777]">Opening independent store…</div>}><SellerStorefront /></Suspense>;
  if (isShopRoute || isExploreRoute || isCategoryRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f8f8f8] text-sm text-[#777]">Loading marketplace…</div>}><MarketplaceBrowsePage mode={isExploreRoute ? 'explore' : isCategoryRoute ? 'category' : 'shop'} /></Suspense>;
  if (isProductRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f8f8f8] text-sm text-[#777]">Loading product…</div>}><ProductDetailPage /></Suspense>;
  if (isMessagesRoute) return <Suspense fallback={<div className="grid min-h-screen place-items-center bg-[#f8f8f8] text-sm text-[#777]">Loading messages…</div>}><MessagingPage /></Suspense>;
  const slide = slides[activeSlide];

  return (
    <div id="top" className="app-shell min-h-screen bg-white pb-20 text-[#181818] lg:pb-0">
      <div className="hidden bg-[#181818] px-4 py-2 text-center text-[10px] font-bold tracking-[0.17em] text-white sm:block">WELCOME TO MERCOVA — DISCOVER MORE, EVERY DAY <span className="mx-2 text-[#ff777b]">✦</span> SHOP THE NEW COLLECTION</div>
      <header className="site-header sticky top-0 z-[60] border-b border-black/[0.06] bg-white/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-7 lg:px-8 lg:py-4">
          <Brand />
          <nav className="hidden items-center gap-6 text-[12px] font-semibold text-[#555] xl:flex"><a className="nav-link" href="/shop">Shop</a><a className="nav-link" href="/explore">Explore</a><a className="nav-link" href="#stores">Independent stores</a><a className="nav-link" href="/seller">Sell on Mercova</a><a className="nav-link" href="#about">Our story</a></nav>
          <label className="desktop-search hidden min-w-0 flex-1 items-center gap-2 rounded-full border border-black/10 bg-[#f8f8f8] px-4 py-2.5 transition focus-within:border-[#D71920] focus-within:bg-white lg:flex lg:max-w-[260px] xl:max-w-[300px]"><Icon name="search" className="h-4 w-4 shrink-0 text-[#888]" /><input value={search} onChange={(event) => { setSearch(event.target.value); setShowSaved(false); }} onKeyDown={(event) => { if (event.key === 'Enter') runSearch(); }} placeholder="Search products..." aria-label="Search the Mercova catalogue" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[#999]" />{search && <button type="button" aria-label="Clear search" onClick={() => setSearch('')} className="text-xs font-bold text-[#D71920]">×</button>}</label>
          <div className="hidden items-center gap-3 lg:flex">
            {accountEmail && <><NotificationBell /><a href="/messages" aria-label="Open messages" className="rounded-full border border-black/10 px-3 py-2 text-[11px] font-bold hover:border-[#D71920]">Messages</a></>}
            <a href="/cart" className="rounded-full border border-black/10 px-3 py-2 text-[11px] font-bold hover:border-[#D71920]">Bag ({cartCount})</a>
            <a href="/orders" className="rounded-full border border-black/10 px-3 py-2 text-[11px] font-bold hover:border-[#D71920]">My orders</a>
            {accountEmail ? <div className="relative">
              <button type="button" onClick={openAccount} className="flex items-center gap-2 rounded-full border border-black/10 px-4 py-2 text-left text-[11px] font-bold hover:border-[#D71920]"><span>Account</span><span className="text-[#D71920]">⌄</span></button>
              {accountMenuOpen && <div className="absolute right-0 top-full z-50 mt-2 w-64 rounded-2xl border border-black/10 bg-white p-2 shadow-xl"><p className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#999]">Signed in</p><p className="truncate px-3 pb-3 text-xs font-semibold">{accountEmail}</p>{isAdmin && <a href="/admin" className="block rounded-lg bg-red-50 px-3 py-2.5 text-xs font-bold text-[#D71920]">Open admin dashboard →</a>}{hasSellerRole && <a href="/seller" className="block rounded-lg px-3 py-2.5 text-xs font-bold text-[#D71920]">Open seller workspace →</a>}<button type="button" onClick={signOut} className="w-full rounded-lg px-3 py-2.5 text-left text-xs font-bold text-[#555] hover:bg-[#f5f5f5]">Sign out</button></div>}
            </div> : <><button type="button" onClick={() => setAuthOpen(true)} className="px-3 py-3 text-[12px] font-bold transition hover:text-[#D71920]">Sign in</button><button type="button" onClick={() => setAuthOpen(true)} className="rounded-full bg-[#D71920] px-5 py-3 text-[12px] font-bold text-white shadow-lg shadow-red-700/15 transition hover:-translate-y-0.5 hover:bg-[#b9141b]">Create account</button></>}
          </div>
          <div className="flex items-center gap-2 lg:hidden"><button type="button" onClick={() => setMobileMenuOpen((open) => !open)} aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'} className="grid h-10 w-10 place-items-center rounded-full bg-[#f6f6f6]"><Icon name={mobileMenuOpen ? 'close' : 'menu'} /></button></div>
        </div>
        {mobileMenuOpen && <nav className="mobile-menu-panel grid gap-1 border-t border-black/5 bg-white px-5 py-4 text-sm font-semibold lg:hidden"><a className="rounded-xl px-3 py-3" href="/cart" onClick={() => setMobileMenuOpen(false)}>Shopping bag ({cartCount})</a><a className="rounded-xl px-3 py-3" href="/orders" onClick={() => setMobileMenuOpen(false)}>My orders</a>{accountEmail && <><div className="px-3 py-2"><NotificationBell /></div><a className="rounded-xl px-3 py-3" href="/messages" onClick={() => setMobileMenuOpen(false)}>Messages</a></>}<a className="rounded-xl px-3 py-3" href="/shop" onClick={() => setMobileMenuOpen(false)}>Shop all products</a><a className="rounded-xl px-3 py-3" href="/explore" onClick={() => setMobileMenuOpen(false)}>Explore categories</a><a className="rounded-xl px-3 py-3" href="/seller" onClick={() => setMobileMenuOpen(false)}>Seller workspace</a><a className="rounded-xl px-3 py-3" href="#about" onClick={() => setMobileMenuOpen(false)}>Our story</a>{isAdmin && <a className="rounded-xl bg-red-50 px-3 py-3 font-bold text-[#D71920]" href="/admin">Open admin dashboard →</a>}{hasSellerRole && <a className="rounded-xl bg-red-50 px-3 py-3 font-bold text-[#D71920]" href="/seller">Open seller workspace →</a>}{accountEmail && <><p className="px-3 pt-2 text-xs text-[#888]">{accountEmail}</p><button type="button" onClick={signOut} className="rounded-xl px-3 py-3 text-left">Sign out</button></>}{!accountEmail && <button type="button" onClick={() => { setMobileMenuOpen(false); setAuthOpen(true); }} className="rounded-xl bg-[#D71920] px-3 py-3 text-left font-bold text-white">Sign in / Create account</button>}</nav>}
      </header>

      <main>
        <section className="mobile-only-hero relative mx-3 mt-3 overflow-hidden rounded-[1.8rem] bg-[#221d1d] lg:hidden">
          <div key={'mobile-' + activeSlide} className="absolute inset-0 hero-image-enter"><img src={slide.mobile} alt="" className="h-full w-full object-cover" /><div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/10" /></div>
          <div className="relative z-10 flex min-h-[540px] flex-col justify-between px-5 pb-6 pt-5 text-white sm:min-h-[620px] sm:px-8 sm:pb-8">
            <div className="flex items-center justify-between"><span className="rounded-full border border-white/35 bg-black/20 px-3 py-2 text-[9px] font-extrabold tracking-[0.16em] backdrop-blur-md">DISCOVER THE MERCOVA EDIT</span><span className="text-[10px] font-bold tracking-widest text-white/80">{String(activeSlide + 1).padStart(2, '0')} / 03</span></div>
            <div key={'mobile-copy-' + activeSlide} className="hero-copy-enter max-w-[520px]"><p className="mb-3 text-[9px] font-extrabold tracking-[0.24em] text-[#ffb0b3]">{slide.eyebrow}</p><h1 className="max-w-[540px] text-[clamp(3rem,13vw,5.7rem)] font-semibold leading-[0.91] tracking-[-0.075em]">{slide.title}</h1><p className="mt-4 max-w-sm font-serif text-xl italic text-[#ffb0b3] sm:text-2xl">{slide.accent}</p><p className="mt-3 max-w-sm text-xs leading-6 text-white/75 sm:text-sm">{slide.copy}</p><a href="#shop" className="mt-6 inline-flex items-center gap-3 rounded-full bg-[#D71920] px-5 py-3.5 text-xs font-extrabold text-white shadow-xl shadow-black/20 transition active:scale-[.97]">{slide.action}<Icon name="arrow" className="h-4 w-4" /></a></div>
            <div className="flex items-center justify-between gap-4"><div className="flex flex-1 gap-1.5">{slides.map((item, index) => <button key={item.eyebrow} onClick={() => setActiveSlide(index)} aria-label={'Show hero slide ' + (index + 1)} className="hero-progress h-1.5 flex-1 overflow-hidden rounded-full bg-white/35"><span className={index === activeSlide ? 'active' : ''} /></button>)}</div><div className="flex gap-2"><button type="button" onClick={() => setActiveSlide((current) => (current + slides.length - 1) % slides.length)} aria-label="Previous slide" className="grid h-9 w-9 place-items-center rounded-full border border-white/50 bg-black/10 backdrop-blur"><Icon name="left" /></button><button type="button" onClick={() => setActiveSlide((current) => (current + 1) % slides.length)} aria-label="Next slide" className="grid h-9 w-9 place-items-center rounded-full border border-white/50 bg-black/10 backdrop-blur"><Icon name="right" /></button></div></div>
          </div>
        </section>

        <section className="desktop-hero-wrap mx-auto hidden max-w-[1600px] px-5 pt-6 lg:block">
          <div className="desktop-hero relative grid min-h-[650px] grid-cols-[1.02fr_.98fr] overflow-hidden rounded-[2rem] bg-[#171717]">
            <div className="relative z-10 flex flex-col justify-center px-12 py-16 text-white xl:px-20"><p className="mb-6 inline-flex items-center gap-3 text-[10px] font-extrabold tracking-[0.24em] text-white/75"><span className="h-px w-8 bg-[#ff777b]" />{slide.eyebrow}</p><div key={'desktop-copy-' + activeSlide} className="hero-copy-enter"><h1 className="max-w-2xl text-[clamp(4rem,6.3vw,7.4rem)] font-semibold leading-[0.9] tracking-[-0.08em]">{slide.title}</h1><p className="mt-6 font-serif text-3xl italic text-[#ff969a]">{slide.accent}</p><p className="mt-5 max-w-lg text-sm leading-7 text-white/65">{slide.copy}</p><a href="#shop" className="mt-9 inline-flex items-center gap-4 rounded-full bg-[#D71920] px-7 py-4 text-sm font-bold text-white transition hover:-translate-y-1 hover:bg-[#b9141b]">{slide.action}<Icon name="arrow" /></a></div><div className="mt-14 flex items-center gap-5"><span className="text-[10px] font-extrabold tracking-[.2em] text-white/45">{String(activeSlide + 1).padStart(2, '0')} — 03</span><div className="flex gap-2">{slides.map((item, index) => <button key={item.eyebrow} onClick={() => setActiveSlide(index)} aria-label={'Show hero slide ' + (index + 1)} className={'h-1.5 rounded-full transition-all ' + (index === activeSlide ? 'w-12 bg-[#D71920]' : 'w-5 bg-white/35 hover:bg-white')} />)}</div><div className="ml-auto flex gap-2"><button onClick={() => setActiveSlide((current) => (current + slides.length - 1) % slides.length)} aria-label="Previous slide" className="grid h-11 w-11 place-items-center rounded-full border border-white/25 transition hover:bg-white hover:text-black"><Icon name="left" /></button><button onClick={() => setActiveSlide((current) => (current + 1) % slides.length)} aria-label="Next slide" className="grid h-11 w-11 place-items-center rounded-full border border-white/25 transition hover:bg-white hover:text-black"><Icon name="right" /></button></div></div></div>
            <div className="relative min-h-full overflow-hidden"><div key={'desktop-image-' + activeSlide} className="absolute inset-0 hero-image-enter"><img src={slide.image} alt="" className="h-full w-full object-cover" /><div className="absolute inset-0 bg-gradient-to-r from-[#171717]/55 via-transparent to-black/5" /></div><div className="absolute bottom-8 right-8 rounded-2xl border border-white/25 bg-black/25 px-5 py-4 text-white backdrop-blur-xl"><p className="text-[9px] font-extrabold tracking-[.2em] text-white/60">THE MERCOVA PROMISE</p><p className="mt-1 text-lg font-semibold">Good finds. Good people.</p></div><div className="absolute right-8 top-8 rounded-full border border-white/30 bg-black/15 px-4 py-2 text-[9px] font-bold tracking-[.18em] text-white backdrop-blur">SHOP • SELL • SOURCE</div></div>
          </div>
        </section>

        <section className="mx-auto max-w-[1440px] px-4 py-6 sm:px-7 sm:py-9 lg:px-10 lg:py-11">
          <div className="mobile-search lg:hidden"><label className="flex items-center gap-3 rounded-2xl border border-black/[.07] bg-[#f7f7f7] px-4 py-3.5 shadow-sm focus-within:border-[#D71920] focus-within:bg-white"><Icon name="search" className="h-5 w-5 shrink-0 text-[#888]" /><input value={search} onChange={(event) => { setSearch(event.target.value); setShowSaved(false); }} onKeyDown={(event) => { if (event.key === 'Enter') runSearch(); }} placeholder="What are you looking for today?" className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[#999]" aria-label="Search products" /><span className="text-[9px] font-bold text-[#D71920]">SEARCH</span></label></div>
          <div className="trust-ribbon mt-5 grid grid-cols-3 gap-2 rounded-2xl bg-[#f7f7f7] px-3 py-4 sm:mt-0 sm:gap-6 sm:px-7"><div className="flex items-center gap-2.5"><span className="trust-icon">✦</span><div><p className="text-[10px] font-extrabold sm:text-xs">Curated finds</p><p className="hidden text-[10px] text-[#888] sm:block">Worth discovering</p></div></div><div className="flex items-center gap-2.5"><span className="trust-icon">↗</span><div><p className="text-[10px] font-extrabold sm:text-xs">Seller-first</p><p className="hidden text-[10px] text-[#888] sm:block">Built for small business</p></div></div><div className="flex items-center gap-2.5"><span className="trust-icon">♡</span><div><p className="text-[10px] font-extrabold sm:text-xs">Community-led</p><p className="hidden text-[10px] text-[#888] sm:block">Shop local, grow together</p></div></div></div>
        </section>

        <section id="categories" className="reveal-on-scroll mx-auto max-w-[1440px] px-4 pb-10 sm:px-7 sm:pb-16 lg:px-10 lg:pb-24">
          <div className="flex items-end justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.22em] text-[#D71920]">EXPLORE THE POSSIBILITIES</p><h2 className="mt-2 text-[clamp(1.8rem,5vw,3.3rem)] font-semibold tracking-[-.065em]">Find your kind of <span className="font-serif italic text-[#D71920]">good.</span></h2><p className="mt-1 text-xs text-[#888] sm:text-sm">A little inspiration for whatever you need.</p></div><a href="#shop" className="hidden items-center gap-2 pb-1 text-xs font-bold text-[#D71920] sm:inline-flex">View the edit <Icon name="arrow" className="h-4 w-4" /></a></div>
          <div className="category-rail mt-5 flex gap-3 overflow-x-auto pb-3 sm:mt-8 sm:gap-5">{catalogueCategories.map((category, index) => <a href={'/category/' + category.slug} key={category.id} className="category-tile group relative min-w-[118px] flex-1 overflow-hidden rounded-2xl bg-[#eee] text-left sm:min-w-0"><div className="category-photo relative aspect-[.82] overflow-hidden sm:aspect-[.92]"><img src={category.image_url || categoryArtwork[category.slug] || fallbackArtwork} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-110" /><div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/5" /><span className="absolute left-3 top-3 text-lg text-white sm:text-xl">{String(index + 1).padStart(2, '0')}</span><span className="absolute bottom-3 left-3 right-2 text-[11px] font-extrabold leading-tight text-white sm:bottom-4 sm:left-4 sm:text-base">{category.name}</span></div></a>)}</div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">{['All', ...catalogueCategories.map((category) => category.id)].map((categoryId) => { const category = catalogueCategories.find((item) => item.id === categoryId); const label = category ? category.name : 'All'; return <button key={categoryId} type="button" onClick={() => { setSelectedCategory(categoryId); setShowSaved(false); }} className={'shrink-0 rounded-full border px-4 py-2 text-[10px] font-bold transition ' + (selectedCategory === categoryId && !showSaved ? 'border-[#D71920] bg-[#D71920] text-white' : 'border-black/10 bg-white text-[#555] hover:border-[#D71920] hover:text-[#D71920]')}>{label}</button>; })}</div>
        </section>

        <section id="shop" className="reveal-on-scroll bg-[#f8f8f8] py-10 sm:py-16 lg:py-24">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-7 lg:px-10">
            <div className="flex items-end justify-between gap-4"><div><p className="text-[9px] font-extrabold tracking-[.22em] text-[#D71920]">{showSaved ? 'YOUR PERSONAL EDIT' : 'THE MERCOVA SELECTION'}</p><h2 className="mt-2 text-[clamp(1.8rem,5vw,3.3rem)] font-semibold leading-none tracking-[-.065em]">{showSaved ? 'Your saved finds' : 'Worth a closer look'}<span className="text-[#D71920]">.</span></h2><p className="mt-2 text-xs text-[#888] sm:text-sm">{showSaved ? 'The products you have saved for later.' : 'Discover live listings from Mercova sellers.'}</p></div><div className="hidden gap-2 sm:flex"><button type="button" onClick={() => scrollProducts('left')} aria-label="Scroll products left" className="grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white transition hover:border-[#D71920] hover:text-[#D71920]"><Icon name="left" /></button><button type="button" onClick={() => scrollProducts('right')} aria-label="Scroll products right" className="grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white transition hover:border-[#D71920] hover:text-[#D71920]"><Icon name="right" /></button></div></div>
            <div className="product-rail mt-6 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 sm:mt-9 sm:grid sm:grid-cols-3 sm:gap-5 sm:overflow-visible sm:pb-0 xl:grid-cols-5" ref={productRail}>
              {visibleProducts.map((product) => <article key={product.id} className="product-card group w-[72vw] max-w-[290px] shrink-0 snap-start sm:w-auto sm:max-w-none"><div className="relative aspect-[.88] overflow-hidden rounded-[1.25rem] bg-[#eaeaea] sm:rounded-2xl"><a href={'/product/' + product.slug} className="block h-full w-full"><img src={productImage(product)} alt={product.product_images?.[0]?.alt_text || product.name} loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" /></a><span className="absolute left-3 top-3 rounded-full bg-white/95 px-3 py-1.5 text-[8px] font-extrabold tracking-[.13em] text-[#D71920] backdrop-blur">MERCOVA FIND</span><button type="button" aria-label={(saved.includes(product.id) ? 'Remove ' + product.name + ' from saved items' : 'Save ' + product.name)} onClick={() => toggleSaved(product.id)} className={'absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full shadow-md transition ' + (saved.includes(product.id) ? 'bg-[#D71920] text-white' : 'bg-white/95 text-[#333] hover:bg-[#D71920] hover:text-white')}><Icon name="heart" className="h-4 w-4" /></button><div className="absolute bottom-3 left-3 rounded-full bg-black/35 px-3 py-1.5 text-[8px] font-bold text-white backdrop-blur">{(product.categories?.name || 'Marketplace').toUpperCase()}</div></div><div className="pt-3"><h3 className="text-xs font-extrabold leading-5 sm:text-sm"><a href={'/product/' + product.slug} className="transition hover:text-[#D71920]">{product.name}</a></h3>{product.short_description && <p className="mt-1 line-clamp-2 text-[10px] leading-5 text-[#888]">{product.short_description}</p>}{productRatings[product.id] && <p className="mt-1 text-[10px] font-bold text-[#95621b]">★ {productRatings[product.id].average_rating.toFixed(1)} <span className="font-normal text-[#999]">({productRatings[product.id].review_count} reviews)</span></p>}<div className="mt-2 flex items-center justify-between gap-2"><span className="text-sm font-black">{formatProductPrice(Number(product.price), product.currency)}</span>{product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity <= 0 ? <span className="text-[9px] font-bold text-[#b42318]">Out of stock</span> : product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity <= 5 ? <span className="text-[9px] font-bold text-[#a15c00]">Only {product.stock_quantity - product.reserved_quantity} left</span> : <span className="text-[9px] text-[#aaa]">Available</span>}</div><button type="button" disabled={product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity <= 0} onClick={() => addProductToCart(product.id)} className="mt-3 w-full rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-extrabold text-white transition hover:bg-[#b9141b] disabled:cursor-not-allowed disabled:bg-[#ddd] disabled:text-[#777]">Add to bag</button></div></article>)}
              {!catalogueLoading && visibleProducts.length === 0 && <div className="w-full rounded-2xl border border-dashed border-black/15 bg-white px-5 py-12 text-center sm:col-span-3 xl:col-span-5"><p className="text-sm font-bold">{showSaved ? 'Nothing saved yet.' : search || selectedCategory !== 'All' ? 'No matching products found.' : 'The catalogue is getting ready.'}</p><p className="mt-2 text-xs text-[#888]">{showSaved ? 'Tap the heart on an item to keep it here.' : search || selectedCategory !== 'All' ? 'Try another search or choose a different category.' : 'New products will appear as Mercova sellers publish their listings.'}</p><button type="button" onClick={() => { setShowSaved(false); setSearch(''); setSelectedCategory('All'); }} className="mt-4 rounded-full bg-[#D71920] px-5 py-2.5 text-xs font-bold text-white">Show all products</button></div>}
              {catalogueLoading && <div className="w-full rounded-2xl bg-white px-5 py-12 text-center text-xs text-[#888] sm:col-span-3 xl:col-span-5">Loading published products…</div>}
              {catalogueError && <div role="alert" className="w-full rounded-2xl bg-red-50 px-5 py-5 text-center text-xs text-red-700 sm:col-span-3 xl:col-span-5">{catalogueError}</div>}
            </div>
            {!catalogueLoading && catalogueProducts.length < catalogueTotal && <div className="mt-8 text-center"><button type="button" onClick={() => void loadMoreHomeProducts()} disabled={catalogueLoadingMore} className="rounded-full border border-black/15 bg-white px-7 py-3 text-xs font-extrabold transition hover:border-[#D71920] disabled:opacity-50">{catalogueLoadingMore ? 'Loading products…' : 'Load more products'}</button><p className="mt-2 text-[9px] text-[#999]">Showing {catalogueProducts.length} of {catalogueTotal} published products</p></div>}
            <p className="mt-2 text-center text-[9px] text-[#aaa]">Only live, published listings from Mercova sellers appear here.</p>
          </div>
        </section>

        {featuredStores.length > 0 && <section id="stores" className="reveal-on-scroll mx-auto max-w-[1440px] px-4 py-10 sm:px-7 sm:py-16 lg:px-10 lg:py-20">
          <div className="flex items-end justify-between gap-3"><div><p className="text-[9px] font-extrabold tracking-[.22em] text-[#D71920]">MEET OUR SELLERS</p><h2 className="mt-2 text-[clamp(1.9rem,5vw,3.4rem)] font-semibold tracking-[-.065em]">Independent stores<span className="text-[#D71920]">.</span></h2><p className="mt-2 text-xs text-[#888] sm:text-sm">Explore a seller’s own space, collection and story.</p></div><span className="hidden text-[10px] font-bold tracking-wider text-[#999] sm:block">FEATURED ON MERCOVA</span></div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{featuredStores.map((store) => <a href={'/store/' + store.slug} key={store.id} className="group overflow-hidden rounded-2xl border border-black/[.06] bg-white transition duration-300 hover:-translate-y-1 hover:shadow-xl"><div className="relative h-36 overflow-hidden bg-[#eee] sm:h-40">{store.banner_url ? <img src={store.banner_url} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" /> : <div className="h-full w-full bg-[radial-gradient(circle_at_80%_20%,rgba(215,25,32,.22),transparent_36%),linear-gradient(135deg,#24201f,#dedad7)]" />}<div className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" /><span className="absolute bottom-3 left-4 rounded-full border border-white/30 bg-black/25 px-3 py-1.5 text-[8px] font-extrabold tracking-[.15em] text-white backdrop-blur">INDEPENDENT STORE</span></div><div className="flex items-center gap-3 p-4">{store.logo_url ? <img src={store.logo_url} alt="" loading="lazy" className="h-11 w-11 rounded-xl border border-black/5 bg-white object-cover" /> : <span className="grid h-11 w-11 place-items-center rounded-xl bg-red-50 text-base font-black text-[#D71920]">{store.store_name.slice(0,1).toUpperCase()}</span>}<div className="min-w-0 flex-1"><h3 className="truncate text-sm font-extrabold">{store.store_name}</h3><p className="mt-1 line-clamp-2 text-[10px] leading-4 text-[#888]">{store.description || 'Discover this independent Mercova seller.'}</p></div><Icon name="right" className="h-4 w-4 shrink-0 text-[#D71920] transition group-hover:translate-x-1" /></div></a>)}</div>
        </section>}

        <section id="sellers" className="reveal-on-scroll mx-auto max-w-[1440px] px-4 py-10 sm:px-7 sm:py-16 lg:px-10 lg:py-24">
          <div className="story-panel relative overflow-hidden rounded-[1.7rem] bg-[#1c1a1a] text-white"><div className="absolute inset-0 opacity-45"><img src="https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1600&q=85" alt="" loading="lazy" className="h-full w-full object-cover" /></div><div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/65 to-black/20" /><div className="relative z-10 max-w-2xl px-6 py-12 sm:px-12 sm:py-16 lg:px-16 lg:py-20"><p className="text-[9px] font-extrabold tracking-[.22em] text-[#ff9296]">YOUR BUSINESS BELONGS HERE</p><h2 className="mt-4 text-[clamp(2.2rem,7vw,4.8rem)] font-semibold leading-[.98] tracking-[-.07em]">Your products deserve a bigger <span className="font-serif italic text-[#ff9296]">stage.</span></h2><p className="mt-5 max-w-xl text-xs leading-6 text-white/70 sm:text-sm sm:leading-7">Bring your business to a marketplace made for independent sellers and growing brands. Build your presence and connect with new customers.</p><div className="mt-7 flex flex-wrap gap-3"><a href="/seller" className="rounded-full bg-[#D71920] px-6 py-3.5 text-xs font-extrabold text-white transition hover:-translate-y-1 hover:bg-[#b9141b]">Open seller workspace <Icon name="arrow" className="ml-2 inline h-4 w-4" /></a><a href="#about" className="rounded-full border border-white/35 px-6 py-3.5 text-xs font-bold text-white transition hover:bg-white hover:text-black">Why Mercova?</a></div></div><div className="absolute bottom-7 right-7 hidden rounded-2xl border border-white/20 bg-black/20 p-5 backdrop-blur-xl sm:block"><Icon name="sparkle" className="h-7 w-7 text-[#ff9296]" /><p className="mt-3 text-xs font-bold">Built for the next<br />generation of commerce.</p></div></div>
        </section>

        <section id="about" className="reveal-on-scroll bg-[#f8f8f8] px-4 py-12 text-center sm:px-7 sm:py-20 lg:px-10 lg:py-24"><p className="text-[9px] font-extrabold tracking-[.22em] text-[#D71920]">THE MERCOVA IDEA</p><h2 className="mx-auto mt-3 max-w-3xl text-[clamp(2rem,6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-.07em]">A marketplace where good products and good businesses <span className="font-serif italic text-[#D71920]">meet.</span></h2><p className="mx-auto mt-5 max-w-2xl text-xs leading-6 text-[#777] sm:text-sm sm:leading-7">We are building more than a place to shop. Mercova is growing into a connected space for customers, independent sellers and suppliers to discover opportunities and do business with confidence.</p><div className="mx-auto mt-9 grid max-w-3xl grid-cols-3 gap-3 sm:gap-8"><div><p className="text-2xl font-black tracking-tight sm:text-4xl">01</p><p className="mt-1 text-[9px] font-bold text-[#888] sm:text-xs">DISCOVER</p></div><div><p className="text-2xl font-black tracking-tight sm:text-4xl">02</p><p className="mt-1 text-[9px] font-bold text-[#888] sm:text-xs">CONNECT</p></div><div><p className="text-2xl font-black tracking-tight sm:text-4xl">03</p><p className="mt-1 text-[9px] font-bold text-[#888] sm:text-xs">GROW</p></div></div></section>
      </main>

      <footer className="bg-[#171717] px-5 pb-9 pt-10 text-white sm:px-8 sm:pt-14 lg:px-10"><div className="mx-auto flex max-w-[1440px] flex-col justify-between gap-8 sm:flex-row sm:items-start"><div><Brand light /><p className="mt-3 text-xs text-white/45">Shop. Sell. Source. Grow.</p></div><div className="grid grid-cols-2 gap-x-12 gap-y-3 text-xs font-semibold text-white/65"><a href="/shop" className="hover:text-white">Shop</a><a href="/explore" className="hover:text-white">Explore</a><a href="/seller" className="hover:text-white">Sell on Mercova</a><a href="#about" className="hover:text-white">About us</a></div><div className="sm:text-right"><p className="text-xs font-bold">Discover more, every day.</p><p className="mt-2 text-[10px] text-white/40">© {new Date().getFullYear()} Mercova. All rights reserved.</p></div></div></footer>

      <nav className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-black/[.07] bg-white/95 px-2 pb-[max(env(safe-area-inset-bottom),8px)] pt-2 backdrop-blur-xl lg:hidden" aria-label="Mobile navigation">
        <a href="#top" className="bottom-nav-item"><Icon name="home" /><span>Home</span></a>
        <a href="/explore" className="bottom-nav-item"><Icon name="grid" /><span>Explore</span></a>
        <a href="/shop" className="bottom-nav-item"><span>▦</span><span>Shop</span></a>
        <a href="/cart" className="bottom-nav-item relative"><span>🛍</span><span>Bag</span>{cartCount > 0 && <i className="nav-count">{cartCount}</i>}</a>
        <button type="button" onClick={openAccount} className="bottom-nav-item"><Icon name="user" /><span>Account</span></button>
      </nav>
      {accountMenuOpen && accountEmail && <div className="fixed bottom-24 right-4 z-[70] w-[min(300px,calc(100vw-2rem))] rounded-2xl border border-black/10 bg-white p-4 shadow-2xl lg:hidden"><p className="text-[9px] font-extrabold tracking-widest text-[#999]">YOUR ACCOUNT</p><p className="mt-2 break-all text-xs font-bold">{accountEmail}</p>{isAdmin && <a href="/admin" className="mt-3 block rounded-xl bg-red-50 px-3 py-3 text-xs font-bold text-[#D71920]">Open admin dashboard →</a>}{hasSellerRole && <a href="/seller" className="mt-2 block rounded-xl bg-red-50 px-3 py-3 text-xs font-bold text-[#D71920]">Open seller workspace →</a>}<button type="button" onClick={signOut} className="mt-2 w-full rounded-xl px-3 py-3 text-left text-xs font-bold text-[#555] hover:bg-[#f7f7f7]">Sign out</button></div>}
      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
