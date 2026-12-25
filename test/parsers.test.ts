import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSms, normalizeTxn } from '../src/parsers.js';

test('normalizeTxn strips spaces and uppercases', () => {
  assert.equal(normalizeTxn(' dlh 8phhon2 '), 'DLH8PHHON2');
});

test('telebirr receiver SMS parses correctly', () => {
  const body =
    'Dear Abdulfetah\nYou have received ETB 50.00 from Abenezer (2519****1234) on 17/12/2026 20:14:09. Your transaction number is DLH8PHHON2. Your current E-Money Account balance is ETB 99.00. Thank you for using telebirr\nEthio telecom';
  const parsed = parseSms('127', body);
  assert.deepEqual(parsed, {
    provider: 'telebirr',
    txnId: 'DLH8PHHON2',
    amount: 50,
    payer: 'Abenezer',
  });
});

test('telebirr sender debit SMS is ignored even if the word received appears', () => {
  const body =
    'Dear Abenezer\nYou have transferred ETB 50.00 to ABDULFETAH JEMAL (2519****9297) on 17/12/2026 20:14:09. Your transaction number is DLH8PHHON2. We received your fee.';
  assert.equal(parseSms('127', body), null);
});

test('CBE credited SMS parses with comma-separated amount', () => {
  const body =
    'Dear Sara your Account 1*****1234 has been Credited with ETB 1,250.50 from Dawit, on 01/01/2026 at 11:00:00 with Ref No FT26001ABCDE Your Current Balance is ETB 9,000.00';
  const parsed = parseSms('CBE', body);
  assert.deepEqual(parsed, {
    provider: 'cbe',
    txnId: 'FT26001ABCDE',
    amount: 1250.5,
    payer: 'Dawit',
  });
});

test('telebirr receiver SMS parses 1.00 ETB suffix format without matching txn ID or balance', () => {
  const body =
    'Dear Abenezer You have received 1.00 ETB from Selam (2519****1111) on 25/12/2026 15:00:00. Your transaction number is ONE1ETB234. Your current E-Money Account balance is ETB 99.00. Thank you for using telebirr';
  const parsed = parseSms('127', body);
  assert.deepEqual(parsed, {
    provider: 'telebirr',
    txnId: 'ONE1ETB234',
    amount: 1,
    payer: 'Selam',
  });
});

