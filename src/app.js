import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db, { isUniqueError } from './db.js';
import cfg from './config.js';
import { parseSms } from './parsers.js';
import { verifyPayment } from './verify.js';
import { sendWebhook, deliverWebhookOnce } from './webhook.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const rid = (prefix, bytes = 12) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;

const cleanOptText = (raw, maxLen = 240) => {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  return s ? s.slice(0, maxLen) : null;
};

function formatPaymentAccounts(m) {
  const hasTelebirr = Boolean(m && (m.telebirr_name || m.telebirr_phone));
  const hasCbe = Boolean(m && (m.cbe_name || m.cbe_account));
  return {
    telebirr: hasTelebirr
      ? { name: m.telebirr_name || null, phone: m.telebirr_phone || null }
      : null,
    cbe: hasCbe
      ? { name: m.cbe_name || null, account: m.cbe_account || null }
      : null,
  };
}

function resolveInstructions(m) {
  if (m && m.pay_instructions) return m.pay_instructions;
  if (!m) return null;
  const lines = [];
  if (m.telebirr_phone || m.telebirr_name) {
    const label = [m.telebirr_phone, m.telebirr_name ? `(${m.telebirr_name})` : null]
      .filter(Boolean)
      .join(' ');
    lines.push(`Telebirr: ${label}`);
  }
  if (m.cbe_account || m.cbe_name) {
    const label = [m.cbe_account, m.cbe_name ? `(${m.cbe_name})` : null]
      .filter(Boolean)
      .join(' ');
    lines.push(`CBE: ${label}`);
  }
  return lines.length ? lines.join('\n') : null;
}

const publicPayment = (p, m) => ({
  id: p.id,
  merchant: m.name,
  project_id: p.project_id || null,
  environment: p.project_id ? (m.environment || 'live') : null,
  reference: p.reference,
  amount: p.amount,
  currency: p.currency,
  provider: p.provider,
  status: p.status === 'pending' && Date.now() > p.expires_at ? 'expired' : p.status,
  instructions: resolveInstructions(m),
  payment_accounts: formatPaymentAccounts(m),
  expires_at: p.expires_at,
  confirmed_at: p.confirmed_at,
  return_url: p.return_url,
});

function sanitizeMerchant(m) {
  if (!m) return null;
  const { password_hash, ...rest } = m;
  return {
    ...rest,
    username: m.username || null,
    has_password: Boolean(password_hash),
  };
}

function normalizeUsername(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z0-9._-]{3,40}$/.test(s)) return undefined;
  return s;
}

