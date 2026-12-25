# Mercova Phase 17 implementation architecture

## Service boundaries
- Supabase Postgres is the source of truth for notifications, conversations, messages, product variants and order state.
- Supabase Realtime delivers authenticated in-app notification and chat updates. RLS is the authorization boundary.
- Firebase Cloud Messaging delivers browser/PWA push notifications. FCM tokens are stored per authenticated user/device; Firebase Admin credentials remain server-side.
- Resend sends transactional email from server-side event handlers. Email is an additional delivery channel, never the source of truth.
- Vercel server routes return crawler-readable product share HTML with Open Graph and Twitter metadata before linking users into the SPA. Client-only metadata is not relied upon by social crawlers.

## Database foundation
The Phase 17 migration adds:
- Per-user notification inbox with unread state and deduplication.
- Buyer/seller conversations and private messages; a server-side RPC creates a thread only when the signed-in buyer contacts the owner of a published product.
- Message-created notification events and order-created/order-state notification events.
- Per-device push token storage.
- Publicly readable variants for published products, with seller ownership policies and automatic re-review when variants change on a live listing.

## Delivery and privacy rules
- Do not create notifications from untrusted browser claims about payment or order status. Database state transitions create those events.
- Never put Firebase service-account credentials, Resend API keys, Supabase service-role credentials or private message attachments in browser code.
- Do not email every chat message. Use in-app/realtime delivery for chat; email is reserved for actionable order/payment/account events and optionally a configurable missed-message digest.
- Keep chat messages and attachments private to the conversation participants.
- Product shares use a stable public URL and real product image; WhatsApp, Facebook, Telegram, X and native share are supported. Instagram uses the native share sheet or copy-link because it has no general web URL-share endpoint.
- Messaging cannot change payment, fulfilment, stock reservation or dispute state.

## Catalogue reliability work
- Persist normalized CJ variant rows in `product_variants`, retaining source variant identifiers, SKU, option values, price, stock and per-variant image URL.
- The product detail UI must fetch variants independently of private supplier-source records, render option selectors and include the selected variant in cart/order snapshots.
- CJ product import should mirror remote images into Mercova Storage when possible, while retaining a validated external image fallback; store the full description and all gallery images, not only `bigImage`.
- Manual listings use the same variant editor and gallery upload path on desktop and mobile. Native `accept=image/*` file input opens desktop file picker or mobile photo library/camera options.
- Checkout must validate variant availability and price server-side in the order-creation RPC; client-selected prices are never trusted.

## External configuration required
- Firebase project web config and VAPID public key in Vercel client environment; Firebase service account JSON in Supabase Edge Function secrets.
- Resend API key and verified sender identity in Supabase Edge Function secrets.
- Vercel share endpoint uses the server-only Supabase URL and publishable key (or a narrowly scoped server query) to fetch public product metadata.
- No credentials are committed to Git. If credentials are missing, in-app notifications and messaging still work; push/email integrations show a setup state rather than failing silently.

## Deploy and connect Firebase + Resend

After the PR is merged and the migration is applied:

1. In Vercel, configure the Firebase browser values for the Mercova web app: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_VAPID_KEY`. These are Firebase web-app configuration values, not the Firebase Admin private key.
2. In Supabase Edge Function secrets, set `FIREBASE_SERVICE_ACCOUNT_JSON` to the Firebase service-account JSON, `RESEND_API_KEY`, `RESEND_FROM_EMAIL` to a sender verified in Resend, `MERCOVA_SITE_URL` to the canonical production origin, and a long random `MERCOVA_NOTIFICATION_WEBHOOK_SECRET`.
3. Deploy the updated `mercova-cj-supplier` Edge Function with JWT verification enabled so saved CJ details are returned and CJ gallery images can be safely mirrored into Mercova Storage.\n4. Deploy `mercova-notification-delivery` with JWT verification disabled only because it authenticates each request using the dedicated webhook secret. Never expose that secret to the browser.
5. In Supabase Database Webhooks, create an INSERT webhook for `public.notifications` pointing to the deployed `mercova-notification-delivery` function. Add the header `x-mercova-webhook-secret` with the same secret configured above. The function sends FCM push alerts to registered devices and Resend emails for actionable order/payment/product-review events. It intentionally does not email every chat message.
6. In Firebase Console, enable Cloud Messaging for the project and create a Web Push certificate (VAPID key). Confirm the production origin is allowed and test on HTTPS in a supported browser.
7. Verify the Resend sender domain and send a test transactional email before enabling the production webhook.

The PWA's existing root-scoped `/sw.js` is extended for Firebase Messaging; do not register a second root-scoped service worker.\n\nThe notification centre and chat work independently of push/email credentials. Missing external credentials should not prevent a user from seeing in-app notifications or sending a message.
