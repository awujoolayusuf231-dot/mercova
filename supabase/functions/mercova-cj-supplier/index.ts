import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const CJ_BASE = "https://developers.cjdropshipping.com/api2.0/v1";

type Json = Record<string, unknown>;
type Connection = {
  id: string;
  owner_id: string;
  provider: string;
  provider_account_id: string | null;
  encrypted_api_key: string;
  encrypted_access_token: string;
  encrypted_refresh_token: string;
  access_token_expires_at: string | null;
  refresh_token_expires_at: string | null;
};

function response(body: Json, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function encryptionKey(): Promise<CryptoKey> {
  const configured = Deno.env.get("CJ_CREDENTIAL_ENCRYPTION_KEY") ?? "";
  if (!configured) throw new Error("CJ_CREDENTIAL_ENCRYPTION_KEY is not configured in Supabase Edge Function secrets.");
  const raw = base64ToBytes(configured);
  if (raw.length !== 32) throw new Error("CJ_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptSecret(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(value));
  return bytesToBase64(iv) + "." + bytesToBase64(new Uint8Array(encrypted));
}

async function decryptSecret(value: string): Promise<string> {
  const [ivPart, cipherPart] = value.split(".");
  if (!ivPart || !cipherPart) throw new Error("Stored supplier credentials could not be decrypted. Reconnect your CJ account.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(ivPart) },
    await encryptionKey(),
    base64ToBytes(cipherPart),
  );
  return new TextDecoder().decode(plain);
}

async function cjRequest(path: string, token?: string, body?: Json): Promise<Json> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers["CJ-Access-Token"] = token;
  if (body) headers["Content-Type"] = "application/json";
  const result = await fetch(CJ_BASE + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!result.ok) throw new Error("CJ service returned HTTP " + result.status + ". Please try again shortly.");
  const payload = await result.json() as Json;
  if (payload.success === false || payload.result === false || (payload.code !== undefined && Number(payload.code) !== 200 && Number(payload.code) !== 0)) {
    const message = typeof payload.message === "string" ? payload.message : "CJ rejected the request.";
    throw new Error(message.slice(0, 240));
  }
  return payload;
}

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function expiry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function extractProducts(data: unknown): Json[] {
  const root = asRecord(data);
  const content = Array.isArray(root.content) ? root.content : [];
  const products: Json[] = [];
  for (const group of content) {
    const list = asRecord(group).productList;
    if (Array.isArray(list)) products.push(...list.map(asRecord));
  }
  if (Array.isArray(root.productList)) products.push(...root.productList.map(asRecord));
  return products;
}

async function requireSeller(admin: ReturnType<typeof createClient>, userId: string, requireActiveSubscription: boolean) {
  const { data: roles, error } = await admin.from("user_roles")
    .select("role").eq("user_id", userId).eq("status", "active").in("role", ["vendor", "supplier"]);
  if (error) throw new Error("Could not verify your seller permissions.");
  if (!roles?.length) throw new Error("An active Mercova vendor or supplier account is required.");
  if (requireActiveSubscription) {
    const { data: subscription, error: subscriptionError } = await admin.from("seller_subscriptions")
      .select("status,current_period_end").eq("owner_id", userId).maybeSingle();
    if (subscriptionError) throw new Error("Could not verify your seller subscription.");
    if (!subscription || subscription.status !== "active" ||
        (subscription.current_period_end && new Date(subscription.current_period_end).getTime() <= Date.now())) {
      throw new Error("An active Mercova seller subscription is required to use supplier sourcing.");
    }
  }
}

async function getConnection(admin: ReturnType<typeof createClient>, ownerId: string): Promise<Connection> {
  const { data, error } = await admin.from("vendor_supplier_connections").select("*")
    .eq("owner_id", ownerId).eq("provider", "cjdropshipping").maybeSingle();
  if (error) throw new Error("Could not load your CJ connection.");
  if (!data) throw new Error("Connect your CJdropshipping account first.");
  return data as Connection;
}

async function accessToken(admin: ReturnType<typeof createClient>, connection: Connection): Promise<string> {
  const expiresAt = connection.access_token_expires_at ? new Date(connection.access_token_expires_at).getTime() : 0;
  if (expiresAt > Date.now() + 5 * 60 * 1000) return await decryptSecret(connection.encrypted_access_token);

  const refreshToken = await decryptSecret(connection.encrypted_refresh_token);
  const refreshed = await cjRequest("/authentication/refreshAccessToken", undefined, { refreshToken });
  const data = asRecord(refreshed.data);
  if (typeof data.accessToken !== "string" || typeof data.refreshToken !== "string") {
    throw new Error("CJ token refresh was incomplete. Reconnect your CJ account.");
  }
  const patch = {
    encrypted_access_token: await encryptSecret(data.accessToken),
    encrypted_refresh_token: await encryptSecret(data.refreshToken),
    access_token_expires_at: expiry(data.accessTokenExpiryDate),
    refresh_token_expires_at: expiry(data.refreshTokenExpiryDate),
    last_checked_at: new Date().toISOString(),
  };
  const { error } = await admin.from("vendor_supplier_connections").update(patch).eq("id", connection.id).eq("owner_id", connection.owner_id);
  if (error) throw new Error("CJ token refreshed but could not be securely saved. Please retry.");
  return data.accessToken;
}


async function refreshExchangeRate(admin: ReturnType<typeof createClient>, ownerId: string): Promise<Json> {
  const { data: cached, error: cachedError } = await admin.from("supplier_exchange_rates")
    .select("base_currency,quote_currency,rate,rate_date,provider,fetched_at")
    .eq("base_currency", "USD").eq("quote_currency", "NGN").maybeSingle();
  if (cachedError) throw new Error("Could not read the saved USD/NGN exchange rate.");

  const today = new Date().toISOString().slice(0, 10);
  let rate = Number(cached?.rate ?? 0);
  let rateDate = typeof cached?.rate_date === "string" ? cached.rate_date : "";
  let fetchedAt = typeof cached?.fetched_at === "string" ? cached.fetched_at : "";
  let stale = false;

  if (!cached || rateDate < today) {
    try {
      const response = await fetch("https://open.er-api.com/v6/latest/USD", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Exchange-rate provider returned HTTP " + response.status + ".");
      const payload = asRecord(await response.json());
      const rates = asRecord(payload.rates);
      const freshRate = Number(rates.NGN);
      if (payload.result !== "success" || !Number.isFinite(freshRate) || freshRate <= 0) {
        throw new Error("Exchange-rate provider returned an invalid USD/NGN rate.");
      }
      rate = freshRate;
      rateDate = today;
      fetchedAt = new Date().toISOString();
      const { error } = await admin.from("supplier_exchange_rates").upsert({
        base_currency: "USD", quote_currency: "NGN", rate, rate_date: rateDate,
        provider: "open.er-api.com", fetched_at: fetchedAt,
      }, { onConflict: "base_currency,quote_currency" });
      if (error) throw new Error("The latest exchange rate could not be saved.");
    } catch (error) {
      if (!cached || !Number.isFinite(rate) || rate <= 0) throw error;
      stale = true;
    }
  }

  const { data: sources, error: sourceError } = await admin.from("vendor_product_sources")
    .select("id,product_id,source_price,margin_percent")
    .eq("owner_id", ownerId).eq("auto_update_price", true);
  if (sourceError) throw new Error("The rate was loaded, but supplier products could not be updated.");

  for (const source of sources ?? []) {
    const sourcePrice = Number(source.source_price);
    const margin = Number(source.margin_percent);
    if (!Number.isFinite(sourcePrice) || sourcePrice < 0 || !Number.isFinite(margin) || margin < 0) continue;
    const sellingPrice = Math.ceil((sourcePrice * rate * (1 + margin / 100)) / 10) * 10;
    const { error: productError } = await admin.from("products").update({ price: sellingPrice })
      .eq("id", source.product_id).eq("owner_id", ownerId);
    if (productError) throw new Error("The exchange rate was saved, but a supplier product price could not be updated.");
    const { error: sourceUpdateError } = await admin.from("vendor_product_sources").update({
      exchange_rate: rate, exchange_rate_updated_at: fetchedAt,
    }).eq("id", source.id).eq("owner_id", ownerId);
    if (sourceUpdateError) throw new Error("A supplier product price was updated, but its rate history could not be saved.");
  }

  return { baseCurrency: "USD", quoteCurrency: "NGN", rate, rateDate, fetchedAt, stale, autoUpdatedProducts: sources?.length ?? 0 };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) throw new Error("Supplier integration service is not configured.");
    const authorization = req.headers.get("Authorization") ?? "";
    const jwt = authorization.replace(/^Bearer\s+/i, "");
    if (!jwt || jwt === authorization) return response({ error: "Please sign in again." }, 401);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !authData.user) return response({ error: "Your session is invalid or has expired. Please sign in again." }, 401);
    const ownerId = authData.user.id;
    const input = asRecord(await req.json());
    const action = typeof input.action === "string" ? input.action : "";
    await requireSeller(admin, ownerId, ["connect", "search", "import", "exchange_rate"].includes(action));

    if (action === "connect") {
      const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
      if (apiKey.length < 20 || apiKey.length > 200) return response({ error: "Enter a valid CJ API key." }, 400);
      const tokenPayload = await cjRequest("/authentication/getAccessToken", undefined, { apiKey });
      const tokenData = asRecord(tokenPayload.data);
      if (typeof tokenData.accessToken !== "string" || typeof tokenData.refreshToken !== "string") {
        throw new Error("CJ did not return valid account tokens. Check your API key.");
      }
      const { error } = await admin.from("vendor_supplier_connections").upsert({
        owner_id: ownerId,
        provider: "cjdropshipping",
        provider_account_id: tokenData.openId == null ? null : String(tokenData.openId),
        encrypted_api_key: await encryptSecret(apiKey),
        encrypted_access_token: await encryptSecret(tokenData.accessToken),
        encrypted_refresh_token: await encryptSecret(tokenData.refreshToken),
        access_token_expires_at: expiry(tokenData.accessTokenExpiryDate),
        refresh_token_expires_at: expiry(tokenData.refreshTokenExpiryDate),
        connected_at: new Date().toISOString(),
        last_checked_at: new Date().toISOString(),
      }, { onConflict: "owner_id,provider" });
      if (error) throw new Error("CJ authenticated successfully, but the encrypted connection could not be saved.");
      return response({ success: true, connected: true, provider: "cjdropshipping", accountId: tokenData.openId == null ? null : String(tokenData.openId) });
    }

    if (action === "status") {
      const { data, error } = await admin.from("vendor_supplier_connections")
        .select("provider,provider_account_id,connected_at,last_checked_at")
        .eq("owner_id", ownerId).eq("provider", "cjdropshipping").maybeSingle();
      if (error) throw new Error("Could not load supplier connection status.");
      const { count } = await admin.from("vendor_supplier_catalogue_items").select("id", { count: "exact", head: true })
        .eq("owner_id", ownerId).eq("provider", "cjdropshipping");
      return response({ connected: Boolean(data), connection: data ?? null, savedCount: count ?? 0 });
    }

    if (action === "exchange_rate") {
      const exchangeRate = await refreshExchangeRate(admin, ownerId);
      return response({ exchangeRate });
    }

    if (action === "disconnect") {
      const connection = await getConnection(admin, ownerId);
      try {
        const token = await accessToken(admin, connection);
        await cjRequest("/authentication/logout", token);
      } catch {
        // Local revocation must still complete if the remote token has already expired.
      }
      const { error } = await admin.from("vendor_supplier_connections").delete().eq("id", connection.id).eq("owner_id", ownerId);
      if (error) throw new Error("Could not remove your CJ connection. Please retry.");
      return response({ success: true, connected: false });
    }

    if (action === "search") {
      const keyword = typeof input.keyword === "string" ? input.keyword.trim().slice(0, 200) : "";
      if (keyword.length < 2) return response({ error: "Enter at least two characters to search CJ products." }, 400);
      const page = Math.max(1, Math.min(1000, Number(input.page) || 1));
      const connection = await getConnection(admin, ownerId);
      const token = await accessToken(admin, connection);
      const query = new URLSearchParams({ page: String(page), size: "24", keyWord: keyword, features: "enable_description,enable_category,enable_combine" });
      const payload = await cjRequest("/product/listV2?" + query.toString(), token);
      const data = asRecord(payload.data);
      const products = extractProducts(data).map((product) => ({
        id: String(product.id ?? ""),
        name: String(product.nameEn ?? "CJ product"),
        sku: String(product.sku ?? product.spu ?? ""),
        imageUrl: typeof product.bigImage === "string" ? product.bigImage : null,
        sourcePrice: Number(product.nowPrice ?? product.discountPrice ?? product.sellPrice ?? 0) || null,
        currency: "USD",
        category: typeof product.threeCategoryName === "string" ? product.threeCategoryName : "",
        inventory: Number(product.warehouseInventoryNum ?? 0) || 0,
        description: typeof product.description === "string" ? product.description : "",
      })).filter((product) => product.id);
      return response({ products, page: Number(data.pageNumber ?? page), totalPages: Number(data.totalPages ?? 1), totalRecords: Number(data.totalRecords ?? products.length) });
    }

    if (action === "import") {
      const productId = typeof input.productId === "string" ? input.productId.trim() : "";
      if (!productId || productId.length > 200) return response({ error: "A valid CJ product ID is required." }, 400);
      const connection = await getConnection(admin, ownerId);
      const token = await accessToken(admin, connection);
      const detailsPayload = await cjRequest("/product/query?pid=" + encodeURIComponent(productId) + "&features=enable_combine", token);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const variantsPayload = await cjRequest("/product/variant/query?pid=" + encodeURIComponent(productId), token);
      const details = asRecord(detailsPayload.data);
      const variantRoot = asRecord(variantsPayload.data);
      const variantData = Array.isArray(variantsPayload.data)
        ? variantsPayload.data
        : Array.isArray(variantRoot.variants)
          ? variantRoot.variants
          : Array.isArray(details.variants)
            ? details.variants
            : [];
      const title = String(details.productNameEn ?? details.nameEn ?? details.productName ?? input.title ?? "CJ product").slice(0, 200);
      const sku = String(details.productSku ?? details.sku ?? input.sku ?? "").slice(0, 200);
      const image = typeof details.bigImage === "string" ? details.bigImage : (typeof input.imageUrl === "string" ? input.imageUrl : null);
      const sourcePrice = Number(details.sellPrice ?? details.nowPrice ?? input.sourcePrice ?? 0);
      const { data: saved, error } = await admin.from("vendor_supplier_catalogue_items").upsert({
        owner_id: ownerId,
        provider: "cjdropshipping",
        external_product_id: productId,
        external_sku: sku || null,
        title,
        image_url: image,
        source_currency: "USD",
        source_price: Number.isFinite(sourcePrice) && sourcePrice > 0 ? sourcePrice : null,
        variant_data: Array.isArray(variantData) ? variantData : [variantData],
        product_data: details,
        imported_at: new Date().toISOString(),
      }, { onConflict: "owner_id,provider,external_product_id" })
        .select("id,external_product_id,external_sku,title,image_url,source_currency,source_price,variant_data,imported_at")
        .single();
      if (error) throw new Error("CJ product details were retrieved, but the private catalogue entry could not be saved.");
      return response({ success: true, item: saved });
    }

    if (action === "list_saved") {
      const { data, error } = await admin.from("vendor_supplier_catalogue_items")
        .select("id,external_product_id,external_sku,title,image_url,source_currency,source_price,variant_data,product_data,imported_at")
        .eq("owner_id", ownerId).eq("provider", "cjdropshipping")
        .order("imported_at", { ascending: false }).limit(100);
      if (error) throw new Error("Could not load your private supplier catalogue.");
      return response({ items: data ?? [] });
    }

    if (action === "mirror_images") {
      const productId = typeof input.productId === "string" ? input.productId : "";
      const imageUrls = Array.isArray(input.imageUrls) ? input.imageUrls.filter((value): value is string => typeof value === "string").slice(0, 20) : [];
      if (!productId || !imageUrls.length) return response({ error: "A product and at least one image URL are required." }, 400);
      const { data: product, error: productError } = await admin.from("products")
        .select("id,owner_id,status").eq("id", productId).maybeSingle();
      if (productError || !product || product.owner_id !== ownerId || !["draft", "rejected"].includes(product.status)) {
        return response({ error: "You can only import images into your own editable product draft." }, 403);
      }
      const { count: existingCount } = await admin.from("product_images")
        .select("id", { count: "exact", head: true }).eq("product_id", productId);
      const rows: { product_id: string; storage_path: string; alt_text: string; sort_order: number }[] = [];
      for (const url of imageUrls) {
        let parsed: URL;
        try { parsed = new URL(url); } catch { continue; }
        if (parsed.protocol !== "https:" || !(parsed.hostname === "cjdropshipping.com" || parsed.hostname.endsWith(".cjdropshipping.com"))) continue;
        const imageResponse = await fetch(parsed.toString(), { signal: AbortSignal.timeout(15000), headers: { Accept: "image/avif,image/webp,image/png,image/jpeg" } });
        if (!imageResponse.ok) continue;
        const declaredLength = Number(imageResponse.headers.get('content-length') || 0);
        if (declaredLength > 8 * 1024 * 1024) continue;
        const contentType = (imageResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
        const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : contentType === "image/avif" ? "avif" : contentType === "image/jpeg" ? "jpg" : "";
        if (!extension) continue;
        const bytes = new Uint8Array(await imageResponse.arrayBuffer());
        if (!bytes.length || bytes.length > 8 * 1024 * 1024) continue;
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
        const hash = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 32);
        const path = ownerId + "/" + productId + "/cj-" + hash + "." + extension;
        const { error: uploadError } = await admin.storage.from("product-images").upload(path, bytes, {
          contentType, cacheControl: "3600", upsert: true,
        });
        if (uploadError) throw new Error("A CJ product image could not be copied into Mercova storage.");
        rows.push({ product_id: productId, storage_path: path, alt_text: "CJ product image", sort_order: Number(existingCount ?? 0) + rows.length });
      }
      if (!rows.length) return response({ error: "CJ images could not be copied. The original primary image URL will remain as a fallback." }, 422);
      const { error: rowsError } = await admin.from("product_images").upsert(rows, { onConflict: "product_id,storage_path" });
      if (rowsError) throw new Error("Product images were uploaded but could not be attached to the Mercova listing.");
      return response({ success: true, images: rows.length });
    }

    if (action === "remove_saved") {
      const itemId = typeof input.itemId === "string" ? input.itemId : "";
      if (!itemId) return response({ error: "A catalogue item is required." }, 400);
      const { error } = await admin.from("vendor_supplier_catalogue_items").delete()
        .eq("id", itemId).eq("owner_id", ownerId).eq("provider", "cjdropshipping");
      if (error) throw new Error("Could not remove this supplier product.");
      return response({ success: true });
    }

    return response({ error: "Unsupported supplier action." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Supplier integration request failed.";
    return response({ error: message }, 400);
  }
});
