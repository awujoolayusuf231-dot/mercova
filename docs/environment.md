# Environment configuration

Copy each app's `.env.example` to `.env` locally. Never commit real secrets.

## Web
- `VITE_API_BASE_URL`: public base URL for the NestJS API.
- `VITE_SUPABASE_URL`: Supabase project URL.
- `VITE_SUPABASE_PUBLISHABLE_KEY`: browser-safe Supabase publishable key.

## API
- `SUPABASE_URL`: project URL.
- `SUPABASE_PUBLISHABLE_KEY`: publishable key used for user-scoped access.
- `SUPABASE_SECRET_KEY`: server-only key for narrowly scoped privileged operations. Never prefix it with `VITE_`.
- `DATABASE_URL`: optional backend-only Postgres connection for transactional work.
- `PAYSTACK_SECRET_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: reserved for payment integration; leave empty until credentials are provisioned securely.

Use separate environment values for local, preview and production deployments.
