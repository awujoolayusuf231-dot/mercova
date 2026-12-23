import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import Stripe from "npm:stripe@22.0.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SITE_URL = (Deno.env.get("MERCOVA_SITE_URL") ?? "https://mercova-omega.vercel.app").replace(/\/+$/, "");
const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  "Access-Control-Allow-Origin": SITE_URL,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature, paystack-signature, x-paystack-signature, x-mercova-action",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}
function fail(message: string, status = 400) { return json({ error: message }, status); }
function addMonth(date = new Date()) {
  const result = new Date(date);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + 1);
  const last = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, last));
  return result;
}
function toIso(unixSeconds: unknown): string | null {
  return typeof unixSeconds === "number" && Number.isFinite(unixSeconds) ? new Date(unixSeconds * 1000).toISOString() : null;
}
function safeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function hexBytes(hex: string) {
  if (!/^[0-9a-f]{128}$/i.test(hex)) return new Uint8Array();
  return new Uint8Array(hex.match(/.{2}/g)!.map((v) => parseInt(v, 16)));
}
async function hmacSha512(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
async function sha256(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest).map((v) => v.toString(16).padStart(2, "0")).join("");
}
async function authenticate(req: Request) {
  const header = req.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) throw new Error("Please sign in to continue.");
  const token = header.slice(7);
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw new Error("Your session has expired. Please sign in again.");
  const { data: roles, error: roleError } = await supabase.from("user_roles").select("role").eq("user_id", data.user.id).eq("status", "active").in("role", ["vendor", "supplier"]);
  if (roleError || !roles?.length) throw new Error("An approved vendor or supplier account is required to manage a seller subscription.");
  return data.user;
}
async function getStripe() {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("Stripe is not configured yet. Mercova's owner must add STRIPE_SECRET_KEY in Supabase Edge Function secrets.");
  return new Stripe(key);
}
async function getPaystackKey() {
  const key = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!key) throw new Error("Paystack is not configured yet. Mercova's owner must add PAYSTACK_SECRET_KEY in Supabase Edge Function secrets.");
  return key;
}
async function paystackRequest(path: string, body?: Record<string, unknown>, method = "GET") {
  const key = await getPaystackKey();
  const response = await fetch("https://api.paystack.co" + path, {
    method,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  if (!response.ok || !payload.status) throw new Error(payload.message || "Paystack could not complete the request.");
  return payload.data;
}

async function startCheckout(req: Request) {
  const user = await authenticate(req);
  const body = await req.json().catch(() => ({}));
  const planId = String(body.planId ?? "");
  const provider = String(body.provider ?? "");
  if (!planId || !["paystack", "stripe"].includes(provider)) return fail("Choose a valid seller plan and payment provider.");
  const [{ data: plan, error: planError }, { data: price, error: priceError }] = await Promise.all([
    supabase.from("subscription_plans").select("id,slug,name,max_products,is_active").eq("id", planId).eq("is_active", true).maybeSingle(),
    supabase.from("subscription_provider_prices").select("id,plan_id,provider,currency,amount_minor,interval,provider_plan_id,is_active").eq("plan_id", planId).eq("provider", provider).eq("is_active", true).eq("interval", "monthly").maybeSingle(),
  ]);
  if (planError || !plan) return fail("This seller plan is not currently available.", 404);
  if (priceError || !price) return fail("This payment method is not configured for this plan yet.", 409);
  if (plan.slug === "freemium" || Number(price.amount_minor) <= 0) return fail("Freemium does not require checkout.", 400);

  const { data: current } = await supabase.from("seller_subscriptions")
    .select("status,current_period_end,plan:subscription_plans(slug)")
    .eq("owner_id", user.id).maybeSingle();
  const currentPlan = (current?.plan as { slug?: string } | null)?.slug;
  const currentActive = current?.status === "active" && (!current.current_period_end || new Date(current.current_period_end).getTime() > Date.now());
  if (currentActive && currentPlan && currentPlan !== "freemium") {
    return fail("You already have an active paid subscription. Cancel it or wait for its period to end before switching payment provider or plan.", 409);
  }

  const { count, error: countError } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("owner_id", user.id).neq("status", "archived");
  if (countError) return fail("Could not verify your current product listing usage.", 500);
  if (plan.max_products !== null && (count ?? 0) > plan.max_products) {
    return fail("Your current catalogue has " + (count ?? 0) + " listings. Archive listings until you are within this plan's " + plan.max_products + "-listing allowance before upgrading.", 409);
  }

  const { data: pendingPayment } = await supabase.from("billing_payments").select("checkout_url,reference")
    .eq("owner_id", user.id).eq("plan_id", plan.id).eq("provider", provider).eq("status", "pending")
    .gt("created_at", new Date(Date.now() - 10 * 60 * 1000).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (pendingPayment?.checkout_url) return json({ url: pendingPayment.checkout_url, provider, reference: pendingPayment.reference });

  const reference = "MERCOVA-" + crypto.randomUUID().replaceAll("-", "").toUpperCase();
  const { data: payment, error: paymentError } = await supabase.from("billing_payments").insert({
    owner_id: user.id, plan_id: plan.id, provider_price_id: price.id, provider,
    currency: price.currency, amount_minor: price.amount_minor, status: "pending", reference,
    metadata: { plan_slug: plan.slug, plan_name: plan.name, customer_email: user.email ?? null },
  }).select("id").single();
  if (paymentError || !payment) return fail("Could not create your secure payment record.", 500);

  try {
    if (provider === "paystack") {
      let planCode = price.provider_plan_id as string | null;
      if (!planCode) {
        const createdPlan = await paystackRequest("/plan", {
          name: "Mercova " + plan.name + " - Monthly",
          amount: Number(price.amount_minor),
          currency: String(price.currency).trim(),
          interval: "monthly",
          description: "Mercova seller " + plan.name + " subscription",
          send_invoices: true,
          send_sms: false,
        }, "POST");
        planCode = createdPlan.plan_code;
        const { error: savePlanError } = await supabase.from("subscription_provider_prices").update({ provider_plan_id: planCode }).eq("id", price.id);
        if (savePlanError) throw new Error("Paystack plan was created but Mercova could not save its plan reference. Please retry or contact support.");
      }
      const initialized = await paystackRequest("/transaction/initialize", {
        email: user.email,
        amount: Number(price.amount_minor),
        currency: String(price.currency).trim(),
        plan: planCode,
        reference,
        callback_url: SITE_URL + "/seller?billing=return&provider=paystack",
        metadata: JSON.stringify({ owner_id: user.id, plan_id: plan.id, payment_id: payment.id, reference }),
      }, "POST");
      await supabase.from("billing_payments").update({
        provider_checkout_id: initialized.access_code ?? null,
        checkout_url: initialized.authorization_url,
      }).eq("id", payment.id);
      return json({ url: initialized.authorization_url, provider, reference });
    }

    const stripe = await getStripe();
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: user.email ?? undefined,
      client_reference_id: payment.id,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: String(price.currency).trim().toLowerCase(),
          unit_amount: Number(price.amount_minor),
          recurring: { interval: price.interval === "yearly" ? "year" : "month" },
          product_data: { name: "Mercova " + plan.name + " seller subscription", description: "Mercova seller storefront and product listing plan" },
        },
      }],
      success_url: SITE_URL + "/seller?billing=success&session_id={CHECKOUT_SESSION_ID}",
      cancel_url: SITE_URL + "/seller?billing=cancelled",
      metadata: { owner_id: user.id, plan_id: plan.id, payment_id: payment.id, reference },
      subscription_data: { metadata: { owner_id: user.id, plan_id: plan.id, payment_id: payment.id, reference } },
    }, { idempotencyKey: reference });
    await supabase.from("billing_payments").update({ provider_checkout_id: session.id, checkout_url: session.url }).eq("id", payment.id);
    if (!session.url) throw new Error("Stripe did not return a checkout URL.");
    return json({ url: session.url, provider, reference });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Payment checkout could not be started.";
    await supabase.from("billing_payments").update({ status: "failed", failure_reason: message.slice(0, 500) }).eq("id", payment.id);
    return fail(message, 502);
  }
}

