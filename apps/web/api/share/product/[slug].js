function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

export default async function handler(req, res) {
  const slug = String(req.query.slug || '').slice(0, 180);
  const origin = (req.headers['x-forwarded-proto'] || 'https') + '://' + req.headers.host;
  const canonical = origin + '/product/' + encodeURIComponent(slug);
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!slug || !supabaseUrl || !publicKey) {
    res.status(503).setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<!doctype html><title>Mercova product</title><p>Product sharing is temporarily unavailable.</p><a href="' + escapeHtml(canonical) + '">Open Mercova</a>');
  }

  try {
    const query = new URL('/rest/v1/products', supabaseUrl);
    query.searchParams.set('select', 'id,name,slug,short_description,description,external_image_url,external_image_urls');
    query.searchParams.set('slug', 'eq.' + slug);
    query.searchParams.set('status', 'eq.published');
    query.searchParams.set('is_active', 'eq.true');
    query.searchParams.set('limit', '1');
    const response = await fetch(query, { headers: { apikey: publicKey, Authorization: 'Bearer ' + publicKey } });
    if (!response.ok) throw new Error('Could not load product metadata.');
    const rows = await response.json();
    const product = rows[0];
    if (!product) {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><title>Product unavailable | Mercova</title><meta name="robots" content="noindex"><a href="' + escapeHtml(origin + '/shop') + '">Browse Mercova</a>');
    }

    let image = product.external_image_url || (Array.isArray(product.external_image_urls) ? product.external_image_urls.find((url) => typeof url === 'string' && /^https:\/\//i.test(url)) : null);
    if (!image) {
      const imageQuery = new URL('/rest/v1/product_images', supabaseUrl);
      imageQuery.searchParams.set('select', 'storage_path');
      imageQuery.searchParams.set('product_id', 'eq.' + product.id);
      imageQuery.searchParams.set('order', 'sort_order.asc');
      imageQuery.searchParams.set('limit', '1');
      const imageResponse = await fetch(imageQuery, { headers: { apikey: publicKey, Authorization: 'Bearer ' + publicKey } });
      if (imageResponse.ok) {
        const imageRows = await imageResponse.json();
        const path = imageRows[0]?.storage_path;
        if (path) image = supabaseUrl.replace(/\/$/, '') + '/storage/v1/object/public/product-images/' + path.split('/').map(encodeURIComponent).join('/');
      }
    }

    const title = product.name + ' | Mercova';
    const description = (product.short_description || product.description || 'Discover this product on Mercova.').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 260);
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + escapeHtml(title) + '</title><meta name="description" content="' + escapeHtml(description) + '">' +
      '<link rel="canonical" href="' + escapeHtml(canonical) + '">' +
      '<meta property="og:type" content="product"><meta property="og:site_name" content="Mercova"><meta property="og:title" content="' + escapeHtml(title) + '">' +
      '<meta property="og:description" content="' + escapeHtml(description) + '"><meta property="og:url" content="' + escapeHtml(canonical) + '">' +
      (image ? '<meta property="og:image" content="' + escapeHtml(image) + '"><meta property="og:image:alt" content="' + escapeHtml(product.name) + '">' : '') +
      '<meta name="twitter:card" content="' + (image ? 'summary_large_image' : 'summary') + '"><meta name="twitter:title" content="' + escapeHtml(title) + '">' +
      '<meta name="twitter:description" content="' + escapeHtml(description) + '">' + (image ? '<meta name="twitter:image" content="' + escapeHtml(image) + '">' : '') +
      '<meta http-equiv="refresh" content="0;url=' + escapeHtml(canonical) + '"></head><body><p>Opening <a href="' + escapeHtml(canonical) + '">' + escapeHtml(product.name) + '</a> on Mercova…</p></body></html>';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).end(html);
  } catch {
    res.status(502).setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<!doctype html><title>Mercova product</title><a href="' + escapeHtml(canonical) + '">Open product on Mercova</a>');
  }
}
