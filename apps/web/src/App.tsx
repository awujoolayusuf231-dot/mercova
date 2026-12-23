const categories = [
  { number: '01', title: 'Smart living', description: 'Thoughtful finds for a smoother everyday.', tone: 'from-[#dce8d7] to-[#b9cbb5]', mark: 'S' },
  { number: '02', title: 'Style & carry', description: 'Useful details that move with you.', tone: 'from-[#e9ddd0] to-[#cdb9a8]', mark: 'M' },
  { number: '03', title: 'Home finds', description: 'Small upgrades for the spaces you love.', tone: 'from-[#e5e4d0] to-[#c9c8a5]', mark: 'H' },
];

function ArrowIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none">
      <path d="M3.5 10h12m-5-5 5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BrandMark() {
  return (
    <span className="grid h-9 w-9 place-items-center rounded-xl bg-mercova-lime text-mercova-forest">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none">
        <path d="M4 18V6l8 7 8-7v12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export default function App() {
  return (
    <div className="min-h-screen overflow-hidden bg-mercova-paper text-mercova-ink">
      <div className="bg-mercova-forest px-4 py-2.5 text-center text-[11px] font-semibold tracking-[0.16em] text-white sm:text-xs">
        DISCOVER MORE. LIVE BETTER.
      </div>
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <a href="#" className="flex items-center gap-3" aria-label="Mercova home">
          <BrandMark />
          <span className="text-[22px] font-extrabold tracking-[-0.06em]">mercova<span className="text-[#7c9651]">.</span></span>
        </a>
        <nav className="hidden items-center gap-9 text-sm font-medium text-mercova-muted md:flex">
          <a className="transition hover:text-mercova-ink" href="#categories">Explore</a>
          <a className="transition hover:text-mercova-ink" href="#about">About Mercova</a>
        </nav>
        <a href="#categories" className="inline-flex items-center gap-2 rounded-full bg-mercova-forest px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#263d31] sm:text-sm">
          Explore the store <ArrowIcon />
        </a>
      </header>

      <main>
        <section className="mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-12 sm:px-8 sm:pt-16 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16 lg:pb-28 lg:pt-20">
          <div className="relative z-10">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#dce2d9] bg-white/70 px-4 py-2 text-[10px] font-bold tracking-[0.17em] text-[#62735f]">
              <span className="h-2 w-2 rounded-full bg-[#8caa5c]" /> A FRESH WAY TO DISCOVER
            </div>
            <h1 className="max-w-2xl text-[clamp(3.4rem,7.2vw,6.8rem)] font-semibold leading-[0.92] tracking-[-0.075em]">
              Great finds.
              <span className="mt-2 block font-serif font-normal italic tracking-[-0.07em] text-[#748b54]">Better everyday.</span>
            </h1>
            <p className="mt-8 max-w-lg text-base leading-8 text-mercova-muted sm:text-lg">
              A considered collection of useful products for your home, your work and everywhere life takes you.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-4">
              <a href="#categories" className="inline-flex items-center gap-3 rounded-full bg-mercova-forest px-7 py-4 text-sm font-semibold text-white shadow-lg shadow-[#14251d]/10 transition hover:-translate-y-0.5 hover:bg-[#263d31]">
                Explore categories <ArrowIcon />
              </a>
              <a href="#about" className="px-3 py-3 text-sm font-semibold text-mercova-ink underline decoration-[#b9c5b9] underline-offset-4">Get to know us</a>
            </div>
            <div className="mt-14 flex items-center gap-4 border-t border-[#dfe4dc] pt-6">
              <div className="flex -space-x-2">
                <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-mercova-paper bg-[#d8e2d1] text-xs font-bold text-[#52674d]">M</span>
                <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-mercova-paper bg-[#e8d9c9] text-xs font-bold text-[#806a54]">C</span>
                <span className="grid h-9 w-9 place-items-center rounded-full border-2 border-mercova-paper bg-[#d9dfdf] text-xs font-bold text-[#566565]">+</span>
              </div>
              <p className="text-xs leading-5 text-mercova-muted"><span className="block font-bold text-mercova-ink">A marketplace built to grow</span>Retail today. More ways to trade tomorrow.</p>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[600px]">
            <div className="absolute -right-10 -top-10 h-56 w-56 rounded-full bg-[#e6edcf] blur-3xl" />
            <div className="absolute -bottom-12 -left-8 h-56 w-56 rounded-full bg-[#dce8dc] blur-3xl" />
            <div className="relative aspect-[1.02/1] overflow-hidden rounded-[2.5rem] bg-[#e7eadf] p-5 sm:p-8">
              <div className="absolute inset-0 opacity-50" style={{ backgroundImage: 'radial-gradient(#9cae91 0.8px, transparent 0.8px)', backgroundSize: '18px 18px' }} />
              <div className="relative flex h-full flex-col justify-between">
                <div className="flex items-start justify-between">
                  <span className="rounded-full bg-white/75 px-4 py-2 text-[10px] font-bold tracking-[0.16em] text-[#63765c]">THE MERCOVA EDIT</span>
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-mercova-forest text-mercova-lime"><ArrowIcon /></span>
                </div>
                <div className="relative mx-auto flex w-full max-w-[390px] items-center justify-center py-2">
                  <div className="absolute h-[75%] w-[75%] rounded-full border border-[#b9c8ad]" />
                  <div className="absolute h-[58%] w-[58%] rounded-full border border-[#b9c8ad]" />
                  <div className="relative grid aspect-square w-[68%] place-items-center rounded-[42%] bg-gradient-to-br from-[#9eaf8d] via-[#d2d9c5] to-[#829776] shadow-2xl shadow-[#526b4e]/20">
                    <div className="absolute inset-[12%] rounded-[42%] border border-white/50" />
                    <span className="font-serif text-[clamp(5rem,12vw,9rem)] italic tracking-[-0.12em] text-white/85">M</span>
                    <span className="absolute bottom-[16%] rounded-full bg-white/85 px-4 py-2 text-[9px] font-bold tracking-[0.19em] text-mercova-forest">FIND YOUR EVERYDAY</span>
                  </div>
                </div>
                <div className="flex items-end justify-between gap-3">
                  <div><p className="text-[10px] font-bold tracking-[0.18em] text-[#64755f]">CURATED WITH INTENTION</p><p className="mt-1 font-serif text-2xl italic text-mercova-forest sm:text-3xl">The everyday, elevated.</p></div>
                  <span className="mb-1 rounded-full border border-[#b4c3aa] px-3 py-2 text-[10px] font-semibold text-[#52674d]">VOL. 01</span>
                </div>
              </div>
            </div>
            <div className="absolute -bottom-5 -left-4 hidden rounded-2xl border border-white/80 bg-white px-5 py-4 shadow-xl shadow-[#263d31]/10 sm:block">
              <p className="text-[9px] font-bold tracking-[0.16em] text-[#8a978d]">OUR PROMISE</p>
              <p className="mt-1 text-sm font-semibold text-mercova-forest">Useful finds. Clear choices.</p>
            </div>
          </div>
        </section>

        <section id="categories" className="bg-white py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="mb-10 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
              <div><p className="text-[10px] font-bold tracking-[0.2em] text-[#7c925d]">A WORLD OF USEFUL FINDS</p><h2 className="mt-3 text-4xl font-semibold tracking-[-0.06em] sm:text-5xl">Explore what moves you.</h2></div>
              <p className="max-w-sm text-sm leading-7 text-mercova-muted">We are starting with a focused selection and growing the collection around what people need and love.</p>
            </div>
            <div className="grid gap-5 md:grid-cols-3">
              {categories.map((category) => (
                <article key={category.number} className="group overflow-hidden rounded-[1.8rem] border border-[#edf0e9] bg-mercova-paper">
                  <div className={`relative grid aspect-[1.35/1] place-items-center overflow-hidden bg-gradient-to-br ${category.tone}`}>
                    <span className="absolute left-5 top-5 text-[10px] font-bold tracking-[0.16em] text-mercova-forest/60">{category.number} / COLLECTION</span>
                    <span className="font-serif text-[9rem] italic leading-none tracking-[-0.12em] text-white/70 transition duration-500 group-hover:scale-110">{category.mark}</span>
                    <span className="absolute bottom-5 right-5 grid h-11 w-11 place-items-center rounded-full bg-white text-mercova-forest transition group-hover:-rotate-45"><ArrowIcon /></span>
                  </div>
                  <div className="p-6"><h3 className="text-xl font-semibold tracking-[-0.04em]">{category.title}</h3><p className="mt-2 text-sm leading-6 text-mercova-muted">{category.description}</p></div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="about" className="mx-auto grid max-w-7xl gap-10 px-5 py-20 sm:px-8 sm:py-24 lg:grid-cols-2 lg:items-center">
          <div><p className="text-[10px] font-bold tracking-[0.2em] text-[#7c925d]">MORE THAN A STORE</p><h2 className="mt-4 max-w-xl text-4xl font-semibold leading-tight tracking-[-0.06em] sm:text-5xl">A better way to discover. A bigger way to do business.</h2></div>
          <div className="max-w-xl"><p className="text-base leading-8 text-mercova-muted">Mercova begins with carefully selected retail products. Our next chapters will bring suppliers and independent sellers into one connected commerce experience.</p><div className="mt-7 flex flex-wrap gap-3"><span className="rounded-full border border-[#dce3d9] px-4 py-2 text-xs font-semibold text-[#536452]">Retail</span><span className="rounded-full border border-[#dce3d9] px-4 py-2 text-xs font-semibold text-[#536452]">Wholesale</span><span className="rounded-full border border-[#dce3d9] px-4 py-2 text-xs font-semibold text-[#536452]">Marketplace</span></div></div>
        </section>
      </main>

      <footer className="bg-mercova-forest px-5 py-8 text-white sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <a href="#" className="flex items-center gap-3"><BrandMark /><span className="text-xl font-extrabold tracking-[-0.06em]">mercova<span className="text-mercova-lime">.</span></span></a>
          <p className="text-xs text-white/65">Great finds. Better everyday.</p>
          <p className="text-xs text-white/45">© {new Date().getFullYear()} Mercova. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
