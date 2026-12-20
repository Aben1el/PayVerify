import crypto from 'node:crypto';
import db from './db.js';

export function sign(secret, body) {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

export function signTimestamped(secret, timestamp, body) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

async function recordDelivery({ merchantId, paymentId, event, url, statusCode, ok, error }) {
  try {
    await db.run(
      `INSERT INTO webhook_deliveries (merchant_id, payment_id, event, url, status_code, ok, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [merchantId, paymentId || null, event, url, statusCode ?? null, ok ? 1 : 0, error || null, Date.now()],
    );
  } catch (_) {
    // non-fatal if DB closed during shutdown/tests
  }
}

export async function deliverWebhookOnce(merchant, event, data) {
  if (!merchant || !merchant.webhook_url) {
    return { ok: false, status: null, error: 'no webhook_url configured' };
  }
  const sentAt = Date.now();
  const deliveryId = `whd_${crypto.randomBytes(8).toString('hex')}`;
  const body = JSON.stringify({ id: deliveryId, event, data, sent_at: sentAt });
  const rawSig = sign(merchant.webhook_secret, body);
  const v1Sig = signTimestamped(merchant.webhook_secret, sentAt, body);
  try {
    const res = await fetch(merchant.webhook_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'PayVerify-Webhooks/1.0',
        'X-Signature': rawSig,
        'X-Event': event,
        'X-PayVerify-Event': event,
        'X-PayVerify-Delivery': deliveryId,
        'X-PayVerify-Timestamp': String(sentAt),
        'X-PayVerify-Signature': `t=${sentAt},v1=${v1Sig}`,
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
    const result = {
      ok: res.ok,
      status: res.status,
      delivery_id: deliveryId,
      error: res.ok ? null : `HTTP ${res.status}`,
      sent_at: sentAt,
    };
    await recordDelivery({
      merchantId: merchant.id,
      paymentId: data?.id,
      event,
      url: merchant.webhook_url,
      statusCode: res.status,
      ok: res.ok,
      error: result.error,
    });
    return result;
  } catch (err) {
    const msg = err && err.message ? String(err.message) : 'network error';
    await recordDelivery({
      merchantId: merchant.id,
      paymentId: data?.id,
      event,
      url: merchant.webhook_url,
      statusCode: null,
      ok: false,
      error: msg,
    });
    return { ok: false, status: null, error: msg, sent_at: sentAt };
  }
}

// Fire-and-forget with a few retries. Merchants verify with header X-Signature (HMAC-SHA256 of raw body).
export async function sendWebhook(merchant, event, data) {
  if (!merchant || !merchant.webhook_url) return;
  const delays = [0, 5000, 30000, 120000];
  for (const d of delays) {
    if (d) await new Promise((r) => setTimeout(r, d));
    const res = await deliverWebhookOnce(merchant, event, data);
    if (res.ok) return;
  }
  console.warn('webhook failed for merchant', merchant.id);
}
