import db from './db.js';
import cfg from './config.js';
import { normalizeTxn } from './parsers.js';

// Core logic: does an SMS we received on the merchant's phone match this payment + txn number?
// Returns { ok, code, message }.  Codes: confirmed | not_found | already_used | amount_mismatch |
// provider_mismatch | too_old | expired | too_many_attempts | already_confirmed | invalid
export async function verifyPayment(paymentId, rawTxn) {
  const txn = normalizeTxn(rawTxn);
  if (txn.length < 6) {
    return { ok: false, code: 'invalid', message: 'Enter a valid transaction number.' };
  }

  return db.transaction(async (tx) => {
    const lock = tx.isPostgres ? ' FOR UPDATE' : '';
    const p = await tx.get(`SELECT * FROM payments WHERE id = ?${lock}`, [paymentId]);
    if (!p) return { ok: false, code: 'invalid', message: 'Payment not found.' };
    if (p.status === 'confirmed') {
      return { ok: true, code: 'already_confirmed', message: 'Payment already confirmed.', payment: p };
    }

    const now = Date.now();
    if (p.status === 'expired') {
      return { ok: false, code: 'expired', message: 'This payment request has expired.' };
    }
    if (now > p.expires_at) {
      await tx.run("UPDATE payments SET status = 'expired' WHERE id = ? AND status = 'pending'", [p.id]);
      return { ok: false, code: 'expired', message: 'This payment request has expired.' };
    }
    if (p.attempts >= cfg.maxAttempts) {
      return { ok: false, code: 'too_many_attempts', message: 'Too many attempts. Contact the merchant.' };
    }
    await tx.run('UPDATE payments SET attempts = attempts + 1 WHERE id = ?', [p.id]);

    const sms = p.project_id
      ? await tx.get(
        `SELECT * FROM sms_messages WHERE merchant_id = ? AND txn_id = ? AND parsed = 1 AND (project_id = ? OR project_id IS NULL)${lock}`,
        [p.merchant_id, txn, p.project_id],
      )
      : await tx.get(
        `SELECT * FROM sms_messages WHERE merchant_id = ? AND txn_id = ? AND parsed = 1${lock}`,
        [p.merchant_id, txn],
      );
    if (!sms) {
      return { ok: false, code: 'not_found', message: 'We have not received this payment yet. Wait a moment and try again.' };
    }
    if (sms.claimed_payment_id) {
      return { ok: false, code: 'already_used', message: 'This transaction number was already used.' };
    }
    if (p.provider && sms.provider !== p.provider) {
      return { ok: false, code: 'provider_mismatch', message: `Payment must be made via ${p.provider}.` };
    }
    if (sms.amount + 0.001 < p.amount) {
      return { ok: false, code: 'amount_mismatch', message: `Amount received (${sms.amount}) is less than required (${p.amount}).` };
    }
    const when = sms.sms_time || sms.received_at;
    if (when < p.created_at - cfg.smsGraceMs) {
      return { ok: false, code: 'too_old', message: 'This transaction is older than the payment request.' };
    }

    const claim = await tx.run(
      'UPDATE sms_messages SET claimed_payment_id = ? WHERE id = ? AND claimed_payment_id IS NULL',
      [p.id, sms.id],
    );
    if (claim.changes !== 1) {
      return { ok: false, code: 'already_used', message: 'This transaction number was already used.' };
    }

    await tx.run(
      "UPDATE payments SET status = 'confirmed', txn_id = ?, confirmed_at = ? WHERE id = ?",
      [txn, now, p.id],
    );
    const updated = await tx.get('SELECT * FROM payments WHERE id = ?', [p.id]);
    return { ok: true, code: 'confirmed', message: 'Payment confirmed.', payment: updated };
  });
}
