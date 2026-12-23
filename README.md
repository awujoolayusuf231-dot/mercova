# Mercova

Mercova is a multi-stage commerce platform designed to grow from a curated dropshipping storefront into a supplier wholesale portal and a multi-vendor marketplace.

## Product roadmap

1. **Retail storefront** — Mercova-owned curated products sourced through AliExpress and CJdropshipping.
2. **Supplier portal** — supplier onboarding, wholesale catalogues, bulk enquiries and fulfilment workflows.
3. **Multi-vendor marketplace** — seller onboarding, independent storefronts, vendor catalogue and order management.
4. **International expansion** — country-specific operations, currencies, shipping and payment methods.

## Planned architecture

- `apps/web`: React + TypeScript + Vite + Tailwind CSS customer experience and role-based account areas.
- `apps/api`: NestJS API for business rules, privileged operations, payment webhooks, scheduled work and integrations.
- Supabase: PostgreSQL, Auth, Storage and Realtime.
- Paystack and Stripe: payment providers, enabled according to merchant and country eligibility.

A single identity can hold multiple roles (customer, vendor and supplier). Each role gets its own permissions and dashboard; platform administrators have a separately protected role.

## Security principles

- All application tables in exposed schemas must have Row Level Security enabled.
- Never expose Supabase secret keys or payment secrets in browser code.
- Verify Supabase access tokens in the API and enforce role permissions server-side.
- Payment state is confirmed from verified provider webhooks, not from browser redirects.
- Keep supplier, vendor, customer and admin permissions separate.

## Local development

The monorepo uses npm workspaces. See each app's README and `.env.example` for setup. Use Node.js 22.12 or later.

## Status

Initial project foundation is being established. No production schema or payment credentials are committed to this repository.
