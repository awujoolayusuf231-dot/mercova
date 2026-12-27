import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const CJ_BASE = "https://developers.cjdropshipping.com/api2.0/v1";

type Json = Record<string, unknown>;
type AdminClient = any;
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

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

async function encryptionKey(): Promise<CryptoKey> {
  const configured = Deno.env.get("CJ_CREDENTIAL_ENCRYPTION_KEY") ?? "";
  if (!configured) throw new Error("CJ_CREDENTIAL_ENCRYPTION_KEY is not configured in Supabase Edge Function secrets.");
  const raw = base64ToBytes(configured);
  if (raw.length !== 32) throw new Error("CJ_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return await crypto.subtle.importKey("raw", toArrayBuffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptSecret(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, await encryptionKey(), toArrayBuffer(new TextEncoder().encode(value)));
  return bytesToBase64(iv) + "." + bytesToBase64(new Uint8Array(encrypted));
}

async function decryptSecret(value: string): Promise<string> {
  const [ivPart, cipherPart] = value.split(".");
  if (!ivPart || !cipherPart) throw new Error("Stored supplier credentials could not be decrypted. Reconnect your CJ account.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(ivPart)) },
    await encryptionKey(),
    toArrayBuffer(base64ToBytes(cipherPart)),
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
  const responseText = await result.text();
  let payload: Json = {};
  try {
    payload = responseText ? JSON.parse(responseText) as Json : {};
  } catch {
    if (!result.ok) throw new Error("CJ service returned HTTP " + result.status + " with an unreadable response. Please retry or contact CJ support.");
    throw new Error("CJ returned an invalid response. Please retry.");
  }
  if (!result.ok) {
    const detail = typeof payload.message === "string" ? payload.message
      : typeof payload.error === "string" ? payload.error : "";
    throw new Error("CJ service returned HTTP " + result.status + (detail ? ": " + detail.slice(0, 220) : ". Please try again shortly."));
  }
  if (payload.success === false || payload.result === false || (payload.code !== undefined && Number(payload.code) !== 200 && Number(payload.code) !== 0)) {
    const message = typeof payload.message === "string" ? payload.message : "CJ rejected the request.";
    throw new Error(message.slice(0, 240));
  }
  return payload;
}

async function ensureCJProductInMyProducts(token: string, productId: string): Promise<"added" | "already_added"> {
  try {
    await cjRequest("/product/addToMyProduct", token, { productId });
    return "added";
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "CJ rejected the My Products request.";
    if (/already added|has been added to my products/i.test(message)) return "already_added";
    throw new Error("CJ could not add product " + productId + " to the connected owner's My Products: " + message);
  }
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

function countryCodeForCJ(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new Error("The delivery country is missing. Update the buyer delivery address before sending this order to CJ.");
  const normalized = raw.toLowerCase().replace(/[.,]/g, "").trim();
  if (normalized === "uk" || normalized === "united kingdom" || normalized === "great britain") return "GB";
  if (/^[a-z]{2}$/i.test(raw)) return raw.toUpperCase();
  const countries: Record<string, string> = {
    nigeria: "NG", "united states": "US", "united states of america": "US",
    usa: "US", canada: "CA", "united kingdom": "GB", britain: "GB",
    australia: "AU", "new zealand": "NZ", ghana: "GH", kenya: "KE",
    "south africa": "ZA", germany: "DE", france: "FR", italy: "IT",
    spain: "ES", netherlands: "NL", belgium: "BE", ireland: "IE",
    sweden: "SE", norway: "NO", denmark: "DK", switzerland: "CH",
    austria: "AT", portugal: "PT", poland: "PL", finland: "FI",
    "united arab emirates": "AE", uae: "AE", "saudi arabia": "SA",
    india: "IN", pakistan: "PK", bangladesh: "BD", singapore: "SG",
    malaysia: "MY", philippines: "PH", indonesia: "ID", thailand: "TH",
    japan: "JP", "south korea": "KR", china: "CN", brazil: "BR",
    mexico: "MX", argentina: "AR", egypt: "EG", morocco: "MA",
    uganda: "UG", tanzania: "TZ", rwanda: "RW", cameroon: "CM",
    senegal: "SN", ivorycoast: "CI", "cote d ivoire": "CI",
  };
  const code = countries[normalized];
  if (!code) throw new Error('CJ cannot identify the delivery country code for "' + raw + '". Use a valid country name or ISO two-letter code.');
  return code;
}

function variantOriginCode(variant: Json): string | null {
  const rawInventories = variant.inventories;
  const inventories = Array.isArray(rawInventories)
    ? rawInventories.map(asRecord)
    : rawInventories && typeof rawInventories === "object"
      ? [asRecord(rawInventories)]
      : [];
  const available = inventories.find((item) => Number(item.cjInventory ?? item.totalInventory ?? item.inventoryNum ?? item.quantity ?? 0) > 0) ?? inventories[0];
  const candidate = available?.countryCode ?? available?.country ?? variant.countryCode;
  return typeof candidate === "string" && /^[A-Z]{2}$/i.test(candidate.trim()) ? candidate.trim().toUpperCase() : null;
}

async function requireSeller(admin: AdminClient, userId: string, requireActiveSubscription: boolean) {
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

async function getConnection(admin: AdminClient, ownerId: string): Promise<Connection> {
  const { data, error } = await admin.from("vendor_supplier_connections").select("*")
    .eq("owner_id", ownerId).eq("provider", "cjdropshipping").maybeSingle();
  if (error) throw new Error("Could not load your CJ connection.");
  if (!data) throw new Error("Connect your CJdropshipping account first.");
  return data as Connection;
}

async function accessToken(admin: AdminClient, connection: Connection): Promise<string> {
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


async function refreshExchangeRate(admin: AdminClient, ownerId: string): Promise<Json> {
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
    .select("id,product_id,source_price,margin_percent,auto_update_price,shipping_mode,shipping_cost_usd")
    .eq("owner_id", ownerId);
  if (sourceError) throw new Error("The rate was loaded, but supplier products could not be updated.");

  let autoUpdatedProducts = 0;
  for (const source of sources ?? []) {
    const sourcePrice = Number(source.source_price);
    const margin = Number(source.margin_percent);
    if (source.auto_update_price === true) {
      if (!Number.isFinite(sourcePrice) || sourcePrice < 0 || !Number.isFinite(margin) || margin < 0) continue;
      const sellingPrice = Math.ceil((sourcePrice * rate * (1 + margin / 100)) / 10) * 10;
      const { error: productError } = await admin.from("products").update({ price: sellingPrice })
        .eq("id", source.product_id).eq("owner_id", ownerId);
      if (productError) throw new Error("The exchange rate was saved, but a supplier product price could not be updated.");
      autoUpdatedProducts += 1;
    }
    const { error: sourceUpdateError } = await admin.from("vendor_product_sources").update({
      exchange_rate: rate, exchange_rate_updated_at: fetchedAt,
    }).eq("id", source.id).eq("owner_id", ownerId);
    if (sourceUpdateError) throw new Error("A supplier product's rate history could not be saved.");
  }

  return { baseCurrency: "USD", quoteCurrency: "NGN", rate, rateDate, fetchedAt, stale, autoUpdatedProducts };
}

async function currentFreightExchangeRate(admin: AdminClient): Promise<number> {
  const { data: cached, error } = await admin.from("supplier_exchange_rates")
    .select("rate,rate_date").eq("base_currency", "USD").eq("quote_currency", "NGN").maybeSingle();
  if (error) throw new Error("Could not read Mercova's USD/NGN exchange rate.");
  const today = new Date().toISOString().slice(0, 10);
  let rate = Number(cached?.rate ?? 0);
  if (!cached || String(cached.rate_date ?? "") < today) {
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
      const { error: saveError } = await admin.from("supplier_exchange_rates").upsert({
        base_currency: "USD", quote_currency: "NGN", rate, rate_date: today,
        provider: "open.er-api.com", fetched_at: new Date().toISOString(),
      }, { onConflict: "base_currency,quote_currency" });
      if (saveError) throw new Error("The current freight exchange rate could not be saved.");
    } catch (caught) {
      if (!cached || !Number.isFinite(rate) || rate <= 0) throw caught;
    }
  }
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("Mercova's USD/NGN exchange rate is unavailable.");
  return rate;
}

async function syncCJTrackingForOrder(admin: AdminClient, ownerId: string, orderId: string): Promise<{ body: Json; status: number }> {
  const { data: order, error: orderError } = await admin.from("orders")
    .select("id,order_number,seller_id,status,payment_status")
    .eq("id", orderId).eq("seller_id", ownerId).maybeSingle();
  if (orderError) throw new Error("Could not load the Mercova order for tracking synchronization.");
  if (!order) return { body: { error: "Order does not belong to this seller." }, status: 404 };
  if (order.payment_status !== "confirmed" || ["cancelled", "disputed", "completed"].includes(order.status)) {
    return { body: { error: "Tracking can only be synchronized for a confirmed, active order." }, status: 409 };
  }

  const { data: fulfillments, error: fulfillmentError } = await admin.from("supplier_order_fulfillments")
    .select("id,from_country_code,cj_order_id,cj_order_number,cj_order_status,logistic_name,tracking_number,tracking_provider,tracking_url,delivered_at")
    .eq("order_id", orderId).eq("owner_id", ownerId).eq("provider", "cjdropshipping").eq("status", "submitted");
  if (fulfillmentError) throw new Error("Could not load the submitted CJ orders for tracking.");
  if (!fulfillments?.length) return { body: { error: "No submitted CJ supplier orders were found for this Mercova order." }, status: 404 };

  const connection = await getConnection(admin, ownerId);
  const token = await accessToken(admin, connection);
  const synced: Json[] = [];
  for (const fulfillment of fulfillments) {
    if (!fulfillment.cj_order_id) {
      synced.push({ fulfillmentId: fulfillment.id, status: "pending", message: "CJ has not returned an order ID yet." });
      continue;
    }
    const payload = await cjRequest(
      "/shopping/order/getOrderDetail?orderId=" + encodeURIComponent(String(fulfillment.cj_order_id)),
      token,
    );
    const detail = asRecord(payload.data);
    const cjStatus = String(detail.orderStatus ?? fulfillment.cj_order_status ?? "UNKNOWN").toUpperCase().slice(0, 40);
    const trackingNumber = typeof detail.trackNumber === "string" ? detail.trackNumber.trim().slice(0, 200) : "";
    const trackingProvider = typeof detail.trackingProvider === "string" ? detail.trackingProvider.trim().slice(0, 100) : "";
    const trackingUrl = typeof detail.trackingUrl === "string" && /^https?:\/\//i.test(detail.trackingUrl)
      ? detail.trackingUrl.slice(0, 500) : null;
    const delivered = cjStatus === "DELIVERED";
    const updatePatch = {
      cj_order_status: cjStatus,
      logistic_name: String(detail.logisticName ?? fulfillment.logistic_name ?? "").slice(0, 100) || null,
      tracking_number: trackingNumber || fulfillment.tracking_number,
      tracking_provider: trackingProvider || fulfillment.tracking_provider,
      tracking_url: trackingUrl || fulfillment.tracking_url,
      last_tracking_sync_at: new Date().toISOString(),
      delivered_at: delivered ? (fulfillment.delivered_at || new Date().toISOString()) : fulfillment.delivered_at,
    };
    const { error: updateError } = await admin.from("supplier_order_fulfillments")
      .update(updatePatch).eq("id", fulfillment.id).eq("owner_id", ownerId);
    if (updateError) throw new Error("CJ tracking was read, but Mercova could not save the shipment update.");
    synced.push({
      fulfillmentId: fulfillment.id, fromCountryCode: fulfillment.from_country_code,
      cjOrderNumber: fulfillment.cj_order_number, cjOrderStatus: cjStatus,
      trackingNumber: trackingNumber || fulfillment.tracking_number,
      trackingProvider: trackingProvider || fulfillment.tracking_provider,
      trackingUrl: trackingUrl || fulfillment.tracking_url,
    });
  }

  const refreshed = await admin.from("supplier_order_fulfillments")
    .select("cj_order_status,tracking_number,tracking_provider,tracking_url,delivered_at")
    .eq("order_id", orderId).eq("owner_id", ownerId).eq("provider", "cjdropshipping").eq("status", "submitted");
  if (refreshed.error) throw new Error("Tracking was synchronized, but the final shipment state could not be checked.");
  const rows: Array<{ cj_order_status: string | null; tracking_number: string | null; tracking_provider: string | null; tracking_url: string | null; delivered_at: string | null }> = refreshed.data ?? [];
  const allDelivered = rows.length > 0 && rows.every((row) => String(row.cj_order_status ?? "").toUpperCase() === "DELIVERED");
  const anyShipped = rows.some((row) => ["SHIPPED", "DELIVERED"].includes(String(row.cj_order_status ?? "").toUpperCase()));
  const trackingRows = rows.filter((row) => typeof row.tracking_number === "string" && row.tracking_number.trim());
  const trackingNumbers = [...new Set(trackingRows.map((row) => String(row.tracking_number).trim()))];
  const trackingProviders = [...new Set(trackingRows.map((row) => String(row.tracking_provider ?? "").trim()).filter(Boolean))];
  const trackingUrls = [...new Set(trackingRows.map((row) => String(row.tracking_url ?? "").trim()).filter(Boolean))];

  const requestedStatus = allDelivered ? "delivered" : (anyShipped ? "shipped" : order.status);
  let finalOrderStatus = order.status;
  if (["shipped", "delivered"].includes(requestedStatus)) {
    const { data: appliedStatus, error: statusError } = await admin.rpc("sync_cj_order_status", {
      p_order_id: orderId, p_owner_id: ownerId, p_next_status: requestedStatus,
      p_tracking_carrier: trackingProviders.length === 1 ? trackingProviders[0] : "CJ Dropshipping",
      p_tracking_number: trackingNumbers.join(", ").slice(0, 500),
      p_tracking_url: trackingUrls.length === 1 ? trackingUrls[0] : null,
      p_tracking_numbers: trackingNumbers,
    });
    if (statusError) throw new Error("CJ tracking was synchronized, but Mercova could not update the order safely.");
    finalOrderStatus = String(appliedStatus ?? order.status);
  }

  return {
    status: 200,
    body: {
      success: true, orderStatus: finalOrderStatus, shipments: synced,
      message: finalOrderStatus === "delivered" && order.status !== "delivered" ? "CJ confirmed delivery for all supplier shipments."
        : finalOrderStatus === "shipped" && order.status !== "shipped" ? "CJ shipment and tracking details synchronized."
        : trackingNumbers.length ? "Latest CJ tracking details synchronized."
        : "CJ has not generated a tracking number yet. Check again after the supplier dispatches the order.",
    },
  };
}

async function syncCJTrackingBatch(admin: AdminClient): Promise<Json> {
  const { data: pending, error } = await admin.from("supplier_order_fulfillments")
    .select("order_id,owner_id,cj_order_status,last_tracking_sync_at")
    .eq("provider", "cjdropshipping")
    .eq("status", "submitted")
    .or("cj_order_status.is.null,cj_order_status.neq.DELIVERED")
    .order("last_tracking_sync_at", { ascending: true, nullsFirst: true })
    .limit(30);
  if (error) throw new Error("Could not load pending CJ shipments for scheduled tracking.");
  const uniqueOrderMap = new Map<string, { orderId: string; ownerId: string }>();
  for (const row of pending ?? []) {
    if (String(row.cj_order_status ?? "").toUpperCase() === "DELIVERED") continue;
    const orderId = String(row.order_id);
    const ownerId = String(row.owner_id);
    uniqueOrderMap.set(orderId + ":" + ownerId, { orderId, ownerId });
  }
  const uniqueOrders = [...uniqueOrderMap.values()].slice(0, 10);

  const results: Json[] = [];
  for (const item of uniqueOrders) {
    try {
      const result = await syncCJTrackingForOrder(admin, item.ownerId, item.orderId);
      results.push({ orderId: item.orderId, status: result.status, ...result.body });
    } catch (caught) {
      results.push({ orderId: item.orderId, status: "failed", error: caught instanceof Error ? caught.message : "CJ tracking synchronization failed." });
    }
  }
  return {
    success: true, processed: results.length,
    synchronized: results.filter((item) => item.status === 200).length,
    failed: results.filter((item) => item.status === "failed" || Number(item.status) >= 400).length,
    results,
  };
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
    const input = asRecord(await req.json());
    const action = typeof input.action === "string" ? input.action : "";
    const expectedCronSecret = Deno.env.get("MERCOVA_CJ_TRACKING_CRON_SECRET") ?? "";
    const suppliedCronSecret = req.headers.get("x-mercova-cron-secret") ?? "";
    const isCronRequest = Boolean(expectedCronSecret && suppliedCronSecret && suppliedCronSecret === expectedCronSecret);
    if (!isCronRequest && (!jwt || jwt === authorization)) return response({ error: "Please sign in again." }, 401);
    if (isCronRequest && action !== "sync_tracking_batch") return response({ error: "This scheduled credential cannot perform that action." }, 403);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    let ownerId = "";
    if (!isCronRequest) {
      const { data: authData, error: authError } = await admin.auth.getUser(jwt);
      if (authError || !authData.user) return response({ error: "Your session is invalid or has expired. Please sign in again." }, 401);
      ownerId = authData.user.id;
      if (action !== "create_checkout_orders") await requireSeller(admin, ownerId, ["connect", "search", "import", "exchange_rate"].includes(action));
    }


    if (action === "create_checkout_orders") {
      const checkoutId = typeof input.checkoutId === "string" ? input.checkoutId.trim() : "";
      const rawItems = Array.isArray(input.items) ? input.items.map(asRecord) : [];
      const mergedItems = new Map<string, Json>();
      for (const line of rawItems) {
        const productId = String(line.product_id ?? "");
        const variantId = typeof line.variant_id === "string" ? line.variant_id : "";
        const key = productId + ":" + variantId;
        const existing = mergedItems.get(key);
        if (existing) existing.quantity = Number(existing.quantity ?? 0) + Number(line.quantity ?? 0);
        else mergedItems.set(key, { ...line, product_id: productId, variant_id: variantId || null });
      }
      const items = [...mergedItems.values()];
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(checkoutId) || !items.length || items.length > 50 ||
          items.some((line) => !uuidPattern.test(String(line.product_id ?? "")) ||
            !Number.isInteger(Number(line.quantity)) || Number(line.quantity) < 1 || Number(line.quantity) > 99)) {
        return response({ error: "Your checkout session or cart is invalid. Refresh your cart and try again." }, 400);
      }
      const address = asRecord(input.shippingAddress);
      const postalCode = String(address.postal_code ?? "").trim().slice(0, 20);
      let destinationCode = "";
      try {
        destinationCode = countryCodeForCJ(address.country);
      } catch {
        try {
          destinationCode = countryCodeForCJ(address.country_code);
        } catch {
          // Manual-only checkouts do not require a CJ destination code.
        }
      }
      if (postalCode.length < 2 || !/^[A-Za-z0-9\s-]{2,20}$/.test(postalCode)) return response({ error: "Enter a valid delivery postcode before placing your order." }, 400);
      const { data: existingOrders, error: existingOrdersError } = await admin.from("orders")
        .select("id,order_number,seller_id,seller_store_name_snapshot,currency,total_amount,shipping_total,status,created_at")
        .eq("buyer_id", ownerId).eq("checkout_id", checkoutId).order("created_at", { ascending: true });
      if (existingOrdersError) throw new Error("Could not check whether this checkout was already placed.");
      if (existingOrders?.length) {
        return response({
          success: true,
          reused: true,
          orders: existingOrders.map((order) => ({
            id: order.id, order_number: order.order_number, seller_id: order.seller_id,
            seller_name: order.seller_store_name_snapshot, currency: String(order.currency).trim(),
            total_amount: order.total_amount, shipping_total: order.shipping_total, status: order.status,
          })),
        });
      }
      if (destinationCode === "NG" && items.length) {
        const productIds = [...new Set(items.map((line) => String(line.product_id ?? "")).filter(Boolean))];
        const { data: localSources, error: localSourceError } = await admin.from("vendor_product_sources")
          .select("product_id").eq("provider", "cjdropshipping").in("product_id", productIds);
        if (localSourceError) throw new Error("Could not verify CJ product delivery eligibility.");
        if ((localSources ?? []).length) throw new Error("CJ Dropshipping products are not available for delivery within Nigeria. Please remove the CJ product or use an international delivery address. Manual Mercova products remain available nationwide.");
      }

      const productIds = [...new Set(items.map((line) => String(line.product_id ?? "")).filter(Boolean))];
      const { data: products, error: productsError } = await admin.from("products")
        .select("id,owner_id,currency").in("id", productIds);
      if (productsError) throw new Error("Could not load the products in your cart.");
      const productById = new Map((products ?? []).map((product) => [product.id, product]));
      const cjQuotes: Json[] = [];
      const exchangeRateBySeller = new Map<string, number>();
      const tokenBySeller = new Map<string, string>();
      const sourceByProduct = new Map<string, Json | null>();
      const productDetailBySellerProduct = new Map<string, Json>();

      for (const line of items) {
        const productId = String(line.product_id ?? "");
        const product = productById.get(productId);
        if (!product) continue;
        let source = sourceByProduct.get(productId);
        if (!sourceByProduct.has(productId)) {
          const { data: savedSource, error: sourceError } = await admin.from("vendor_product_sources")
            .select("owner_id,external_product_id,variant_data")
            .eq("product_id", productId).eq("provider", "cjdropshipping").maybeSingle();
          if (sourceError) throw new Error("Could not verify the CJ supplier mapping for " + productId + ".");
          source = savedSource ? asRecord(savedSource) : null;
          sourceByProduct.set(productId, source);
        }
        if (!source) continue;

        if (!destinationCode) throw new Error("Enter a supported international delivery country before ordering CJ Dropshipping products.");
        if (destinationCode === "NG") throw new Error("CJ Dropshipping products cannot be delivered to Nigeria. Choose a manual Mercova listing for Nigerian delivery.");
        if (String(product.currency ?? "").toUpperCase() !== "NGN") {
          throw new Error("Live CJ delivery pricing currently supports NGN product listings only. Please contact the seller before ordering this item.");
        }
        const quantity = Math.max(1, Math.min(99, Number(line.quantity) || 1));
        const variantId = typeof line.variant_id === "string" ? line.variant_id : null;
        const { data: options, error: optionError } = await admin.from("product_variants")
          .select("id,external_variant_id,sku").eq("product_id", productId);
        if (optionError) throw new Error("Could not load the selected CJ product option.");
        const selectedOption = variantId ? (options ?? []).find((option) => option.id === variantId) : null;
        if (variantId && !selectedOption) throw new Error("The selected product option is no longer available. Refresh your cart.");
        if (!variantId && (options ?? []).length > 0) throw new Error("Choose a product option before checkout.");
        const sourceVariants = Array.isArray(source.variant_data) ? source.variant_data.map(asRecord) : [];
        let sourceVariant = sourceVariants.find((variant) =>
          (selectedOption?.external_variant_id && String(variant.vid ?? "") === String(selectedOption.external_variant_id)) ||
          (selectedOption?.sku && String(variant.variantSku ?? "") === String(selectedOption.sku))
        ) ?? null;
        if (!sourceVariant && sourceVariants.length === 1) sourceVariant = sourceVariants[0];
        const cjVariantId = String(selectedOption?.external_variant_id ?? sourceVariant?.vid ?? "").trim();
        if (!cjVariantId) throw new Error("The CJ variant reference is missing. Ask the seller to refresh this product before checkout.");

        const sellerId = String(source.owner_id);
        let token = tokenBySeller.get(sellerId);
        if (!token) {
          const connection = await getConnection(admin, sellerId);
          token = await accessToken(admin, connection);
          tokenBySeller.set(sellerId, token);
        }
        const detailKey = sellerId + ":" + String(source.external_product_id);
        let detail = productDetailBySellerProduct.get(detailKey);
        if (!detail) {
          const detailPayload = await cjRequest("/product/productDetail/query", token, { id: source.external_product_id });
          detail = asRecord(detailPayload.data);
          productDetailBySellerProduct.set(detailKey, detail);
        }
        const inventoryRows = (Array.isArray(detail.variantInventory) ? detail.variantInventory.map(asRecord) : [])
          .filter((entry) => String(entry.vid ?? "") === cjVariantId)
          .flatMap((entry) => Array.isArray(entry.inventory) ? entry.inventory.map(asRecord) : []);
        const savedInventories = Array.isArray(sourceVariant?.inventories) ? sourceVariant.inventories.map(asRecord) : [];
        const allInventories = [...savedInventories, ...inventoryRows];
        const stocked = allInventories.filter((row) => Number(row.cjInventory ?? row.totalInventory ?? row.inventoryNum ?? row.quantity ?? 0) > 0);
        const candidateRows = stocked.length ? stocked : allInventories;
        const origins = [...new Set(candidateRows.map((row) => row.countryCode ?? row.country)
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim().toUpperCase()).filter((value) => /^[A-Z]{2}$/.test(value)))];
        const preferred = variantOriginCode(sourceVariant ?? {});
        if (preferred && !origins.includes(preferred)) origins.unshift(preferred);
        if (!origins.length) throw new Error("CJ has no stocked warehouse for the selected product option.");

        let best: Json | null = null;
        let origin = "";
        for (const candidate of origins) {
          try {
            const freight = await cjRequest("/logistic/freightCalculate", token, {
              startCountryCode: candidate, endCountryCode: destinationCode,
              products: [{ vid: cjVariantId, quantity }], zip: postalCode,
            });
            const options = Array.isArray(freight.data) ? freight.data.map(asRecord)
              .filter((option) => typeof option.logisticName === "string" && String(option.logisticName).trim()) : [];
            options.sort((a, b) => Number(a.totalPostageFee ?? a.logisticPrice ?? Number.MAX_SAFE_INTEGER) - Number(b.totalPostageFee ?? b.logisticPrice ?? Number.MAX_SAFE_INTEGER));
            const candidateBest = options[0];
            if (candidateBest && (!best || Number(candidateBest.totalPostageFee ?? candidateBest.logisticPrice ?? Number.MAX_SAFE_INTEGER) < Number(best.totalPostageFee ?? best.logisticPrice ?? Number.MAX_SAFE_INTEGER))) {
              best = candidateBest;
              origin = candidate;
            }
          } catch {
            // Try the next stocked origin; a warehouse may not serve this destination.
          }
        }
        if (!best || !origin) throw new Error("CJ cannot deliver this product option to the buyer's destination postcode. Choose another product or contact the seller.");
        const shippingUsd = Number(best.totalPostageFee ?? best.logisticPrice ?? best.wrapPostage ?? 0);
        if (!Number.isFinite(shippingUsd) || shippingUsd <= 0) throw new Error("CJ returned an invalid international delivery price.");

        let exchangeRate = exchangeRateBySeller.get(sellerId);
        if (!exchangeRate) {
          exchangeRate = await currentFreightExchangeRate(admin);
          exchangeRateBySeller.set(sellerId, exchangeRate);
        }
        const shippingNgn = Math.ceil((shippingUsd * exchangeRate) * 100) / 100;
        cjQuotes.push({
          product_id: productId, variant_id: variantId, cj_variant_id: cjVariantId,
          seller_id: sellerId, quantity,
          shipping_unit_price: shippingNgn / quantity, shipping_line_total: shippingNgn,
          shipping_cost_usd: shippingUsd, exchange_rate: exchangeRate,
          logistic_name: String(best.logisticName).slice(0, 100),
          shipping_eta: String(best.logisticAging ?? "").slice(0, 80),
          origin_country_code: origin, destination_country_code: destinationCode,
          postal_code: postalCode, quoted_at: new Date().toISOString(),
        });
      }

      // Requote products together by seller and warehouse. CJ charges freight
      // per shipment, so summing individual-item quotes would overstate delivery.
      const shipmentGroups = new Map<string, Json[]>();
      for (const quote of cjQuotes) {
        const groupKey = String(quote.seller_id) + ":" + String(quote.origin_country_code);
        const group = shipmentGroups.get(groupKey) ?? [];
        group.push(quote);
        shipmentGroups.set(groupKey, group);
      }
      for (const group of shipmentGroups.values()) {
        const sellerId = String(group[0].seller_id);
        const token = tokenBySeller.get(sellerId);
        const exchangeRate = exchangeRateBySeller.get(sellerId);
        if (!token || !exchangeRate) throw new Error("The CJ seller connection or exchange rate expired. Refresh checkout and try again.");
        const origin = String(group[0].origin_country_code);
        const productsForShipment = group.map((quote) => ({
          vid: String(quote.cj_variant_id),
          quantity: Number(quote.quantity),
        }));
        const freight = await cjRequest("/logistic/freightCalculate", token, {
          startCountryCode: origin,
          endCountryCode: destinationCode,
          products: productsForShipment,
          zip: postalCode,
        });
        const options = Array.isArray(freight.data) ? freight.data.map(asRecord)
          .filter((option) => typeof option.logisticName === "string" && String(option.logisticName).trim()) : [];
        options.sort((left, right) => Number(left.totalPostageFee ?? left.logisticPrice ?? Number.MAX_SAFE_INTEGER) - Number(right.totalPostageFee ?? right.logisticPrice ?? Number.MAX_SAFE_INTEGER));
        const selected = options[0];
        if (!selected) throw new Error("CJ cannot ship all selected products together from warehouse " + origin + " to the buyer's postcode. Remove an item or contact the seller.");
        const shipmentUsd = Number(selected.totalPostageFee ?? selected.logisticPrice ?? selected.wrapPostage ?? 0);
        if (!Number.isFinite(shipmentUsd) || shipmentUsd <= 0) throw new Error("CJ returned an invalid combined shipment price.");
        const shipmentNgn = Math.ceil(shipmentUsd * exchangeRate * 100) / 100;
        const weights = group.map((quote) => Math.max(Number(quote.shipping_cost_usd) || 0, 0.01));
        const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
        let allocatedNgn = 0;
        for (let index = 0; index < group.length; index += 1) {
          const quote = group[index];
          const allocated = index === group.length - 1
            ? Math.round((shipmentNgn - allocatedNgn) * 100) / 100
            : Math.floor((shipmentNgn * weights[index] / totalWeight) * 100) / 100;
          if (allocated <= 0) throw new Error("CJ's combined delivery quote could not be allocated safely across the selected products.");
          allocatedNgn += allocated;
          quote.shipping_unit_price = allocated / Math.max(Number(quote.quantity), 1);
          quote.shipping_line_total = allocated;
          quote.shipping_cost_usd = shipmentUsd * weights[index] / totalWeight;
          quote.exchange_rate = exchangeRate;
          quote.logistic_name = String(selected.logisticName).slice(0, 100);
          quote.shipping_eta = String(selected.logisticAging ?? "").slice(0, 80);
        }
      }

      const { data: created, error: createError } = await admin.rpc("create_marketplace_orders_with_cj_shipping", {
        p_checkout_id: checkoutId,
        p_items: items.map((line) => ({ product_id: line.product_id, quantity: line.quantity, variant_id: line.variant_id ?? null })),
        p_shipping_address: { ...address, country_code: destinationCode },
        p_buyer_note: typeof input.buyerNote === "string" ? input.buyerNote.slice(0, 1000) : null,
        p_cj_shipping_quotes: cjQuotes,
        p_buyer_id: ownerId,
      });
      if (createError) throw new Error(createError.message || "Mercova could not create your orders.");
      return response({ success: true, ...asRecord(created), cjShippingQuotes: cjQuotes });
    }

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
      // Catalogue import is independent of supplier-side My Products and freight.
      // CJ My Products preparation is deferred until a paid order is fulfilled.
      const detailsPayload = await cjRequest("/product/query?pid=" + encodeURIComponent(productId) + "&features=enable_combine", token);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const variantsPayload = await cjRequest("/product/variant/query?pid=" + encodeURIComponent(productId), token);
      const fullDetailsPayload = await cjRequest("/product/productDetail/query", token, { id: productId });
      const queryDetails = asRecord(detailsPayload.data);
      const fullDetails = asRecord(fullDetailsPayload.data);
      const details: Json = { ...fullDetails, ...queryDetails };
      const inventoryByVid = new Map<string, Json[]>();
      for (const inventoryEntry of (Array.isArray(fullDetails.variantInventory) ? fullDetails.variantInventory : []).map(asRecord)) {
        const vid = String(inventoryEntry.vid ?? "");
        const inventory = Array.isArray(inventoryEntry.inventory) ? inventoryEntry.inventory.map(asRecord) : [];
        if (vid) inventoryByVid.set(vid, inventory);
      }
      const variantRoot = asRecord(variantsPayload.data);
      const queryVariantData = Array.isArray(variantsPayload.data)
        ? variantsPayload.data
        : Array.isArray(variantRoot.variants)
          ? variantRoot.variants
          : Array.isArray(queryDetails.variants)
            ? queryDetails.variants
            : [];
      const normalizedQueryVariants = queryVariantData.map((rawVariant) => {
        const variant = asRecord(rawVariant);
        const vid = String(variant.vid ?? variant.id ?? "");
        return { ...variant, vid, inventories: inventoryByVid.get(vid) ?? (Array.isArray(variant.inventories) ? variant.inventories : []) };
      });
      const detailedVariants = Array.isArray(fullDetails.stanProducts) ? fullDetails.stanProducts.map((rawVariant) => {
        const variant = asRecord(rawVariant);
        const vid = String(variant.id ?? variant.vid ?? "");
        return {
          vid,
          variantSku: variant.sku,
          variantKey: variant.variantkey,
          variantNameEn: variant.nameen,
          variantImage: variant.img,
          variantSellPrice: variant.sellprice,
          inventories: inventoryByVid.get(vid) ?? [],
        };
      }) : [];
      const variantData = normalizedQueryVariants.length ? normalizedQueryVariants : detailedVariants;
      if ((!Array.isArray(details.productImageSet) || !details.productImageSet.length) && Array.isArray(fullDetails.newImgList)) {
        details.productImageSet = fullDetails.newImgList;
      }
      if ((!Array.isArray(details.productImageSet) || !details.productImageSet.length) && typeof fullDetails.img === "string") {
        details.productImageSet = [fullDetails.img];
      }
      if (typeof details.description !== "string" || !details.description.trim()) {
        details.description = typeof fullDetails.description === "string" ? fullDetails.description : "";
      }
      const fallbackDescription = typeof input.description === "string" ? input.description.trim().slice(0, 12000) : "";
      if (typeof details.description !== "string" || !details.description.trim()) {
        details.description = fallbackDescription;
      }
      const title = String(details.productNameEn ?? details.nameEn ?? details.productName ?? details.nameen ?? input.title ?? "CJ product").slice(0, 200);
      const sku = String(details.productSku ?? details.sku ?? input.sku ?? "").slice(0, 200);
      const image = typeof details.bigImage === "string" ? details.bigImage : (typeof details.bigimg === "string" ? details.bigimg : (typeof input.imageUrl === "string" ? input.imageUrl : null));
      const sourcePrice = Number(details.sellPrice ?? details.nowPrice ?? details.sellprice ?? input.sourcePrice ?? 0);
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


    if (action === "quote_product_shipping") {
      const itemId = typeof input.catalogueItemId === "string" ? input.catalogueItemId.trim() : "";
      const destinationCode = countryCodeForCJ(input.destinationCountryCode);
      const postalCode = typeof input.postalCode === "string" ? input.postalCode.trim().slice(0, 20) : "";
      if (!itemId) return response({ error: "Choose a saved CJ catalogue product first." }, 400);
      if (postalCode && !/^[0-9\s\-.,/#]+$/.test(postalCode)) return response({ error: "The destination postcode contains unsupported characters." }, 400);
      const { data: catalogueItem, error: catalogueError } = await admin.from("vendor_supplier_catalogue_items")
        .select("id,owner_id,external_product_id,title,variant_data")
        .eq("id", itemId).eq("owner_id", ownerId).eq("provider", "cjdropshipping").maybeSingle();
      if (catalogueError) throw new Error("Could not load this saved CJ product.");
      if (!catalogueItem) return response({ error: "This CJ product is not in your private supplier catalogue." }, 404);
      const variants = Array.isArray(catalogueItem.variant_data) ? catalogueItem.variant_data.map(asRecord) : [];
      if (!variants.length) throw new Error("CJ did not provide selectable variants for this product. Refresh the supplier product before listing it.");
      if (variants.length > 20) throw new Error("This product has more than 20 variants. Reduce the CJ variant selection before calculating shipping.");
      const connection = await getConnection(admin, ownerId);
      const token = await accessToken(admin, connection);
      const detailPayload = await cjRequest("/product/productDetail/query", token, { id: catalogueItem.external_product_id });
      const detail = asRecord(detailPayload.data);
      const inventoryByVariant = new Map<string, Json[]>();
      for (const entry of (Array.isArray(detail.variantInventory) ? detail.variantInventory : []).map(asRecord)) {
        const vid = String(entry.vid ?? "");
        const rows = Array.isArray(entry.inventory) ? entry.inventory.map(asRecord) : [];
        if (vid) inventoryByVariant.set(vid, rows);
      }
      const quotes: Json[] = [];
      for (const variant of variants) {
        const vid = String(variant.vid ?? "").trim();
        if (!vid) throw new Error("A CJ variant ID is missing. Refresh this product in your supplier catalogue.");
        const savedInventories = Array.isArray(variant.inventories)
          ? variant.inventories.map(asRecord)
          : [];
        const inventoryRows = [...savedInventories, ...(inventoryByVariant.get(vid) ?? [])];
        const stockedRows = inventoryRows.filter((row) =>
          Number(row.cjInventory ?? row.totalInventory ?? row.inventoryNum ?? row.quantity ?? 0) > 0
        );
        const candidateRows = stockedRows.length ? stockedRows : inventoryRows;
        const candidateOrigins = [...new Set(candidateRows
          .map((row) => row.countryCode ?? row.country)
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim().toUpperCase())
          .filter((value) => /^[A-Z]{2}$/.test(value)))];
        const preferredOrigin = variantOriginCode(variant);
        if (preferredOrigin && !candidateOrigins.includes(preferredOrigin)) candidateOrigins.unshift(preferredOrigin);
        if (!candidateOrigins.length) throw new Error("CJ did not return a usable warehouse for variant " + vid + ". Check its stock and warehouse availability.");

        let origin = "";
        let options: Json[] = [];
        let lastRouteError = "";
        for (const candidateOrigin of candidateOrigins) {
          try {
            const freightPayload = await cjRequest("/logistic/freightCalculate", token, {
              startCountryCode: candidateOrigin,
              endCountryCode: destinationCode,
              products: [{ vid, quantity: 1 }],
              ...(postalCode ? { zip: postalCode } : {}),
            });
            const available = Array.isArray(freightPayload.data) ? freightPayload.data.map(asRecord)
              .filter((option) => typeof option.logisticName === "string" && String(option.logisticName).trim()) : [];
            if (available.length) {
              origin = candidateOrigin;
              options = available;
              break;
            }
          } catch (routeError) {
            lastRouteError = routeError instanceof Error ? routeError.message : "CJ route lookup failed.";
          }
        }
        if (!origin || !options.length) {
          throw new Error("CJ has no available shipping method for variant " + vid + " to " + destinationCode +
            ". Checked stocked warehouses: " + candidateOrigins.join(", ") +
            (lastRouteError ? ". Last CJ response: " + lastRouteError.slice(0, 180) : "") + ".");
        }
        options.sort((a, b) => Number(a.totalPostageFee ?? a.logisticPrice ?? Number.MAX_SAFE_INTEGER) - Number(b.totalPostageFee ?? b.logisticPrice ?? Number.MAX_SAFE_INTEGER));
        const chosen = options[0];
        const cost = Number(chosen.totalPostageFee ?? chosen.logisticPrice ?? chosen.wrapPostage ?? 0);
        if (!Number.isFinite(cost) || cost <= 0) throw new Error("CJ returned an invalid shipping price for variant " + vid + ".");
        quotes.push({
          externalVariantId: vid,
          originCountryCode: origin,
          shippingCostUSD: cost,
          logisticName: String(chosen.logisticName).trim().slice(0, 80),
          shippingEta: String(chosen.logisticAging ?? "").slice(0, 40),
        });
      }
      const maxQuote = quotes.reduce((best, quote) => Number(quote.shippingCostUSD) > Number(best.shippingCostUSD) ? quote : best, quotes[0]);
      const quotedAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      return response({
        success: true,
        destinationCountryCode: destinationCode,
        postalCode: postalCode || null,
        shippingCostUSD: Number(maxQuote.shippingCostUSD),
        logisticName: String(maxQuote.logisticName),
        shippingEta: String(maxQuote.shippingEta ?? ""),
        quotedAt,
        expiresAt,
        variantQuotes: quotes,
        quoteBasis: "Highest single-unit variant quote, used as a conservative per-unit shipping allowance.",
      });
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


    if (action === "sync_paid_order") {
      const orderId = typeof input.orderId === "string" ? input.orderId.trim() : "";
      if (!orderId) return response({ error: "A Mercova order ID is required." }, 400);

      const { data: order, error: orderError } = await admin.from("orders")
        .select("id,order_number,seller_id,status,payment_status,shipping_address,buyer_note")
        .eq("id", orderId).maybeSingle();
      if (orderError) throw new Error("Could not load the Mercova order for CJ fulfillment.");
      if (!order || order.seller_id !== ownerId) return response({ error: "This order does not belong to your seller account." }, 404);
      if (order.payment_status !== "confirmed" || !["paid", "processing"].includes(order.status)) {
        return response({ error: "Only payment-confirmed orders that have not been marked as shipped can be sent to CJ. This order is currently " + order.status + "." }, 409);
      }

      const { data: orderItems, error: itemsError } = await admin.from("order_items")
        .select("id,product_id,product_variant_id,quantity")
        .eq("order_id", orderId);
      if (itemsError) throw new Error("Could not load the order items for CJ fulfillment.");
      const productIds = [...new Set((orderItems ?? []).map((item) => item.product_id).filter((id): id is string => Boolean(id)))];
      if (!productIds.length) return response({ error: "This order has no products that can be fulfilled through CJ." }, 422);

      const [{ data: sources, error: sourceError }, { data: productVariants, error: variantError }] = await Promise.all([
        admin.from("vendor_product_sources")
          .select("product_id,owner_id,provider,external_product_id,variant_data")
          .eq("owner_id", ownerId).eq("provider", "cjdropshipping").in("product_id", productIds),
        admin.from("product_variants")
          .select("id,product_id,external_variant_id,sku,variant_label")
          .in("product_id", productIds),
      ]);
      if (sourceError) throw new Error("Could not load the CJ product mappings for this order.");
      if (variantError) throw new Error("Could not load the selected product options for CJ fulfillment.");

      const sourceByProduct = new Map((sources ?? []).map((source) => [source.product_id, source]));
      const cjItems = (orderItems ?? []).filter((item) => item.product_id && sourceByProduct.has(item.product_id));
      if (!cjItems.length) return response({ error: "No CJ Dropshipping product mappings were found for this order." }, 422);
      const connection = await getConnection(admin, ownerId);
      const token = await accessToken(admin, connection);
      const freightExchangeRate = await currentFreightExchangeRate(admin);
      const cjProductIds = [...new Set((sources ?? []).map((source) => String(source.external_product_id ?? "")).filter(Boolean))];
      for (const cjProductId of cjProductIds) await ensureCJProductInMyProducts(token, cjProductId);
      const inventoryByVariant = new Map<string, Json[]>();
      for (const cjProductId of cjProductIds) {
        const productDetailPayload = await cjRequest("/product/productDetail/query", token, { id: cjProductId });
        const productDetail = asRecord(productDetailPayload.data);
        for (const inventoryEntry of (Array.isArray(productDetail.variantInventory) ? productDetail.variantInventory : []).map(asRecord)) {
          const vid = String(inventoryEntry.vid ?? "");
          const inventory = Array.isArray(inventoryEntry.inventory) ? inventoryEntry.inventory.map(asRecord) : [];
          if (vid) inventoryByVariant.set(vid, inventory);
        }
      }
      const address = asRecord(order.shipping_address);
      const destinationCode = countryCodeForCJ(address.country_code || address.countryCode || address.country);
      const countryName = String(address.country ?? "").trim().slice(0, 50);
      const postalCode = String(address.postal_code ?? address.postalCode ?? address.zip ?? "").trim().slice(0, 20);
      if (destinationCode === "NG") throw new Error("CJ Dropshipping products are available for international delivery only. This order cannot be submitted to a Nigerian address.");
      if (!postalCode) throw new Error("The buyer's delivery postcode is required before submitting this order to CJ.");
      const variantRows = productVariants ?? [];
      const groupedLines = new Map<string, { products: Json[]; itemCount: number }>();

      for (const item of cjItems) {
        if (!item.product_id) continue;
        const source = sourceByProduct.get(item.product_id);
        if (!source) continue;
        const sourceVariants = Array.isArray(source.variant_data) ? source.variant_data.map(asRecord) : [];
        const productOptions = variantRows.filter((variant) => variant.product_id === item.product_id);
        let selectedOption = productOptions.find((variant) => variant.id === item.product_variant_id) ?? null;
        if (!selectedOption && !item.product_variant_id && productOptions.length === 1) selectedOption = productOptions[0];

        let sourceVariant: Json | null = null;
        if (selectedOption?.external_variant_id) {
          sourceVariant = sourceVariants.find((variant) => String(variant.vid ?? "") === String(selectedOption?.external_variant_id)) ?? null;
        }
        if (!sourceVariant && selectedOption?.sku) {
          sourceVariant = sourceVariants.find((variant) => String(variant.variantSku ?? "") === String(selectedOption?.sku)) ?? null;
        }
        if (!sourceVariant && sourceVariants.length === 1) sourceVariant = sourceVariants[0];

        const variantId = String(selectedOption?.external_variant_id ?? sourceVariant?.vid ?? "").trim();
        const variantSku = String(selectedOption?.sku ?? sourceVariant?.variantSku ?? "").trim();
        if (!variantId) {
          throw new Error("A CJ variant ID is missing for one of the ordered products. Reopen the listing, refresh its CJ variants and ensure the buyer selects a valid option before checkout.");
        }
        const inventoryRows = inventoryByVariant.get(variantId) ?? [];
        const variantInventories = Array.isArray(sourceVariant?.inventories)
          ? sourceVariant.inventories.map(asRecord)
          : [];
        const allInventories = [...variantInventories, ...inventoryRows];
        const stockedInventories = allInventories.filter((row) =>
          Number(row.cjInventory ?? row.totalInventory ?? row.inventoryNum ?? row.quantity ?? 0) > 0
        );
        const candidateRows = stockedInventories.length ? stockedInventories : allInventories;
        const candidateOrigins = [...new Set(candidateRows
          .map((row) => row.countryCode ?? row.country)
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim().toUpperCase())
          .filter((value) => /^[A-Z]{2}$/.test(value)))];
        const preferredOrigin = variantOriginCode(sourceVariant ?? {});
        if (preferredOrigin && !candidateOrigins.includes(preferredOrigin)) candidateOrigins.unshift(preferredOrigin);
        if (!candidateOrigins.length) {
          throw new Error("CJ did not return an available warehouse for variant " + variantId + ". Check its inventory in the connected CJ account.");
        }

        // Try each stocked warehouse because the first warehouse may not serve
        // the buyer's destination even when another origin does.
        let origin: string | null = null;
        let lastRouteError = "";
        for (const candidateOrigin of candidateOrigins) {
          try {
            const routePayload = await cjRequest("/logistic/freightCalculate", token, {
              startCountryCode: candidateOrigin,
              endCountryCode: destinationCode,
              products: [{ vid: variantId, quantity: Number(item.quantity) }],
              zip: postalCode,
            });
            const routeOptions = Array.isArray(routePayload.data)
              ? routePayload.data.map(asRecord).filter((option) =>
                  typeof option.logisticName === "string" && String(option.logisticName).trim()
                )
              : [];
            if (routeOptions.length) {
              origin = candidateOrigin;
              break;
            }
          } catch (routeError) {
            lastRouteError = routeError instanceof Error ? routeError.message : "CJ route lookup failed.";
          }
        }
        if (!origin) {
          throw new Error(
            "CJ has no available shipping method for this product to " + countryName +
            ". Mercova checked stocked warehouses: " + candidateOrigins.join(", ") +
            (lastRouteError ? ". Last CJ response: " + lastRouteError.slice(0, 180) : "") +
            ". Choose a product with a supported route or available warehouse."
          );
        }
        const group = groupedLines.get(origin) ?? { products: [], itemCount: 0 };
        group.products.push({
          vid: variantId,
          quantity: Number(item.quantity),
          storeLineItemId: item.id,
        });
        group.itemCount += 1;
        groupedLines.set(origin, group);
      }

      if (!groupedLines.size) return response({ error: "No CJ Dropshipping product mappings were found for this order. Check that the products were imported from the connected CJ account." }, 422);

      const customerName = String(address.full_name ?? address.name ?? "").trim().slice(0, 50);
      const addressLine1 = String(address.address_line1 ?? address.address ?? address.street ?? "").trim().slice(0, 500);
      const city = String(address.city ?? "").trim().slice(0, 50);
      const phone = String(address.phone ?? "").trim().slice(0, 20);
      if (!customerName || !addressLine1 || !city || !countryName) {
        throw new Error("The buyer delivery address is incomplete. A recipient name, address, city and country are required by CJ.");
      }

      const results: Json[] = [];

      for (const [origin, group] of groupedLines) {
        const { data: existing, error: existingError } = await admin.from("supplier_order_fulfillments")
          .select("id,status,cj_order_id,cj_order_number,cj_order_status,logistic_name,shipping_cost_usd,shipping_eta,last_error,attempt_count,last_attempt_at")
          .eq("order_id", orderId).eq("provider", "cjdropshipping").eq("from_country_code", origin).maybeSingle();
        if (existingError) throw new Error("Could not check the previous CJ fulfillment submission.");

        if (existing?.status === "submitted") {
          results.push({
            fromCountryCode: origin, status: "submitted", alreadySubmitted: true,
            cjOrderId: existing.cj_order_id, cjOrderNumber: existing.cj_order_number,
            cjOrderStatus: existing.cj_order_status, logisticName: existing.logistic_name,
            shippingCostUSD: existing.shipping_cost_usd, shippingEta: existing.shipping_eta,
          });
          continue;
        }
        if (existing?.status === "submitting" && existing.last_attempt_at &&
            Date.now() - new Date(existing.last_attempt_at).getTime() < 10 * 60 * 1000) {
          results.push({ fromCountryCode: origin, status: "submitting", message: "A CJ submission is already in progress." });
          continue;
        }

        const now = new Date().toISOString();
        const claimPatch = {
          status: "submitting",
          attempt_count: Number(existing?.attempt_count ?? 0) + 1,
          last_attempt_at: now,
          last_error: null,
        };
        let claimed = false;
        if (existing) {
          let claimQuery = admin.from("supplier_order_fulfillments").update(claimPatch).eq("id", existing.id);
          if (existing.status === "submitting") {
            claimQuery = claimQuery.lt("last_attempt_at", new Date(Date.now() - 10 * 60 * 1000).toISOString());
          } else {
            claimQuery = claimQuery.in("status", ["pending", "failed"]);
          }
          const { data: claim, error: claimError } = await claimQuery.select("id").maybeSingle();
          if (claimError) throw new Error("Could not claim the CJ fulfillment retry.");
          claimed = Boolean(claim);
        } else {
          const { data: claim, error: claimError } = await admin.from("supplier_order_fulfillments")
            .insert({
              order_id: orderId, owner_id: ownerId, provider: "cjdropshipping",
              from_country_code: origin, ...claimPatch,
            }).select("id").maybeSingle();
          if (claimError && claimError.code !== "23505") throw new Error("Could not create the CJ fulfillment record.");
          claimed = Boolean(claim);
        }
        if (!claimed) {
          const { data: latest } = await admin.from("supplier_order_fulfillments")
            .select("status,cj_order_id,cj_order_number,cj_order_status,logistic_name,shipping_cost_usd,shipping_eta")
            .eq("order_id", orderId).eq("provider", "cjdropshipping").eq("from_country_code", origin).maybeSingle();
          results.push({
            fromCountryCode: origin, status: String(latest?.status ?? "submitting"),
            cjOrderId: latest?.cj_order_id, cjOrderNumber: latest?.cj_order_number,
            cjOrderStatus: latest?.cj_order_status, logisticName: latest?.logistic_name,
            shippingCostUSD: latest?.shipping_cost_usd, shippingEta: latest?.shipping_eta,
            message: "Another request is already handling this CJ order.",
          });
          continue;
        }

        try {
          const freightPayload = await cjRequest("/logistic/freightCalculate", token, {
            startCountryCode: origin,
            endCountryCode: destinationCode,
            products: group.products.map((product) => ({ vid: product.vid, quantity: product.quantity })),
            ...(typeof (address.postal_code ?? address.postalCode ?? address.zip) === "string" ? { zip: String(address.postal_code ?? address.postalCode ?? address.zip).slice(0, 20) } : {}),
          });
          const freightOptions = Array.isArray(freightPayload.data) ? freightPayload.data.map(asRecord)
            .filter((option) => typeof option.logisticName === "string" && String(option.logisticName).trim()) : [];
          if (!freightOptions.length) {
            throw new Error("CJ has no available shipping method for " + countryName + " from " + origin + ". Check the destination address or choose another CJ product/warehouse.");
          }
          freightOptions.sort((a, b) => {
            const aPrice = Number(a.logisticPrice ?? a.totalPostageFee ?? Number.MAX_SAFE_INTEGER);
            const bPrice = Number(b.logisticPrice ?? b.totalPostageFee ?? Number.MAX_SAFE_INTEGER);
            return aPrice - bPrice;
          });
          const chosenFreight = freightOptions[0];
          const logisticName = String(chosenFreight.logisticName).trim().slice(0, 50);
          const shippingCost = Number(chosenFreight.totalPostageFee ?? chosenFreight.logisticPrice ?? chosenFreight.wrapPostage ?? 0);
          const mercovaOrderNumber = String(order.order_number ?? orderId).replace(/[\r\n\t]/g, "").slice(0, 35);
          const cjOrderNumber = "MERCOVA-" + orderId.replace(/-/g, "") + "-" + origin;
          const createPayload: Json = {
            orderNumber: cjOrderNumber,
            shippingCountryCode: destinationCode,
            shippingCountry: countryName,
            shippingProvince: String(address.state ?? address.province ?? "").trim().slice(0, 50),
            shippingCity: city,
            shippingPhone: phone,
            shippingCustomerName: customerName,
            shippingAddress: addressLine1,
            shippingAddress2: String(address.address_line2 ?? address.address2 ?? "").trim().slice(0, 500),
            ...(typeof (address.postal_code ?? address.postalCode ?? address.zip) === "string" && String(address.postal_code ?? address.postalCode ?? address.zip).trim() ? { shippingZip: String(address.postal_code ?? address.postalCode ?? address.zip).trim().slice(0, 20) } : {}),
            remark: ("Mercova order " + mercovaOrderNumber).slice(0, 500),
            logisticName,
            fromCountryCode: origin,
            shopLogisticsType: 2,
            orderFlow: 1,
            products: group.products,
          };
          const createdPayload = await cjRequest("/shopping/order/createOrderV3", token, createPayload);
          const created = asRecord(createdPayload.data);
          const cjOrderIdValue = created.orderId ?? created.cjOrderId ?? created.orderCode ?? null;
          const cjOrderId = cjOrderIdValue == null ? null : String(cjOrderIdValue);
          const cjOrderNum = String(created.orderNum ?? created.orderNumber ?? created.orderCode ?? cjOrderNumber);
          const cjOrderStatus = String(created.orderStatus ?? "CREATED");
          const submittedAt = new Date().toISOString();
          const { error: saveError } = await admin.from("supplier_order_fulfillments").update({
            status: "submitted",
            cj_order_id: cjOrderId,
            cj_order_number: cjOrderNum,
            cj_order_status: cjOrderStatus,
            logistic_name: logisticName,
            shipping_cost_usd: Number.isFinite(shippingCost) ? shippingCost : null,
            shipping_quote_ngn: Number.isFinite(shippingCost) ? Math.round(shippingCost * freightExchangeRate * 100) / 100 : null,
            exchange_rate_snapshot: Number.isFinite(shippingCost) ? freightExchangeRate : null,
            shipping_eta: String(chosenFreight.logisticAging ?? "").slice(0, 40) || null,
            last_error: null,
            submitted_at: submittedAt,
            last_attempt_at: submittedAt,
          }).eq("order_id", orderId).eq("provider", "cjdropshipping").eq("from_country_code", origin);
          if (saveError) throw new Error("CJ created the order, but Mercova could not save the CJ order reference. Retry safely; the same CJ order number will be reused.");
          results.push({
            fromCountryCode: origin, status: "submitted", cjOrderId, cjOrderNumber: cjOrderNum,
            cjOrderStatus, logisticName, shippingCostUSD: Number.isFinite(shippingCost) ? shippingCost : null,
            shippingEta: String(chosenFreight.logisticAging ?? ""),
          });
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : "CJ fulfillment submission failed.";
          await admin.from("supplier_order_fulfillments").update({
            status: "failed", last_error: message.slice(0, 500), last_attempt_at: new Date().toISOString(),
          }).eq("order_id", orderId).eq("provider", "cjdropshipping").eq("from_country_code", origin);
          results.push({ fromCountryCode: origin, status: "failed", error: message.slice(0, 500) });
        }
      }

      const failed = results.some((result) => result.status === "failed");
      const inProgress = results.some((result) => result.status === "submitting");
      return response({
        success: !failed && !inProgress,
        alreadySubmitted: results.length > 0 && results.every((result) => result.status === "submitted"),
        error: failed ? "One or more CJ fulfillment orders could not be submitted. Review the error and retry from Mercova order management." : (inProgress ? "CJ submission is already in progress. Refresh the order in a moment." : null),
        orders: results,
      });
    }

    if (action === "sync_tracking") {
      const orderId = typeof input.orderId === "string" ? input.orderId.trim() : "";
      if (!orderId) return response({ error: "A Mercova order ID is required." }, 400);
      const result = await syncCJTrackingForOrder(admin, ownerId, orderId);
      return response(result.body, result.status);
    }

    if (action === "sync_tracking_batch") {
      if (!isCronRequest) return response({ error: "Scheduled tracking authorization is required." }, 401);
      return response(await syncCJTrackingBatch(admin));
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
