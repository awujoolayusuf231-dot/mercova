# Mercova architecture decisions

## Application layout
- **Web app:** one React application with customer, vendor, supplier and admin route groups. Dashboards are separate experiences, not separate identity systems.
- **API:** modular NestJS application. All privileged workflows and third-party secrets stay server-side.
- **Supabase:** Auth, PostgreSQL, Storage and Realtime. Database migrations are the source of truth for schema changes.

## Identity and access
A user has one account and may hold one or more role memberships:
- customer
- vendor
- supplier
- platform_admin

Role grants are controlled by the backend and stored in trusted server-managed claims or database records. Never authorize from user-editable profile metadata. A person may be a customer and vendor, or a supplier and vendor, without duplicate logins.

Every business resource is tenant-scoped (for example, a vendor storefront or supplier organisation). NestJS guards enforce role and resource permissions; PostgreSQL RLS remains the final data boundary.

## Core domains
1. Identity and profiles
2. Retail catalogue and product variants
3. Cart, checkout and orders
4. Supplier organisations, wholesale catalogues, minimum order quantities and bulk enquiries
5. Vendor onboarding, storefronts and listings
6. Inventory, fulfilment and shipping
7. Payments, refunds, commissions, balances and payout ledger
8. Notifications, support and administration
9. Product sourcing connectors (AliExpress and CJdropshipping)

## Payments
Use a provider adapter boundary for Paystack and Stripe. Checkout selects a provider based on transaction currency, customer market and the platform's actual merchant eligibility. Payment state changes only after a verified webhook; webhook handling must be idempotent. Vendor balances, refunds and payouts need an auditable ledger rather than a single mutable balance field.

## Current scope
The first foundation change contains only the web shell and API health endpoint. It does not create production tables, enable checkout or configure payment credentials. Database design will be added through reviewed migrations with RLS and role policies.
