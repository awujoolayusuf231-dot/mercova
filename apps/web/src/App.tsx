import { useEffect, useState } from 'react';
import AuthDialog from './components/AuthDialog';
import { supabase } from './lib/supabase';
import AdminDashboard from './pages/AdminDashboard';

const slides = [
  {
    eyebrow: 'THE EVERYDAY EDIT',
    title: 'Find more of what\nyou love.',
    accent: 'Shop smarter. Live better.',
    copy: 'Discover useful finds, standout essentials and independent brands — all in one place.',
    image: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=1500&q=85',
    action: 'Explore the collection',
  },
  {
    eyebrow: 'A BETTER WAY TO SHOP',
    title: 'Good things.\nGreat discoveries.',
    accent: 'Your next favourite is here.',
    copy: 'From everyday essentials to thoughtful upgrades, find products worth bringing home.',
    image: 'https://images.unsplash.com/photo-1490312278390-ab64016e0aa9?auto=format&fit=crop&w=1500&q=85',
    action: 'Discover what’s new',
  },
  {
    eyebrow: 'MADE FOR MORE',
    title: 'Shop local.\nThink bigger.',
    accent: 'Meet the people behind the products.',
    copy: 'Explore a growing marketplace connecting customers, independent sellers and suppliers.',
    image: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1500&q=85',
    action: 'Meet our sellers',
  },
];

const categories = [
  { name: 'Home & Living', detail: 'Make your space feel like you.', image: 'https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=900&q=85', count: 'Explore the edit' },
  { name: 'Fashion & Style', detail: 'Everyday pieces, elevated.', image: 'https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=85', count: 'Explore the edit' },
  { name: 'Tech & Gadgets', detail: 'Clever tools for modern life.', image: 'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=900&q=85', count: 'Explore the edit' },
  { name: 'Beauty & Wellness', detail: 'Little things that make a difference.', image: 'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=900&q=85', count: 'Explore the edit' },
];

