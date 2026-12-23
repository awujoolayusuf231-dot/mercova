export type CartLine = { product_id: string; quantity: number };

export const CART_STORAGE_KEY = 'mercova_cart_v1';
export const CHECKOUT_STORAGE_KEY = 'mercova_checkout_id';
export const CHECKOUT_CART_KEY = 'mercova_checkout_cart_v1';

export function readCart(): CartLine[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const merged = new Map<string, number>();
    for (const item of parsed) {
      if (!item || typeof item.product_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.product_id)) continue;
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) continue;
      merged.set(item.product_id, Math.min(99, (merged.get(item.product_id) ?? 0) + quantity));
    }
    return Array.from(merged, ([product_id, quantity]) => ({ product_id, quantity }));
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[]) {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(lines));
}

export function addCartLine(productId: string, quantity = 1) {
  const lines = readCart();
  const existing = lines.find((line) => line.product_id === productId);
  if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
  else lines.push({ product_id: productId, quantity: Math.min(99, Math.max(1, quantity)) });
  writeCart(lines);
  return lines;
}

export function getCheckoutId(lines: CartLine[]) {
  const snapshot = JSON.stringify([...lines].sort((a, b) => a.product_id.localeCompare(b.product_id)));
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
