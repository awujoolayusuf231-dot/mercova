import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

type SellerStoreSettingsProps = { ownerId: string; defaultName?: string };

type StoreRow = {
  id: string;
  owner_id: string;
  store_name: string;
  slug: string;
  description: string;
  logo_url: string | null;
  banner_url: string | null;
  contact_phone: string | null;
  status: 'draft' | 'published' | 'suspended';
  is_featured: boolean;
};

const slugify = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

function validOptionalUrl(value: string) {
  if (!value.trim()) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function SellerStoreSettings({ ownerId, defaultName = '' }: SellerStoreSettingsProps) {
  const [store, setStore] = useState<StoreRow | null>(null);
  const [name, setName] = useState(defaultName);
  const [slug, setSlug] = useState(slugify(defaultName));
  const [description, setDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploadingImage, setUploadingImage] = useState<'logo' | 'banner' | null>(null);
  const [pendingAssetDeletes, setPendingAssetDeletes] = useState<string[]>([]);
  const logoFileInput = useRef<HTMLInputElement>(null);
  const bannerFileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    async function loadStore() {
      setLoading(true);
      const { data, error: loadError } = await supabase.from('seller_stores')
        .select('id,owner_id,store_name,slug,description,logo_url,banner_url,contact_phone,status,is_featured')
        .eq('owner_id', ownerId).maybeSingle();
      if (!active) return;
      if (loadError) setError(loadError.message);
      else if (data) {
        const row = data as StoreRow;
        setStore(row);
        setName(row.store_name);
        setSlug(row.slug);
        setDescription(row.description ?? '');
        setPhone(row.contact_phone ?? '');
        setLogoUrl(row.logo_url ?? '');
        setBannerUrl(row.banner_url ?? '');
      } else {
        const initialName = defaultName.trim() || 'My Mercova Store';
        setName(initialName);
        setSlug(slugify(initialName) || 'my-mercova-store');
      }
      setLoading(false);
    }
    void loadStore();
    return () => { active = false; };
  }, [ownerId, defaultName]);

  async function uploadStoreImage(file: File | undefined, kind: 'logo' | 'banner') {
    if (!file) return;
    setError('');
    setNotice('');
    const allowed: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      webp: 'image/webp', avif: 'image/avif', gif: 'image/gif',
    };
    const extension = file.name.toLowerCase().split('.').pop() ?? '';
    const contentType = allowed[extension];
    if (!contentType || (file.type && file.type !== contentType)) {
      setError('Choose a PNG, JPG/JPEG, WebP, AVIF or GIF image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('Each store image must be 8 MB or smaller.');
      return;
    }
    setUploadingImage(kind);
    const objectPath = ownerId + '/' + kind + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9) + '.' + extension;
    const { error: uploadError } = await supabase.storage.from('store-assets').upload(objectPath, file, {
      cacheControl: '31536000',
      contentType,
      upsert: false,
    });
    if (uploadError) {
      setError(uploadError.message);
      setUploadingImage(null);
      return;
    }
    const publicUrl = supabase.storage.from('store-assets').getPublicUrl(objectPath).data.publicUrl;
    const previousUrl = kind === 'logo' ? logoUrl : bannerUrl;
    if (kind === 'logo') setLogoUrl(publicUrl);
    else setBannerUrl(publicUrl);
    setNotice(kind === 'logo' ? 'Store logo uploaded. Save your storefront to publish the change.' : 'Store banner uploaded. Save your storefront to publish the change.');
    setUploadingImage(null);

    const marker = '/storage/v1/object/public/store-assets/';
    const oldIndex = previousUrl.indexOf(marker);
    if (oldIndex >= 0) {
      const oldPath = decodeURIComponent(previousUrl.slice(oldIndex + marker.length));
      if (oldPath.startsWith(ownerId + '/') && oldPath !== objectPath) {
        setPendingAssetDeletes((current) => [...new Set([...current, oldPath])]);
      }
    }
  }

  async function saveStore(publish: boolean) {
    setError('');
    setNotice('');
    const cleanName = name.trim();
    const cleanSlug = slug.trim().toLowerCase();
    if (cleanName.length < 2) { setError('Your store name must contain at least two characters.'); return; }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug) || cleanSlug.length < 3 || cleanSlug.length > 80) {
      setError('Use a store URL with lowercase letters, numbers and hyphens only.');
      return;
    }
    if (!validOptionalUrl(logoUrl) || !validOptionalUrl(bannerUrl)) {
      setError('Logo and banner links must be valid HTTP or HTTPS image URLs.');
      return;
    }
    setSaving(true);
    const values = {
      owner_id: ownerId,
      store_name: cleanName,
      slug: cleanSlug,
      description: description.trim(),
      contact_phone: phone.trim() || null,
      logo_url: logoUrl.trim() || null,
      banner_url: bannerUrl.trim() || null,
      status: store?.status === 'suspended' ? 'suspended' : publish || store?.status === 'published' ? 'published' : 'draft',
    };
    const result = store
      ? await supabase.from('seller_stores').update(values).eq('owner_id', ownerId)
        .select('id,owner_id,store_name,slug,description,logo_url,banner_url,contact_phone,status,is_featured').single()
      : await supabase.from('seller_stores').insert(values)
        .select('id,owner_id,store_name,slug,description,logo_url,banner_url,contact_phone,status,is_featured').single();
    if (result.error) {
      setError(result.error.message.includes('seller_stores_slug_lower_unique') ? 'That store URL is already in use. Choose another one.' : result.error.message);
    } else {
      const row = result.data as StoreRow;
      setStore(row);
      setName(row.store_name);
      setSlug(row.slug);
      setNotice(publish ? 'Your storefront is now published. It has its own page, separate from Mercova’s main storefront.' : 'Your storefront details have been saved as a draft.');
      if (pendingAssetDeletes.length) {
        const { error: cleanupError } = await supabase.storage.from('store-assets').remove(pendingAssetDeletes);
        if (cleanupError) setNotice((current) => current + ' Previous images could not be cleaned up automatically; the current storefront remains saved.');
        else setPendingAssetDeletes([]);
      }
    }
    setSaving(false);
  }

  if (loading) return <div className="mt-8 rounded-2xl bg-white p-8 text-sm text-[#777]">Loading your storefront settings…</div>;

  return (
    <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <form onSubmit={(event) => { event.preventDefault(); void saveStore(false); }} className="rounded-2xl border border-black/[.05] bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-[10px] font-extrabold tracking-[.18em] text-[#D71920]">YOUR INDEPENDENT STORE</p><h2 className="mt-2 text-2xl font-black tracking-tight">Store identity</h2><p className="mt-2 max-w-xl text-xs leading-6 text-[#777]">This is your own storefront page. It does not replace or merge with Mercova’s marketplace homepage.</p></div>
          {store?.status === 'published' && <span className="rounded-full bg-green-50 px-3 py-2 text-[10px] font-extrabold text-green-700">PUBLISHED</span>}
          {store?.status === 'suspended' && <span className="rounded-full bg-red-50 px-3 py-2 text-[10px] font-extrabold text-red-700">SUSPENDED</span>}
          {(!store || store.status === 'draft') && <span className="rounded-full bg-amber-50 px-3 py-2 text-[10px] font-extrabold text-amber-800">DRAFT</span>}
        </div>
        <div className="mt-7 grid gap-5 sm:grid-cols-2">
          <label className="block text-xs font-bold sm:col-span-2">Store name<input required minLength={2} maxLength={120} value={name} onChange={(event) => { setName(event.target.value); if (!store) setSlug(slugify(event.target.value)); }} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="e.g. Yusuf Lifestyle Store" /></label>
          <label className="block text-xs font-bold sm:col-span-2">Store URL<input required value={slug} onChange={(event) => setSlug(slugify(event.target.value))} maxLength={80} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="your-store-name" /><span className="mt-2 block text-[10px] font-normal text-[#999]">Your public link: mercova-omega.vercel.app/store/{slug || 'your-store'}</span></label>
          <label className="block text-xs font-bold sm:col-span-2">Store description<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} maxLength={700} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Tell customers what makes your business and products special." /><span className="mt-1 block text-right text-[10px] font-normal text-[#999]">{description.length}/700</span></label>
          <label className="block text-xs font-bold">Contact phone<input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="+234..." /></label>
          <div className="block text-xs font-bold">
            <span>Store logo</span>
            <input ref={logoFileInput} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" onChange={(event) => { void uploadStoreImage(event.target.files?.[0], 'logo'); event.currentTarget.value = ''; }} className="mt-2 block w-full text-[11px] text-[#666] file:mr-3 file:rounded-full file:border-0 file:bg-red-50 file:px-4 file:py-2.5 file:text-[10px] file:font-bold file:text-[#D71920]" />
            {uploadingImage === 'logo' && <span className="mt-1 block text-[10px] text-[#D71920]">Uploading logo…</span>}
            <input type="url" value={logoUrl} onChange={(event) => setLogoUrl(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Or paste an image URL" />
            <span className="mt-1 block text-[10px] font-normal text-[#999]">PNG, JPG/JPEG, WebP, AVIF or GIF · max 8 MB</span>
          </div>
          <div className="block text-xs font-bold sm:col-span-2">
            <span>Store banner</span>
            <input ref={bannerFileInput} type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" onChange={(event) => { void uploadStoreImage(event.target.files?.[0], 'banner'); event.currentTarget.value = ''; }} className="mt-2 block w-full text-[11px] text-[#666] file:mr-3 file:rounded-full file:border-0 file:bg-red-50 file:px-4 file:py-2.5 file:text-[10px] file:font-bold file:text-[#D71920]" />
            {uploadingImage === 'banner' && <span className="mt-1 block text-[10px] text-[#D71920]">Uploading banner…</span>}
            <input type="url" value={bannerUrl} onChange={(event) => setBannerUrl(event.target.value)} className="mt-2 w-full rounded-xl border border-black/10 px-4 py-3 text-sm outline-none focus:border-[#D71920]" placeholder="Or paste an image URL" />
            <span className="mt-1 block text-[10px] font-normal text-[#999]">PNG, JPG/JPEG, WebP, AVIF or GIF · max 8 MB</span>
          </div>
        </div>
        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{error}</p>}
        {notice && <p role="status" className="mt-5 rounded-xl bg-green-50 px-4 py-3 text-xs text-green-800">{notice}</p>}
        <div className="mt-6 flex flex-wrap gap-3">
          <button disabled={saving || uploadingImage !== null || store?.status === 'suspended'} type="submit" className="rounded-full border border-black/10 px-6 py-3 text-xs font-bold disabled:opacity-60">{saving ? 'Saving…' : 'Save as draft'}</button>
          <button disabled={saving || uploadingImage !== null || store?.status === 'suspended'} type="button" onClick={(event) => { const form = event.currentTarget.form; if (form?.reportValidity()) void saveStore(true); }} className="rounded-full bg-[#D71920] px-6 py-3 text-xs font-bold text-white disabled:opacity-60">{saving ? 'Publishing…' : store?.status === 'published' ? 'Update & keep published' : 'Publish storefront'}</button>
          {store?.status === 'published' && <a href={'/store/' + store.slug} target="_blank" rel="noreferrer" className="rounded-full bg-red-50 px-5 py-3 text-xs font-bold text-[#D71920]">Preview storefront ↗</a>}
        </div>
        <p className="mt-4 text-[10px] leading-5 text-[#999]">{store?.status === 'suspended' ? 'Mercova has temporarily suspended this storefront. Contact support before making it public again.' : 'Homepage featuring is managed by Mercova. Publishing your shop makes its dedicated link live; an administrator can choose to feature its store card on the Mercova homepage.'}</p>
      </form>

      <aside className="h-fit rounded-2xl bg-[#181818] p-6 text-white">
        <p className="text-[10px] font-extrabold tracking-[.18em] text-[#ff969a]">HOW YOUR STORE APPEARS</p>
        {bannerUrl ? <img src={bannerUrl} alt="" className="mt-5 h-28 w-full rounded-xl object-cover" /> : <div className="mt-5 grid h-28 place-items-center rounded-xl bg-white/10 text-xs text-white/45">Your banner preview</div>}
        <div className="mt-4 flex items-center gap-3">{logoUrl ? <img src={logoUrl} alt="" className="h-12 w-12 rounded-xl bg-white object-cover" /> : <div className="grid h-12 w-12 place-items-center rounded-xl bg-[#D71920] text-lg font-black">{name.slice(0, 1).toUpperCase() || 'S'}</div>}<div className="min-w-0"><p className="truncate text-sm font-extrabold">{name || 'Your store name'}</p><p className="text-[10px] text-white/50">Independent Mercova seller</p></div></div>
        <p className="mt-4 text-xs leading-6 text-white/65">{description || 'Your store description will appear on your dedicated storefront.'}</p>
      </aside>
    </div>
  );
}