async function activatePayment(payment: any, details: {
  transactionId?: string | null; subscriptionId?: string | null; customerId?: string | null;
  providerToken?: string | null; periodStart?: string | null; periodEnd?: string | null;
}) {
  const now = new Date();
  const periodStart = details.periodStart ?? now.toISOString();
  const periodEnd = details.periodEnd ?? addMonth(now).toISOString();
  await supabase.from("billing_payments").update({
    status: "succeeded", paid_at: now.toISOString(), provider_transaction_id: details.transactionId ?? null,
    provider_subscription_id: details.subscriptionId ?? null, period_start: periodStart, period_end: periodEnd,
    failure_reason: null,
  }).eq("id", payment.id);
  if (details.subscriptionId) {
    await supabase.from("billing_provider_subscriptions").upsert({
      owner_id: payment.owner_id, plan_id: payment.plan_id, provider: payment.provider,
      external_subscription_id: details.subscriptionId, external_customer_id: details.customerId ?? null,
      provider_token: details.providerToken ?? null, status: "active",
      cancel_at_period_end: false, current_period_start: periodStart, current_period_end: periodEnd, grace_period_end: null,
    }, { onConflict: "owner_id,provider" });
  }
  await supabase.from("seller_subscriptions").upsert({
    owner_id: payment.owner_id, plan_id: payment.plan_id, status: "active",
    current_period_start: periodStart, current_period_end: periodEnd,
    payment_provider: payment.provider, payment_reference: payment.reference, cancel_at_period_end: false, admin_note: null,
  }, { onConflict: "owner_id" });
}

