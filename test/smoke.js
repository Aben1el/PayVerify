// End-to-end test: node test/smoke.js (uses in-memory DB by default, or DATABASE_URL if SMOKE_USE_PG=1)
if (!process.env.SMOKE_USE_PG) {
  process.env.DB_PATH = ':memory:';
}
process.env.ADMIN_KEY = 'testadmin';

import http from 'node:http';
import assert from 'node:assert/strict';

const { default: app } = await import('../src/app.js');
const { default: db } = await import('../src/db.js');
const { sign } = await import('../src/webhook.js');

(async () => {
  await db.init();
  let hook = null;
  const rx = http.createServer((q, s) => {
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => {
      hook = { body: b, sig: q.headers['x-signature'] };
      s.end('ok');
    });
  }).listen(0);

  const srv = app.listen(0);
  const base = `http://localhost:${srv.address().port}`;
  const J = (path, body, headers = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }).then((r) => r.json());

  const m = await J('/admin/merchants', {
    name: 'T',
    telebirr_name: 'Abebe Bikila',
    telebirr_phone: '0911223344',
    cbe_name: 'Abebe Bikila',
    cbe_account: '1000123456789',
    webhook_url: `http://localhost:${rx.address().port}/h`,
  }, { 'x-admin-key': 'testadmin' });
  assert.equal(m.telebirr_name, 'Abebe Bikila');
  assert.equal(m.telebirr_phone, '0911223344');

  const d = await J('/admin/devices', { merchant_id: m.id, name: 'Shop Android' }, { 'x-admin-key': 'testadmin' });
  let auth = { Authorization: `Bearer ${m.api_key}` };

  // Website/App merchant connection check
  const me = await fetch(base + '/api/merchant', { headers: auth }).then((res) => res.json());
  assert.equal(me.telebirr_name, 'Abebe Bikila');
  assert.equal(me.telebirr_phone, '0911223344');
  assert.equal(me.payment_accounts.telebirr.phone, '0911223344');
  assert.equal(me.devices_count, 1);
  console.log('✓ merchant profile & Telebirr details API works');

  // Test webhook directly via merchant API
  const testWh = await J('/api/merchant/test-webhook', {}, auth);
  assert.equal(testWh.ok, true);
  assert.equal(testWh.status, 200);
  const whLogs = await fetch(base + '/api/merchant/webhooks', { headers: auth }).then((res) => res.json());
  assert(whLogs.length >= 1 && whLogs[0].event === 'webhook.test' && whLogs[0].ok === true);
  console.log('✓ test webhook & delivery log works');

  // Android device /me check
  const devMe = await fetch(base + '/api/device/me', { headers: { 'x-device-key': d.device_key } }).then((res) => res.json());
  assert.equal(devMe.ok, true);
  assert.equal(devMe.merchant.telebirr_phone, '0911223344');
  console.log('✓ device /me connection check works');

  const p1 = await J('/api/payments', { amount: 100, reference: 'order-1', provider: 'telebirr' }, auth);
  assert(p1.checkout_url.includes('/pay/pay_'));
  assert.equal(p1.payment_accounts.telebirr.phone, '0911223344');
  assert(p1.instructions.includes('0911223344'));

  // Public CORS check vs authenticated endpoint (no wildcard CORS on authenticated /api/merchant)
  const pubOpt = await fetch(base + `/api/public/payments/${p1.id}`, { method: 'OPTIONS' });
  assert.equal(pubOpt.headers.get('access-control-allow-origin'), '*');
  const privRes = await fetch(base + '/api/merchant', { headers: auth });
  assert.equal(privRes.headers.get('access-control-allow-origin'), null);
  console.log('✓ CORS scoped to public checkout only');

  let r = await J(`/api/public/payments/${p1.id}/verify`, { transaction_id: 'CAB1C2D3E4' });
  assert.equal(r.code, 'not_found');
  console.log('✓ not found before SMS arrives');

  const sms = 'Dear Abebe You have received ETB 100.00 from Kebede(2519****12) on 01/01/2026 10:00:00. Your transaction number is CAB1C2D3E4. Thank you.';
  const s = await J('/api/device/sms', { sender: '127', body: sms, timestamp: Date.now() }, { 'x-device-key': d.device_key });
  assert(s.stored && s.parsed && s.amount === 100 && s.txn_id === 'CAB1C2D3E4');
  console.log('✓ SMS parsed', s);

  const dup = await J('/api/device/sms', { sender: '127', body: sms }, { 'x-device-key': d.device_key });
  assert(dup.duplicate);
  console.log('✓ duplicate SMS ignored');

  r = await J(`/api/public/payments/${p1.id}/verify`, { transaction_id: ' cab1c2d3e4 ' });
  assert.equal(r.code, 'confirmed');
  console.log('✓ confirmed (case/space insensitive)');

  await new Promise((resolve) => setTimeout(resolve, 300));
  assert(hook && hook.sig === sign(m.webhook_secret, hook.body));
  console.log('✓ signed webhook delivered');

  // List payments filtered by reference & status
  const listRes = await fetch(base + '/api/payments?reference=order-1&status=confirmed', { headers: auth }).then((res) => res.json());
  assert.equal(listRes.length, 1);
  assert.equal(listRes[0].id, p1.id);
  console.log('✓ merchant payment list/filter API works');

  const p2 = await J('/api/payments', { amount: 100 }, auth);
  r = await J(`/api/public/payments/${p2.id}/verify`, { transaction_id: 'CAB1C2D3E4' });
  assert.equal(r.code, 'already_used');
  console.log('✓ txn number cannot be reused');

  const p3 = await J('/api/payments', { amount: 500 }, auth);
  await J('/api/device/sms', { sender: '127', body: sms.replace('100.00', '50.00').replace('CAB1C2D3E4', 'ZZZ9Y8X7W6') }, { 'x-device-key': d.device_key });
  r = await J(`/api/public/payments/${p3.id}/verify`, { transaction_id: 'ZZZ9Y8X7W6' });
  assert.equal(r.code, 'amount_mismatch');
  console.log('✓ underpayment rejected');

  const cbe = 'Dear Sara your Account 1*****1234 has been Credited with ETB 250.00 from Dawit, on 01/01/2026 at 11:00:00 with Ref No FT26001ABCDE Your Current Balance is ETB 9,000.00';
  const s2 = await J('/api/device/sms', { sender: 'CBE', body: cbe }, { 'x-device-key': d.device_key });
  assert(s2.parsed && s2.provider === 'cbe' && s2.amount === 250);
  console.log('✓ CBE SMS parsed', s2.txn_id);

  // Batch SMS upload for offline Android queue
  const batchRes = await J('/api/device/sms/batch', {
    messages: [
      { sender: '127', body: sms.replace('CAB1C2D3E4', 'BATCH11122').replace('100.00', '25.00') },
      { sender: '127', body: 'random unrelated text' },
    ],
  }, { 'x-device-key': d.device_key });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.count, 2);
  assert.equal(batchRes.results[0].txn_id, 'BATCH11122');
  assert.equal(batchRes.results[1].parsed, false);
  console.log('✓ device batch SMS upload works');

  // REAL sender-side Telebirr SMS (debit) must NEVER count as a received payment
  const real = 'Dear Abenezer\nYou have transferred ETB 50.00 to ABDULFETAH JEMAL (2519****9297) on 17/12/2026 20:14:09. Your transaction number is DLH8PHHON2. The service fee is ETB 0.87 and 15% VAT on the service fee is ETB 0.13. Your current E-Money Account balance is ETB 49.25. To download your payment information please click this link: https://transactioninfo.ethiotelecom.et/receipt/DLH8PHHON2.\n\nThank you for using telebirr\nEthio telecom';
  const dbt = await J('/api/device/sms', { sender: '127', body: real }, { 'x-device-key': d.device_key });
  assert(dbt.stored && !dbt.parsed);
  console.log('✓ real "transferred" (debit) SMS ignored');

  // Receiver-side version in the same style (txn number identical on both sides)
  const rcv = 'Dear Abdulfetah\nYou have received ETB 50.00 from Abenezer (2519****1234) on 17/12/2026 20:14:09. Your transaction number is DLH8PHHON2. Your current E-Money Account balance is ETB 99.00. Thank you for using telebirr\nEthio telecom';
  const rr = await J('/api/device/sms', { sender: '127', body: rcv }, { 'x-device-key': d.device_key });
  assert(rr.parsed && rr.amount === 50 && rr.txn_id === 'DLH8PHHON2');
  console.log('✓ receiver-style SMS parsed', rr.txn_id);

  // Atomic concurrency test: 5 parallel verify requests for the same txn number across 5 payments -> only 1 succeeds
  const racePayments = await Promise.all(
    Array.from({ length: 5 }, (_, idx) => J('/api/payments', { amount: 50, reference: `race-${idx}` }, auth)),
  );
  const raceResults = await Promise.all(
    racePayments.map((rp) => J(`/api/public/payments/${rp.id}/verify`, { transaction_id: 'DLH8PHHON2' })),
  );
  const confirmedCount = raceResults.filter((x) => x.code === 'confirmed').length;
  const usedCount = raceResults.filter((x) => x.code === 'already_used').length;
  assert.equal(confirmedCount, 1);
  assert.equal(usedCount, 4);
  console.log('✓ atomic concurrency check passed (1 confirmed, 4 already_used)');

  const bad = await fetch(base + '/api/device/sms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(bad.status, 401);
  console.log('✓ device auth enforced');

  const A = { 'x-admin-key': 'testadmin' };
  const ov = await fetch(base + '/admin/overview', { headers: A }).then((res) => res.json());
  assert(ov.merchants.length === 1 && ov.stats.payments_confirmed === 2);
  console.log('✓ admin overview');

  const ap = await J('/admin/payments', { merchant_id: m.id, amount: 10 }, A);
  assert(ap.checkout_url);
  const sim = await J('/admin/simulate-sms', { device_id: d.id, sender: '127', body: sms.replace('CAB1C2D3E4', 'QQQ1WWW2EE').replace('100.00', '10.00') }, A);
  assert(sim.parsed);
  r = await J(`/api/public/payments/${ap.id}/verify`, { transaction_id: 'QQQ1WWW2EE' });
  assert.equal(r.code, 'confirmed');
  console.log('✓ admin test tool flow');

  const page = await fetch(base + '/admin');
  assert.equal(page.status, 200);
  console.log('✓ admin page served');

  // Update merchant Telebirr phone via PATCH /api/merchant & /admin/merchants/:id
  const patchMerchantApi = await fetch(base + '/api/merchant', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ telebirr_phone: '0999887766' }),
  }).then((res) => res.json());
  assert.equal(patchMerchantApi.telebirr_phone, '0999887766');

  const patchRes = await fetch(base + `/admin/merchants/${m.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...A },
    body: JSON.stringify({ pay_instructions: 'Updated Telebirr 0900000000' }),
  }).then((res) => res.json());
  assert.equal(patchRes.pay_instructions, 'Updated Telebirr 0900000000');
  console.log('✓ merchant update works');

  // Rotate API key & verify old key is rejected
  const rotated = await J(`/admin/merchants/${m.id}/rotate-keys`, { target: 'api_key' }, A);
  assert(rotated.api_key !== m.api_key);
  const oldKeyRes = await fetch(base + '/api/merchant', { headers: auth });
  assert.equal(oldKeyRes.status, 401);
  const newKeyRes = await fetch(base + '/api/merchant', { headers: { Authorization: `Bearer ${rotated.api_key}` } });
  assert.equal(newKeyRes.status, 200);
  console.log('✓ key rotation works');

  // Revoke device key & verify device is rejected
  const rev = await J(`/admin/devices/${d.id}/revoke`, {}, A);
  assert.equal(rev.ok, true);
  const revDevRes = await fetch(base + '/api/device/me', { headers: { 'x-device-key': d.device_key } });
  assert.equal(revDevRes.status, 401);
  console.log('✓ device revocation works');

  // ---------- Master-created username + password merchant portal auth ----------
  const mA = await J('/admin/merchants', {
    name: 'Selam Coffee',
    username: 'SelamCoffee',
    password: 'password123',
    telebirr_name: 'Selam T',
    telebirr_phone: '0911000011',
  }, A);
  assert.equal(mA.username, 'selamcoffee');
  assert.equal(mA.has_password, true);
  assert.equal(mA.password_hash, undefined);

  // Duplicate username rejected (case-insensitive)
  const dupUserRes = await fetch(base + '/admin/merchants', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...A },
    body: JSON.stringify({ name: 'Copy', username: 'selamcoffee', password: 'password123' }),
  });
  assert.equal(dupUserRes.status, 409);

  // Wrong password rejected
  const badLoginRes = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'selamcoffee', password: 'wrongpassword' }),
  });
  assert.equal(badLoginRes.status, 401);

  // Valid login returns sess_ token
  const loginA = await J('/api/auth/login', { username: 'SelamCoffee', password: 'password123' });
  assert(loginA.token && loginA.token.startsWith('sess_'));
  assert.equal(loginA.merchant.username, 'selamcoffee');
  assert.equal(loginA.merchant.password_hash, undefined);
  const pAuthA = { Authorization: `Bearer ${loginA.token}` };

  // Merchant session cannot access admin endpoints
  const admBlock = await fetch(base + '/admin/overview', { headers: pAuthA });
  assert.equal(admBlock.status, 401);

  // No wildcard CORS on auth/portal routes
  const portalRes = await fetch(base + '/api/portal/overview', { headers: pAuthA });
  assert.equal(portalRes.headers.get('access-control-allow-origin'), null);
  const ovA = await portalRes.json();
  assert.equal(ovA.merchant.id, mA.id);
  assert.equal(ovA.merchant.password_hash, undefined);
  assert.equal(ovA.payments.length, 0);

  // Portal settings, device, and payment creation
  const sUpd = await fetch(base + '/api/portal/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...pAuthA },
    body: JSON.stringify({ telebirr_phone: '0911222233' }),
  }).then((res) => res.json());
  assert.equal(sUpd.telebirr_phone, '0911222233');
  assert.equal(sUpd.password_hash, undefined);

  const devA = await J('/api/portal/devices', { name: 'Counter Phone' }, pAuthA);
  assert(devA.device_key && devA.device_key.startsWith('dk_'));
  const payA = await J('/api/portal/payments', { amount: 75, reference: 'coffee-1' }, pAuthA);
  assert(payA.checkout_url.includes('/pay/pay_'));

  // Cross-merchant isolation: merchant B cannot see or revoke merchant A's device
  const mB = await J('/admin/merchants', {
    name: 'Other Shop',
    username: 'othershop',
    password: 'otherpassword1',
  }, A);
  const loginB = await J('/api/auth/login', { username: 'othershop', password: 'otherpassword1' });
  const pAuthB = { Authorization: `Bearer ${loginB.token}` };
  const ovB = await fetch(base + '/api/portal/overview', { headers: pAuthB }).then((res) => res.json());
  assert.equal(ovB.devices.length, 0);
  assert.equal(ovB.payments.length, 0);
  const hijackRev = await fetch(base + `/api/portal/devices/${devA.id}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...pAuthB },
    body: '{}',
  });
  assert.equal(hijackRev.status, 404);
  console.log('✓ merchant portal auth & cross-merchant isolation work');

  // Password change works and old password fails
  const pwRes = await fetch(base + '/api/portal/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...pAuthA },
    body: JSON.stringify({ current_password: 'password123', new_password: 'newpassword99' }),
  });
  assert.equal(pwRes.status, 200);
  const oldPwLogin = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'selamcoffee', password: 'password123' }),
  });
  assert.equal(oldPwLogin.status, 401);
  const newPwLogin = await J('/api/auth/login', { username: 'selamcoffee', password: 'newpassword99' });
  assert(newPwLogin.token && newPwLogin.token.startsWith('sess_'));

  // Logout invalidates session token
  await J('/api/auth/logout', {}, { Authorization: `Bearer ${newPwLogin.token}` });
  const afterLogout = await fetch(base + '/api/portal/overview', {
    headers: { Authorization: `Bearer ${newPwLogin.token}` },
  });
  assert.equal(afterLogout.status, 401);

  // Admin overview must never leak password_hash
  const ovCheck = await fetch(base + '/admin/overview', { headers: A }).then((res) => res.json());
  for (const row of ovCheck.merchants) {
    assert.equal(row.password_hash, undefined);
  }
  console.log('✓ password change, logout, and secret redaction work');

  // ---------- Master Admin username + passcode login ----------
  const credSet = await J('/admin/credentials', { username: 'MasterBoss', password: 'supersecretpass1!' }, A);
  assert.equal(credSet.ok, true);
  assert.equal(credSet.username, 'masterboss');

  const admStatus = await fetch(base + '/admin/status').then((res) => res.json());
  assert.equal(admStatus.userPassConfigured, true);
  assert.equal(admStatus.username, undefined);

  // Merchant session cannot set admin credentials
  const merchCredBlock = await fetch(base + '/admin/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...pAuthB },
    body: JSON.stringify({ username: 'hacker', password: 'hackerpassword' }),
  });
  assert.equal(merchCredBlock.status, 401);

  const badAdm = await fetch(base + '/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'masterboss', password: 'wrongpass' }),
  });
  assert.equal(badAdm.status, 401);

  const admLogin = await J('/admin/login', { username: 'MasterBoss', password: 'supersecretpass1!' });
  assert(admLogin.token && admLogin.token.startsWith('adm_'));
  const admBear = { Authorization: `Bearer ${admLogin.token}` };

  const admOv = await fetch(base + '/admin/overview', { headers: admBear });
  assert.equal(admOv.status, 200);
  const admAcc = await fetch(base + '/admin/account', { headers: admBear }).then((res) => res.json());
  assert.equal(admAcc.username, 'masterboss');
  assert.equal(admAcc.signedInAs, 'masterboss');

  await J('/admin/logout', {}, admBear);
  const afterAdmLogout = await fetch(base + '/admin/overview', { headers: admBear });
  assert.equal(afterAdmLogout.status, 401);

  // Unified /api/auth/login accepts Master Admin credentials and returns role: 'admin'
  const uniAdm = await J('/api/auth/login', { username: 'MasterBoss', password: 'supersecretpass1!' });
  assert.equal(uniAdm.role, 'admin');
  assert(uniAdm.token && uniAdm.token.startsWith('adm_'));
  const uniAdmOv = await fetch(base + '/admin/overview', { headers: { Authorization: `Bearer ${uniAdm.token}` } });
  assert.equal(uniAdmOv.status, 200);
  const uniAdmBlockedOnPortal = await fetch(base + '/api/portal/overview', { headers: { Authorization: `Bearer ${uniAdm.token}` } });
  assert.equal(uniAdmBlockedOnPortal.status, 401);
  await J('/admin/logout', {}, { Authorization: `Bearer ${uniAdm.token}` });
  console.log('✓ master admin username/passcode login & unified sign-in work');

  // ---------- Integration Projects, Scoped API Keys, Approval & Device Pairing ----------
  // Re-login merchant A (since password was updated earlier)
  const merchALogin2 = await J('/api/auth/login', { username: 'selamcoffee', password: 'newpassword99' });
  const pAuthA2 = { Authorization: `Bearer ${merchALogin2.token}` };

  // Merchant creates a Live project -> starts Pending Master Approval
  const projCreateRes = await fetch(base + '/api/portal/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...pAuthA2 },
    body: JSON.stringify({
      name: 'Addis Coffee Shop',
      environment: 'live',
      telebirr_name: 'Addis Coffee PLC',
      telebirr_phone: '0987836051',
      webhook_url: `http://localhost:${rx.address().port}/proj-hook`,
      return_url: 'https://addiscoffee.et/orders/success',
      allowed_device_ids: 'pv-dev-allowed01, android-id-2222',
    }),
  });
  assert.equal(projCreateRes.status, 201);
  const projCreated = await projCreateRes.json();
  const proj = projCreated.project;
  const projSecret = projCreated.secret_key;

  assert.equal(proj.status, 'pending');
  assert.equal(proj.environment, 'live');
  assert(proj.public_key.startsWith('PV-PUBK_LIVE-'));
  assert(projSecret.startsWith('PV-SECK_LIVE-'));
  assert(proj.secret_key_prefix.startsWith('PV-SECK_LIVE-'));
  assert(proj.pairing_code.startsWith('PV-ANDR-'));
  assert(proj.webhook_secret.startsWith('PV-WHSEC-'));
  assert.equal(proj.secret_key_hash, undefined);
  assert.equal(proj.return_url, 'https://addiscoffee.et/orders/success');

  // Pending project secret key & pairing code are rejected with 403
  const pendKeyRes = await fetch(base + '/api/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${projSecret}` },
    body: JSON.stringify({ amount: 120 }),
  });
  assert.equal(pendKeyRes.status, 403);

  const pendPairRes = await fetch(base + '/api/device/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairing_code: proj.pairing_code,
      device_id: 'pv-dev-allowed01',
      device_name: 'Shop Phone 1',
    }),
  });
  assert.equal(pendPairRes.status, 403);

  // Cross-merchant isolation: merchant B cannot see or edit merchant A's project
  const ovB2 = await fetch(base + '/api/portal/overview', { headers: pAuthB }).then((res) => res.json());
  assert.equal(ovB2.projects.length, 0);
  const hijackProj = await fetch(base + `/api/portal/projects/${proj.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...pAuthB },
    body: JSON.stringify({ webhook_url: 'https://evil.example/hook' }),
  });
  assert.equal(hijackProj.status, 404);

  // Admin overview reports pending_projects >= 1 and never leaks secret_key_hash
  const ovPend = await fetch(base + '/admin/overview', { headers: A }).then((res) => res.json());
  assert(ovPend.stats.pending_projects >= 1);
  for (const pr of ovPend.projects) {
    assert.equal(pr.secret_key_hash, undefined);
  }

  // Master Admin approves project
  const approved = await J(`/admin/projects/${proj.id}/approve`, {}, A);
  assert.equal(approved.status, 'active');

  // Project secret key creates payment inheriting project return_url & Telebirr phone
  const projAuth = { Authorization: `Bearer ${projSecret}` };
  const pp = await J('/api/payments', { amount: 120, reference: 'proj-ord-1' }, projAuth);
  assert.equal(pp.project_id, proj.id);
  assert.equal(pp.environment, 'live');
  assert.equal(pp.return_url, 'https://addiscoffee.et/orders/success');
  assert.equal(pp.payment_accounts.telebirr.phone, '0987836051');

  // Android pairing rejects unauthorized device_id with 403
  const badPair = await fetch(base + '/api/device/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairing_code: proj.pairing_code,
      device_id: 'unauthorized-9999',
      device_name: 'Rogue Phone',
    }),
  });
  assert.equal(badPair.status, 403);

  // Android pairing succeeds for allowed device_id
  const okPairRes = await fetch(base + '/api/device/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairing_code: proj.pairing_code,
      device_id: 'pv-dev-allowed01',
      device_name: 'Shop Phone 1',
    }),
  });
  assert.equal(okPairRes.status, 201);
  const okPair = await okPairRes.json();
  assert(okPair.device_key && okPair.device_key.startsWith('dk_'));
  assert.equal(okPair.project_id, proj.id);

  // Paired device /me shows project Telebirr receiver
  const pDevMe = await fetch(base + '/api/device/me', {
    headers: { 'x-device-key': okPair.device_key, 'x-device-id': 'pv-dev-allowed01' },
  }).then((res) => res.json());
  assert.equal(pDevMe.merchant.telebirr_phone, '0987836051');
  assert.equal(pDevMe.project.id, proj.id);

  // Device key spoofed with wrong x-device-id header is rejected
  const spoofDev = await fetch(base + '/api/device/me', {
    headers: { 'x-device-key': okPair.device_key, 'x-device-id': 'unauthorized-9999' },
  });
  assert.equal(spoofDev.status, 403);

  // SMS on paired device confirms project payment and fires webhook signed with project webhook_secret
  hook = null;
  const projSms = 'Dear Addis Coffee You have received ETB 120.00 from Dawit(2519****22) on 02/01/2026 12:00:00. Your transaction number is PROJ123456. Thank you.';
  const ps = await J('/api/device/sms', { sender: '127', body: projSms }, { 'x-device-key': okPair.device_key });
  assert.equal(ps.parsed, true);
  const pv = await J(`/api/public/payments/${pp.id}/verify`, { transaction_id: 'PROJ123456' });
  assert.equal(pv.code, 'confirmed');
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert(hook && hook.sig === sign(proj.webhook_secret, hook.body));
  const hookPayload = JSON.parse(hook.body);
  assert.equal(hookPayload.data.project_id, proj.id);
  assert.equal(hookPayload.data.environment, 'live');
  assert.equal(hookPayload.data.txn_id, 'PROJ123456');

  // Rotate project secret key -> old key rejected (401), new key works (200)
  const rotProj = await J(`/admin/projects/${proj.id}/rotate-keys`, { target: 'secret_key' }, A);
  assert(rotProj.secret_key && rotProj.secret_key !== projSecret);
  const oldProjRes = await fetch(base + '/api/merchant', { headers: projAuth });
  assert.equal(oldProjRes.status, 401);
  const newProjRes = await fetch(base + '/api/merchant', { headers: { Authorization: `Bearer ${rotProj.secret_key}` } });
  assert.equal(newProjRes.status, 200);

  // Suspend project -> API key & device blocked (403)
  const susp = await J(`/admin/projects/${proj.id}/suspend`, {}, A);
  assert.equal(susp.status, 'suspended');
  const suspKey = await fetch(base + '/api/merchant', { headers: { Authorization: `Bearer ${rotProj.secret_key}` } });
  assert.equal(suspKey.status, 403);
  const suspDev = await fetch(base + '/api/device/me', { headers: { 'x-device-key': okPair.device_key } });
  assert.equal(suspDev.status, 403);
  console.log('✓ integration projects, approval workflow, pairing allowlist, webhook signing, rotate & suspend work');

  // ---------- Upgraded Connectable API Suite (/api/v1, X-API-Key, Public Key, Ping, Idempotency, Sandbox Sim, OpenAPI) ----------
  const { signTimestamped } = await import('../src/webhook.js');
  let hookHeaders = null;
  const rx2 = http.createServer((q, s) => {
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => {
      hookHeaders = { body: b, headers: q.headers };
      s.end('ok');
    });
  }).listen(0);

  // OpenAPI spec reachable on /api/v1/openapi.json with CORS
  const specRes = await fetch(base + '/api/v1/openapi.json');
  assert.equal(specRes.status, 200);
  assert.equal(specRes.headers.get('access-control-allow-origin'), '*');
  const specJson = await specRes.json();
  assert.equal(specJson.openapi, '3.0.3');
  assert(specJson.paths['/payments'] && specJson.paths['/public/config']);

  // Create a Test Sandbox project and a Live project via admin API
  const testProjRes = await J('/admin/projects', {
    name: 'Sandbox App',
    environment: 'test',
    telebirr_name: 'Sandbox PLC',
    telebirr_phone: '0911999888',
    webhook_url: `http://localhost:${rx2.address().port}/hook`,
    return_url: 'https://sandbox.example/done',
  }, A);
  const testProj = testProjRes.project;
  const testSec = testProjRes.secret_key;

  const liveProjRes = await J('/admin/projects', {
    name: 'Live App',
    environment: 'live',
    telebirr_name: 'Live PLC',
    telebirr_phone: '0911777666',
  }, A);
  const liveProj = liveProjRes.project;
  const liveSec = liveProjRes.secret_key;

  // /api/v1/ping with Secret Key via X-API-Key header
  const pingSec = await fetch(base + '/api/v1/ping', { headers: { 'X-API-Key': testSec } }).then((res) => res.json());
  assert.equal(pingSec.ok, true);
  assert.equal(pingSec.key_type, 'secret');
  assert.equal(pingSec.environment, 'test');

  // /api/v1/ping with Public Key
  const pingPub = await fetch(base + '/api/v1/ping', { headers: { 'X-Public-Key': testProj.public_key } }).then((res) => res.json());
  assert.equal(pingPub.ok, true);
  assert.equal(pingPub.key_type, 'public');

  // Public key rejected on secret endpoints
  const pubOnSec = await fetch(base + '/api/v1/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testProj.public_key}` },
    body: JSON.stringify({ amount: 50 }),
  });
  assert.equal(pubOnSec.status, 401);

  // /api/v1/public/config works with X-Public-Key and CORS
  const pubCfgRes = await fetch(base + '/api/v1/public/config', { headers: { 'X-Public-Key': testProj.public_key } });
  assert.equal(pubCfgRes.status, 200);
  assert.equal(pubCfgRes.headers.get('access-control-allow-origin'), '*');
  const pubCfg = await pubCfgRes.json();
  assert.equal(pubCfg.payment_accounts.telebirr.phone, '0911999888');

  // PATCH /api/v1/merchant with project secret updates project (not backing merchant)
  const patchedProj = await fetch(base + '/api/v1/merchant', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': testSec },
    body: JSON.stringify({ telebirr_phone: '0911000999' }),
  }).then((res) => res.json());
  assert.equal(patchedProj.telebirr_phone, '0911000999');
  assert.equal(patchedProj.project.telebirr_phone, '0911000999');

  // Idempotency-Key deduplication on POST /api/v1/payments
  const idemRes1 = await fetch(base + '/api/v1/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testSec}`, 'Idempotency-Key': 'ord-idem-1' },
    body: JSON.stringify({ amount: 150, reference: 'ord-idem-1' }),
  });
  assert.equal(idemRes1.status, 201);
  const idemPay1 = await idemRes1.json();

  const idemRes2 = await fetch(base + '/api/v1/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${testSec}`, 'Idempotency-Key': 'ord-idem-1' },
    body: JSON.stringify({ amount: 150, reference: 'ord-idem-1' }),
  });
  assert.equal(idemRes2.status, 200);
  const idemPay2 = await idemRes2.json();
  assert.equal(idemPay2.id, idemPay1.id);
  assert.equal(idemPay2.idempotent_replay, true);

  // Public status polling endpoint
  const stBefore = await fetch(base + `/api/v1/public/payments/${idemPay1.id}/status`).then((res) => res.json());
  assert.equal(stBefore.status, 'pending');
  assert.equal(stBefore.environment, 'test');

  // Simulate payment blocked on LIVE project (403)
  const livePay = await fetch(base + '/api/v1/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${liveSec}` },
    body: JSON.stringify({ amount: 50 }),
  }).then((res) => res.json());
  const liveSim = await fetch(base + `/api/v1/payments/${livePay.id}/simulate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${liveSec}` },
  });
  assert.equal(liveSim.status, 403);

  // Simulate payment succeeds on TEST sandbox project & fires timestamped signed webhook
  hookHeaders = null;
  const simOk = await fetch(base + `/api/v1/payments/${idemPay1.id}/simulate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${testSec}` },
  }).then((res) => res.json());
  assert.equal(simOk.ok, true);
  assert.equal(simOk.payment.status, 'confirmed');
  assert(hookHeaders && hookHeaders.headers['x-payverify-signature']);
  const ts = hookHeaders.headers['x-payverify-timestamp'];
  const expectedV1 = signTimestamped(testProj.webhook_secret, ts, hookHeaders.body);
  assert.equal(hookHeaders.headers['x-payverify-signature'], `t=${ts},v1=${expectedV1}`);
  assert.equal(hookHeaders.headers['x-signature'], sign(testProj.webhook_secret, hookHeaders.body));

  // Resend webhook works for confirmed payment
  hookHeaders = null;
  const resent = await fetch(base + `/api/v1/payments/${idemPay1.id}/resend-webhook`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${testSec}` },
  }).then((res) => res.json());
  assert.equal(resent.ok, true);
  assert(hookHeaders && JSON.parse(hookHeaders.body).data.resent === true);

  // Dashboard health check proxy route
  const chk = await J(`/admin/projects/${testProj.id}/check`, {}, A);
  assert.equal(chk.ok, true);
  assert.equal(chk.checks.project_active, true);
  assert.equal(chk.checks.webhook_configured, true);

  // Cross-project SMS isolation (Project A's SMS cannot confirm Project B's payment under same merchant)
  const pA2 = await J('/admin/projects', { merchant_id: mA.id, name: 'Store A', environment: 'live' }, A);
  const pB2 = await J('/admin/projects', { merchant_id: mA.id, name: 'Store B', environment: 'live' }, A);
  const pairA2 = await J('/api/device/pair', { pairing_code: pA2.project.pairing_code, device_name: 'Phone A' });
  await J('/api/device/sms', {
    sender: '127',
    body: 'Dear Store A You have received ETB 80.00 from Ali(2519****11) on 02/01/2026 12:00:00. Your transaction number is ISO9998887. Thank you.',
  }, { 'x-device-key': pairA2.device_key });
  const payB2 = await J('/api/v1/payments', { amount: 80 }, { Authorization: `Bearer ${pB2.secret_key}` });
  const crossVerify = await J(`/api/v1/public/payments/${payB2.id}/verify`, { transaction_id: 'ISO9998887' });
  assert.equal(crossVerify.code, 'not_found');

  // Idempotency-Key scoped per project (same key on Store A and Store B must NOT collide)
  const idemA = await J('/api/v1/payments', { amount: 50, reference: 'shared-order-1' }, { Authorization: `Bearer ${pA2.secret_key}`, 'Idempotency-Key': 'shared-order-1' });
  const idemB = await J('/api/v1/payments', { amount: 60, reference: 'shared-order-1' }, { Authorization: `Bearer ${pB2.secret_key}`, 'Idempotency-Key': 'shared-order-1' });
  assert(idemA.id !== idemB.id && idemA.project_id === pA2.project.id && idemB.project_id === pB2.project.id);

  // External website 1.00 ETB flow (matches trailing-slash PAYVERIFY_API_BASE + Android forwarder + server-side verify)
  const oneBirrPay = await J('/api/v1//payments', { amount: 1.00, provider: 'telebirr', reference: 'verify-1etb' }, { Authorization: `Bearer ${pA2.secret_key}` });
  assert.equal(oneBirrPay.amount, 1);
  const oneBirrSms = await J('/api/v1/device/sms', {
    sender: '127',
    body: 'Dear Abenezer You have received 1.00 ETB from Test Payer (2519****22) on 25/12/2026 15:10:00. Your transaction number is ONE1ETB234. Thank you.',
  }, { 'x-device-key': pairA2.device_key });
  assert.equal(oneBirrSms.parsed, true);
  assert.equal(oneBirrSms.amount, 1);
  const oneBirrVerify = await J(`/api/v1/payments/${oneBirrPay.id}/verify`, { transaction_id: 'ONE1ETB234' }, { Authorization: `Bearer ${pA2.secret_key}` });
  assert.equal(oneBirrVerify.ok, true);
  assert.equal(oneBirrVerify.code, 'confirmed');
  assert.equal(oneBirrVerify.status, 'confirmed');

  rx2.close();
  console.log('✓ /api/v1 alias, X-API-Key, public config, ping, OpenAPI, idempotency, sandbox simulate, webhook resend, 1.00 ETB flow & project SMS isolation work');

  console.log('\nALL TESTS PASSED');
  srv.close();
  rx.close();
  await db.close();
  process.exit(0);
})().catch(async (e) => {
  console.error('FAILED', e);
  await db.close();
  process.exit(1);
});
