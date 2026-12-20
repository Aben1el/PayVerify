# PROJECT CONTEXT (paste/attach this when continuing in Google AI Studio)

## Goal
Build a lightweight "Chapa-like" payment confirmation system WITHOUT a payment gateway:
customer pays to the merchant's normal Telebirr/bank account → merchant phone gets an SMS →
Android app forwards SMS to our server → customer enters transaction number on a checkout page →
server matches SMS ↔ txn number and returns **confirmed**. Other apps/websites integrate via API + webhook.

## Status
- [x] Backend (Node 22+, Express, PostgreSQL via `DATABASE_URL` with built-in `node:sqlite` fallback) — DONE, smoke-tested (`npm test`)
- [x] Hosted entry `server.ts` (Express + Vite SPA on port 3000)
- [x] Hosted checkout page `public/pay.html`
- [x] Merchant API, device API, admin API, signed webhooks
- [x] Android app (Kotlin, Jetpack Compose, Room, WorkManager, ForegroundService) — built in `android/` + cloud APK workflow in `.github/workflows/build-android.yml`
- [x] Admin dashboard at `/admin` (protected by `ADMIN_KEY` secret or first-run setup)
- [ ] Verify SMS parsers against REAL receiver-side Telebirr/CBE SMS samples (`src/parsers.js`)

## Architecture / files
- `src/db.js`       schema + connection (only file to change for another database)
- `src/parsers.js`  provider SMS parsers (telebirr, cbe, generic fallback)
- `src/verify.js`   matching rules (single source of truth for "confirmed")
- `src/app.js`      all HTTP routes
- `src/webhook.js`  HMAC-signed webhook sender with retries
- `public/pay.html` hosted checkout page (no build step)
- `test/smoke.js`   end-to-end test

## Decisions
- Per-merchant isolation: each merchant has devices; SMS only matches payments of the same merchant.
- Payment ids are random 96-bit; the public verify endpoint relies on that + attempt limits.
- Timestamps are epoch milliseconds. Currency defaults to ETB.
- SMS format regexes are best guesses — MUST be validated with real messages.

## Instructions for the AI continuing this
Keep Node/Express + the existing file layout. Don't remove the security rules in `verify.js`.
Run `npm test` after every change.

## Real SMS findings
See docs/REAL_SMS_SAMPLES.md. Telebirr debit ("You have transferred") SMS is ignored by design.
Receiver-side ("You have received") real sample still needed to confirm the telebirr parser.