async function verifyPaystackSignature(raw: string, req: Request) {
  const modern = req.headers.get("Paystack-Signature");
  if (modern) {
    const secrets = (Deno.env.get("PAYSTACK_WEBHOOK_SECRET") ?? "").split("|").map((value) => value.trim()).filter(Boolean);
    if (!secrets.length) throw new Error("PAYSTACK_WEBHOOK_SECRET is not configured.");
    const fields = modern.split(",");
    const timestamp = fields.find((x) => x.trim().startsWith("t="))?.trim().slice(2);
    const signatures = fields.filter((x) => x.trim().startsWith("v1=")).map((x) => x.trim().slice(3).split(":").at(-1) ?? "");
    const seconds = Number(timestamp);
    if (!timestamp || !Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
    const received = signatures.map(hexBytes).filter((value) => value.length === 64);
    for (const secret of secrets) {
      const expected = await hmacSha512(secret, timestamp + "." + raw);
      if (received.some((signature) => safeEqual(expected, signature))) return true;
    }
    return false;
  }
  const legacy = req.headers.get("x-paystack-signature");
  const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!legacy || !secret) return false;
  return safeEqual(await hmacSha512(secret, raw), hexBytes(legacy));
}

async function updatePaystackSubscription(event: any) {
  const data = event.data ?? {};
  const subscription = data.subscription ?? data;
  const code = subscription.subscription_code ?? data.subscription_code;
  if (!code) return;
  const { data: existing } = await supabase.from("billing_provider_subscriptions").select("*")
    .eq("provider", "paystack").eq("external_subscription_id", code).maybeSingle();
  if (!existing) return;
  const failed = event.event === "invoice.payment_failed";
  const disabled = event.event === "subscription.disable";
  const periodEnd = data.next_payment_date ?? subscription.next_payment_date ?? null;
  const graceEnd = failed ? new Date(Date.now() + 5 * 86400000).toISOString() : null;
  const status = disabled ? "cancelled" : failed ? "past_due" : "active";
  await supabase.from("billing_provider_subscriptions").update({
    status, current_period_end: periodEnd ? new Date(periodEnd).toISOString() : existing.current_period_end,
    grace_period_end: graceEnd, cancel_at_period_end: event.event === "subscription.not_renew" || existing.cancel_at_period_end,
    provider_token: subscription.email_token ?? existing.provider_token,
  }).eq("id", existing.id);
  await supabase.from("seller_subscriptions").update({
    status: disabled ? "cancelled" : failed ? "past_due" : "active",
    current_period_end: periodEnd ? new Date(periodEnd).toISOString() : existing.current_period_end,
    cancel_at_period_end: event.event === "subscription.not_renew" || existing.cancel_at_period_end,
  }).eq("owner_id", existing.owner_id);

  if (event.event === "invoice.payment_success" || event.event === "invoice.payment_failed") {
    const currency = String(data.currency ?? data.plan?.currency ?? "").toUpperCase();
    const { data: price } = await supabase.from("subscription_provider_prices").select("id")
      .eq("provider", "paystack").eq("plan_id", existing.plan_id).eq("currency", currency).maybeSingle();
    const amount = Number(data.amount ?? data.invoice?.amount ?? 0);
    if (price && amount > 0) {
      const invoiceReference = String(data.invoice_code ?? data.id ?? await sha256(JSON.stringify(event)));
      await supabase.from("billing_payments").upsert({
        owner_id: existing.owner_id, plan_id: existing.plan_id, provider_price_id: price.id,
        provider: "paystack", currency, amount_minor: amount,
        status: failed ? "failed" : "succeeded",
        reference: "PAYSTACK-" + invoiceReference,
        provider_transaction_id: String(data.transaction?.id ?? data.transaction_id ?? ""),
        provider_subscription_id: String(code),
        paid_at: failed ? null : (data.paid_at ? new Date(data.paid_at).toISOString() : new Date().toISOString()),
        period_start: data.period_start ? new Date(data.period_start).toISOString() : existing.current_period_start,
        period_end: periodEnd ? new Date(periodEnd).toISOString() : existing.current_period_end,
      }, { onConflict: "provider,reference", ignoreDuplicates: true });
    }
  }
}

