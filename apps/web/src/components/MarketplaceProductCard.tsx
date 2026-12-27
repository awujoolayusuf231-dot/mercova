import { supabase } from '../lib/supabase';

export type MarketplaceCardProduct = {
  id: string;
  name: string;
  slug: string;
  price: number;
  compare_at_price?: number | null;
  currency: string;
  stock_quantity: number | null;
  reserved_quantity: number;
  short_description?: string | null;
  external_image_url?: string | null;
  source_provider?: string | null;
  categories?: { name: string; slug?: string } | null;
  product_images?: { storage_path: string; alt_text: string | null; sort_order: number }[] | null;
  product_variants?: { id: string; is_active: boolean }[] | null;
};

type Props = {
  product: MarketplaceCardProduct;
  rating?: { average_rating: number; review_count: number } | null;
  sellerLabel?: string;
  saved?: boolean;
  onToggleSaved?: (id: string) => void;
  onAddToBag?: (id: string) => void;
  className?: string;
};

function money(value: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0 }).format(value);
  } catch {
    return value.toLocaleString('en-NG') + ' ' + (currency || 'NGN');
  }
}

export default function MarketplaceProductCard({ product, rating, sellerLabel, saved = false, onToggleSaved, onAddToBag, className = '' }: Props) {
  const images = [...(product.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const primary = images[0];
  const secondary = images.find((image) => image.storage_path !== primary?.storage_path);
  const primaryUrl = primary
    ? supabase.storage.from('product-images').getPublicUrl(primary.storage_path).data.publicUrl
    : product.external_image_url || '';
  const secondaryUrl = secondary
    ? supabase.storage.from('product-images').getPublicUrl(secondary.storage_path).data.publicUrl
    : '';
  const remaining = product.stock_quantity === null ? null : Math.max(0, Number(product.stock_quantity) - Number(product.reserved_quantity ?? 0));
  const outOfStock = remaining !== null && remaining <= 0;
  const hasVariants = (product.product_variants ?? []).some((variant) => variant.is_active);
  const sale = Number(product.compare_at_price ?? 0) > Number(product.price);
  const discount = sale ? Math.round((1 - Number(product.price) / Number(product.compare_at_price)) * 100) : 0;

  return (
    <article className={'group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-black/[.055] bg-white p-2 shadow-[0_5px_24px_rgba(0,0,0,.035)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_14px_38px_rgba(0,0,0,.09)] sm:rounded-[1.25rem] sm:p-3 ' + className}>
      <div className="relative overflow-hidden rounded-xl bg-[#f2f1ef]">
        <a href={'/product/' + product.slug} aria-label={'View ' + product.name} className="relative block aspect-[.84] overflow-hidden">
          {primaryUrl ? <img src={primaryUrl} alt={primary?.alt_text || product.name} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.045]" /> : <div className="absolute inset-0 grid place-items-center text-xs font-semibold text-[#aaa]">Image unavailable</div>}
          {secondaryUrl && <img src={secondaryUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-0 transition duration-500 group-hover:opacity-100" />}
        </a>
        <div className="absolute left-2 top-2 flex max-w-[75%] flex-wrap gap-1.5">
          {sale && <span className="rounded-full bg-[#D71920] px-2.5 py-1 text-[8px] font-extrabold tracking-wide text-white">{discount}% OFF</span>}
          {product.source_provider === 'cjdropshipping' && <span className="rounded-full bg-[#172f55]/95 px-2.5 py-1 text-[8px] font-extrabold text-white">GLOBAL</span>}
          {!sale && product.source_provider !== 'cjdropshipping' && <span className="rounded-full bg-white/95 px-2.5 py-1 text-[8px] font-extrabold tracking-wide text-[#555]">MERCOVA</span>}
        </div>
        {onToggleSaved && <button type="button" aria-label={(saved ? 'Remove ' : 'Save ') + product.name + (saved ? ' from saved items' : ' to saved items')} aria-pressed={saved} onClick={() => onToggleSaved(product.id)} className={'absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full shadow-sm backdrop-blur transition ' + (saved ? 'bg-[#D71920] text-white' : 'bg-white/95 text-[#333] hover:bg-[#D71920] hover:text-white')}>
          <svg viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" className="h-4 w-4" aria-hidden="true"><path d="M20.8 8.8c0 5.2-8.8 10-8.8 10s-8.8-4.8-8.8-10A4.8 4.8 0 0 1 12 6.5a4.8 4.8 0 0 1 8.8 2.3Z" /></svg>
        </button>}
        {outOfStock && <span className="absolute bottom-2 left-2 rounded-full bg-black/75 px-2.5 py-1 text-[8px] font-bold text-white">Out of stock</span>}
      </div>

      <div className="flex flex-1 flex-col pt-3">
        <div className="flex min-h-4 items-center justify-between gap-2">
          <p className="truncate text-[8px] font-extrabold uppercase tracking-[.14em] text-[#D71920]">{product.categories?.name || 'Marketplace'}</p>
          {remaining !== null && remaining > 0 && remaining <= 5 && <span className="shrink-0 text-[8px] font-bold text-amber-700">Only {remaining} left</span>}
        </div>
        <h3 className="mt-1 line-clamp-2 min-h-[2.5rem] text-[11px] font-extrabold leading-5 sm:text-sm">
          <a href={'/product/' + product.slug} className="transition hover:text-[#D71920]">{product.name}</a>
        </h3>
        {rating && rating.review_count > 0 && <p className="mt-1 flex items-center gap-1 text-[9px] font-bold text-[#95621b]"><span aria-hidden="true">★</span><span>{rating.average_rating.toFixed(1)}</span><span className="font-normal text-[#999]">({rating.review_count.toLocaleString()} reviews)</span></p>}
        <div className="mt-2 flex min-h-6 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-black tracking-tight text-[#181818] sm:text-base">{money(Number(product.price), product.currency)}</span>
          {sale && <span className="text-[10px] font-medium text-[#999] line-through">{money(Number(product.compare_at_price), product.currency)}</span>}
        </div>
        {sellerLabel && <p className="mt-1 truncate text-[9px] text-[#888]">{sellerLabel}</p>}
        {product.source_provider === 'cjdropshipping' && <p className="mt-1 text-[9px] font-semibold text-blue-700">International delivery only</p>}
        <div className="mt-auto pt-3">
          {hasVariants ? <a href={'/product/' + product.slug} className="flex min-h-10 w-full items-center justify-center rounded-full border border-[#D71920] px-3 py-2.5 text-[9px] font-extrabold text-[#D71920] transition hover:bg-red-50 sm:text-[10px]">Choose options</a>
            : <button type="button" disabled={outOfStock || !onAddToBag} onClick={() => onAddToBag?.(product.id)} className="min-h-10 w-full rounded-full bg-[#D71920] px-3 py-2.5 text-[9px] font-extrabold text-white transition hover:bg-[#b9141b] disabled:cursor-not-allowed disabled:bg-[#ddd] disabled:text-[#777] sm:text-[10px]">{outOfStock ? 'Out of stock' : 'Add to bag'}</button>}
        </div>
      </div>
    </article>
  );
}