const products = [
  { name: 'Minimal Everyday Tote', category: 'Fashion & Style', price: '₦18,500', rating: '4.9', reviews: 28, image: 'https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=800&q=85', tag: 'BESTSELLER' },
  { name: 'Ceramic Table Set', category: 'Home & Living', price: '₦32,000', rating: '4.8', reviews: 16, image: 'https://images.unsplash.com/photo-1490312278390-ab64016e0aa9?auto=format&fit=crop&w=800&q=85', tag: 'JUST IN' },
  { name: 'Wireless Audio Headset', category: 'Tech & Gadgets', price: '₦45,000', rating: '4.9', reviews: 42, image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=800&q=85', tag: 'POPULAR' },
  { name: 'Daily Care Essentials', category: 'Beauty & Wellness', price: '₦14,900', rating: '4.7', reviews: 12, image: 'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?auto=format&fit=crop&w=800&q=85', tag: 'EDITOR’S PICK' },
];

function Arrow({ left = false }: { left?: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none"><path d={left ? 'M19 12H5m7 7-7-7 7-7' : 'M5 12h14m-7-7 7 7-7 7'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Brand() {
  return <a href="#" aria-label="Mercova home" className="inline-flex items-center gap-2.5"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#D71920] text-white shadow-lg shadow-red-900/15"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none"><path d="M4 18V6l8 7 8-7v12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span><span className="text-[25px] font-black tracking-[-0.075em] text-[#181818]">mercova<span className="text-[#D71920]">.</span></span></a>;
}

export default function App() {
  const [active, setActive] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setActive((current) => (current + 1) % slides.length), 6500);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let alive = true;
    const syncSession = async (user: { id: string; email?: string } | null) => {
      if (!alive) return;
      setAccountEmail(user?.email ?? null);
      if (!user) {
        setIsAdmin(false);
        return;
      }
      const { data } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', user.id)
        .eq('role', 'admin')
        .eq('status', 'active')
        .maybeSingle();
      if (alive) setIsAdmin(Boolean(data));
    };
    supabase.auth.getSession().then(({ data }) => syncSession(data.session?.user ?? null));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncSession(session?.user ?? null);
    });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function signOut() {
    await supabase.auth.signOut();
    setAccountMenuOpen(false);
  }
  if (window.location.pathname.replace(/\/+$/, '') === '/admin') return <AdminDashboard />;
  const slide = slides[active];

  return (
    <div className="min-h-screen overflow-hidden bg-white text-[#181818]">
      <div className="bg-[#181818] px-4 py-2 text-center text-[10px] font-semibold tracking-[0.18em] text-white sm:text-xs">WELCOME TO MERCOVA — DISCOVER MORE, EVERY DAY <span className="mx-2 text-[#ff777b]">✦</span> SHOP THE NEW COLLECTION</div>
      <header className="relative z-30 border-b border-black/[0.06] bg-white">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between px-5 py-4 lg:px-10">
          <Brand />
          <nav className="hidden items-center gap-8 text-[13px] font-semibold text-[#555] lg:flex">
            <a className="nav-link" href="#shop">Shop</a><a className="nav-link" href="#categories">Categories</a><a className="nav-link" href="#sellers">For sellers</a><a className="nav-link" href="#about">Our story</a>
          </nav>
          <div className="hidden items-center gap-3 lg:flex">
            {accountEmail ? (
              <div className="relative">
                <button type="button" onClick={() => setAccountMenuOpen(!accountMenuOpen)} className="flex items-center gap-2 rounded-full border border-black/10 px-4 py-2.5 text-left text-[12px] font-bold hover:border-[#D71920]">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-[#D71920] text-[11px] text-white">{accountEmail.slice(0,1).toUpperCase()}</span>
                  <span className="max-w-[170px] truncate">{accountEmail}</span>
                  <span className="text-[#D71920]">⌄</span>
                </button>
                {accountMenuOpen && <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-black/10 bg-white p-2 shadow-xl">
                  <p className="px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#999]">Signed in</p>
                  <p className="truncate px-3 pb-3 text-xs font-semibold">{accountEmail}</p>
                  {isAdmin && <><div className="mb-1 rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-[#D71920]">Mercova platform administrator</div><a href="/admin" className="block rounded-lg px-3 py-2.5 text-xs font-bold text-[#D71920] hover:bg-red-50">Open admin dashboard →</a></>}
                  <button type="button" onClick={signOut} className="w-full rounded-lg px-3 py-2.5 text-left text-xs font-bold text-[#555] hover:bg-[#f5f5f5]">Sign out</button>
                </div>}
              </div>
            ) : (
              <><button type="button" onClick={() => setAuthOpen(true)} className="px-4 py-3 text-[13px] font-bold transition hover:text-[#D71920]">Sign in</button><button type="button" onClick={() => setAuthOpen(true)} className="rounded-full bg-[#D71920] px-6 py-3 text-[13px] font-bold text-white shadow-lg shadow-red-700/15 transition hover:-translate-y-0.5 hover:bg-[#b9141b]">Create account</button></>
            )}
          </div>
          <button onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle navigation" className="grid h-10 w-10 place-items-center rounded-full border border-black/10 lg:hidden"><span className="text-xl">{menuOpen ? '×' : '☰'}</span></button>
        </div>
        {menuOpen && <nav className="grid gap-1 border-t border-black/5 bg-white px-5 py-4 text-sm font-semibold lg:hidden"><a className="rounded-lg px-3 py-3" href="#shop" onClick={() => setMenuOpen(false)}>Shop</a><a className="rounded-lg px-3 py-3" href="#categories" onClick={() => setMenuOpen(false)}>Categories</a><a className="rounded-lg px-3 py-3" href="#sellers" onClick={() => setMenuOpen(false)}>For sellers</a>{accountEmail ? <><div className="px-3 py-3"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#999]">Signed in as</p><p className="mt-1 break-all text-xs font-bold">{accountEmail}</p>{isAdmin && <><p className="mt-1 text-[10px] font-bold text-[#D71920]">Platform administrator</p><a href="/admin" className="mt-2 block rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-[#D71920]">Open admin dashboard →</a></>}</div><button type="button" className="rounded-lg px-3 py-3 text-left font-bold" onClick={signOut}>Sign out</button></> : <button type="button" className="rounded-lg px-3 py-3 text-left" onClick={() => { setMenuOpen(false); setAuthOpen(true); }}>Sign in / Create account</button>}</nav>}
      </header>

      <main>
        <section className="relative mx-auto max-w-[1600px] px-3 pt-3 sm:px-5">
          <div className="hero-panel relative min-h-[590px] overflow-hidden rounded-[1.6rem] bg-[#211d1d] sm:min-h-[650px] lg:min-h-[700px]">
            <div key={active} className="absolute inset-0 animate-hero-image"><img src={slide.image} alt="" className="h-full w-full object-cover opacity-65" /><div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/35 to-black/5" /></div>
            <div className="relative z-10 flex min-h-[590px] flex-col justify-center px-7 py-16 text-white sm:min-h-[650px] sm:px-14 lg:min-h-[700px] lg:px-20">
              <div key={active + '-copy'} className="max-w-3xl animate-rise">
                <p className="mb-6 inline-flex items-center gap-3 text-[10px] font-bold tracking-[0.24em] text-white/80 sm:text-xs"><span className="h-px w-8 bg-[#ff7378]" />{slide.eyebrow}</p>
                <h1 className="whitespace-pre-line text-[clamp(3.5rem,8.4vw,8.3rem)] font-semibold leading-[0.91] tracking-[-0.075em]">{slide.title}</h1>
                <p className="mt-5 font-serif text-2xl italic text-[#ff9a9e] sm:text-3xl">{slide.accent}</p>
                <p className="mt-5 max-w-xl text-sm leading-7 text-white/80 sm:text-base">{slide.copy}</p>
                <a href={active === 2 ? '#sellers' : '#shop'} className="mt-8 inline-flex items-center gap-4 rounded-full bg-[#D71920] px-7 py-4 text-sm font-bold text-white transition hover:-translate-y-1 hover:bg-[#b9141b]"> {slide.action} <Arrow /></a>
              </div>
              <div className="absolute bottom-8 left-7 right-7 flex items-end justify-between sm:bottom-10 sm:left-14 sm:right-14 lg:left-20 lg:right-20">
                <div className="flex items-center gap-2">{slides.map((item, index) => <button key={item.eyebrow} aria-label={'Show slide ' + (index + 1)} onClick={() => setActive(index)} className={'h-1 rounded-full transition-all duration-300 ' + (active === index ? 'w-12 bg-[#D71920]' : 'w-5 bg-white/50 hover:bg-white')} />)}</div>
                <div className="flex gap-2"><button aria-label="Previous slide" onClick={() => setActive((active + slides.length - 1) % slides.length)} className="grid h-11 w-11 place-items-center rounded-full border border-white/40 text-white transition hover:bg-white hover:text-black"><Arrow left /></button><button aria-label="Next slide" onClick={() => setActive((active + 1) % slides.length)} className="grid h-11 w-11 place-items-center rounded-full border border-white/40 text-white transition hover:bg-white hover:text-black"><Arrow /></button></div>
              </div>
            </div>
            <div className="absolute right-8 top-8 hidden rounded-full border border-white/30 bg-black/10 px-4 py-2 text-[10px] font-bold tracking-[0.16em] text-white/90 backdrop-blur sm:block">01 — 03 / MERCOVA</div>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1400px] grid-cols-2 gap-4 px-5 py-8 sm:grid-cols-4 lg:px-10 lg:py-10">
          {[['01','Curated discoveries','Find things worth keeping'],['02','Seller-first marketplace','Independent businesses welcome'],['03','Secure checkout journey','Clear order updates'],['04','A growing community','Shop, sell and source']].map(([n,title,desc]) => <div key={n} className="flex gap-3 border-r border-black/10 pr-2 last:border-0 sm:gap-4"><span className="pt-1 text-xs font-bold text-[#D71920]">{n}</span><div><p className="text-xs font-extrabold sm:text-sm">{title}</p><p className="mt-1 text-[10px] leading-5 text-[#777] sm:text-xs">{desc}</p></div></div>)}
        </section>

        <section id="categories" className="bg-[#F7F7F7] py-16 sm:py-24">
          <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
            <div className="mb-9 flex items-end justify-between gap-4"><div><p className="text-[10px] font-bold tracking-[0.22em] text-[#D71920]">EXPLORE THE POSSIBILITIES</p><h2 className="mt-3 text-4xl font-semibold tracking-[-0.065em] sm:text-5xl">Shop by category<span className="text-[#D71920]">.</span></h2><p className="mt-3 text-sm text-[#777]">A little inspiration for whatever you’re looking for.</p></div><a href="#shop" className="hidden items-center gap-2 pb-1 text-xs font-bold sm:inline-flex">View all categories <Arrow /></a></div>
            <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">{categories.map((category,index) => <a href="#shop" key={category.name} className="category-card group relative min-h-[250px] overflow-hidden rounded-2xl bg-[#ddd] sm:min-h-[360px]"><img src={category.image} alt={category.name} className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-110" /><div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" /><div className="absolute bottom-0 left-0 p-4 text-white sm:p-6"><span className="text-[9px] font-bold tracking-[0.16em] text-white/75">0{index+1} / CATEGORY</span><h3 className="mt-2 text-lg font-semibold tracking-tight sm:text-2xl">{category.name}</h3><p className="mt-1 text-[10px] text-white/75 sm:text-xs">{category.detail}</p><span className="mt-4 inline-flex items-center gap-2 text-[10px] font-bold sm:text-xs">{category.count} <Arrow /></span></div></a>)}</div>
          </div>
        </section>

        <section id="shop" className="mx-auto max-w-[1400px] px-5 py-16 sm:py-24 lg:px-10">
          <div className="mb-9 flex items-end justify-between gap-4"><div><p className="text-[10px] font-bold tracking-[0.22em] text-[#D71920]">THE MERCOVA SELECTION</p><h2 className="mt-3 text-4xl font-semibold tracking-[-0.065em] sm:text-5xl">Worth a closer look<span className="text-[#D71920]">.</span></h2><p className="mt-3 text-sm text-[#777]">A preview of the kinds of finds you’ll discover here.</p></div><a href="#shop" className="hidden items-center gap-2 pb-1 text-xs font-bold sm:inline-flex">Explore all products <Arrow /></a></div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">{products.map(product => <article key={product.name} className="product-card group"><div className="relative aspect-[4/4.7] overflow-hidden rounded-xl bg-[#f1f1f1]"><img src={product.image} alt={product.name} className="h-full w-full object-cover transition duration-700 group-hover:scale-105" /><span className="absolute left-3 top-3 rounded-full bg-white px-3 py-1.5 text-[8px] font-extrabold tracking-[0.13em] text-[#D71920]">{product.tag}</span><button aria-label={'Save ' + product.name} className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-white/95 text-lg transition hover:bg-[#D71920] hover:text-white">♡</button></div><div className="pt-4"><p className="text-[9px] font-bold tracking-[0.13em] text-[#999]">{product.category.toUpperCase()}</p><h3 className="mt-1.5 text-sm font-bold sm:text-base">{product.name}</h3><div className="mt-2 flex items-center justify-between"><span className="text-sm font-extrabold">{product.price}</span><span className="text-[10px] text-[#777]">★ {product.rating} <span className="text-[#aaa]">({product.reviews})</span></span></div></div></article>)}</div>
          <div className="mt-10 text-center"><a href="#shop" className="inline-flex items-center gap-3 rounded-full border border-[#181818] px-7 py-3.5 text-xs font-bold transition hover:border-[#D71920] hover:bg-[#D71920] hover:text-white">Discover the full collection <Arrow /></a></div>
        </section>

        <section id="sellers" className="bg-[#181818] text-white">
          <div className="mx-auto grid max-w-[1400px] gap-10 px-5 py-16 sm:py-24 lg:grid-cols-[1fr_0.8fr] lg:items-center lg:px-10">
            <div><p className="text-[10px] font-bold tracking-[0.22em] text-[#ff777b]">YOUR BUSINESS BELONGS HERE</p><h2 className="mt-4 max-w-2xl text-4xl font-semibold leading-[1.05] tracking-[-0.065em] sm:text-6xl">Have products to sell? <span className="font-serif font-normal italic text-[#ff777b]">Grow with Mercova.</span></h2><p className="mt-6 max-w-xl text-sm leading-7 text-white/65 sm:text-base">Bring your products to a marketplace built for independent sellers and growing businesses. Manage your listings, connect with customers and build your store.</p><div className="mt-8 flex flex-wrap gap-3"><a href="#join" className="rounded-full bg-[#D71920] px-7 py-4 text-xs font-bold text-white transition hover:-translate-y-1 hover:bg-[#b9141b]">Become a seller <Arrow /></a><a href="#join" className="rounded-full border border-white/30 px-7 py-4 text-xs font-bold text-white transition hover:bg-white hover:text-[#181818]">Join as a supplier</a></div></div>
            <div className="grid grid-cols-2 gap-3 sm:gap-4"><div className="rounded-2xl border border-white/10 bg-white/[0.06] p-5 sm:p-7"><span className="text-3xl text-[#ff777b]">01</span><h3 className="mt-7 text-lg font-bold">Your products</h3><p className="mt-2 text-xs leading-6 text-white/55">Add and manage your product listings with ease.</p></div><div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.06] p-5 sm:p-7"><span className="text-3xl text-[#ff777b]">02</span><h3 className="mt-7 text-lg font-bold">Your reputation</h3><p className="mt-2 text-xs leading-6 text-white/55">Build trust through verified buyer feedback.</p></div><div className="rounded-2xl border border-white/10 bg-white/[0.06] p-5 sm:p-7"><span className="text-3xl text-[#ff777b]">03</span><h3 className="mt-7 text-lg font-bold">Your subscription</h3><p className="mt-2 text-xs leading-6 text-white/55">Simple monthly plans. No per-sale commission.</p></div><div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.06] p-5 sm:p-7"><span className="text-3xl text-[#ff777b]">04</span><h3 className="mt-7 text-lg font-bold">Your growth</h3><p className="mt-2 text-xs leading-6 text-white/55">Tools to help your business reach more people.</p></div></div>
          </div>
        </section>

        <section id="about" className="mx-auto max-w-[1400px] px-5 py-16 text-center sm:py-24 lg:px-10"><p className="text-[10px] font-bold tracking-[0.22em] text-[#D71920]">THE MERCOVA IDEA</p><h2 className="mx-auto mt-4 max-w-3xl text-4xl font-semibold leading-tight tracking-[-0.065em] sm:text-6xl">A marketplace where good products and good businesses meet<span className="text-[#D71920]">.</span></h2><p className="mx-auto mt-6 max-w-2xl text-sm leading-7 text-[#777]">We’re building more than a place to shop. Mercova is growing into a connected space for customers, independent sellers and suppliers to discover opportunities and do business with confidence.</p></section>
      </main>

      <footer className="bg-[#F7F7F7] px-5 py-10 lg:px-10"><div className="mx-auto flex max-w-[1400px] flex-col justify-between gap-7 sm:flex-row sm:items-center"><div><Brand /><p className="mt-3 text-xs text-[#777]">Shop. Sell. Source. Grow.</p></div><div className="flex flex-wrap gap-6 text-xs font-semibold text-[#555]"><a href="#shop" className="hover:text-[#D71920]">Shop</a><a href="#sellers" className="hover:text-[#D71920]">Sell on Mercova</a><a href="#about" className="hover:text-[#D71920]">About</a><a href="#signin" className="hover:text-[#D71920]">Account</a></div><p className="text-[10px] text-[#999]">© {new Date().getFullYear()} Mercova. All rights reserved.</p></div></footer>
      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