function hashSecret(raw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(raw), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifySecretHash(raw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const derived = crypto.scryptSync(String(raw || ''), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

const hashSessionToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;

function getLoginBucketKey(req, username) {
  return `${req.ip || 'unknown'}:${username || ''}`;
}

function isLoginRateLimited(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (now > entry.resetAt) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILS;
}

function recordLoginFail(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function merchantPublicProfile(m, devicesCount) {
  return {
    id: m.id,
    name: m.name,
    username: m.username || null,
    telebirr_name: m.telebirr_name || null,
    telebirr_phone: m.telebirr_phone || null,
    cbe_name: m.cbe_name || null,
    cbe_account: m.cbe_account || null,
    pay_instructions: m.pay_instructions || null,
    instructions: resolveInstructions(m),
    payment_accounts: formatPaymentAccounts(m),
    webhook_url: m.webhook_url || null,
    ...(devicesCount !== undefined ? { devices_count: Number(devicesCount) } : {}),
    created_at: m.created_at,
  };
}

function makeProjectKeys(environment = 'live') {
  const env = environment === 'test' ? 'test' : 'live';
  const tag = env === 'test' ? 'TEST' : 'LIVE';
  const public_key = `PV-PUBK_${tag}-${crypto.randomBytes(12).toString('hex')}`;
  const secret_key = `PV-SECK_${tag}-${crypto.randomBytes(16).toString('hex')}`;
  const secret_key_hash = hashSessionToken(secret_key);
  const secret_key_prefix = `${secret_key.slice(0, 18)}…${secret_key.slice(-4)}`;
  return { environment: env, public_key, secret_key, secret_key_hash, secret_key_prefix };
}

function makePairingCode() {
  return `PV-ANDR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

function parseAllowedDeviceIds(raw) {
  if (raw === undefined || raw === null) return null;
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  const cleaned = [];
  for (const part of items) {
    const id = String(part || '').trim();
    if (!id) continue;
    if (id.length < 8 || id.length > 80 || !/^[a-zA-Z0-9._:-]+$/.test(id)) {
      return undefined;
    }
    if (!cleaned.includes(id)) cleaned.push(id);
  }
  return cleaned.length ? cleaned.join(', ') : null;
}

function allowedDeviceIdList(raw) {
  if (!raw) return [];
  return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
}

function isDeviceIdAllowed(project, deviceId) {
  const list = allowedDeviceIdList(project && project.allowed_device_ids);
  if (list.length === 0) return true;
  if (!deviceId) return false;
  return list.includes(String(deviceId).trim());
}

function sanitizeProject(p) {
  if (!p) return null;
  const { secret_key_hash, ...rest } = p;
  return {
    ...rest,
    allowed_device_ids_list: allowedDeviceIdList(p.allowed_device_ids),
  };
}

function effectiveAccountSource(merchant, project) {
  if (!project) return merchant;
  return {
    ...merchant,
    name: project.name || merchant.name,
    telebirr_name: project.telebirr_name || merchant.telebirr_name || null,
    telebirr_phone: project.telebirr_phone || merchant.telebirr_phone || null,
    cbe_name: project.cbe_name || merchant.cbe_name || null,
    cbe_account: project.cbe_account || merchant.cbe_account || null,
    webhook_url: project.webhook_url || merchant.webhook_url || null,
    webhook_secret: project.webhook_url ? project.webhook_secret : (merchant.webhook_secret || project.webhook_secret),
    environment: project.environment || 'live',
  };
}

function isBlockedPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h.endsWith('.internal')) {
    return true;
  }
  if (process.env.NODE_ENV === 'production') {
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true;
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  }
  return false;
}

function validateHttpUrl(raw, { allowEmpty = true } = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return allowEmpty ? null : undefined;
  }
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  if (isBlockedPrivateHost(u.hostname)) return undefined;
  return u.toString();
}

function safeEqualText(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashAdminKey(rawKey) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(rawKey, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyAdminKeyHash(rawKey, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const derived = crypto.scryptSync(String(rawKey || ''), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

async function isAdminAuthorized(providedKey) {
  if (!providedKey) return false;
  if (cfg.adminKey) {
    return safeEqualText(providedKey, cfg.adminKey);
  }
  const row = await db.get("SELECT value FROM app_settings WHERE key = 'admin_key_hash'");
  if (!row) return false;
  return verifyAdminKeyHash(providedKey, row.value);
}

async function upsertSetting(key, value) {
  const now = Date.now();
  const sql = db.isPostgres
    ? 'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at'
    : 'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at';
  await db.run(sql, [key, String(value), now]);
}

async function getAdminCredentialsState() {
  const rows = await db.all(
    "SELECT key, value FROM app_settings WHERE key IN ('admin_key_hash', 'admin_username', 'admin_pass_hash')",
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const dbUser = map.get('admin_username') || null;
  const dbPassHash = map.get('admin_pass_hash') || null;
  const envUser = normalizeUsername(cfg.adminUsername);
  const envUserPassConfigured = Boolean(envUser && cfg.adminPassword);
  return {
    envKeyConfigured: Boolean(cfg.adminKey),
    dbKeyConfigured: Boolean(map.get('admin_key_hash')),
    envUserPassConfigured,
    envUsername: envUser || null,
    dbUserPassConfigured: Boolean(dbUser && dbPassHash),
    dbUsername: dbUser,
    dbPassHash,
  };
}

// ---------- /api/v1 alias so both /api/* and /api/v1/* work identically ----------
app.use((req, _res, next) => {
  if (req.url === '/api/v1' || req.url.startsWith('/api/v1/') || req.url.startsWith('/api/v1?')) {
    req.url = req.url.replace(/^\/api\/v1(?=\/|\?|$)/, '/api');
  }
  if (req.url.startsWith('/api//')) {
    req.url = req.url.replace(/^\/api\/{2,}/, '/api/');
  }
  next();
});

// ---------- CORS ONLY for unauthenticated / public-key endpoints ----------
app.use('/api/public', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Public-Key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use('/api/openapi.json', (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});

function extractApiKey(req) {
  const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (bearer) return bearer;
  const xKey = (req.get('x-api-key') || '').trim();
  if (xKey) return xKey;
  return (req.get('x-secret-key') || '').trim();
}

function extractPublicKey(req) {
  const xPub = (req.get('x-public-key') || '').trim();
  if (xPub) return xPub;
  const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (bearer && bearer.startsWith('PV-PUBK_')) return bearer;
  return '';
}

function requestBaseUrl(req) {
  return `${req.protocol}://${req.get('host')}`;
}

// ---------- auth middleware ----------
const adminAuth = ah(async (req, res, next) => {
  const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (bearer && bearer.startsWith('adm_')) {
    const tokenHash = hashSessionToken(bearer);
    const sess = await db.get('SELECT * FROM admin_sessions WHERE token_hash = ?', [tokenHash]);
    if (!sess || Date.now() > sess.expires_at) {
      if (sess) await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', [tokenHash]);
      return res.status(401).json({ error: 'admin session expired' });
    }
    req.adminSessionHash = tokenHash;
    req.adminUsername = sess.username;
    return next();
  }

  const ok = await isAdminAuthorized(req.get('x-admin-key'));
  if (!ok) return res.status(401).json({ error: 'bad admin key' });
  req.adminUsername = null;
  next();
});

const merchantAuth = ah(async (req, res, next) => {
  const key = extractApiKey(req);
  if (!key) return res.status(401).json({ error: 'invalid api key' });
  if (key.startsWith('PV-PUBK_')) {
    return res.status(401).json({ error: 'Use your secret key (PV-SECK_...) for server-side API endpoints.' });
  }

  // Support project secret keys (PV-SECK_LIVE-... / PV-SECK_TEST-...) stored as SHA-256 hash
  if (key.startsWith('PV-SECK_')) {
    const hash = hashSessionToken(key);
    const proj = await db.get('SELECT * FROM projects WHERE secret_key_hash = ?', [hash]);
    if (!proj) return res.status(401).json({ error: 'invalid api key' });
    if (proj.status === 'pending') {
      return res.status(403).json({ error: 'Project is pending Master Admin approval.' });
    }
    if (proj.status !== 'active') {
      return res.status(403).json({ error: 'Project is suspended.' });
    }
    const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
    if (!m) return res.status(401).json({ error: 'invalid api key' });
    req.merchant = m;
    req.project = proj;
    return next();
  }

  // Legacy merchant-level API key (sk_...)
  const m = await db.get('SELECT * FROM merchants WHERE api_key = ?', [key]);
  if (!m) return res.status(401).json({ error: 'invalid api key' });
  req.merchant = m;
  req.project = null;
  next();
});

const deviceAuth = ah(async (req, res, next) => {
  const key = (req.get('x-device-key') || '').trim();
  const d = key
    ? await db.get('SELECT * FROM devices WHERE device_key = ? AND revoked_at IS NULL', [key])
    : null;
  if (!d) return res.status(401).json({ error: 'invalid device key' });
  let proj = null;
  if (d.project_id) {
    proj = await db.get('SELECT * FROM projects WHERE id = ?', [d.project_id]);
    if (!proj || proj.status !== 'active') {
      return res.status(403).json({ error: 'Project is not active (pending Master Admin approval or suspended).' });
    }
    const hwId = cleanOptText(req.get('x-device-id') || d.hardware_id, 80);
    if (!isDeviceIdAllowed(proj, hwId)) {
      return res.status(403).json({ error: 'Android device ID is not authorized for this project.' });
    }
  }
  const now = Date.now();
  await db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', [now, d.id]);
  req.device = { ...d, last_seen_at: now };
  req.project = proj;
  next();
});

const portalAuth = ah(async (req, res, next) => {
  const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || !token.startsWith('sess_')) {
    return res.status(401).json({ error: 'sign in required' });
  }
  const tokenHash = hashSessionToken(token);
  const sess = await db.get('SELECT * FROM merchant_sessions WHERE token_hash = ?', [tokenHash]);
  if (!sess || Date.now() > sess.expires_at) {
    if (sess) await db.run('DELETE FROM merchant_sessions WHERE token_hash = ?', [tokenHash]);
    return res.status(401).json({ error: 'session expired' });
  }
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [sess.merchant_id]);
  if (!m) return res.status(401).json({ error: 'account not found' });
  req.merchant = m;
  req.sessionHash = tokenHash;
  next();
});

// ---------- admin bootstrap, status & username/passcode login ----------
app.get('/admin/status', ah(async (_req, res) => {
  const st = await getAdminCredentialsState();
  const userPassConfigured = st.dbUserPassConfigured || st.envUserPassConfigured;
  res.json({
    configured: st.envKeyConfigured || st.dbKeyConfigured || userPassConfigured,
    envConfigured: st.envKeyConfigured,
    userPassConfigured,
    storageMode: db.mode,
  });
}));

app.post('/admin/login', ah(async (req, res) => {
  const rawUser = (req.body || {}).username;
  const rawPass = (req.body || {}).password;
  const bucketKey = `adm:${getLoginBucketKey(req, String(rawUser || '').trim().toLowerCase().slice(0, 40))}`;
  if (isLoginRateLimited(bucketKey)) {
    return res.status(429).json({ error: 'Too many failed attempts. Please try again in 15 minutes.' });
  }

  const cleanUsername = normalizeUsername(rawUser);
  const password = rawPass !== undefined && rawPass !== null ? String(rawPass) : '';
  if (!cleanUsername || !password) {
    recordLoginFail(bucketKey);
    return res.status(401).json({ error: 'Invalid username or passcode.' });
  }

  const st = await getAdminCredentialsState();
  let matchedUser = null;
  if (st.dbUserPassConfigured && cleanUsername === st.dbUsername && verifySecretHash(password, st.dbPassHash)) {
    matchedUser = st.dbUsername;
  } else if (
    st.envUserPassConfigured &&
    cleanUsername === st.envUsername &&
    safeEqualText(password, cfg.adminPassword)
  ) {
    matchedUser = st.envUsername;
  }

  if (!matchedUser) {
    recordLoginFail(bucketKey);
    return res.status(401).json({ error: 'Invalid username or passcode.' });
  }

  loginAttempts.delete(bucketKey);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const token = rid('adm', 24);
  const tokenHash = hashSessionToken(token);

  await db.run('DELETE FROM admin_sessions WHERE expires_at < ?', [now]);
  await db.run(
    'INSERT INTO admin_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [tokenHash, matchedUser, now, expiresAt],
  );

  res.json({
    token,
    expires_at: expiresAt,
    username: matchedUser,
  });
}));

app.post('/admin/logout', adminAuth, ah(async (req, res) => {
  if (req.adminSessionHash) {
    await db.run('DELETE FROM admin_sessions WHERE token_hash = ?', [req.adminSessionHash]);
  }
  res.json({ ok: true });
}));

app.get('/admin/account', adminAuth, ah(async (req, res) => {
  const st = await getAdminCredentialsState();
  res.json({
    username: st.dbUsername || st.envUsername || null,
    userPassConfigured: st.dbUserPassConfigured || st.envUserPassConfigured,
    dbUserPassConfigured: st.dbUserPassConfigured,
    envUserPassConfigured: st.envUserPassConfigured,
    envKeyConfigured: st.envKeyConfigured,
    signedInAs: req.adminUsername || 'ADMIN_KEY',
  });
}));

app.post('/admin/credentials', adminAuth, ah(async (req, res) => {
  const { username, password } = req.body || {};
  const cleanUsername = normalizeUsername(username);
  if (!cleanUsername) {
    return res.status(400).json({ error: 'Username must be 3-40 characters (letters, numbers, dot, dash, underscore).' });
  }
  const rawPass = password !== undefined && password !== null ? String(password) : '';
  if (rawPass.length < 8 || rawPass.length > 200) {
    return res.status(400).json({ error: 'Passcode must be at least 8 characters.' });
  }

  await upsertSetting('admin_username', cleanUsername);
  await upsertSetting('admin_pass_hash', hashSecret(rawPass));
  if (req.adminSessionHash) {
    await db.run('DELETE FROM admin_sessions WHERE token_hash != ?', [req.adminSessionHash]);
  } else {
    await db.run('DELETE FROM admin_sessions');
  }
  res.json({ ok: true, username: cleanUsername });
}));

app.post('/admin/bootstrap', ah(async (req, res) => {
  if (cfg.adminKey) {
    return res.status(403).json({ error: 'admin key is configured via environment secret' });
  }
  const key = String((req.body || {}).key || '').trim();
  if (key.length < 8) {
    return res.status(400).json({ error: 'Admin key must be at least 8 characters.' });
  }
  const hash = hashAdminKey(key);
  const now = Date.now();
  const sql = db.isPostgres
    ? "INSERT INTO app_settings (key, value, updated_at) VALUES ('admin_key_hash', ?, ?) ON CONFLICT (key) DO NOTHING"
    : "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('admin_key_hash', ?, ?)";
  const result = await db.run(sql, [hash, now]);
  if (result.changes !== 1) {
    return res.status(403).json({ error: 'admin key already configured' });
  }
  res.status(201).json({ ok: true });
}));

// ---------- admin: set up merchants & phones ----------
app.post('/admin/merchants', adminAuth, ah(async (req, res) => {
  const {
    name,
    username,
    password,
    webhook_url,
    pay_instructions,
    telebirr_name,
    telebirr_phone,
    cbe_name,
    cbe_account,
  } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'name required' });
  const cleanWebhook = validateHttpUrl(webhook_url);
  if (cleanWebhook === undefined) return res.status(400).json({ error: 'invalid webhook_url' });

  const cleanUsername = normalizeUsername(username);
  if (cleanUsername === undefined) {
    return res.status(400).json({ error: 'Username must be 3-40 characters (letters, numbers, dot, dash, underscore).' });
  }
  const rawPass = password !== undefined && password !== null ? String(password) : '';
  if (cleanUsername && rawPass.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters when setting a username.' });
  }
  if (!cleanUsername && rawPass.length > 0) {
    return res.status(400).json({ error: 'Enter a username along with the password.' });
  }

  const m = {
    id: rid('mer', 6),
    name: String(name).trim().slice(0, 120),
    username: cleanUsername,
    password_hash: rawPass ? hashSecret(rawPass) : null,
    api_key: rid('sk', 24),
    webhook_url: cleanWebhook,
    webhook_secret: rid('whsec', 24),
    telebirr_name: cleanOptText(telebirr_name, 120),
    telebirr_phone: cleanOptText(telebirr_phone, 32),
    cbe_name: cleanOptText(cbe_name, 120),
    cbe_account: cleanOptText(cbe_account, 48),
    pay_instructions: cleanOptText(pay_instructions, 600),
    created_at: Date.now(),
  };
  try {
    await db.run(
      `INSERT INTO merchants (
         id, name, username, password_hash, api_key, webhook_url, webhook_secret,
         telebirr_name, telebirr_phone, cbe_name, cbe_account, pay_instructions, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        m.name,
        m.username,
        m.password_hash,
        m.api_key,
        m.webhook_url,
        m.webhook_secret,
        m.telebirr_name,
        m.telebirr_phone,
        m.cbe_name,
        m.cbe_account,
        m.pay_instructions,
        m.created_at,
      ],
    );
  } catch (e) {
    if (isUniqueError(e)) return res.status(409).json({ error: 'That username is already taken.' });
    throw e;
  }
  res.status(201).json(sanitizeMerchant(m));
}));

app.patch('/admin/merchants/:id', adminAuth, ah(async (req, res) => {
  const existing = await db.get('SELECT * FROM merchants WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'merchant not found' });

  const {
    name,
    username,
    password,
    webhook_url,
    pay_instructions,
    telebirr_name,
    telebirr_phone,
    cbe_name,
    cbe_account,
  } = req.body || {};
  const nextName = name !== undefined ? String(name).trim().slice(0, 120) : existing.name;
  if (!nextName) return res.status(400).json({ error: 'name required' });

  const nextWebhook = webhook_url !== undefined ? validateHttpUrl(webhook_url) : existing.webhook_url;
  if (nextWebhook === undefined) return res.status(400).json({ error: 'invalid webhook_url' });

  let nextUsername = existing.username || null;
  if (username !== undefined) {
    const parsedU = normalizeUsername(username);
    if (parsedU === undefined) {
      return res.status(400).json({ error: 'Username must be 3-40 characters (letters, numbers, dot, dash, underscore).' });
    }
    nextUsername = parsedU;
  }

  let nextPassHash = existing.password_hash || null;
  let passChanged = false;
  if (password !== undefined && password !== null && String(password) !== '') {
    const rawPass = String(password);
    if (rawPass.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!nextUsername) {
      return res.status(400).json({ error: 'Set a username before assigning a password.' });
    }
    nextPassHash = hashSecret(rawPass);
    passChanged = true;
  }

  const nextTelebirrName = telebirr_name !== undefined ? cleanOptText(telebirr_name, 120) : existing.telebirr_name;
  const nextTelebirrPhone = telebirr_phone !== undefined ? cleanOptText(telebirr_phone, 32) : existing.telebirr_phone;
  const nextCbeName = cbe_name !== undefined ? cleanOptText(cbe_name, 120) : existing.cbe_name;
  const nextCbeAccount = cbe_account !== undefined ? cleanOptText(cbe_account, 48) : existing.cbe_account;
  const nextInstructions = pay_instructions !== undefined ? cleanOptText(pay_instructions, 600) : existing.pay_instructions;

  try {
    await db.run(
      `UPDATE merchants
       SET name = ?, username = ?, password_hash = ?, webhook_url = ?, telebirr_name = ?,
           telebirr_phone = ?, cbe_name = ?, cbe_account = ?, pay_instructions = ?
       WHERE id = ?`,
      [
        nextName,
        nextUsername,
        nextPassHash,
        nextWebhook,
        nextTelebirrName,
        nextTelebirrPhone,
        nextCbeName,
        nextCbeAccount,
        nextInstructions,
        existing.id,
      ],
    );
  } catch (e) {
    if (isUniqueError(e)) return res.status(409).json({ error: 'That username is already taken.' });
    throw e;
  }

  if (passChanged || !nextUsername) {
    await db.run('DELETE FROM merchant_sessions WHERE merchant_id = ?', [existing.id]);
  }
  const updated = await db.get('SELECT * FROM merchants WHERE id = ?', [existing.id]);
  res.json(sanitizeMerchant(updated));
}));

app.post('/admin/merchants/:id/rotate-keys', adminAuth, ah(async (req, res) => {
  const existing = await db.get('SELECT * FROM merchants WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'merchant not found' });

  const target = String((req.body || {}).target || 'both');
  if (!['api_key', 'webhook_secret', 'both'].includes(target)) {
    return res.status(400).json({ error: 'invalid target' });
  }
  const nextApiKey = target === 'api_key' || target === 'both' ? rid('sk', 24) : existing.api_key;
  const nextSecret = target === 'webhook_secret' || target === 'both' ? rid('whsec', 24) : existing.webhook_secret;

  await db.run('UPDATE merchants SET api_key = ?, webhook_secret = ? WHERE id = ?', [
    nextApiKey,
    nextSecret,
    existing.id,
  ]);
  const updated = await db.get('SELECT * FROM merchants WHERE id = ?', [existing.id]);
  res.json(sanitizeMerchant(updated));
}));

app.post('/admin/merchants/:id/test-webhook', adminAuth, ah(async (req, res) => {
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [req.params.id]);
  if (!m) return res.status(404).json({ error: 'merchant not found' });
  if (!m.webhook_url) return res.status(400).json({ error: 'no webhook_url configured' });
  const result = await deliverWebhookOnce(m, 'webhook.test', {
    id: 'pay_test_sample',
    merchant: m.name,
    amount: 100,
    currency: 'ETB',
    status: 'confirmed',
    payment_accounts: formatPaymentAccounts(m),
  });
  res.json({ ...result, webhook_url: m.webhook_url });
}));

app.post('/admin/devices', adminAuth, ah(async (req, res) => {
  const { merchant_id, name } = req.body || {};
  const exists = merchant_id && await db.get('SELECT 1 AS ok FROM merchants WHERE id = ?', [merchant_id]);
  if (!exists) return res.status(404).json({ error: 'merchant not found' });

  const d = {
    id: rid('dev', 6),
    merchant_id,
    name: cleanOptText(name, 80) || 'Phone',
    device_key: rid('dk', 24),
    revoked_at: null,
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO devices (id, merchant_id, name, device_key, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [d.id, d.merchant_id, d.name, d.device_key, d.revoked_at, d.created_at],
  );
  res.status(201).json(d);
}));

app.post('/admin/devices/:id/revoke', adminAuth, ah(async (req, res) => {
  const d = await db.get('SELECT * FROM devices WHERE id = ?', [req.params.id]);
  if (!d) return res.status(404).json({ error: 'device not found' });
  const now = d.revoked_at || Date.now();
  await db.run('UPDATE devices SET revoked_at = ? WHERE id = ?', [now, d.id]);
  res.json({ ok: true, id: d.id, revoked_at: now });
}));

// ---------- admin: integration projects (approve, suspend, rotate keys, manage devices) ----------
app.get('/admin/projects', adminAuth, ah(async (_req, res) => {
  const rows = await db.all(
    `SELECT p.*, m.name AS merchant_name,
            (SELECT COUNT(*) FROM devices d WHERE d.project_id = p.id AND d.revoked_at IS NULL) AS devices_count
     FROM projects p JOIN merchants m ON m.id = p.merchant_id
     ORDER BY p.created_at DESC`,
  );
  res.json(rows.map((r) => ({ ...sanitizeProject(r), devices_count: Number(r.devices_count || 0) })));
}));

app.post('/admin/projects', adminAuth, ah(async (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Project name is required.' });

  const cleanWebhook = validateHttpUrl(b.webhook_url);
  if (cleanWebhook === undefined) return res.status(400).json({ error: 'Invalid webhook URL.' });
  const cleanReturn = validateHttpUrl(b.return_url);
  if (cleanReturn === undefined) return res.status(400).json({ error: 'Invalid return URL.' });
  const allowedIds = parseAllowedDeviceIds(b.allowed_device_ids);
  if (allowedIds === undefined) {
    return res.status(400).json({ error: 'Allowed Android device IDs must be comma-separated unique IDs (8–80 characters).' });
  }

  const cleanName = String(b.name).trim().slice(0, 120);
  const now = Date.now();
  let m = null;
  if (b.merchant_id) {
    m = await db.get('SELECT * FROM merchants WHERE id = ?', [b.merchant_id]);
    if (!m) return res.status(404).json({ error: 'merchant not found' });
  } else {
    m = {
      id: rid('mer', 6),
      name: cleanName,
      api_key: rid('sk', 24),
      webhook_url: cleanWebhook,
      webhook_secret: rid('whsec', 24),
      telebirr_name: cleanOptText(b.telebirr_name, 120),
      telebirr_phone: cleanOptText(b.telebirr_phone, 32),
      cbe_name: cleanOptText(b.cbe_name, 120),
      cbe_account: cleanOptText(b.cbe_account, 48),
      pay_instructions: null,
      created_at: now,
    };
    await db.run(
      `INSERT INTO merchants (
         id, name, api_key, webhook_url, webhook_secret,
         telebirr_name, telebirr_phone, cbe_name, cbe_account, pay_instructions, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id, m.name, m.api_key, m.webhook_url, m.webhook_secret,
        m.telebirr_name, m.telebirr_phone, m.cbe_name, m.cbe_account, m.pay_instructions, m.created_at,
      ],
    );
  }

  const keys = makeProjectKeys(b.environment);
  const proj = {
    id: rid('proj', 6),
    merchant_id: m.id,
    name: cleanName,
    environment: keys.environment,
    status: 'active',
    public_key: keys.public_key,
    secret_key_hash: keys.secret_key_hash,
    secret_key_prefix: keys.secret_key_prefix,
    webhook_url: cleanWebhook,
    webhook_secret: `PV-WHSEC-${crypto.randomBytes(12).toString('hex')}`,
    return_url: cleanReturn,
    telebirr_name: cleanOptText(b.telebirr_name, 120) || m.telebirr_name || null,
    telebirr_phone: cleanOptText(b.telebirr_phone, 32) || m.telebirr_phone || null,
    cbe_name: cleanOptText(b.cbe_name, 120) || m.cbe_name || null,
    cbe_account: cleanOptText(b.cbe_account, 48) || m.cbe_account || null,
    pairing_code: makePairingCode(),
    allowed_device_ids: allowedIds,
    created_by: req.adminUsername || 'master',
    approved_by: req.adminUsername || 'master',
    approved_at: now,
    created_at: now,
  };
  await db.run(
    `INSERT INTO projects (
       id, merchant_id, name, environment, status, public_key, secret_key_hash, secret_key_prefix,
       webhook_url, webhook_secret, return_url, telebirr_name, telebirr_phone, cbe_name, cbe_account,
       pairing_code, allowed_device_ids, created_by, approved_by, approved_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      proj.id, proj.merchant_id, proj.name, proj.environment, proj.status, proj.public_key,
      proj.secret_key_hash, proj.secret_key_prefix, proj.webhook_url, proj.webhook_secret,
      proj.return_url, proj.telebirr_name, proj.telebirr_phone, proj.cbe_name, proj.cbe_account,
      proj.pairing_code, proj.allowed_device_ids, proj.created_by, proj.approved_by, proj.approved_at,
      proj.created_at,
    ],
  );
  res.status(201).json({
    project: { ...sanitizeProject(proj), merchant_name: m.name },
    secret_key: keys.secret_key,
  });
}));

app.post('/admin/projects/:id/approve', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const now = Date.now();
  const approver = req.adminUsername || 'master';
  await db.run("UPDATE projects SET status = 'active', approved_by = ?, approved_at = ? WHERE id = ?", [
    approver,
    now,
    proj.id,
  ]);
  const updated = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
  res.json(sanitizeProject(updated));
}));

app.post('/admin/projects/:id/suspend', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  await db.run("UPDATE projects SET status = 'suspended' WHERE id = ?", [proj.id]);
  const updated = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
  res.json(sanitizeProject(updated));
}));

app.patch('/admin/projects/:id', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const b = req.body || {};

  const nextName = b.name !== undefined ? String(b.name).trim().slice(0, 120) : proj.name;
  if (!nextName) return res.status(400).json({ error: 'Project name is required.' });
  const nextWebhook = b.webhook_url !== undefined ? validateHttpUrl(b.webhook_url) : proj.webhook_url;
  if (nextWebhook === undefined) return res.status(400).json({ error: 'Invalid webhook URL.' });
  const nextReturn = b.return_url !== undefined ? validateHttpUrl(b.return_url) : proj.return_url;
  if (nextReturn === undefined) return res.status(400).json({ error: 'Invalid return URL.' });
  const nextAllowed = b.allowed_device_ids !== undefined ? parseAllowedDeviceIds(b.allowed_device_ids) : proj.allowed_device_ids;
  if (nextAllowed === undefined) {
    return res.status(400).json({ error: 'Allowed Android device IDs must be comma-separated unique IDs (8–80 characters).' });
  }

  await db.run(
    `UPDATE projects
     SET name = ?, webhook_url = ?, return_url = ?, telebirr_name = ?, telebirr_phone = ?,
         cbe_name = ?, cbe_account = ?, allowed_device_ids = ?
     WHERE id = ?`,
    [
      nextName,
      nextWebhook,
      nextReturn,
      b.telebirr_name !== undefined ? cleanOptText(b.telebirr_name, 120) : proj.telebirr_name,
      b.telebirr_phone !== undefined ? cleanOptText(b.telebirr_phone, 32) : proj.telebirr_phone,
      b.cbe_name !== undefined ? cleanOptText(b.cbe_name, 120) : proj.cbe_name,
      b.cbe_account !== undefined ? cleanOptText(b.cbe_account, 48) : proj.cbe_account,
      nextAllowed,
      proj.id,
    ],
  );
  const updated = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
  res.json(sanitizeProject(updated));
}));

app.post('/admin/projects/:id/rotate-keys', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const target = String((req.body || {}).target || 'secret_key');
  if (!['secret_key', 'webhook_secret', 'pairing_code', 'both'].includes(target)) {
    return res.status(400).json({ error: 'invalid target' });
  }

  let secret_key = undefined;
  let nextHash = proj.secret_key_hash;
  let nextPrefix = proj.secret_key_prefix;
  let nextWh = proj.webhook_secret;
  let nextPair = proj.pairing_code;

  if (target === 'secret_key' || target === 'both') {
    const keys = makeProjectKeys(proj.environment);
    secret_key = keys.secret_key;
    nextHash = keys.secret_key_hash;
    nextPrefix = keys.secret_key_prefix;
  }
  if (target === 'webhook_secret' || target === 'both') {
    nextWh = `PV-WHSEC-${crypto.randomBytes(12).toString('hex')}`;
  }
  if (target === 'pairing_code') {
    nextPair = makePairingCode();
  }

  await db.run(
    'UPDATE projects SET secret_key_hash = ?, secret_key_prefix = ?, webhook_secret = ?, pairing_code = ? WHERE id = ?',
    [nextHash, nextPrefix, nextWh, nextPair, proj.id],
  );
  const updated = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
  res.json({ project: sanitizeProject(updated), ...(secret_key ? { secret_key } : {}) });
}));

app.post('/admin/projects/:id/test-webhook', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  const src = effectiveAccountSource(m, proj);
  if (!src.webhook_url) return res.status(400).json({ error: 'No webhook URL configured on this project.' });
  const result = await deliverWebhookOnce(src, 'webhook.test', {
    id: 'pay_test_sample',
    project_id: proj.id,
    environment: proj.environment,
    merchant: proj.name,
    amount: 100,
    currency: 'ETB',
    status: 'confirmed',
    payment_accounts: formatPaymentAccounts(src),
  });
  res.json({ ...result, webhook_url: src.webhook_url });
}));

app.post('/admin/projects/:id/check', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  res.json(await buildProjectCheck(m, proj, requestBaseUrl(req)));
}));

app.post('/admin/projects/:id/simulate-payment', adminAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ?', [req.params.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  if (proj.environment !== 'test') {
    return res.status(403).json({ error: 'Payment simulation is only allowed in Test Sandbox projects.' });
  }
  const amount = Number((req.body || {}).amount || 100);
  if (!(amount > 0)) return res.status(400).json({ error: 'amount must be > 0' });
  const base = requestBaseUrl(req);
  const created = await createPayment(m, { amount, reference: (req.body || {}).reference || `sim-${Date.now().toString(36)}`, provider: 'telebirr' }, base, proj);
  const simulated = await simulateTestPayment(created.id, m, proj, base);
  res.status(201).json(simulated);
}));

// ---------- payment creation & sandbox helpers ----------
function formatCreatedPayment(p, src, base, project = null, extra = {}) {
  return {
    id: p.id,
    project_id: p.project_id || null,
    environment: project ? project.environment : 'live',
    status: p.status === 'pending' && Date.now() > p.expires_at ? 'expired' : (p.status || 'pending'),
    amount: p.amount,
    currency: p.currency,
    provider: p.provider,
    reference: p.reference,
    txn_id: p.txn_id || null,
    return_url: p.return_url,
    created_at: p.created_at,
    expires_at: p.expires_at,
    confirmed_at: p.confirmed_at || null,
    checkout_url: `${base}/pay/${p.id}`,
    instructions: resolveInstructions(src),
    payment_accounts: formatPaymentAccounts(src),
    ...extra,
  };
}

async function createPayment(merchant, { amount, reference, provider, return_url, metadata, currency }, base, project = null, idempotencyKey = null) {
  const src = effectiveAccountSource(merchant, project);
  const rawIdem = cleanOptText(idempotencyKey, 120);
  const cleanIdem = rawIdem ? (project ? `${project.id}:${rawIdem}` : rawIdem) : null;
  if (cleanIdem) {
    const existing = await db.get(
      'SELECT * FROM payments WHERE merchant_id = ? AND idempotency_key = ?',
      [merchant.id, cleanIdem],
    );
    if (existing) {
      return formatCreatedPayment(existing, src, base, project, { idempotent_replay: true });
    }
  }
  const rawReturn = return_url !== undefined && return_url !== null && String(return_url).trim() !== ''
    ? return_url
    : (project ? project.return_url : null);
  const cleanReturn = validateHttpUrl(rawReturn);
  if (cleanReturn === undefined) {
    const err = new Error('invalid return_url');
    err.status = 400;
    throw err;
  }
  const now = Date.now();
  const p = {
    id: rid('pay'),
    merchant_id: merchant.id,
    project_id: project ? project.id : null,
    idempotency_key: cleanIdem,
    reference: cleanOptText(reference, 120),
    amount: +amount,
    currency: cleanOptText(currency, 10) || 'ETB',
    provider: cleanOptText(provider, 32),
    status: 'pending',
    txn_id: null,
    return_url: cleanReturn,
    metadata: metadata ? JSON.stringify(metadata) : null,
    created_at: now,
    expires_at: now + cfg.paymentTtlMs,
    confirmed_at: null,
  };
  try {
    await db.run(
      `INSERT INTO payments (id, merchant_id, project_id, idempotency_key, reference, amount, currency, provider, return_url, metadata, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.id, p.merchant_id, p.project_id, p.idempotency_key, p.reference, p.amount, p.currency, p.provider, p.return_url, p.metadata, p.created_at, p.expires_at],
    );
  } catch (e) {
    if (cleanIdem && isUniqueError(e)) {
      const existing = await db.get(
        'SELECT * FROM payments WHERE merchant_id = ? AND idempotency_key = ?',
        [merchant.id, cleanIdem],
      );
      if (existing) {
        return formatCreatedPayment(existing, src, base, project, { idempotent_replay: true });
      }
    }
    throw e;
  }
  return formatCreatedPayment(p, src, base, project);
}

async function simulateTestPayment(paymentId, merchant, project, base) {
  const txnId = `TEST${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const now = Date.now();
  await db.run(
    "UPDATE payments SET status = 'confirmed', txn_id = ?, confirmed_at = ? WHERE id = ? AND status = 'pending'",
    [txnId, now, paymentId],
  );
  const updated = await db.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  const src = effectiveAccountSource(merchant, project);
  const payload = publicPayment(updated, src);
  let webhook = null;
  if (src.webhook_url) {
    webhook = await deliverWebhookOnce(src, 'payment.confirmed', { ...payload, txn_id: updated.txn_id, simulated: true });
  }
  return {
    ok: true,
    simulated: true,
    payment: formatCreatedPayment(updated, src, base, project),
    webhook,
  };
}

async function buildProjectCheck(merchant, project, base) {
  const src = effectiveAccountSource(merchant, project);
  const cnt = await db.get(
    'SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND project_id = ? AND revoked_at IS NULL',
    [merchant.id, project.id],
  );
  const activeDevices = Number(cnt?.c || 0);
  const checks = {
    project_active: project.status === 'active',
    receiver_configured: Boolean(src.telebirr_phone || src.cbe_account),
    webhook_configured: Boolean(src.webhook_url),
    return_url_configured: Boolean(project.return_url),
    android_phone_paired: activeDevices > 0,
  };
  return {
    ok: checks.project_active && checks.receiver_configured,
    api_base: `${base}/api/v1`,
    project_id: project.id,
    project_name: project.name,
    environment: project.environment,
    status: project.status,
    active_devices: activeDevices,
    webhook_url: src.webhook_url || null,
    return_url: project.return_url || null,
    payment_accounts: formatPaymentAccounts(src),
    checks,
    server_time: Date.now(),
  };
}

// ---------- admin dashboard API ----------
app.get('/admin/overview', adminAuth, ah(async (_req, res) => {
  const [merchants, devices, projects, payTotal, payConf, smsTotal, smsUnparsed, recentWebhooks] = await Promise.all([
    db.all('SELECT * FROM merchants ORDER BY created_at DESC'),
    db.all('SELECT d.*, m.name AS merchant_name FROM devices d JOIN merchants m ON m.id = d.merchant_id ORDER BY d.created_at DESC'),
    db.all(
      `SELECT p.*, m.name AS merchant_name,
              (SELECT COUNT(*) FROM devices d WHERE d.project_id = p.id AND d.revoked_at IS NULL) AS devices_count
       FROM projects p JOIN merchants m ON m.id = p.merchant_id
       ORDER BY p.created_at DESC`,
    ),
    db.get('SELECT COUNT(*) AS c FROM payments'),
    db.get("SELECT COUNT(*) AS c FROM payments WHERE status = 'confirmed'"),
    db.get('SELECT COUNT(*) AS c FROM sms_messages'),
    db.get('SELECT COUNT(*) AS c FROM sms_messages WHERE parsed = 0'),
    db.all('SELECT w.*, m.name AS merchant_name FROM webhook_deliveries w JOIN merchants m ON m.id = w.merchant_id ORDER BY w.created_at DESC LIMIT 25'),
  ]);
  const cleanProjects = projects.map((p) => ({ ...sanitizeProject(p), devices_count: Number(p.devices_count || 0) }));
  res.json({
    merchants: merchants.map(sanitizeMerchant),
    projects: cleanProjects,
    devices,
    storageMode: db.mode,
    recent_webhooks: recentWebhooks,
    stats: {
      payments_total: Number(payTotal?.c || 0),
      payments_confirmed: Number(payConf?.c || 0),
      sms_total: Number(smsTotal?.c || 0),
      sms_unparsed: Number(smsUnparsed?.c || 0),
      pending_projects: cleanProjects.filter((p) => p.status === 'pending').length,
    },
  });
}));

app.get('/admin/payments', adminAuth, ah(async (_req, res) => {
  const now = Date.now();
  const rows = await db.all(
    'SELECT p.*, m.name AS merchant_name FROM payments p JOIN merchants m ON m.id = p.merchant_id ORDER BY p.created_at DESC LIMIT 200',
  );
  res.json(
    rows.map((p) => ({
      ...p,
      status: p.status === 'pending' && now > p.expires_at ? 'expired' : p.status,
    })),
  );
}));

app.get('/admin/sms', adminAuth, ah(async (_req, res) => {
  const rows = await db.all(
    'SELECT s.*, d.name AS device_name FROM sms_messages s JOIN devices d ON d.id = s.device_id ORDER BY s.received_at DESC LIMIT 200',
  );
  res.json(rows);
}));

app.post('/admin/payments', adminAuth, ah(async (req, res) => {
  const b = req.body || {};
  const m = b.merchant_id && await db.get('SELECT * FROM merchants WHERE id = ?', [b.merchant_id]);
  if (!m) return res.status(404).json({ error: 'merchant not found' });
  if (!(+b.amount > 0)) return res.status(400).json({ error: 'amount must be > 0' });
  try {
    const created = await createPayment(m, b, `${req.protocol}://${req.get('host')}`);
    res.status(201).json(created);
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

app.post('/admin/simulate-sms', adminAuth, ah(async (req, res) => {
  const { device_id, sender, body } = req.body || {};
  const d = device_id && await db.get('SELECT * FROM devices WHERE id = ?', [device_id]);
  if (!d) return res.status(404).json({ error: 'device not found' });
  if (!body) return res.status(400).json({ error: 'body required' });
  res.json(await ingestSms(d, { sender, body, timestamp: Date.now() }));
}));

app.get('/admin', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

// ---------- device (Android app) ----------
app.post('/api/device/pair', ah(async (req, res) => {
  const { pairing_code, device_id, device_name } = req.body || {};
  const code = String(pairing_code || '').trim().toUpperCase();
  const bucketKey = `pair:${req.ip || 'unknown'}`;
  if (isLoginRateLimited(bucketKey)) {
    return res.status(429).json({ error: 'Too many pairing attempts. Please try again in 15 minutes.' });
  }
  if (!code) {
    recordLoginFail(bucketKey);
    return res.status(400).json({ error: 'pairing_code required' });
  }
  const proj = await db.get('SELECT * FROM projects WHERE pairing_code = ?', [code]);
  if (!proj) {
    recordLoginFail(bucketKey);
    return res.status(404).json({ error: 'Invalid pairing code.' });
  }
  if (proj.status === 'pending') {
    return res.status(403).json({ error: 'Project is pending Master Admin approval.' });
  }
  if (proj.status !== 'active') {
    return res.status(403).json({ error: 'Project is suspended.' });
  }

  const hwId = cleanOptText(device_id, 80);
  if (hwId && (hwId.length < 8 || !/^[a-zA-Z0-9._:-]+$/.test(hwId))) {
    return res.status(400).json({ error: 'Invalid device_id format (8–80 chars).' });
  }
  if (!isDeviceIdAllowed(proj, hwId)) {
    return res.status(403).json({ error: 'Android device ID is not authorized for this project.' });
  }

  loginAttempts.delete(bucketKey);
  if (hwId) {
    await db.run(
      'UPDATE devices SET revoked_at = ? WHERE project_id = ? AND hardware_id = ? AND revoked_at IS NULL',
      [Date.now(), proj.id, hwId],
    );
  }
  const d = {
    id: rid('dev', 6),
    merchant_id: proj.merchant_id,
    project_id: proj.id,
    hardware_id: hwId || null,
    name: cleanOptText(device_name, 80) || (hwId ? `Android (${hwId.slice(0, 12)})` : 'Android Phone'),
    device_key: rid('dk', 24),
    revoked_at: null,
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO devices (id, merchant_id, project_id, hardware_id, name, device_key, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [d.id, d.merchant_id, d.project_id, d.hardware_id, d.name, d.device_key, d.revoked_at, d.created_at],
  );
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  const src = effectiveAccountSource(m, proj);
  res.status(201).json({
    ok: true,
    device_key: d.device_key,
    device_id: d.id,
    hardware_id: d.hardware_id,
    project_id: proj.id,
    project_name: proj.name,
    environment: proj.environment,
    merchant_name: m.name,
    telebirr_name: src.telebirr_name || null,
    telebirr_phone: src.telebirr_phone || null,
  });
}));

async function ingestSms(device, { sender, body, timestamp }) {
  const parsed = parseSms(sender, body);
  const row = {
    device_id: device.id,
    merchant_id: device.merchant_id,
    project_id: device.project_id || null,
    sender: cleanOptText(sender, 64),
    body: String(body),
    provider: parsed ? parsed.provider : null,
    txn_id: parsed ? parsed.txnId : null,
    amount: parsed ? parsed.amount : null,
    payer: parsed ? parsed.payer : null,
    sms_time: timestamp ? +timestamp : null,
    received_at: Date.now(),
    parsed: parsed ? 1 : 0,
  };
  try {
    await db.run(
      `INSERT INTO sms_messages (device_id, merchant_id, project_id, sender, body, provider, txn_id, amount, payer, sms_time, received_at, parsed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.device_id,
        row.merchant_id,
        row.project_id,
        row.sender,
        row.body,
        row.provider,
        row.txn_id,
        row.amount,
        row.payer,
        row.sms_time,
        row.received_at,
        row.parsed,
      ],
    );
  } catch (e) {
    if (isUniqueError(e)) return { stored: false, duplicate: true };
    throw e;
  }
  return {
    stored: true,
    parsed: Boolean(parsed),
    provider: row.provider,
    txn_id: row.txn_id,
    amount: row.amount,
  };
}

app.get('/api/device/me', deviceAuth, ah(async (req, res) => {
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [req.device.merchant_id]);
  const proj = req.device.project_id
    ? await db.get('SELECT * FROM projects WHERE id = ?', [req.device.project_id])
    : null;
  const src = effectiveAccountSource(m, proj);
  res.json({
    ok: true,
    server_time: Date.now(),
    device: {
      id: req.device.id,
      name: req.device.name,
      hardware_id: req.device.hardware_id || null,
      project_id: req.device.project_id || null,
      last_seen_at: req.device.last_seen_at,
    },
    project: proj
      ? { id: proj.id, name: proj.name, environment: proj.environment, status: proj.status }
      : null,
    merchant: {
      id: m.id,
      name: src.name,
      telebirr_name: src.telebirr_name || null,
      telebirr_phone: src.telebirr_phone || null,
      cbe_name: src.cbe_name || null,
      cbe_account: src.cbe_account || null,
      payment_accounts: formatPaymentAccounts(src),
    },
  });
}));

app.post('/api/device/heartbeat', deviceAuth, ah(async (req, res) => {
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [req.device.merchant_id]);
  const proj = req.device.project_id
    ? await db.get('SELECT * FROM projects WHERE id = ?', [req.device.project_id])
    : null;
  const src = effectiveAccountSource(m, proj);
  res.json({
    ok: true,
    server_time: Date.now(),
    device: {
      id: req.device.id,
      name: req.device.name,
      hardware_id: req.device.hardware_id || null,
      project_id: req.device.project_id || null,
      last_seen_at: req.device.last_seen_at,
    },
    project: proj
      ? { id: proj.id, name: proj.name, environment: proj.environment, status: proj.status }
      : null,
    merchant: {
      id: m.id,
      name: src.name,
      telebirr_name: src.telebirr_name || null,
      telebirr_phone: src.telebirr_phone || null,
    },
  });
}));

app.post('/api/device/sms', deviceAuth, ah(async (req, res) => {
  const { body } = req.body || {};
  if (!body || !String(body).trim()) return res.status(400).json({ error: 'body required' });
  const r = await ingestSms(req.device, req.body);
  res.status(r.duplicate ? 200 : 201).json(r);
}));

app.post('/api/device/sms/batch', deviceAuth, ah(async (req, res) => {
  const msgs = (req.body || {}).messages;
  if (!Array.isArray(msgs) || msgs.length === 0 || msgs.length > 50) {
    return res.status(400).json({ error: 'messages must be an array of 1 to 50 items' });
  }
  const results = [];
  for (const item of msgs) {
    if (!item || !item.body || !String(item.body).trim()) {
      results.push({ stored: false, error: 'body required' });
      continue;
    }
    results.push(await ingestSms(req.device, item));
  }
  res.status(200).json({ ok: true, count: results.length, results });
}));

// ---------- OpenAPI spec & connection ping ----------
app.get('/api/openapi.json', (req, res) => {
  const base = requestBaseUrl(req);
  res.json({
    openapi: '3.0.3',
    info: {
      title: 'PayVerify SMS Payment API',
      version: '1.0.0',
      description: 'Create Telebirr & CBE checkout links, verify SMS transaction numbers, pair Android forwarding phones, and receive HMAC-signed webhooks.',
    },
    servers: [{ url: `${base}/api/v1`, description: 'Primary API base (also aliased at /api)' }],
    components: {
      securitySchemes: {
        SecretKey: { type: 'http', scheme: 'bearer', description: 'Project secret key (PV-SECK_LIVE-... or PV-SECK_TEST-...)' },
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        PublicKeyHeader: { type: 'apiKey', in: 'header', name: 'X-Public-Key', description: 'Client-safe public key (PV-PUBK_...)' },
        DeviceKeyHeader: { type: 'apiKey', in: 'header', name: 'X-Device-Key' },
      },
    },
    paths: {
      '/ping': { get: { summary: 'Test API key connectivity (accepts secret or public key)' } },
      '/public/config': { get: { summary: 'Read client-safe Telebirr/CBE receiver details using X-Public-Key' } },
      '/public/payments/{id}': { get: { summary: 'Read hosted checkout payment details' } },
      '/public/payments/{id}/status': { get: { summary: 'Poll lightweight payment status' } },
      '/public/payments/{id}/verify': { post: { summary: 'Submit Telebirr/CBE transaction number for confirmation' } },
      '/merchant': {
        get: { summary: 'Get authenticated project/merchant profile & Telebirr details' },
        patch: { summary: 'Update webhook URL or Telebirr/CBE receiver details' },
      },
      '/merchant/test-webhook': { post: { summary: 'Send a signed webhook.test event' } },
      '/merchant/webhooks': { get: { summary: 'List recent webhook delivery logs' } },
      '/payments': {
        get: { summary: 'List/filter payments by reference or status' },
        post: { summary: 'Create a payment checkout link (supports Idempotency-Key header)' },
      },
      '/payments/{id}': { get: { summary: 'Fetch single payment details and checkout_url' } },
      '/payments/{id}/verify': { post: { summary: 'Verify a transaction number server-side' } },
      '/payments/{id}/simulate': { post: { summary: 'Simulate confirmation on Test Sandbox projects only' } },
      '/payments/{id}/resend-webhook': { post: { summary: 'Re-deliver payment.confirmed webhook for a confirmed payment' } },
      '/device/pair': { post: { summary: 'Pair an Android SMS verifier using a project pairing code' } },
      '/device/me': { get: { summary: 'Verify paired Android device key & receiver info' } },
      '/device/heartbeat': { post: { summary: 'Update device last-seen timestamp' } },
      '/device/sms': { post: { summary: 'Submit a single forwarded Telebirr/CBE SMS' } },
      '/device/sms/batch': { post: { summary: 'Submit up to 50 queued SMS messages' } },
    },
  });
});

app.get('/api/ping', ah(async (req, res) => {
  const pubKey = extractPublicKey(req);
  const apiKey = extractApiKey(req);
  if (pubKey) {
    const proj = await db.get('SELECT * FROM projects WHERE public_key = ?', [pubKey]);
    if (!proj) return res.status(401).json({ ok: false, error: 'invalid public key' });
    const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
    const src = effectiveAccountSource(m, proj);
    return res.json({
      ok: proj.status === 'active',
      key_type: 'public',
      api_base: `${requestBaseUrl(req)}/api/v1`,
      project_id: proj.id,
      project_name: proj.name,
      environment: proj.environment,
      status: proj.status,
      payment_accounts: formatPaymentAccounts(src),
      server_time: Date.now(),
    });
  }
  if (!apiKey) return res.status(401).json({ ok: false, error: 'missing api key' });
  let m = null;
  let proj = null;
  if (apiKey.startsWith('PV-SECK_')) {
    proj = await db.get('SELECT * FROM projects WHERE secret_key_hash = ?', [hashSessionToken(apiKey)]);
    if (!proj) return res.status(401).json({ ok: false, error: 'invalid api key' });
    if (proj.status === 'pending') return res.status(403).json({ ok: false, error: 'Project is pending Master Admin approval.' });
    if (proj.status !== 'active') return res.status(403).json({ ok: false, error: 'Project is suspended.' });
    m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  } else {
    m = await db.get('SELECT * FROM merchants WHERE api_key = ?', [apiKey]);
  }
  if (!m) return res.status(401).json({ ok: false, error: 'invalid api key' });
  const src = effectiveAccountSource(m, proj);
  const cnt = proj
    ? await db.get('SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND project_id = ? AND revoked_at IS NULL', [m.id, proj.id])
    : await db.get('SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND revoked_at IS NULL', [m.id]);
  res.json({
    ok: true,
    key_type: 'secret',
    api_base: `${requestBaseUrl(req)}/api/v1`,
    project_id: proj ? proj.id : null,
    project_name: proj ? proj.name : m.name,
    environment: proj ? proj.environment : 'live',
    status: proj ? proj.status : 'active',
    active_devices: Number(cnt?.c || 0),
    webhook_configured: Boolean(src.webhook_url),
    payment_accounts: formatPaymentAccounts(src),
    server_time: Date.now(),
  });
}));

// ---------- merchant API (connected websites / apps call these server-side with Bearer PV-SECK_... or X-API-Key) ----------
app.get('/api/merchant', merchantAuth, ah(async (req, res) => {
  const cnt = req.project
    ? await db.get(
      'SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND project_id = ? AND revoked_at IS NULL',
      [req.merchant.id, req.project.id],
    )
    : await db.get(
      'SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND revoked_at IS NULL',
      [req.merchant.id],
    );
  const src = effectiveAccountSource(req.merchant, req.project);
  const profile = merchantPublicProfile(src, cnt?.c || 0);
  res.json({
    ...profile,
    api_base: `${requestBaseUrl(req)}/api/v1`,
    environment: req.project ? req.project.environment : 'live',
    project: req.project ? sanitizeProject(req.project) : null,
  });
}));

app.patch('/api/merchant', merchantAuth, ah(async (req, res) => {
  const { name, webhook_url, return_url, pay_instructions, telebirr_name, telebirr_phone, cbe_name, cbe_account } = req.body || {};

  if (req.project) {
    const proj = req.project;
    const nextName = name !== undefined ? String(name).trim().slice(0, 120) : proj.name;
    if (!nextName) return res.status(400).json({ error: 'name required' });
    const nextWebhook = webhook_url !== undefined ? validateHttpUrl(webhook_url) : proj.webhook_url;
    if (nextWebhook === undefined) return res.status(400).json({ error: 'invalid webhook_url' });
    const nextReturn = return_url !== undefined ? validateHttpUrl(return_url) : proj.return_url;
    if (nextReturn === undefined) return res.status(400).json({ error: 'invalid return_url' });

    await db.run(
      `UPDATE projects
       SET name = ?, webhook_url = ?, return_url = ?, telebirr_name = ?, telebirr_phone = ?,
           cbe_name = ?, cbe_account = ?
       WHERE id = ?`,
      [
        nextName,
        nextWebhook,
        nextReturn,
        telebirr_name !== undefined ? cleanOptText(telebirr_name, 120) : proj.telebirr_name,
        telebirr_phone !== undefined ? cleanOptText(telebirr_phone, 32) : proj.telebirr_phone,
        cbe_name !== undefined ? cleanOptText(cbe_name, 120) : proj.cbe_name,
        cbe_account !== undefined ? cleanOptText(cbe_account, 48) : proj.cbe_account,
        proj.id,
      ],
    );
    const updatedProj = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
    const src = effectiveAccountSource(req.merchant, updatedProj);
    const cnt = await db.get('SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND project_id = ? AND revoked_at IS NULL', [req.merchant.id, proj.id]);
    return res.json({
      ...merchantPublicProfile(src, cnt?.c || 0),
      environment: updatedProj.environment,
      project: sanitizeProject(updatedProj),
    });
  }

  const existing = req.merchant;
  const nextName = name !== undefined ? String(name).trim().slice(0, 120) : existing.name;
  if (!nextName) return res.status(400).json({ error: 'name required' });

  const nextWebhook = webhook_url !== undefined ? validateHttpUrl(webhook_url) : existing.webhook_url;
  if (nextWebhook === undefined) return res.status(400).json({ error: 'invalid webhook_url' });

  const nextTelebirrName = telebirr_name !== undefined ? cleanOptText(telebirr_name, 120) : existing.telebirr_name;
  const nextTelebirrPhone = telebirr_phone !== undefined ? cleanOptText(telebirr_phone, 32) : existing.telebirr_phone;
  const nextCbeName = cbe_name !== undefined ? cleanOptText(cbe_name, 120) : existing.cbe_name;
  const nextCbeAccount = cbe_account !== undefined ? cleanOptText(cbe_account, 48) : existing.cbe_account;
  const nextInstructions = pay_instructions !== undefined ? cleanOptText(pay_instructions, 600) : existing.pay_instructions;

  await db.run(
    `UPDATE merchants
     SET name = ?, webhook_url = ?, telebirr_name = ?, telebirr_phone = ?,
         cbe_name = ?, cbe_account = ?, pay_instructions = ?
     WHERE id = ?`,
    [
      nextName,
      nextWebhook,
      nextTelebirrName,
      nextTelebirrPhone,
      nextCbeName,
      nextCbeAccount,
      nextInstructions,
      existing.id,
    ],
  );
  const updated = await db.get('SELECT * FROM merchants WHERE id = ?', [existing.id]);
  const cnt = await db.get('SELECT COUNT(*) AS c FROM devices WHERE merchant_id = ? AND revoked_at IS NULL', [existing.id]);
  res.json(merchantPublicProfile(updated, cnt?.c || 0));
}));

app.post('/api/merchant/test-webhook', merchantAuth, ah(async (req, res) => {
  const src = effectiveAccountSource(req.merchant, req.project);
  if (!src.webhook_url) return res.status(400).json({ error: 'no webhook_url configured' });
  const result = await deliverWebhookOnce(src, 'webhook.test', {
    id: 'pay_test_sample',
    merchant: src.name,
    project_id: req.project ? req.project.id : null,
    environment: req.project ? req.project.environment : null,
    amount: 100,
    currency: 'ETB',
    status: 'confirmed',
    payment_accounts: formatPaymentAccounts(src),
  });
  res.json({ ...result, webhook_url: src.webhook_url });
}));

app.get('/api/merchant/webhooks', merchantAuth, ah(async (req, res) => {
  const rows = await db.all(
    'SELECT id, payment_id, event, url, status_code, ok, error, created_at FROM webhook_deliveries WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 50',
    [req.merchant.id],
  );
  res.json(rows.map((r) => ({ ...r, ok: Boolean(r.ok) })));
}));

app.post('/api/payments', merchantAuth, ah(async (req, res) => {
  if (!(+(req.body || {}).amount > 0)) return res.status(400).json({ error: 'amount must be > 0' });
  const idemKey = req.get('idempotency-key') || (req.body || {}).idempotency_key || null;
  try {
    const created = await createPayment(
      req.merchant,
      req.body,
      requestBaseUrl(req),
      req.project || null,
      idemKey,
    );
    res.status(created.idempotent_replay ? 200 : 201).json(created);
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

app.get('/api/payments', merchantAuth, ah(async (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
  const ref = cleanOptText(req.query.reference, 120);
  const statusFilter = cleanOptText(req.query.status, 20);
  const queryProjectId = cleanOptText(req.query.project_id, 64);

  const where = ['merchant_id = ?'];
  const params = [req.merchant.id];
  if (req.project) {
    where.push('project_id = ?');
    params.push(req.project.id);
  } else if (queryProjectId) {
    where.push('project_id = ?');
    params.push(queryProjectId);
  }
  if (ref) {
    where.push('reference = ?');
    params.push(ref);
  }
  const rows = await db.all(
    `SELECT * FROM payments WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
    [...params, limit],
  );
  const base = requestBaseUrl(req);
  const srcCache = new Map();
  const resolveSrc = async (pid) => {
    if (!pid) return req.merchant;
    if (req.project && req.project.id === pid) return effectiveAccountSource(req.merchant, req.project);
    if (!srcCache.has(pid)) {
      const pRow = await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [pid, req.merchant.id]);
      srcCache.set(pid, effectiveAccountSource(req.merchant, pRow || null));
    }
    return srcCache.get(pid);
  };
  let mapped = [];
  for (const p of rows) {
    const src = await resolveSrc(p.project_id);
    mapped.push({
      ...publicPayment(p, src),
      checkout_url: `${base}/pay/${p.id}`,
      txn_id: p.txn_id,
      created_at: p.created_at,
      metadata: p.metadata ? JSON.parse(p.metadata) : null,
    });
  }
  if (statusFilter && ['pending', 'confirmed', 'expired'].includes(statusFilter)) {
    mapped = mapped.filter((p) => p.status === statusFilter);
  }
  res.json(mapped);
}));

app.get('/api/payments/:id', merchantAuth, ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.project && p.project_id !== req.project.id) return res.status(404).json({ error: 'not found' });
  const proj = req.project || (p.project_id ? await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [p.project_id, req.merchant.id]) : null);
  const src = effectiveAccountSource(req.merchant, proj);
  res.json({
    ...publicPayment(p, src),
    checkout_url: `${requestBaseUrl(req)}/pay/${p.id}`,
    txn_id: p.txn_id,
    created_at: p.created_at,
    metadata: p.metadata ? JSON.parse(p.metadata) : null,
  });
}));