async function handlePaystackEvent(event: any) {
  const data = event.data ?? {};
  if (event.event === "subscription.create") {
    const code = data.subscription_code ?? data.subscription?.subscription_code;
    const email = data.customer?.email;
    const planCode = data.plan?.plan_code;
    if (code && email && planCode) {
      const { data: providerPrice } = await supabase.from("subscription_provider_prices").select("plan_id")
        .eq("provider", "paystack").eq("provider_plan_id", planCode).maybeSingle();
      if (providerPrice) {
        const { data: recentPayment } = await supabase.from("billing_payments").select("*")
          .eq("provider", "paystack").eq("plan_id", providerPrice.plan_id)
          .contains("metadata", { customer_email: email }).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (recentPayment) {
          const periodEnd = data.next_payment_date ?? data.subscription?.next_payment_date ?? null;
          const periodStart = new Date().toISOString();
          await supabase.from("billing_provider_subscriptions").upsert({
            owner_id: recentPayment.owner_id, plan_id: recentPayment.plan_id, provider: "paystack",
            external_subscription_id: code, external_customer_id: data.customer?.customer_code ?? null,
            provider_token: data.email_token ?? data.subscription?.email_token ?? null, status: "active",
            current_period_start: periodStart, current_period_end: periodEnd ? new Date(periodEnd).toISOString() : addMonth().toISOString(),
          }, { onConflict: "owner_id,provider" });
          await supabase.from("seller_subscriptions").update({
            payment_provider: "paystack", current_period_start: periodStart,
            current_period_end: periodEnd ? new Date(periodEnd).toISOString() : addMonth().toISOString(),
            cancel_at_period_end: false,
          }).eq("owner_id", recentPayment.owner_id);
        }
      }
    }
    await updatePaystackSubscription(event);
    return;
  }
  if (event.event === "charge.failed") {
    const reference = String(data.reference ?? "");
    if (reference) await supabase.from("billing_payments").update({
      status: "failed", failure_reason: String(data.gateway_response ?? data.message ?? "Paystack charge failed").slice(0, 500),
    }).eq("provider", "paystack").eq("reference", reference).eq("status", "pending");
    return;
  }
  if (event.event === "charge.success") {
    const reference = String(data.reference ?? "");
    if (!reference) return;
    const verified = await paystackRequest("/transaction/verify/" + encodeURIComponent(reference));
    if (verified.status !== "success" || String(verified.currency).toUpperCase() !== String(data.currency ?? verified.currency).toUpperCase()) {
      throw new Error("Paystack transaction verification failed.");
    }
    const { data: payment } = await supabase.from("billing_payments").select("*")
      .eq("provider", "paystack").eq("reference", reference).maybeSingle();
    if (payment) {
      if (payment.status !== "succeeded") {
        if (Number(verified.amount) !== Number(payment.amount_minor) ||
            String(verified.currency).toUpperCase() !== String(payment.currency).trim().toUpperCase()) {
          throw new Error("Paystack transaction amount or currency did not match the pending checkout.");
        }
        const sub = data.subscription ?? verified.subscription ?? {};
        const customer = data.customer ?? verified.customer ?? {};
        const nextDate = sub.next_payment_date ?? null;
        await activatePayment(payment, {
          transactionId: String(verified.id ?? data.id ?? ""),
          subscriptionId: sub.subscription_code ?? data.subscription_code ?? null,
          customerId: customer.customer_code ?? null,
          providerToken: sub.email_token ?? null,
          periodStart: new Date().toISOString(),
          periodEnd: nextDate ? new Date(nextDate).toISOString() : addMonth().toISOString(),
        });
      }
      return;
    }

    // Subsequent Paystack billing cycles use a new transaction reference.
    const subscriptionCode = data.subscription?.subscription_code ?? data.subscription_code ?? null;
    const customerCode = data.customer?.customer_code ?? null;
    let providerSub: any = null;
    if (subscriptionCode) {
      const { data: found } = await supabase.from("billing_provider_subscriptions").select("*")
        .eq("provider", "paystack").eq("external_subscription_id", subscriptionCode).maybeSingle();
      providerSub = found;
    }
    if (!providerSub && customerCode) {
      const { data: found } = await supabase.from("billing_provider_subscriptions").select("*")
        .eq("provider", "paystack").eq("external_customer_id", customerCode).maybeSingle();
      providerSub = found;
    }
    if (!providerSub) return;
    const currency = String(verified.currency).toUpperCase();
    const { data: price } = await supabase.from("subscription_provider_prices").select("id,amount_minor")
      .eq("provider", "paystack").eq("plan_id", providerSub.plan_id).eq("currency", currency).maybeSingle();
    if (!price || Number(price.amount_minor) !== Number(verified.amount)) {
      throw new Error("Recurring Paystack charge did not match the seller's active plan price.");
    }
    const periodStart = new Date().toISOString();
    const nextDate = data.subscription?.next_payment_date ?? null;
    const periodEnd = nextDate ? new Date(nextDate).toISOString() : addMonth().toISOString();
    await supabase.from("billing_provider_subscriptions").update({
      status: "active", current_period_start: periodStart, current_period_end: periodEnd,
      grace_period_end: null, cancel_at_period_end: false,
    }).eq("id", providerSub.id);
    await supabase.from("seller_subscriptions").update({
      status: "active", current_period_start: periodStart, current_period_end: periodEnd,
      cancel_at_period_end: false,
    }).eq("owner_id", providerSub.owner_id);
    await supabase.from("billing_payments").upsert({
      owner_id: providerSub.owner_id, plan_id: providerSub.plan_id, provider_price_id: price.id,
      provider: "paystack", currency, amount_minor: Number(verified.amount), status: "succeeded",
      reference, provider_transaction_id: String(verified.id ?? data.id ?? ""),
      provider_subscription_id: providerSub.external_subscription_id, paid_at: new Date().toISOString(),
      period_start: periodStart, period_end: periodEnd,
    }, { onConflict: "provider,reference", ignoreDuplicates: true });
    return;
  }
  if (event.event === "invoice.update") {
    const invoice = data;
    const subscriptionCode = invoice.subscription?.subscription_code ?? invoice.subscription_code;
    if (subscriptionCode) {
      const { data: providerSub } = await supabase.from("billing_provider_subscriptions").select("*")
        .eq("provider", "paystack").eq("external_subscription_id", subscriptionCode).maybeSingle();
      if (providerSub) {
        const paid = invoice.paid === true || invoice.paid === 1 || invoice.status === "success";
        const failed = invoice.status === "attention" || invoice.status === "failed" || invoice.paid === false || invoice.paid === 0;
        if (paid || failed) {
          const periodStart = invoice.period_start ? new Date(invoice.period_start).toISOString() : providerSub.current_period_start;
          const periodEnd = invoice.period_end ? new Date(invoice.period_end).toISOString() : providerSub.current_period_end;
          const graceEnd = failed ? new Date(Date.now() + 5 * 86400000).toISOString() : null;
          await supabase.from("billing_provider_subscriptions").update({
            status: failed ? "past_due" : "active", current_period_start: periodStart,
            current_period_end: periodEnd, grace_period_end: graceEnd,
          }).eq("id", providerSub.id);
          await supabase.from("seller_subscriptions").update({
            status: failed ? "past_due" : "active", current_period_start: periodStart,
            current_period_end: periodEnd,
          }).eq("owner_id", providerSub.owner_id);
        }
      }
    }
    return;
  }
  if (["subscription.create", "invoice.payment_failed", "subscription.disable", "subscription.not_renew"].includes(event.event)) {
    await updatePaystackSubscription(event);
  }
}

