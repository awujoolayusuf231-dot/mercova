import { useEffect, useMemo, useState, type FormEvent } from 'react';
import AuthDialog from '../components/AuthDialog';
import { supabase } from '../lib/supabase';
import { CART_STORAGE_KEY, getCheckoutId, readCart, resetCheckoutId, writeCart, type CartLine } from '../lib/cart';

type CartProduct = {
  id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  stock_quantity: number | null;
  reserved_quantity: number;
  shipping_mode: 'seller_arranged' | 'included' | 'separate';
  shipping_fee: number;
  shipping_country_code: string | null;
  shipping_method: string | null;
  shipping_eta: string | null;
  shipping_quote_expires_at: string | null;
  status: string;
  is_active: boolean;
  product_images: { storage_path: string; sort_order: number }[];
  product_variants: { id: string; variant_label: string; price: number | null; stock_quantity: number | null; is_active: boolean }[];
  source_provider: string | null;
};

const formatMoney = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency.trim(), maximumFractionDigits: 2 }).format(amount);
  } catch {
    return amount.toLocaleString('en-NG') + ' ' + currency;
  }
};

export default function CartPage() {
  const [lines, setLines] = useState<CartLine[]>(() => readCart());
  const [products, setProducts] = useState<CartProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [country, setCountry] = useState('Nigeria');
  const [countryCode, setCountryCode] = useState('NG');
  const [postalCode, setPostalCode] = useState('');
  const [buyerNote, setBuyerNote] = useState('');

  useEffect(() => {
    writeCart(lines);
    setProducts((current) => current.filter((product) => lines.some((line) => line.product_id === product.id)));
  }, [lines]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      const [{ data: auth }, productResult] = await Promise.all([
        supabase.auth.getUser(),
        lines.length
          ? supabase.from('products')
              .select('id,name,slug,price,currency,stock_quantity,reserved_quantity,shipping_mode,shipping_fee,shipping_country_code,shipping_method,shipping_eta,shipping_quote_expires_at,status,is_active,product_images(storage_path,sort_order),product_variants(id,variant_label,price,stock_quantity,is_active),source_provider')
              .in('id', lines.map((line) => line.product_id))
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (!active) return;
      setUserId(auth.user?.id ?? null);
      if (productResult.error) setError(productResult.error.message);
      else setProducts((productResult.data ?? []) as unknown as CartProduct[]);
      setLoading(false);
    }
    void load();
    return () => { active = false; };
  }, []);

  const productMap = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const cartRows = lines.map((line) => {
    const product = productMap.get(line.product_id);
    const variant = line.variant_id ? product?.product_variants?.find((item) => item.id === line.variant_id) : null;
    return { line, product, variant, unitPrice: Number(variant?.price ?? product?.price ?? 0) };
  });
  const hasUnavailable = cartRows.some(({ product, variant, line }) =>
    !product || product.status !== 'published' || !product.is_active ||
    (product.stock_quantity !== null && product.stock_quantity - product.reserved_quantity < line.quantity) ||
    (Boolean(line.variant_id) && (!variant || !variant.is_active || (variant.stock_quantity !== null && variant.stock_quantity < line.quantity))) ||
    (!line.variant_id && (product.product_variants ?? []).some((item) => item.is_active))
  );
  const hasCJProduct = cartRows.some(({ product }) => product?.source_provider === 'cjdropshipping');
  const cjNigeriaBlocked = hasCJProduct && countryCode === 'NG';
  const currencyTotals = cartRows.reduce<Record<string, number>>((totals, { line, product, unitPrice }) => {
    if (product) {
      const currencyCode = product.currency.trim().toUpperCase();
      totals[currencyCode] = (totals[currencyCode] ?? 0) + unitPrice * line.quantity + (product.shipping_mode === 'separate' ? Number(product.shipping_fee ?? 0) * line.quantity : 0);
    }
    return totals;
  }, {});

  function updateQuantity(productId: string, variantId: string | null | undefined, quantity: number) {
    setLines((current) => current.map((line) => line.product_id === productId && (line.variant_id ?? null) === (variantId ?? null)
      ? { ...line, quantity: Math.min(99, Math.max(1, quantity)) }
      : line));
  }

  function removeItem(productId: string, variantId?: string | null) {
    setLines((current) => current.filter((line) => !(line.product_id === productId && (line.variant_id ?? null) === (variantId ?? null))));
  }

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!userId) { setAuthOpen(true); return; }
    if (cjNigeriaBlocked) { setError('CJ Dropshipping products cannot be delivered within Nigeria. Remove the CJ product or choose an international delivery country. Manual Mercova products remain available nationwide.'); return; }
    if (!postalCode.trim() || postalCode.trim().length < 2 || !/^[A-Za-z0-9\s-]{2,20}$/.test(postalCode.trim())) { setError('Enter a valid delivery postcode before placing your order.'); return; }
    if (!lines.length || hasUnavailable) {
      setError('Refresh your cart and remove unavailable products before placing your order.');
      return;
    }
    setBusy(true);
    const checkoutId = getCheckoutId(lines);
    const checkoutPayload = {
      p_checkout_id: checkoutId,
      p_items: lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity, variant_id: line.variant_id ?? null })),
      p_shipping_address: {
        full_name: fullName.trim(),
        phone: phone.trim(),
        address_line1: addressLine1.trim(),
        address_line2: addressLine2.trim() || null,
        city: city.trim(),
        state: state.trim(),
        country: country.trim(),
        country_code: countryCode,
        postal_code: postalCode.trim() || null,
      },
      p_buyer_note: buyerNote.trim() || null,
    };
    const { data, error: checkoutError } = await supabase.functions.invoke('mercova-cj-supplier', {
      body: {
        action: 'create_checkout_orders',
        checkoutId,
        items: checkoutPayload.p_items,
        shippingAddress: checkoutPayload.p_shipping_address,
        buyerNote: checkoutPayload.p_buyer_note,
      },
    });
    if (checkoutError) {
      let message = checkoutError.message;
      try {
        const responseBody = await checkoutError.context?.json();
        if (typeof responseBody?.error === 'string') message = responseBody.error;
      } catch {
        // Keep the function error message when its response body is unavailable.
      }
      setError(message);
      setBusy(false);
      return;
    }
    const created = data as { orders?: unknown[] } | null;
    if (!created?.orders?.length) {
      setError('Mercova could not confirm your order. Please refresh your orders before trying again.');
      setBusy(false);
      return;
    }
    window.localStorage.removeItem(CART_STORAGE_KEY);
    resetCheckoutId();
    setLines([]);
    window.location.assign('/orders?created=1');
  }

  return (
    <div className="min-h-screen bg-[#f7f7f8] text-[#191919]">
      <header className="border-b border-black/[.06] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-7">
          <a href="/" className="text-2xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a>
          <div className="flex items-center gap-3"><a href="/" className="text-xs font-bold text-[#666]">Continue shopping</a><a href="/orders" className="rounded-full border border-black/10 px-4 py-2.5 text-xs font-bold">My orders</a></div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-7 sm:py-12">
        <div className="mb-8"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">YOUR BAG</p><h1 className="mt-2 text-4xl font-black tracking-[-.07em] sm:text-5xl">Shopping cart<span className="text-[#D71920]">.</span></h1><p className="mt-2 text-sm text-[#777]">Your items are grouped into separate orders for each seller.</p></div>
        {loading ? <div className="rounded-2xl bg-white p-8 text-sm text-[#777]">Loading your cart…</div> : !lines.length ? (
          <div className="rounded-[2rem] bg-white px-6 py-16 text-center shadow-sm"><div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-red-50 text-2xl text-[#D71920]">🛍</div><h2 className="mt-5 text-2xl font-black">Your cart is waiting for something good.</h2><p className="mt-2 text-sm text-[#888]">Explore the Mercova marketplace and add products you love.</p><a href="/" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3.5 text-sm font-bold text-white">Explore products</a></div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <section className="space-y-3">
              {cartRows.map(({ line, product, variant, unitPrice }) => product ? (
                <article key={line.product_id + ':' + (line.variant_id ?? 'default')} className="flex gap-4 rounded-2xl border border-black/[.05] bg-white p-4 shadow-sm sm:p-5">
                  <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-[#f1f1f1] sm:h-28 sm:w-28">{product.product_images?.[0] && <img className="h-full w-full object-cover" src={supabase.storage.from('product-images').getPublicUrl(product.product_images[0].storage_path).data.publicUrl} alt={product.name} />}</div>
                  <div className="min-w-0 flex-1"><h2 className="font-bold">{product.name}</h2>{(variant?.variant_label || line.variant_label) && <p className="mt-1 text-[10px] font-bold text-[#555]">Option: {variant?.variant_label || line.variant_label}</p>}<p className="mt-1 text-sm font-extrabold text-[#D71920]">{formatMoney(unitPrice, product.currency)}</p>{product.source_provider === 'cjdropshipping' ? <p className="mt-1 text-[10px] font-semibold text-blue-700">International CJ delivery calculated at checkout</p> : product.shipping_mode === 'included' ? <p className="mt-1 text-[10px] font-semibold text-green-700">Nationwide delivery included</p> : product.shipping_mode === 'separate' ? <p className="mt-1 text-[10px] font-semibold text-[#555]">Nationwide delivery: {formatMoney(Number(product.shipping_fee), product.currency)} per unit</p> : null}<p className="mt-1 text-[10px] text-[#888]">{product.stock_quantity === null ? 'Stock not tracked' : Math.max(0, product.stock_quantity - product.reserved_quantity) + ' available'}</p><div className="mt-3 flex flex-wrap items-center gap-3"><label className="text-[10px] font-bold text-[#777]">Qty <input type="number" min="1" max="99" value={line.quantity} onChange={(event) => updateQuantity(line.product_id, line.variant_id, Number(event.target.value) || 1)} className="ml-2 w-16 rounded-lg border border-black/10 px-2 py-1.5 text-xs text-[#222]" /></label><button type="button" onClick={() => removeItem(line.product_id, line.variant_id)} className="text-[10px] font-bold text-[#D71920]">Remove</button></div></div>
                  <p className="hidden shrink-0 text-sm font-black sm:block">{formatMoney(unitPrice * line.quantity, product.currency)}</p>
                </article>
              ) : <article key={line.product_id + ':' + (line.variant_id ?? 'default')} className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">This product is no longer available. <button onClick={() => removeItem(line.product_id, line.variant_id)} className="ml-2 font-bold underline">Remove from cart</button></article>)}
              {hasUnavailable && <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">One or more items are unavailable or have insufficient stock. Update your cart before continuing.</p>}
              <div className="rounded-2xl border border-black/[.05] bg-white p-5"><p className="text-xs font-extrabold">How payment works</p><p className="mt-2 text-xs leading-6 text-[#777]">Mercova creates a separate order for each seller. You pay each seller directly using the instructions shown on that order. Mercova does not collect or hold the product payment.</p></div>
            </section>
            <form onSubmit={placeOrder} className="rounded-[1.6rem] border border-black/[.05] bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-black tracking-tight">Delivery details</h2><p className="mt-1 text-xs text-[#888]">Where should the seller send your order?</p>
              <div className="mt-5 grid gap-3">
                <label className="text-[11px] font-bold">Full name<input required maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" /></label>
                <label className="text-[11px] font-bold">Phone number<input required minLength={7} maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="+234..." /></label>
                <label className="text-[11px] font-bold">Address line 1<input required minLength={5} maxLength={200} value={addressLine1} onChange={(event) => setAddressLine1(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Street address, house number" /></label>
                <label className="text-[11px] font-bold">Address line 2 (optional)<input maxLength={200} value={addressLine2} onChange={(event) => setAddressLine2(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" /></label>
                <div className="grid grid-cols-2 gap-3"><label className="text-[11px] font-bold">City<input required minLength={2} maxLength={100} value={city} onChange={(event) => setCity(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" /></label><label className="text-[11px] font-bold">State<input required minLength={2} maxLength={100} value={state} onChange={(event) => setState(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" /></label></div>
                <label className="text-[11px] font-bold">Country<input required minLength={2} maxLength={80} list="mercova-shipping-countries" value={country} onChange={(event) => { const next = event.target.value; setCountry(next); const countryCodes = { Nigeria: 'NG', Ghana: 'GH', Kenya: 'KE', 'South Africa': 'ZA', 'United Kingdom': 'GB', UK: 'GB', 'United States': 'US', USA: 'US', Canada: 'CA', 'United Arab Emirates': 'AE' } as Record<string,string>; const match = Object.entries(countryCodes).find(([label]) => label.toLowerCase() === next.trim().toLowerCase())?.[1] ?? ''; setCountryCode(match); }} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Enter delivery country" /><datalist id="mercova-shipping-countries"><option value="Nigeria" /><option value="Ghana" /><option value="Kenya" /><option value="South Africa" /><option value="United Kingdom" /><option value="United States" /><option value="Canada" /><option value="United Arab Emirates" /></datalist></label>
                <label className="text-[11px] font-bold">Postcode <span className="text-[#D71920]">(required)</span><input required minLength={2} pattern="[A-Za-z0-9\s-]{2,20}" maxLength={20} value={postalCode} onChange={(event) => setPostalCode(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Enter delivery postcode" /></label>
                <label className="text-[11px] font-bold">Note to seller (optional)<textarea rows={3} maxLength={1000} value={buyerNote} onChange={(event) => setBuyerNote(event.target.value)} className="mt-1.5 w-full rounded-xl border border-black/10 px-3 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Delivery directions or product preferences." /></label>
              </div>
              <div className="mt-5 border-t border-black/[.06] pt-4"><div className="flex items-start justify-between gap-4"><span className="pt-1 text-xs text-[#777]">Current cart estimate by currency</span><div className="text-right">{Object.entries(currencyTotals).map(([currencyCode, amount]) => <strong key={currencyCode} className="block text-lg font-black">{formatMoney(amount, currencyCode)}</strong>)}</div></div><p className="mt-2 text-[10px] leading-5 text-[#999]">Delivery postcode is required for every order. For manual products, sellers may include delivery in the product price or charge a flat nationwide delivery fee. For CJ products, Mercova checks international delivery availability and adds a live CJ freight quote for your destination before creating the order. CJ products cannot be delivered within Nigeria; manual products remain available nationwide.</p></div>
              {cjNigeriaBlocked && <p role="alert" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">CJ Dropshipping products are international-delivery-only. Remove the CJ product to continue with Nigerian delivery, or enter an international delivery address.</p>}
              {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-xs leading-5 text-red-700">{error}</p>}
              {notice && <p role="status" className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{notice}</p>}
              <button disabled={busy || hasUnavailable || cjNigeriaBlocked || !lines.length} type="submit" className="mt-5 w-full rounded-full bg-[#D71920] px-5 py-4 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Creating your orders…' : !userId ? 'Sign in to place order' : 'Place order'}</button>
              {!userId && <p className="mt-3 text-center text-[10px] text-[#888]">A Mercova account is required to place and track orders.</p>}
            </form>
          </div>
        )}
      </main>
      {authOpen && <AuthDialog onClose={() => { setAuthOpen(false); void supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null)); }} />}
    </div>
  );
}