// Merchant can also verify server-side (e.g. their own form collects the txn number)
app.post('/api/payments/:id/verify', merchantAuth, ah(async (req, res) => {
  const own = await db.get('SELECT id, project_id FROM payments WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!own) return res.status(404).json({ error: 'not found' });
  if (req.project && own.project_id !== req.project.id) return res.status(404).json({ error: 'not found' });
  const proj = req.project || (own.project_id ? await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [own.project_id, req.merchant.id]) : null);
  res.json(await runVerify(req.params.id, req.body && req.body.transaction_id, req.merchant, proj));
}));

// Simulate confirmation for Test Sandbox projects only (strictly blocked on live projects)
app.post('/api/payments/:id/simulate', merchantAuth, ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.project && p.project_id !== req.project.id) return res.status(404).json({ error: 'not found' });
  const proj = req.project || (p.project_id ? await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [p.project_id, req.merchant.id]) : null);
  if (!proj || proj.environment !== 'test') {
    return res.status(403).json({ error: 'Payment simulation is only allowed in Test Sandbox projects (PV-SECK_TEST-...).' });
  }
  if (p.status === 'confirmed') {
    const src = effectiveAccountSource(req.merchant, proj);
    return res.json({ ok: true, already_confirmed: true, payment: formatCreatedPayment(p, src, requestBaseUrl(req), proj) });
  }
  res.json(await simulateTestPayment(p.id, req.merchant, proj, requestBaseUrl(req)));
}));