async function stripeWebhook(raw: string, req: Request) {
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) throw new Error("Stripe webhook signing secret or signature is missing.");
  const stripe = await getStripe();
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  return await stripe.webhooks.constructEventAsync(raw, signature, secret, undefined, cryptoProvider);
}

async function syncStripeSubscription(stripe: Stripe, subscriptionId: string, paymentId?: string | null) {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const metadata = subscription.metadata ?? {};
  let payment: any = null;
  if (paymentId || metadata.payment_id) {
    const { data } = await supabase.from("billing_payments").select("*").eq("id", paymentId ?? metadata.payment_id).maybeSingle();
    payment = data;
  }
  const subscriptionItem = subscription.items?.data?.[0] ?? {};
  const periodStart = toIso(subscriptionItem.current_period_start ?? subscription.current_period_start);
  const periodEnd = toIso(subscriptionItem.current_period_end ?? subscription.current_period_end);
  const customerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id ?? null;
  const ownerId = payment?.owner_id ?? metadata.owner_id;
  const planId = payment?.plan_id ?? metadata.plan_id;
  if (!ownerId || !planId) {
    const { data: existing } = await supabase.from("billing_provider_subscriptions").select("*")
      .eq("provider", "stripe").eq("external_subscription_id", subscriptionId).maybeSingle();
    if (!existing) return;
    await supabase.from("billing_provider_subscriptions").update({
      status: subscription.status, external_customer_id: customerId,
      cancel_at_period_end: subscription.cancel_at_period_end, current_period_start: periodStart,
      current_period_end: periodEnd, grace_period_end: subscription.status === "past_due" ? new Date(Date.now() + 5 * 86400000).toISOString() : null,
    }).eq("id", existing.id);
    await supabase.from("seller_subscriptions").update({
      status: subscription.status === "active" || subscription.status === "trialing" ? "active" : subscription.status === "past_due" ? "past_due" : "cancelled",
      current_period_start: periodStart, current_period_end: periodEnd,
      cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    }).eq("owner_id", existing.owner_id);
    return;
  }
  const status = subscription.status === "active" || subscription.status === "trialing" ? "active" : subscription.status === "past_due" ? "past_due" : "cancelled";
  await supabase.from("billing_provider_subscriptions").upsert({
    owner_id: ownerId, plan_id: planId, provider: "stripe", external_subscription_id: subscription.id,
    external_customer_id: customerId, status, cancel_at_period_end: subscription.cancel_at_period_end,
    current_period_start: periodStart, current_period_end: periodEnd,
    grace_period_end: status === "past_due" ? new Date(Date.now() + 5 * 86400000).toISOString() : null,
  }, { onConflict: "owner_id,provider" });
  await supabase.from("seller_subscriptions").upsert({
    owner_id: ownerId, plan_id: planId, status, current_period_start: periodStart, current_period_end: periodEnd,
    payment_provider: "stripe", payment_reference: metadata.reference ?? payment?.reference ?? null,
    cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
  }, { onConflict: "owner_id" });
  if (payment && (status === "active" || status === "trialing")) {
    await supabase.from("billing_payments").update({
      status: "succeeded", paid_at: new Date().toISOString(), provider_subscription_id: subscription.id,
      period_start: periodStart, period_end: periodEnd, failure_reason: null,
    }).eq("id", payment.id);
  }
}

