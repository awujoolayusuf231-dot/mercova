# Mercova Phase 14A — CJdropshipping setup

## What this phase does

- Each active Mercova vendor/supplier connects their own CJdropshipping account.
- CJ API keys and access/refresh tokens are encrypted with AES-256-GCM in the Edge Function before they are stored.
- Supplier product search uses CJ API V2.0 `/product/listV2`.
- Saving a product fetches product details and variant data and stores them in the seller's private supplier catalogue.
- Imported supplier products are **not** published to Mercova, do not change checkout, do not reserve inventory, do not create orders, and do not charge a supplier balance.

## Required Supabase secret

Generate a unique 32-byte encryption key and encode it as base64:

```bash
openssl rand -base64 32
```

In Supabase Dashboard → Project Settings → Edge Functions → Secrets, add:

- `CJ_CREDENTIAL_ENCRYPTION_KEY`: the generated base64 value (32 decoded bytes).

Do not put this value in GitHub, Vercel frontend environment variables, browser code, or chat. Back it up in your approved secrets manager. Losing it makes existing encrypted CJ credentials unreadable; vendors would need to reconnect.

The Edge Function also uses the Supabase-provided `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment variables. The service role key must never be exposed to the frontend.

## Deploy after the PR is reviewed and merged

1. Apply migration `20261225_phase_14a_cj_vendor_integration.sql`.
2. Deploy Edge Function `mercova-cj-supplier` from `supabase/functions/mercova-cj-supplier/index.ts` with JWT verification enabled. The function also verifies the bearer token and active seller role/subscription itself.
3. Add `CJ_CREDENTIAL_ENCRYPTION_KEY` as a Supabase Edge Function secret.
4. Test using a dedicated vendor test account and that vendor's own CJ API key.
5. Verify that a second vendor cannot see the first vendor's connection or saved catalogue records.

## CJ API behavior

- Authentication: `POST /authentication/getAccessToken`.
- Refresh: `POST /authentication/refreshAccessToken`.
- Search: `GET /product/listV2`.
- Details: `GET /product/query`.
- Variants: `GET /product/variant/query`.

CJ access and refresh tokens have a documented default lifetime of 180 days. The function refreshes tokens server-side when the access token is close to expiry.