// Re-deliver webhook for a confirmed payment
app.post('/api/payments/:id/resend-webhook', merchantAuth, ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.project && p.project_id !== req.project.id) return res.status(404).json({ error: 'not found' });
  if (p.status !== 'confirmed') return res.status(400).json({ error: 'Only confirmed payments can resend webhooks.' });
  const proj = req.project || (p.project_id ? await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [p.project_id, req.merchant.id]) : null);
  const src = effectiveAccountSource(req.merchant, proj);
  if (!src.webhook_url) return res.status(400).json({ error: 'No webhook URL configured.' });
  const result = await deliverWebhookOnce(src, 'payment.confirmed', {
    ...publicPayment(p, src),
    txn_id: p.txn_id,
    resent: true,
  });
  res.json({ ...result, webhook_url: src.webhook_url });
}));

// ---------- unified portal auth (Master Admin or master-provisioned merchant accounts) ----------
app.post('/api/auth/login', ah(async (req, res) => {
  const rawUser = (req.body || {}).username;
  const rawPass = (req.body || {}).password;
  const bucketKey = getLoginBucketKey(req, String(rawUser || '').trim().toLowerCase().slice(0, 40));
  if (isLoginRateLimited(bucketKey)) {
    return res.status(429).json({ error: 'Too many failed attempts. Please try again in 15 minutes.' });
  }

  const cleanUsername = normalizeUsername(rawUser);
  const password = rawPass !== undefined && rawPass !== null ? String(rawPass) : '';
  if (!cleanUsername || !password) {
    recordLoginFail(bucketKey);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  // 1. Check Master Admin credentials (db-stored hashed passcode or env)
  const st = await getAdminCredentialsState();
  let matchedAdmin = null;
  if (st.dbUserPassConfigured && cleanUsername === st.dbUsername && verifySecretHash(password, st.dbPassHash)) {
    matchedAdmin = st.dbUsername;
  } else if (
    st.envUserPassConfigured &&
    cleanUsername === st.envUsername &&
    safeEqualText(password, cfg.adminPassword)
  ) {
    matchedAdmin = st.envUsername;
  }

  if (matchedAdmin) {
    loginAttempts.delete(bucketKey);
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    const token = rid('adm', 24);
    const tokenHash = hashSessionToken(token);

    await db.run('DELETE FROM admin_sessions WHERE expires_at < ?', [now]);
    await db.run(
      'INSERT INTO admin_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [tokenHash, matchedAdmin, now, expiresAt],
    );

    return res.json({
      role: 'admin',
      token,
      expires_at: expiresAt,
      username: matchedAdmin,
    });
  }

  // 2. Check merchant account credentials
  const m = await db.get('SELECT * FROM merchants WHERE username = ?', [cleanUsername]);
  if (!m || !m.password_hash || !verifySecretHash(password, m.password_hash)) {
    recordLoginFail(bucketKey);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  loginAttempts.delete(bucketKey);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const token = rid('sess', 24);
  const tokenHash = hashSessionToken(token);

  await db.run('DELETE FROM merchant_sessions WHERE expires_at < ?', [now]);
  await db.run(
    'INSERT INTO merchant_sessions (token_hash, merchant_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [tokenHash, m.id, now, expiresAt],
  );

  res.json({
    role: 'merchant',
    token,
    expires_at: expiresAt,
    merchant: merchantPublicProfile(m),
  });
}));

app.post('/api/auth/logout', portalAuth, ah(async (req, res) => {
  await db.run('DELETE FROM merchant_sessions WHERE token_hash = ?', [req.sessionHash]);
  res.json({ ok: true });
}));

app.get('/api/auth/me', portalAuth, ah(async (req, res) => {
  res.json({ merchant: merchantPublicProfile(req.merchant) });
}));

// ---------- merchant portal API (strictly scoped to req.merchant.id) ----------
app.get('/api/portal/overview', portalAuth, ah(async (req, res) => {
  const mid = req.merchant.id;
  const now = Date.now();
  const [devices, projects, payments, sms, webhooks, payTotal, payConf, smsTotal, smsUnparsed] = await Promise.all([
    db.all('SELECT * FROM devices WHERE merchant_id = ? ORDER BY created_at DESC', [mid]),
    db.all(
      `SELECT p.*, (SELECT COUNT(*) FROM devices d WHERE d.project_id = p.id AND d.revoked_at IS NULL) AS devices_count
       FROM projects p WHERE p.merchant_id = ? ORDER BY p.created_at DESC`,
      [mid],
    ),
    db.all('SELECT * FROM payments WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 100', [mid]),
    db.all(
      'SELECT s.*, d.name AS device_name FROM sms_messages s JOIN devices d ON d.id = s.device_id WHERE s.merchant_id = ? ORDER BY s.received_at DESC LIMIT 100',
      [mid],
    ),
    db.all(
      'SELECT id, payment_id, event, url, status_code, ok, error, created_at FROM webhook_deliveries WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 25',
      [mid],
    ),
    db.get('SELECT COUNT(*) AS c FROM payments WHERE merchant_id = ?', [mid]),
    db.get("SELECT COUNT(*) AS c FROM payments WHERE merchant_id = ? AND status = 'confirmed'", [mid]),
    db.get('SELECT COUNT(*) AS c FROM sms_messages WHERE merchant_id = ?', [mid]),
    db.get('SELECT COUNT(*) AS c FROM sms_messages WHERE merchant_id = ? AND parsed = 0', [mid]),
  ]);

  const activeDevices = devices.filter((d) => !d.revoked_at).length;

  res.json({
    merchant: sanitizeMerchant(req.merchant),
    projects: projects.map((p) => ({ ...sanitizeProject(p), devices_count: Number(p.devices_count || 0) })),
    storageMode: db.mode,
    stats: {
      payments_total: Number(payTotal?.c || 0),
      payments_confirmed: Number(payConf?.c || 0),
      sms_total: Number(smsTotal?.c || 0),
      sms_unparsed: Number(smsUnparsed?.c || 0),
      active_devices: activeDevices,
    },
    devices,
    payments: payments.map((p) => ({
      ...p,
      status: p.status === 'pending' && now > p.expires_at ? 'expired' : p.status,
    })),
    sms,
    webhooks: webhooks.map((w) => ({ ...w, ok: Boolean(w.ok) })),
  });
}));

// Merchant-initiated integration projects (start Pending Master Approval)
app.post('/api/portal/projects', portalAuth, ah(async (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Project name is required.' });
  const cleanWebhook = validateHttpUrl(b.webhook_url);
  if (cleanWebhook === undefined) return res.status(400).json({ error: 'Invalid webhook URL.' });
  const cleanReturn = validateHttpUrl(b.return_url);
  if (cleanReturn === undefined) return res.status(400).json({ error: 'Invalid return URL.' });
  const allowedIds = parseAllowedDeviceIds(b.allowed_device_ids);
  if (allowedIds === undefined) {
    return res.status(400).json({ error: 'Allowed Android device IDs must be comma-separated unique IDs (8–80 characters).' });
  }

  const keys = makeProjectKeys(b.environment);
  const now = Date.now();
  const proj = {
    id: rid('proj', 6),
    merchant_id: req.merchant.id,
    name: String(b.name).trim().slice(0, 120),
    environment: keys.environment,
    status: 'pending',
    public_key: keys.public_key,
    secret_key_hash: keys.secret_key_hash,
    secret_key_prefix: keys.secret_key_prefix,
    webhook_url: cleanWebhook,
    webhook_secret: `PV-WHSEC-${crypto.randomBytes(12).toString('hex')}`,
    return_url: cleanReturn,
    telebirr_name: cleanOptText(b.telebirr_name, 120) || req.merchant.telebirr_name || null,
    telebirr_phone: cleanOptText(b.telebirr_phone, 32) || req.merchant.telebirr_phone || null,
    cbe_name: cleanOptText(b.cbe_name, 120) || req.merchant.cbe_name || null,
    cbe_account: cleanOptText(b.cbe_account, 48) || req.merchant.cbe_account || null,
    pairing_code: makePairingCode(),
    allowed_device_ids: allowedIds,
    created_by: req.merchant.username || req.merchant.name,
    approved_by: null,
    approved_at: null,
    created_at: now,
  };
  await db.run(
    `INSERT INTO projects (
       id, merchant_id, name, environment, status, public_key, secret_key_hash, secret_key_prefix,
       webhook_url, webhook_secret, return_url, telebirr_name, telebirr_phone, cbe_name, cbe_account,
       pairing_code, allowed_device_ids, created_by, approved_by, approved_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      proj.id, proj.merchant_id, proj.name, proj.environment, proj.status, proj.public_key,
      proj.secret_key_hash, proj.secret_key_prefix, proj.webhook_url, proj.webhook_secret,
      proj.return_url, proj.telebirr_name, proj.telebirr_phone, proj.cbe_name, proj.cbe_account,
      proj.pairing_code, proj.allowed_device_ids, proj.created_by, proj.approved_by, proj.approved_at,
      proj.created_at,
    ],
  );
  res.status(201).json({
    project: sanitizeProject(proj),
    secret_key: keys.secret_key,
  });
}));

app.patch('/api/portal/projects/:id', portalAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const b = req.body || {};

  const nextName = b.name !== undefined ? String(b.name).trim().slice(0, 120) : proj.name;
  if (!nextName) return res.status(400).json({ error: 'Project name is required.' });
  const nextWebhook = b.webhook_url !== undefined ? validateHttpUrl(b.webhook_url) : proj.webhook_url;
  if (nextWebhook === undefined) return res.status(400).json({ error: 'Invalid webhook URL.' });
  const nextReturn = b.return_url !== undefined ? validateHttpUrl(b.return_url) : proj.return_url;
  if (nextReturn === undefined) return res.status(400).json({ error: 'Invalid return URL.' });
  const nextAllowed = b.allowed_device_ids !== undefined ? parseAllowedDeviceIds(b.allowed_device_ids) : proj.allowed_device_ids;
  if (nextAllowed === undefined) {
    return res.status(400).json({ error: 'Allowed Android device IDs must be comma-separated unique IDs (8–80 characters).' });
  }

  await db.run(
    `UPDATE projects
     SET name = ?, webhook_url = ?, return_url = ?, telebirr_name = ?, telebirr_phone = ?,
         cbe_name = ?, cbe_account = ?, allowed_device_ids = ?
     WHERE id = ? AND merchant_id = ?`,
    [
      nextName,
      nextWebhook,
      nextReturn,
      b.telebirr_name !== undefined ? cleanOptText(b.telebirr_name, 120) : proj.telebirr_name,
      b.telebirr_phone !== undefined ? cleanOptText(b.telebirr_phone, 32) : proj.telebirr_phone,
      b.cbe_name !== undefined ? cleanOptText(b.cbe_name, 120) : proj.cbe_name,
      b.cbe_account !== undefined ? cleanOptText(b.cbe_account, 48) : proj.cbe_account,
      nextAllowed,
      proj.id,
      req.merchant.id,
    ],
  );
  const updated = await db.get('SELECT * FROM projects WHERE id = ?', [proj.id]);
  res.json(sanitizeProject(updated));
}));

app.post('/api/portal/projects/:id/test-webhook', portalAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const src = effectiveAccountSource(req.merchant, proj);
  if (!src.webhook_url) return res.status(400).json({ error: 'No webhook URL configured on this project.' });
  const result = await deliverWebhookOnce(src, 'webhook.test', {
    id: 'pay_test_sample',
    project_id: proj.id,
    environment: proj.environment,
    merchant: proj.name,
    amount: 100,
    currency: 'ETB',
    status: 'confirmed',
    payment_accounts: formatPaymentAccounts(src),
  });
  res.json({ ...result, webhook_url: src.webhook_url });
}));

app.post('/api/portal/projects/:id/check', portalAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  res.json(await buildProjectCheck(req.merchant, proj, requestBaseUrl(req)));
}));

app.post('/api/portal/projects/:id/simulate-payment', portalAuth, ah(async (req, res) => {
  const proj = await db.get('SELECT * FROM projects WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  if (proj.environment !== 'test') {
    return res.status(403).json({ error: 'Payment simulation is only allowed in Test Sandbox projects.' });
  }
  const amount = Number((req.body || {}).amount || 100);
  if (!(amount > 0)) return res.status(400).json({ error: 'amount must be > 0' });
  const base = requestBaseUrl(req);
  const created = await createPayment(req.merchant, { amount, reference: (req.body || {}).reference || `sim-${Date.now().toString(36)}`, provider: 'telebirr' }, base, proj);
  res.status(201).json(await simulateTestPayment(created.id, req.merchant, proj, base));
}));

app.patch('/api/portal/settings', portalAuth, ah(async (req, res) => {
  const existing = req.merchant;
  const { name, webhook_url, pay_instructions, telebirr_name, telebirr_phone, cbe_name, cbe_account } = req.body || {};

  const nextName = name !== undefined ? String(name).trim().slice(0, 120) : existing.name;
  if (!nextName) return res.status(400).json({ error: 'name required' });

  const nextWebhook = webhook_url !== undefined ? validateHttpUrl(webhook_url) : existing.webhook_url;
  if (nextWebhook === undefined) return res.status(400).json({ error: 'invalid webhook_url' });

  const nextTelebirrName = telebirr_name !== undefined ? cleanOptText(telebirr_name, 120) : existing.telebirr_name;
  const nextTelebirrPhone = telebirr_phone !== undefined ? cleanOptText(telebirr_phone, 32) : existing.telebirr_phone;
  const nextCbeName = cbe_name !== undefined ? cleanOptText(cbe_name, 120) : existing.cbe_name;
  const nextCbeAccount = cbe_account !== undefined ? cleanOptText(cbe_account, 48) : existing.cbe_account;
  const nextInstructions = pay_instructions !== undefined ? cleanOptText(pay_instructions, 600) : existing.pay_instructions;

  await db.run(
    `UPDATE merchants
     SET name = ?, webhook_url = ?, telebirr_name = ?, telebirr_phone = ?,
         cbe_name = ?, cbe_account = ?, pay_instructions = ?
     WHERE id = ?`,
    [
      nextName,
      nextWebhook,
      nextTelebirrName,
      nextTelebirrPhone,
      nextCbeName,
      nextCbeAccount,
      nextInstructions,
      existing.id,
    ],
  );
  const updated = await db.get('SELECT * FROM merchants WHERE id = ?', [existing.id]);
  res.json(sanitizeMerchant(updated));
}));

app.post('/api/portal/devices', portalAuth, ah(async (req, res) => {
  const { name } = req.body || {};
  const d = {
    id: rid('dev', 6),
    merchant_id: req.merchant.id,
    name: cleanOptText(name, 80) || 'Phone',
    device_key: rid('dk', 24),
    revoked_at: null,
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO devices (id, merchant_id, name, device_key, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [d.id, d.merchant_id, d.name, d.device_key, d.revoked_at, d.created_at],
  );
  res.status(201).json(d);
}));

app.post('/api/portal/devices/:id/revoke', portalAuth, ah(async (req, res) => {
  const d = await db.get('SELECT * FROM devices WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchant.id]);
  if (!d) return res.status(404).json({ error: 'device not found' });
  const now = d.revoked_at || Date.now();
  await db.run('UPDATE devices SET revoked_at = ? WHERE id = ? AND merchant_id = ?', [now, d.id, req.merchant.id]);
  res.json({ ok: true, id: d.id, revoked_at: now });
}));

app.post('/api/portal/payments', portalAuth, ah(async (req, res) => {
  const body = req.body || {};
  if (!(+body.amount > 0)) return res.status(400).json({ error: 'amount must be > 0' });
  let proj = null;
  if (body.project_id) {
    proj = await db.get(
      'SELECT * FROM projects WHERE id = ? AND merchant_id = ?',
      [String(body.project_id).trim(), req.merchant.id],
    );
    if (!proj) return res.status(404).json({ error: 'project not found' });
    if (proj.status !== 'active') {
      return res.status(403).json({
        error: proj.status === 'pending'
          ? 'Project is pending Master Admin approval.'
          : 'Project is suspended.',
      });
    }
  }
  try {
    const created = await createPayment(req.merchant, body, `${req.protocol}://${req.get('host')}`, proj);
    res.status(201).json(created);
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    throw e;
  }
}));

app.post('/api/portal/test-webhook', portalAuth, ah(async (req, res) => {
  if (!req.merchant.webhook_url) return res.status(400).json({ error: 'No webhook URL saved yet.' });
  const result = await deliverWebhookOnce(req.merchant, 'webhook.test', {
    id: 'pay_test_sample',
    merchant: req.merchant.name,
    amount: 100,
    currency: 'ETB',
    status: 'confirmed',
    payment_accounts: formatPaymentAccounts(req.merchant),
  });
  res.json({ ...result, webhook_url: req.merchant.webhook_url });
}));

app.post('/api/portal/simulate-sms', portalAuth, ah(async (req, res) => {
  const { device_id, sender, body } = req.body || {};
  const d = device_id && await db.get('SELECT * FROM devices WHERE id = ? AND merchant_id = ?', [device_id, req.merchant.id]);
  if (!d) return res.status(404).json({ error: 'device not found' });
  if (!body || !String(body).trim()) return res.status(400).json({ error: 'body required' });
  res.json(await ingestSms(d, { sender, body, timestamp: Date.now() }));
}));

app.post('/api/portal/password', portalAuth, ah(async (req, res) => {
  const { current_password, new_password } = req.body || {};
  const cur = current_password !== undefined && current_password !== null ? String(current_password) : '';
  const next = new_password !== undefined && new_password !== null ? String(new_password) : '';
  if (!req.merchant.password_hash || !verifySecretHash(cur, req.merchant.password_hash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }
  if (next.length < 6 || next.length > 200) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }
  await db.run('UPDATE merchants SET password_hash = ? WHERE id = ?', [hashSecret(next), req.merchant.id]);
  await db.run('DELETE FROM merchant_sessions WHERE merchant_id = ? AND token_hash != ?', [
    req.merchant.id,
    req.sessionHash,
  ]);
  res.json({ ok: true });
}));

app.post('/api/portal/rotate-keys', portalAuth, ah(async (req, res) => {
  const target = String((req.body || {}).target || 'both');
  if (!['api_key', 'webhook_secret', 'both'].includes(target)) {
    return res.status(400).json({ error: 'invalid target' });
  }
  const nextApiKey = target === 'api_key' || target === 'both' ? rid('sk', 24) : req.merchant.api_key;
  const nextSecret = target === 'webhook_secret' || target === 'both' ? rid('whsec', 24) : req.merchant.webhook_secret;

  await db.run('UPDATE merchants SET api_key = ?, webhook_secret = ? WHERE id = ?', [
    nextApiKey,
    nextSecret,
    req.merchant.id,
  ]);
  const updated = await db.get('SELECT * FROM merchants WHERE id = ?', [req.merchant.id]);
  res.json(sanitizeMerchant(updated));
}));

// ---------- public (customer browser or frontend app using X-Public-Key / unguessable payment id) ----------
app.get('/api/public/config', ah(async (req, res) => {
  const pubKey = extractPublicKey(req);
  if (!pubKey) return res.status(401).json({ error: 'X-Public-Key header required' });
  const proj = await db.get('SELECT * FROM projects WHERE public_key = ?', [pubKey]);
  if (!proj) return res.status(401).json({ error: 'invalid public key' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [proj.merchant_id]);
  const src = effectiveAccountSource(m, proj);
  res.json({
    ok: proj.status === 'active',
    project_id: proj.id,
    name: proj.name,
    environment: proj.environment,
    status: proj.status,
    api_base: `${requestBaseUrl(req)}/api/v1`,
    payment_accounts: formatPaymentAccounts(src),
    instructions: resolveInstructions(src),
  });
}));

app.get('/api/public/payments/:id', ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [p.merchant_id]);
  const proj = p.project_id ? await db.get('SELECT * FROM projects WHERE id = ?', [p.project_id]) : null;
  const src = effectiveAccountSource(m, proj);
  res.json(publicPayment(p, src));
}));

