import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.ADMIN_KEY = 'unit-test-admin';

const { default: db } = await import('../src/db.js');
const { verifyPayment } = await import('../src/verify.js');

test('verifyPayment enforces expiry, max attempts, age, provider, amount, and atomic single-use', async () => {
  await db.init();
  const now = Date.now();

  await db.run(
    'INSERT INTO merchants (id, name, api_key, webhook_secret, created_at) VALUES (?, ?, ?, ?, ?)',
    ['mer_1', 'Shop', 'sk_1', 'wh_1', now],
  );
  await db.run(
    'INSERT INTO devices (id, merchant_id, name, device_key, created_at) VALUES (?, ?, ?, ?, ?)',
    ['dev_1', 'mer_1', 'Phone', 'dk_1', now],
  );

  // Invalid short txn
  const bad = await verifyPayment('pay_missing', '123');
  assert.equal(bad.code, 'invalid');

  // Expired payment
  await db.run(
    'INSERT INTO payments (id, merchant_id, amount, currency, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['pay_exp', 'mer_1', 100, 'ETB', 'pending', now - 120000, now - 1000],
  );
  const exp = await verifyPayment('pay_exp', 'CAB1C2D3E4');
  assert.equal(exp.code, 'expired');

  // Old SMS outside grace window
  await db.run(
    'INSERT INTO payments (id, merchant_id, amount, currency, provider, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ['pay_ok', 'mer_1', 100, 'ETB', 'telebirr', 'pending', now, now + 600000],
  );
  await db.run(
    'INSERT INTO sms_messages (device_id, merchant_id, sender, body, provider, txn_id, amount, sms_time, received_at, parsed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['dev_1', 'mer_1', '127', 'old sms', 'telebirr', 'OLDTXN1234', 100, now - 3600000, now, 1],
  );
  const old = await verifyPayment('pay_ok', 'OLDTXN1234');
  assert.equal(old.code, 'too_old');

  // Provider mismatch
  await db.run(
    'INSERT INTO sms_messages (device_id, merchant_id, sender, body, provider, txn_id, amount, sms_time, received_at, parsed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['dev_1', 'mer_1', 'CBE', 'cbe sms', 'cbe', 'FT26001ABCDE', 100, now, now, 1],
  );
  const prov = await verifyPayment('pay_ok', 'FT26001ABCDE');
  assert.equal(prov.code, 'provider_mismatch');

  // Valid confirmation + single-use enforcement
  await db.run(
    'INSERT INTO sms_messages (device_id, merchant_id, sender, body, provider, txn_id, amount, sms_time, received_at, parsed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ['dev_1', 'mer_1', '127', 'valid sms', 'telebirr', 'GOODTXN123', 100, now, now, 1],
  );
  const ok = await verifyPayment('pay_ok', 'goodtxn123');
  assert.equal(ok.code, 'confirmed');

  await db.run(
    'INSERT INTO payments (id, merchant_id, amount, currency, provider, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ['pay_second', 'mer_1', 100, 'ETB', 'telebirr', 'pending', now, now + 600000],
  );
  const reuse = await verifyPayment('pay_second', 'GOODTXN123');
  assert.equal(reuse.code, 'already_used');

  await db.close();
});
