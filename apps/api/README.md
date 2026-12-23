# Mercova API

NestJS API for privileged marketplace operations, domain rules, payment provider webhooks, background jobs and external integrations.

## Run locally

```bash
npm install
cp apps/api/.env.example apps/api/.env
npm run dev:api
```

Health endpoint: `GET http://localhost:4000/api/v1/health`.

Supabase authentication, role guards and database modules will be added before protected business routes. Provider secrets must remain server-side.