async function handleStripeEvent(event: any) {
  const stripe = await getStripe();
  const object = event.data?.object ?? {};
  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    const paymentId = object.metadata?.payment_id ?? object.client_reference_id;
    if (paymentId) await supabase.from("billing_payments").update({
      status: event.type === "checkout.session.expired" ? "cancelled" : "failed",
      failure_reason: event.type === "checkout.session.expired" ? "Stripe checkout session expired." : "Stripe asynchronous payment failed.",
    }).eq("id", paymentId).eq("status", "pending");
    return;
  }
  if (event.type === "checkout.session.completed" && object.mode === "subscription") {
    if (object.payment_status === "paid" || object.payment_status === "no_payment_required") {
      await syncStripeSubscription(stripe, String(object.subscription), object.metadata?.payment_id ?? object.client_reference_id);
    }
    return;
  }
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    const subscriptionId = object.subscription ?? object.parent?.subscription_details?.subscription;
    if (subscriptionId) {
      await syncStripeSubscription(stripe, String(subscriptionId), object.metadata?.payment_id ?? null);
      if (event.type === "invoice.paid" && object.billing_reason === "subscription_cycle") {
        const { data: providerSub } = await supabase.from("billing_provider_subscriptions").select("owner_id,plan_id")
          .eq("provider", "stripe").eq("external_subscription_id", String(subscriptionId)).maybeSingle();
        if (providerSub && Number(object.amount_paid ?? 0) > 0) {
          const currency = String(object.currency ?? "").toUpperCase();
          const { data: price } = await supabase.from("subscription_provider_prices").select("id")
            .eq("provider", "stripe").eq("plan_id", providerSub.plan_id).eq("currency", currency).maybeSingle();
          if (price) {
            const linePeriod = object.lines?.data?.[0]?.period ?? {};
            await supabase.from("billing_payments").upsert({
              owner_id: providerSub.owner_id, plan_id: providerSub.plan_id, provider_price_id: price.id,
              provider: "stripe", currency, amount_minor: Number(object.amount_paid), status: "succeeded",
              reference: "STRIPE-" + String(object.id), provider_transaction_id: String(object.payment_intent ?? ""),
              provider_subscription_id: String(subscriptionId),
              paid_at: toIso(object.status_transitions?.paid_at) ?? new Date().toISOString(),
              period_start: toIso(linePeriod.start), period_end: toIso(linePeriod.end),
            }, { onConflict: "provider,reference", ignoreDuplicates: true });
          }
        }
      }
      if (event.type === "invoice.payment_failed") {
        const { data: existing } = await supabase.from("billing_provider_subscriptions").select("owner_id,plan_id")
          .eq("provider", "stripe").eq("external_subscription_id", String(subscriptionId)).maybeSingle();
        if (existing) {
          const graceEnd = new Date(Date.now() + 5 * 86400000).toISOString();
          await supabase.from("billing_provider_subscriptions").update({ status: "past_due", grace_period_end: graceEnd }).eq("owner_id", existing.owner_id).eq("provider", "stripe");
          await supabase.from("seller_subscriptions").update({ status: "past_due" }).eq("owner_id", existing.owner_id);
          const currency = String(object.currency ?? "").toUpperCase();
          const { data: price } = await supabase.from("subscription_provider_prices").select("id")
            .eq("provider", "stripe").eq("plan_id", existing.plan_id).eq("currency", currency).maybeSingle();
          if (price && Number(object.amount_due ?? 0) > 0) {
            const linePeriod = object.lines?.data?.[0]?.period ?? {};
            await supabase.from("billing_payments").upsert({
              owner_id: existing.owner_id, plan_id: existing.plan_id, provider_price_id: price.id,
              provider: "stripe", currency, amount_minor: Number(object.amount_due), status: "failed",
              reference: "STRIPE-" + String(object.id), provider_transaction_id: String(object.payment_intent ?? ""),
              provider_subscription_id: String(subscriptionId), failure_reason: "Stripe invoice payment failed.",
              period_start: toIso(linePeriod.start), period_end: toIso(linePeriod.end),
            }, { onConflict: "provider,reference", ignoreDuplicates: true });
          }
        }
      }
    }
    return;
  }
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const sub = object;
    const { data: existing } = await supabase.from("billing_provider_subscriptions").select("owner_id")
      .eq("provider", "stripe").eq("external_subscription_id", String(sub.id)).maybeSingle();
    if (!existing) return;
    const status = event.type === "customer.subscription.deleted" ? "cancelled" :
      (sub.status === "active" || sub.status === "trialing") ? "active" :
      sub.status === "past_due" ? "past_due" : "cancelled";
    const subscriptionItem = sub.items?.data?.[0] ?? {};
    const periodStart = toIso(subscriptionItem.current_period_start ?? sub.current_period_start);
    const periodEnd = toIso(subscriptionItem.current_period_end ?? sub.current_period_end);
    const graceEnd = status === "past_due" ? new Date(Date.now() + 5 * 86400000).toISOString() : null;
    await supabase.from("billing_provider_subscriptions").update({
      status, cancel_at_period_end: Boolean(sub.cancel_at_period_end), current_period_start: periodStart,
      current_period_end: periodEnd, grace_period_end: graceEnd,
    }).eq("owner_id", existing.owner_id).eq("provider", "stripe");
    await supabase.from("seller_subscriptions").update({ status, current_period_start: periodStart, current_period_end: periodEnd, cancel_at_period_end: Boolean(sub.cancel_at_period_end) }).eq("owner_id", existing.owner_id);
  }
}

