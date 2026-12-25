export type CartLine = { product_id: string; quantity: number; variant_id?: string | null; variant_label?: string | null };

export const CART_STORAGE_KEY = 'mercova_cart_v1';
export const CHECKOUT_STORAGE_KEY = 'mercova_checkout_id';
export const CHECKOUT_CART_KEY = 'mercova_checkout_cart_v1';

export function readCart(): CartLine[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const merged = new Map<string, CartLine>();
    for (const item of parsed) {
      if (!item || typeof item.product_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.product_id)) continue;
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) continue;
      const variantId = typeof item.variant_id === 'string' ? item.variant_id : null;
      const key = item.product_id + ':' + (variantId ?? 'default');
      const existing = merged.get(key);
      merged.set(key, { product_id: item.product_id, quantity: Math.min(99, (existing?.quantity ?? 0) + quantity), variant_id: variantId, variant_label: typeof item.variant_label === 'string' ? item.variant_label.slice(0, 180) : null });
    }
    return Array.from(merged.values());
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[]) {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(lines));
}

export function addCartLine(productId: string, quantity = 1, variantId: string | null = null, variantLabel: string | null = null) {
  const lines = readCart();
  const existing = lines.find((line) => line.product_id === productId && (line.variant_id ?? null) === variantId);
  if (existing) {
    existing.quantity = Math.min(99, existing.quantity + quantity);
    existing.variant_label = variantLabel ?? existing.variant_label ?? null;
  } else {
    lines.push({ product_id: productId, quantity: Math.min(99, Math.max(1, quantity)), variant_id: variantId, variant_label: variantLabel });
  }
  writeCart(lines);
  return lines;
}

export function getCheckoutId(lines: CartLine[]) {
  const snapshot = JSON.stringify([...lines].sort((a, b) => (a.product_id + (a.variant_id ?? '')).localeCompare(b.product_id + (b.variant_id ?? ''))));
  let id = window.localStorage.getItem(CHECKOUT_STORAGE_KEY);
  const previousSnapshot = window.localStorage.getItem(CHECKOUT_CART_KEY);
  if (!id || previousSnapshot !== snapshot) {
    id = window.crypto.randomUUID();
    window.localStorage.setItem(CHECKOUT_STORAGE_KEY, id);
    window.localStorage.setItem(CHECKOUT_CART_KEY, snapshot);
  }
  return id;
}

export function resetCheckoutId() {
  window.localStorage.removeItem(CHECKOUT_STORAGE_KEY);
  window.localStorage.removeItem(CHECKOUT_CART_KEY);
}
