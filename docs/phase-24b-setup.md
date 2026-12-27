# Mercova Phase 24B setup

## Scheduled CJ shipment tracking

The migration creates a 30-minute Supabase Cron job named `mercova-cj-tracking-sync`. It invokes the CJ supplier Edge Function in batch mode and refreshes up to 10 eligible orders per run. Delivered orders are excluded. Each seller's existing encrypted CJ connection is used; the job does not submit new supplier orders or pay CJ.

The scheduled endpoint uses a dedicated secret header. It does not use or expose a publishable key, service-role key, or seller session token.

### One-time secret configuration

1. Generate a strong random secret (at least 32 random bytes), for example with `openssl rand -hex 32`. Do not commit it or paste it into source code.
2. In Supabase Dashboard → Edge Functions → Secrets, add:
   - Name: `MERCOVA_CJ_TRACKING_CRON_SECRET`
   - Value: the generated secret.
3. In Supabase SQL Editor, store the exact same cron value in Vault, and store your Supabase project secret key as `mercova_supabase_secret_key` (use the project secret/service-role key, never the publishable key):

```sql
select vault.create_secret('<same-generated-cron-secret>', 'mercova_cj_tracking_cron_secret');
select vault.create_secret('<supabase-project-secret-key>', 'mercova_supabase_secret_key');
```

The migration already stores the project URL in Vault as `project_url`. The cron sends the Vault-stored project secret key in the `apikey` header so the Supabase gateway accepts the request, plus the dedicated cron secret header checked by the function itself. If either Vault secret is absent, the cron safely skips the request and writes a warning. If the Edge Function cron secret is missing or different, the request will be rejected with HTTP 401; confirm all values match before relying on automated tracking.

Deploy `mercova-cj-supplier` with JWT gateway verification disabled because the function performs its own authentication:
- Normal seller requests still require a valid Supabase user JWT, verified with `admin.auth.getUser(jwt)`.
- Scheduled requests require the exact `x-mercova-cron-secret` header and can only call `sync_tracking_batch`.
- The secret must remain private and must never be placed in browser code.

Keep the existing `CJ_CREDENTIAL_ENCRYPTION_KEY` configured. Do not rotate it as part of this setup; existing encrypted CJ credentials depend on it.

### Monitoring

Check scheduled job history:

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname = 'mercova-cj-tracking-sync';

select *
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'mercova-cj-tracking-sync')
order by start_time desc
limit 20;
```

Inspect asynchronous HTTP results if a run does not reach the function:

```sql
select id, status_code, error_msg, created
from net._http_response
order by created desc
limit 20;
```

## Seller financial ledger

The ledger writes two immutable entries when an order changes to `payment_status = 'confirmed'`: product sale and buyer shipping collected. The existing flow is seller/admin verification of a buyer-reported payment, so these entries are explicitly labelled as manual confirmation records. They are not proof of a Paystack settlement or a seller payout.

The ledger intentionally does not calculate commissions, refunds, taxes, CJ payments, or payout balances until those actual payment and settlement flows are integrated. Corrections must be represented by future compensating entries, not edits to existing rows.
