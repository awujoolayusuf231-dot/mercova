import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { addCartLine } from '../lib/cart';
import AuthDialog from '../components/AuthDialog';

type Variant = { id: string; variant_label: string; option_values: Record<string, string>; sku: string | null; price: number | null; stock_quantity: number | null; image_url: string | null; is_active: boolean; sort_order: number };
type Product = {
  id: string; owner_id: string; owner_role: string; name: string; slug: string; external_image_url: string | null; description: string | null;
  short_description: string | null; price: number; compare_at_price: number | null; currency: string;
  stock_quantity: number | null; reserved_quantity: number; sku: string | null;
  shipping_mode: 'seller_arranged' | 'included' | 'separate'; shipping_fee: number; shipping_country_code: string | null; shipping_method: string | null; shipping_eta: string | null; shipping_quote_expires_at: string | null;
  categories: { name: string; slug: string } | null;
  product_images: { storage_path: string; alt_text: string | null; sort_order: number }[];
  vendor_product_sources: { provider: string }[];
};
type Store = { store_name: string; slug: string };
function money(value: number, currency: string) {
  try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0 }).format(value); }
  catch { return value.toLocaleString('en-NG') + ' ' + (currency || 'NGN'); }
}

export default function ProductDetailPage() {
  const slug = decodeURIComponent(window.location.pathname.split('/').filter(Boolean).at(-1) ?? '');
  const [product, setProduct] = useState<Product | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeImage, setActiveImage] = useState(0);
  const [message, setMessage] = useState('');
  const [rating, setRating] = useState<{ average_rating: number; review_count: number } | null>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [authOpen, setAuthOpen] = useState(false);
  const [shareNotice, setShareNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function loadProduct() {
      setLoading(true);
      setError('');
      const { data, error: queryError } = await supabase.from('products')
        .select('id,owner_id,owner_role,name,slug,external_image_url,description,short_description,price,compare_at_price,currency,stock_quantity,reserved_quantity,sku,shipping_mode,shipping_fee,shipping_country_code,shipping_method,shipping_eta,shipping_quote_expires_at,categories(name,slug),product_images(storage_path,alt_text,sort_order),vendor_product_sources(provider)')
        .eq('slug', slug).eq('status', 'published').eq('is_active', true).maybeSingle();
      if (!active) return;
      if (queryError) setError(queryError.message);
      else if (data) {
        const row = data as unknown as Product;
        setProduct(row);
        const [storeResult, ratingResult, variantResult] = await Promise.all([
          row.owner_role === 'platform' ? Promise.resolve({ data: null, error: null }) : supabase.from('seller_stores').select('store_name,slug').eq('owner_id', row.owner_id).eq('status', 'published').maybeSingle(),
          supabase.from('product_review_summaries').select('average_rating,review_count').eq('product_id', row.id).maybeSingle(),
          supabase.from('product_variants').select('id,variant_label,option_values,sku,price,stock_quantity,image_url,is_active,sort_order').eq('product_id', row.id).eq('is_active', true).order('sort_order', { ascending: true }),
        ]);
        if (!active) return;
        setStore((storeResult.data as Store | null) ?? null);
        if (ratingResult.data) setRating({ average_rating: Number(ratingResult.data.average_rating), review_count: Number(ratingResult.data.review_count) });
        const variantRows = (variantResult.data ?? []) as Variant[];
        setVariants(variantRows);
        setSelectedVariantId('');
      }
      setLoading(false);
    }
    void loadProduct();
    return () => { active = false; };
  }, [slug]);

  const images = [...(product?.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const imageUrl = (path: string) => supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  const selectedVariant = variants.find((variant) => variant.id === selectedVariantId) ?? null;
  const remoteImages = [product?.external_image_url, selectedVariant?.image_url].filter((url): url is string => Boolean(url && /^https:\/\//i.test(url)));
  const gallery = [...images.map((item) => ({ src: imageUrl(item.storage_path), alt: item.alt_text || product?.name || '' })), ...remoteImages.map((src) => ({ src, alt: product?.name || '' }))];
  const available = !product || (product.stock_quantity === null || product.stock_quantity - product.reserved_quantity > 0) && (!variants.length || Boolean(selectedVariant && (selectedVariant.stock_quantity === null || selectedVariant.stock_quantity > 0)));
  async function messageSeller() {
    if (!product) return;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) { setAuthOpen(true); return; }
    const { data, error: startError } = await supabase.rpc('start_product_conversation', { p_product_id: product.id });
    if (startError || !data) { setMessage(startError?.message || 'We could not open a conversation. Please try again.'); return; }
    window.location.assign('/messages?conversation=' + data);
  }
  async function shareProduct() {
    if (!product) return;
    const url = window.location.origin + '/share/product/' + encodeURIComponent(product.slug);
    try {
      if (navigator.share) await navigator.share({ title: product.name, text: product.short_description || 'Discover this product on Mercova.', url });
      else { await navigator.clipboard.writeText(url); setShareNotice('Product link copied. Share it on WhatsApp, Instagram or anywhere you like.'); }
    } catch (caught) {
      if (caught instanceof Error && caught.name !== 'AbortError') setShareNotice('Could not open the share menu. Copy the product link from your browser address bar.');
    }
  }
  async function copyProductLink(platform: 'copy' | 'instagram') {
    if (!product) return;
    const url = window.location.origin + '/share/product/' + encodeURIComponent(product.slug);
    try {
      await navigator.clipboard.writeText(url);
      setShareNotice(platform === 'instagram' ? 'Product link copied. Paste it into an Instagram message, story link or bio.' : 'Product link copied to your clipboard.');
    } catch { setShareNotice('Copy the product link from your browser address bar.'); }
  }
  function openSocialShare(platform: 'whatsapp' | 'facebook' | 'telegram' | 'x') {
    if (!product) return;
    const url = window.location.origin + '/share/product/' + encodeURIComponent(product.slug);
    const text = product.name + ' — discover it on Mercova.';
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(text);
    const destinations = {
      whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + url),
      facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + encodedUrl,
      telegram: 'https://t.me/share/url?url=' + encodedUrl + '&text=' + encodedText,
      x: 'https://twitter.com/intent/tweet?url=' + encodedUrl + '&text=' + encodedText,
    };
    window.open(destinations[platform], '_blank', 'noopener,noreferrer');
  }
  function addToBag(buyNow: boolean) {
    if (!product) return;
    if (variants.length && !selectedVariant) { setMessage('Please select a product option before adding it to your bag.'); return; }
    addCartLine(product.id, 1, selectedVariant?.id ?? null, selectedVariant?.variant_label ?? null);
    if (buyNow) window.location.href = '/cart';
    else setMessage('Added to your bag. Your item is ready in the shopping cart.');
  }

  if (loading) return <div className="grid min-h-screen place-items-center bg-[#f8f8f8] text-sm text-[#777]">Loading product details…</div>;
  if (!product) return <div className="grid min-h-screen place-items-center bg-[#f8f8f8] px-5 text-center"><div className="max-w-md rounded-3xl bg-white p-8 shadow-sm"><p className="text-[10px] font-extrabold tracking-[.2em] text-[#D71920]">MERCOVA PRODUCT</p><h1 className="mt-3 text-2xl font-black">Product unavailable</h1><p className="mt-2 text-sm leading-6 text-[#777]">{error || 'This product is no longer published or the link is incorrect.'}</p><a href="/shop" className="mt-6 inline-flex rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white">Browse products</a></div></div>;

  const sellerLabel = product.owner_role === 'platform' ? 'Sold by Mercova' : product.owner_role === 'supplier' ? 'Sold by a Mercova supplier' : 'Sold by an independent seller';
  return (
    <div className="min-h-screen bg-white text-[#181818]">
      <header className="sticky top-0 z-50 border-b border-black/[.06] bg-white/95 backdrop-blur-xl"><div className="mx-auto flex max-w-[1280px] items-center justify-between px-4 py-3 sm:px-7"><a href="/" className="text-xl font-black tracking-[-.07em]">mercova<span className="text-[#D71920]">.</span></a><div className="flex gap-2"><a href="/shop" className="rounded-full border border-black/10 px-4 py-2.5 text-[10px] font-bold">Continue shopping</a><a href="/cart" className="rounded-full bg-[#D71920] px-4 py-2.5 text-[10px] font-bold text-white">Shopping bag ↗</a></div></div></header>
      <main className="mx-auto max-w-[1280px] px-4 py-8 sm:px-7 sm:py-12">
        <nav className="mb-6 text-[10px] font-semibold text-[#999]"><a href="/shop" className="hover:text-[#D71920]">Shop</a>{product.categories && <> / <a href={'/category/' + product.categories.slug} className="hover:text-[#D71920]">{product.categories.name}</a></>} / <span className="text-[#555]">{product.name}</span></nav>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(340px,.9fr)] lg:gap-14">
          <section><div className="aspect-[1/1] overflow-hidden rounded-[1.8rem] bg-[#f1f1f1]">{gallery.length ? <img src={gallery[Math.min(activeImage, gallery.length - 1)].src} alt={gallery[Math.min(activeImage, gallery.length - 1)].alt} referrerPolicy="no-referrer" className="h-full w-full object-contain" /> : <div className="grid h-full place-items-center text-sm text-[#aaa]">No product image</div>}</div>{gallery.length > 1 && <div className="mt-3 grid grid-cols-5 gap-2">{gallery.map((item,index)=><button type="button" key={item.src + index} onClick={()=>setActiveImage(index)} className={'aspect-square overflow-hidden rounded-xl border-2 '+(index===activeImage?'border-[#D71920]':'border-transparent')}><img src={item.src} alt={item.alt} referrerPolicy="no-referrer" className="h-full w-full object-cover"/></button>)}</div>}</section>
          <section className="lg:sticky lg:top-28 lg:self-start">
            <p className="text-[9px] font-extrabold tracking-[.2em] text-[#D71920]">{product.categories?.name || 'MERCOVA MARKETPLACE'}</p>
            <h1 className="mt-3 text-3xl font-black leading-[1.05] tracking-[-.055em] sm:text-5xl">{product.name}</h1>
            {rating && <p className="mt-3 text-sm font-bold text-[#99651b]">★ {rating.average_rating.toFixed(1)} <span className="font-normal text-[#888]">· {rating.review_count} verified reviews</span></p>}
            <p className="mt-5 text-3xl font-black">{money(Number(selectedVariant?.price ?? product.price),product.currency)}</p>
            {product.vendor_product_sources?.some((source) => source.provider === 'cjdropshipping') ? <p className="mt-2 text-xs font-semibold text-blue-700">International delivery only · Live CJ shipping calculated at checkout. Not available in Nigeria.</p> : product.shipping_mode === 'included' ? <p className="mt-2 text-xs font-bold text-green-700">Nationwide delivery included</p> : product.shipping_mode === 'separate' ? <p className="mt-2 text-xs font-semibold text-[#555]">Nationwide delivery fee {money(Number(product.shipping_fee), product.currency)} per unit at checkout</p> : null}
            {!product.vendor_product_sources?.some((source) => source.provider === 'cjdropshipping') && product.shipping_mode !== 'seller_arranged' && product.shipping_quote_expires_at && new Date(product.shipping_quote_expires_at).getTime() <= Date.now() && <p className="mt-2 text-xs font-semibold text-amber-700">The seller's shipping estimate needs refreshing before checkout.</p>}
            {product.compare_at_price && product.compare_at_price > product.price && <p className="mt-1 text-xs text-[#999] line-through">{money(Number(product.compare_at_price),product.currency)}</p>}
            <p className="mt-5 text-sm leading-7 text-[#666]">{product.short_description || 'A product available from the Mercova marketplace.'}</p>
            {variants.length > 0 && <fieldset className="mt-6"><legend className="text-xs font-extrabold">Choose an option <span className="font-normal text-[#888]">(required)</span></legend><div className="mt-3 flex flex-wrap gap-2">{variants.map((variant) => <button key={variant.id} type="button" onClick={() => { setSelectedVariantId(variant.id); setActiveImage(0); }} className={'rounded-full border px-4 py-2.5 text-[11px] font-bold transition ' + (selectedVariantId === variant.id ? 'border-[#D71920] bg-red-50 text-[#D71920]' : 'border-black/10 hover:border-[#D71920]')}>{variant.variant_label}</button>)}</div>{selectedVariant && <p className="mt-2 text-[10px] text-[#777]">{Object.entries(selectedVariant.option_values || {}).map(([key,value]) => key + ': ' + value).join(' · ')}{selectedVariant.sku ? ' · SKU ' + selectedVariant.sku : ''}</p>}</fieldset>}
            <div className="mt-6 rounded-2xl border border-black/[.06] bg-[#fafafa] p-4"><p className="text-xs font-extrabold">{sellerLabel}</p>{store ? <a href={'/store/'+store.slug} className="mt-1 inline-flex text-xs font-bold text-[#D71920]">{store.store_name} · Visit store ↗</a> : <p className="mt-1 text-[10px] text-[#888]">{product.owner_role === 'platform' ? 'Official Mercova listing' : 'Verified marketplace supplier'}</p>}<p className="mt-3 text-[10px] text-[#888]">{available ? 'Available to order' : 'Currently out of stock'}</p></div>
            {message && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-xs font-bold text-green-800">{message}</p>}
            <div className="mt-6 grid gap-3 sm:grid-cols-2"><button type="button" onClick={()=>addToBag(false)} disabled={!available} className="rounded-full border border-[#D71920] px-6 py-4 text-xs font-extrabold text-[#D71920] disabled:opacity-40">Add to bag</button><button type="button" onClick={()=>addToBag(true)} disabled={!available} className="rounded-full bg-[#D71920] px-6 py-4 text-xs font-extrabold text-white disabled:bg-[#ddd]">Buy now</button></div>
            <div className="mt-4 grid grid-cols-2 gap-2"><button type="button" onClick={() => void messageSeller()} className="rounded-full border border-black/10 px-4 py-3 text-[10px] font-extrabold hover:border-[#D71920] hover:text-[#D71920]">Message seller</button><button type="button" onClick={() => void shareProduct()} className="rounded-full border border-black/10 px-4 py-3 text-[10px] font-extrabold hover:border-[#D71920] hover:text-[#D71920]">More share options ↗</button></div>
            <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => openSocialShare('whatsapp')} className="rounded-full bg-[#f1faf4] px-3 py-2 text-[9px] font-bold text-[#177245]">WhatsApp</button><button type="button" onClick={() => openSocialShare('facebook')} className="rounded-full bg-[#f1f5ff] px-3 py-2 text-[9px] font-bold text-[#2453a6]">Facebook</button><button type="button" onClick={() => openSocialShare('telegram')} className="rounded-full bg-[#eff8ff] px-3 py-2 text-[9px] font-bold text-[#0878b9]">Telegram</button><button type="button" onClick={() => openSocialShare('x')} className="rounded-full bg-[#f4f4f4] px-3 py-2 text-[9px] font-bold text-[#222]">X</button><button type="button" onClick={() => void copyProductLink('instagram')} className="rounded-full bg-[#fff2f6] px-3 py-2 text-[9px] font-bold text-[#a52b65]">Instagram · Copy link</button><button type="button" onClick={() => void copyProductLink('copy')} className="rounded-full border border-black/10 px-3 py-2 text-[9px] font-bold">Copy link</button></div>{shareNotice && <p role="status" className="mt-3 text-[10px] text-[#177245]">{shareNotice}</p>}
            <p className="mt-5 text-[10px] leading-5 text-[#aaa]">Your order is assigned to the product owner. Seller-specific payment instructions are shown securely at checkout.</p>
          </section>
        </div>
        {product.description && <section className="mt-14 max-w-3xl border-t border-black/[.06] pt-8"><h2 className="text-xl font-black">Product description</h2><p className="mt-4 whitespace-pre-line text-sm leading-8 text-[#666]">{product.description}</p></section>}
      </main>
      <footer className="border-t border-black/[.06] bg-[#f9f9f9] px-4 py-8 text-center text-[10px] text-[#999]">© {new Date().getFullYear()} Mercova. All rights reserved. · Powered by Mercova</footer>
      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