async function handleWebhook(provider: "paystack" | "stripe", req: Request) {
  const raw = await req.text();
  let event: any;
  if (provider === "paystack") {
    if (!(await verifyPaystackSignature(raw, req))) return fail("Invalid Paystack webhook signature.", 401);
    event = JSON.parse(raw);
  } else {
    event = await stripeWebhook(raw, req);
  }
  const eventId = provider === "stripe" ? String(event.id) : await sha256(raw);
  const eventType = String(event.event ?? event.type ?? "unknown");
  const { data: existing } = await supabase.from("billing_webhook_events").select("id,processed_at")
    .eq("provider", provider).eq("event_id", eventId).maybeSingle();
  if (existing?.processed_at) return json({ received: true, duplicate: true });
  if (!existing) {
    const { error } = await supabase.from("billing_webhook_events").insert({
      provider, event_id: eventId, event_type: eventType, payload: event,
    });
    if (error && !String(error.message).includes("duplicate")) throw error;
  }
  try {
    if (provider === "paystack") await handlePaystackEvent(event);
    else await handleStripeEvent(event);
    await supabase.from("billing_webhook_events").update({ processed_at: new Date().toISOString(), last_error: null })
      .eq("provider", provider).eq("event_id", eventId);
    return json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook processing failed.";
    await supabase.from("billing_webhook_events").update({ last_error: message.slice(0, 1000) })
      .eq("provider", provider).eq("event_id", eventId);
    console.error("Mercova billing webhook processing failed:", message);
    return fail("Webhook processing failed; the provider may retry delivery.", 500);
  }
}

