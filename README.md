# Mercova

Mercova is being built as a scalable commerce platform: first a curated retail dropshipping store, then a supplier wholesale portal and a multi-vendor marketplace.

## Roadmap
1. **Retail storefront** — Mercova-owned curated products sourced through AliExpress and CJdropshipping.
2. **Supplier portal** — supplier onboarding, wholesale catalogues, minimum order quantities, bulk enquiries and fulfilment workflows.
3. **Multi-vendor marketplace** — seller onboarding, independent storefronts, vendor catalogues and order management.
4. **International expansion** — country-specific operations, currencies, logistics and payment methods.

## Monorepo
- `apps/web`: React, TypeScript, Vite and Tailwind CSS.
- `apps/api`: NestJS API for business rules, permissions, payment webhooks, scheduled jobs and integrations.
- Supabase: PostgreSQL, Auth, Storage and Realtime.

A single identity may hold multiple roles (customer, vendor and supplier). Each role has its own dashboard and permissions. Platform administration is separately protected.

## Local development
Requirements: Node.js 22.12+ and npm.

```bash
npm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run dev:api
npm run dev:web
```

The API is available at `http://localhost:4000/api/v1`; the web app runs at `http://localhost:5173`.

## Security rules
- Enable RLS on every application table in exposed schemas.
- Never expose Supabase secret keys or payment secrets to the browser.
- Verify Supabase access tokens in NestJS and enforce permissions server-side.
- Confirm payment status through signed provider webhooks, not browser redirects.
- Keep payment operations idempotent and maintain an auditable transaction ledger.

No production database tables or payment credentials are added in this foundation change.