app.get('/api/public/payments/:id/status', ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  const proj = p.project_id ? await db.get('SELECT environment FROM projects WHERE id = ?', [p.project_id]) : null;
  res.json({
    id: p.id,
    project_id: p.project_id || null,
    environment: proj ? proj.environment : 'live',
    reference: p.reference,
    amount: p.amount,
    currency: p.currency,
    status: p.status === 'pending' && Date.now() > p.expires_at ? 'expired' : p.status,
    confirmed_at: p.confirmed_at,
    expires_at: p.expires_at,
    return_url: p.return_url,
  });
}));

app.post('/api/public/payments/:id/verify', ah(async (req, res) => {
  const p = await db.get('SELECT * FROM payments WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ error: 'not found' });
  const m = await db.get('SELECT * FROM merchants WHERE id = ?', [p.merchant_id]);
  const proj = p.project_id ? await db.get('SELECT * FROM projects WHERE id = ?', [p.project_id]) : null;
  const r = await runVerify(p.id, req.body && req.body.transaction_id, m, proj);
  res.json({ ok: r.ok, code: r.code, message: r.message });
}));

async function runVerify(paymentId, txn, merchant, project = null) {
  const before = await db.get('SELECT status, project_id FROM payments WHERE id = ?', [paymentId]);
  const r = await verifyPayment(paymentId, txn);
  if (r.code === 'confirmed' && before && before.status !== 'confirmed') {
    const proj = project || (before.project_id ? await db.get('SELECT * FROM projects WHERE id = ?', [before.project_id]) : null);
    const src = effectiveAccountSource(merchant, proj);
    sendWebhook(src, 'payment.confirmed', {
      ...publicPayment(r.payment, src),
      txn_id: r.payment.txn_id || null,
    }); // async, not awaited
  }
  return {
    ok: r.ok,
    code: r.code,
    message: r.message,
    status: r.payment ? r.payment.status : undefined,
  };
}

// ---------- hosted checkout page ----------
app.get('/pay/:id', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'pay.html')));
app.get('/health', (_req, res) => res.json({ ok: true, storageMode: db.mode }));

app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid json' });
  }
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

export default app;