async function cancelSubscription(req: Request) {
  const user = await authenticate(req);
  const { data: providerSub, error } = await supabase.from("billing_provider_subscriptions").select("*")
    .eq("owner_id", user.id).in("status", ["active", "past_due"]).maybeSingle();
  if (error || !providerSub) return fail("No paid payment-provider subscription was found.", 404);
  if (providerSub.status === "cancelled") return json({ cancelled: true });
  if (providerSub.provider === "stripe") {
    const stripe = await getStripe();
    const updated = await stripe.subscriptions.update(providerSub.external_subscription_id, { cancel_at_period_end: true });
    const updatedItem = updated.items?.data?.[0] ?? {};
    const periodEnd = toIso(updatedItem.current_period_end ?? updated.current_period_end);
    await supabase.from("billing_provider_subscriptions").update({
      cancel_at_period_end: true, current_period_end: periodEnd,
    }).eq("id", providerSub.id);
    await supabase.from("seller_subscriptions").update({ cancel_at_period_end: true, current_period_end: periodEnd }).eq("owner_id", user.id);
    return json({ cancelled: true, atPeriodEnd: true, periodEnd });
  }
  if (!providerSub.provider_token) return fail("Paystack has not supplied the subscription cancellation token yet. Please contact Mercova support to cancel this subscription.", 409);
  await paystackRequest("/subscription/disable", {
    code: providerSub.external_subscription_id,
    token: providerSub.provider_token,
  }, "POST");
  await supabase.from("billing_provider_subscriptions").update({ status: "cancelled", cancel_at_period_end: false }).eq("id", providerSub.id);
  await supabase.from("seller_subscriptions").update({ status: "cancelled", cancel_at_period_end: false }).eq("owner_id", user.id);
  return json({ cancelled: true, atPeriodEnd: false });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("Method not allowed.", 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return fail("Mercova billing backend is not configured.", 500);
  const url = new URL(req.url);
  const path = url.pathname.split("/").filter(Boolean).slice(-1)[0] ?? "";
  const action = req.headers.get("x-mercova-action") ?? url.searchParams.get("action") ?? path;
  const webhookProvider = url.searchParams.get("provider");
  try {
    if (action === "checkout") return await startCheckout(req);
    if (action === "cancel") return await cancelSubscription(req);
    if (webhookProvider === "paystack" || webhookProvider === "stripe") return await handleWebhook(webhookProvider, req);
    return fail("Unknown billing operation.", 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Billing request failed.";
    const status = message.includes("sign in") || message.includes("session") ? 401 : 400;
    return fail(message, status);
  }
});
