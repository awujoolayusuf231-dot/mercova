# Mercova Phase 11 — Seller subscription billing

## Payment model

- Paystack is the primary provider for Nigerian naira (NGN) subscriptions.
- Stripe is a second provider for international billing where the connected Stripe merchant account is eligible to accept and settle the configured currency.
- Prices are configured separately for each provider in **Admin → Plans & storefronts**. A blank provider price disables that checkout option.
- Freemium remains free with five active product listings. Paid subscriptions are activated only by verified provider webhooks.
- The checkout return URL is not proof of payment. Do not manually activate a subscription because a browser returned from checkout.

## Edge Function

The `mercova-billing` Supabase Edge Function is deployed with JWT gateway verification disabled because payment providers cannot send a Supabase user JWT. User checkout and cancellation actions validate the caller's Supabase JWT inside the function. Public webhook actions validate the provider's signature against the raw request body.

### Supabase Edge Function secrets

Set these under **Supabase Dashboard → Project → Edge Functions → Secrets**:

- `PAYSTACK_SECRET_KEY` — Paystack test or live secret key.
- `PAYSTACK_WEBHOOK_SECRET` — Paystack webhook signing secret beginning with `whsec_`.
- `STRIPE_SECRET_KEY` — Stripe test or live secret key.
- `STRIPE_WEBHOOK_SECRET` — signing secret for the Stripe webhook endpoint.
- `MERCOVA_SITE_URL` — `https://mercova-omega.vercel.app`.

Supabase injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions. Never add payment secrets or the Supabase service-role/secret key to a `VITE_` variable or browser code.

For local development, copy this example to `supabase/functions/.env` and use the Supabase CLI's local function serve command with the env file. Keep the real `.env` out of Git.

## Webhook URLs

Configure both providers to send webhooks to the same deployed Edge Function:

- Paystack: `https://ejmzxdkqasqkrhiypviq.supabase.co/functions/v1/mercova-billing?provider=paystack`
- Stripe: `https://ejmzxdkqasqkrhiypviq.supabase.co/functions/v1/mercova-billing?provider=stripe`

### Paystack events

Enable at least:

- `charge.success`
- `subscription.create`
- `invoice.create` (optional, for invoice visibility)
- `invoice.update`
- `invoice.payment_failed`
- `subscription.not_renew`
- `subscription.disable`

The function verifies the modern `Paystack-Signature` header (timestamped HMAC-SHA512). It also supports the legacy `x-paystack-signature` header while the integration is being migrated. Paystack's recurring subscription support uses card and, in Nigeria, direct debit authorizations; it does not make every one-time payment channel available for automatic renewals.

### Stripe events

Enable:

- `checkout.session.completed`
- `checkout.session.expired`
- `checkout.session.async_payment_failed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Stripe webhook signatures are verified using the Stripe SDK against the raw request body.

## Operational setup

1. Add the four provider secrets and the site URL to Supabase Edge Function Secrets.
2. Configure the two webhook endpoints in the provider dashboards using the exact URLs above.
3. Use provider test mode credentials first.
4. In Mercova Admin → Plans & storefronts, set the NGN Paystack price and, separately, the Stripe price/currency for each paid plan.
5. Test a successful checkout, a failed renewal, and cancellation in each provider's test mode.
6. Only after those checks should live provider keys and webhook signing secrets be installed.

## Subscription behaviour

- Stripe cancellation is scheduled for the end of the paid period.
- Paystack cancellation disables the recurring subscription when the provider supplies the cancellation token.
- Failed recurring payments receive a five-day public storefront visibility grace period. New listing uploads are blocked while the subscription is past due. Paystack renewal events include `charge.success`, `invoice.payment_failed`, and `invoice.update`; each recurring successful charge is verified and added to payment history.
- Payment records are idempotently stored by provider reference/event. Provider webhooks, not browser redirects, control subscription access.
- Provider price changes invalidate the stored Paystack plan code so a new Paystack plan is created for the new amount at the next checkout.

## Stripe account eligibility for a Nigerian business

Stripe's global availability page lists Nigeria under its **Extended network**, which links to Paystack. This is not the same as a standard direct Stripe merchant account. Paystack confirms that an Africa-based business can use Paystack for local and international payments, including USD settlement. Its guidance says a business that wants to use a separate direct Stripe account for international payments generally needs a business registered in the US (for example through Stripe Atlas) or another Stripe-supported country, and must meet that country's tax, banking, verification and compliance requirements.

The direct Stripe Checkout integration in Mercova therefore requires a valid Stripe account and secret key issued to an eligible merchant entity. Do not enter a Stripe key obtained for another person or an entity that does not legally own the Mercova subscription revenue. If Mercova remains a Nigeria-only business, use Paystack for both local and international customers until a separately eligible Stripe entity is established.
