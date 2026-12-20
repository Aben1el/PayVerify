# Android app spec (next phase)
Purpose: run on the merchant's phone, forward incoming payment SMS to the server.

**Setup screen**: server URL + device key (from `POST /admin/devices`), "Test connection" (calls `/api/device/heartbeat`).
**Permissions**: RECEIVE_SMS, (optional) READ_SMS for backfill, POST_NOTIFICATIONS, battery-optimization exemption.
**Core**: `BroadcastReceiver` for `SMS_RECEIVED` → enqueue to Room DB (pending) → WorkManager uploads
`POST /api/device/sms {sender, body, timestamp}` with header `x-device-key`; retry with backoff until 2xx
(`duplicate:true` counts as success). Foreground service + persistent notification so Android doesn't kill it.
**UI**: status (connected / last heartbeat), list of recent forwarded SMS with sync state, filter to only forward
configured sender IDs (e.g. 127, CBE).
**Stack**: Kotlin, Jetpack Compose, Room, WorkManager, Retrofit/OkHttp.
Note: Google Play restricts SMS permissions; distribute as a private APK (sideload) for your own phones.
