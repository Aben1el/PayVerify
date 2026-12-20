// Unified persistence layer: uses PostgreSQL (DATABASE_URL) when configured,
// with automatic Node.js built-in SQLite fallback for local preview and tests.
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import cfg from './config.js';

const { Pool, types } = pg;
// Ensure PostgreSQL BIGINT (OID 20, used for epoch ms & COUNT(*)) parses as JS Number.
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));

function toPgSql(sql) {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

const PG_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS merchants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    password_hash TEXT,
    api_key TEXT UNIQUE NOT NULL,
    webhook_url TEXT,
    webhook_secret TEXT NOT NULL,
    telebirr_name TEXT,
    telebirr_phone TEXT,
    cbe_name TEXT,
    cbe_account TEXT,
    pay_instructions TEXT,
    created_at BIGINT NOT NULL
  )`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS username TEXT`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS password_hash TEXT`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS telebirr_name TEXT`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS telebirr_phone TEXT`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS cbe_name TEXT`,
  `ALTER TABLE merchants ADD COLUMN IF NOT EXISTS cbe_account TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_merchants_username
    ON merchants(username) WHERE username IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS merchant_sessions (
    token_hash TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ix_sess_merchant ON merchant_sessions(merchant_id)`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ix_adm_sess_exp ON admin_sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    name TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT 'live',
    status TEXT NOT NULL DEFAULT 'pending',
    public_key TEXT UNIQUE NOT NULL,
    secret_key_hash TEXT UNIQUE NOT NULL,
    secret_key_prefix TEXT NOT NULL,
    webhook_url TEXT,
    webhook_secret TEXT NOT NULL,
    return_url TEXT,
    telebirr_name TEXT,
    telebirr_phone TEXT,
    cbe_name TEXT,
    cbe_account TEXT,
    pairing_code TEXT UNIQUE NOT NULL,
    allowed_device_ids TEXT,
    created_by TEXT,
    approved_by TEXT,
    approved_at BIGINT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ix_proj_merchant ON projects(merchant_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS ix_proj_status ON projects(status)`,
  `CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    project_id TEXT,
    hardware_id TEXT,
    name TEXT NOT NULL,
    device_key TEXT UNIQUE NOT NULL,
    last_seen_at BIGINT,
    revoked_at BIGINT,
    created_at BIGINT NOT NULL
  )`,
  `ALTER TABLE devices ADD COLUMN IF NOT EXISTS revoked_at BIGINT`,
  `ALTER TABLE devices ADD COLUMN IF NOT EXISTS project_id TEXT`,
  `ALTER TABLE devices ADD COLUMN IF NOT EXISTS hardware_id TEXT`,
  `CREATE TABLE IF NOT EXISTS sms_messages (
    id SERIAL PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id),
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    sender TEXT,
    body TEXT NOT NULL,
    provider TEXT,
    txn_id TEXT,
    amount DOUBLE PRECISION,
    payer TEXT,
    sms_time BIGINT,
    received_at BIGINT NOT NULL,
    parsed INTEGER NOT NULL DEFAULT 0,
    claimed_payment_id TEXT,
    project_id TEXT
  )`,
  `ALTER TABLE sms_messages ADD COLUMN IF NOT EXISTS project_id TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_sms_txn
    ON sms_messages(merchant_id, provider, txn_id) WHERE txn_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_sms_txn ON sms_messages(merchant_id, txn_id)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    project_id TEXT,
    idempotency_key TEXT,
    reference TEXT,
    amount DOUBLE PRECISION NOT NULL,
    currency TEXT NOT NULL DEFAULT 'ETB',
    provider TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    txn_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    return_url TEXT,
    metadata TEXT,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    confirmed_at BIGINT
  )`,
  `ALTER TABLE payments ADD COLUMN IF NOT EXISTS project_id TEXT`,
  `ALTER TABLE payments ADD COLUMN IF NOT EXISTS idempotency_key TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_idem
    ON payments(merchant_id, idempotency_key) WHERE idempotency_key IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_pay_merchant ON payments(merchant_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id SERIAL PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    payment_id TEXT,
    event TEXT NOT NULL,
    url TEXT NOT NULL,
    status_code INTEGER,
    ok INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ix_wh_merchant ON webhook_deliveries(merchant_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
];

const SQLITE_SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS merchants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT,
  password_hash TEXT,
  api_key TEXT UNIQUE NOT NULL,
  webhook_url TEXT,
  webhook_secret TEXT NOT NULL,
  telebirr_name TEXT,
  telebirr_phone TEXT,
  cbe_name TEXT,
  cbe_account TEXT,
  pay_instructions TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_merchants_username
  ON merchants(username) WHERE username IS NOT NULL;

CREATE TABLE IF NOT EXISTS merchant_sessions (
  token_hash TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sess_merchant ON merchant_sessions(merchant_id);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_adm_sess_exp ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'live',
  status TEXT NOT NULL DEFAULT 'pending',
  public_key TEXT UNIQUE NOT NULL,
  secret_key_hash TEXT UNIQUE NOT NULL,
  secret_key_prefix TEXT NOT NULL,
  webhook_url TEXT,
  webhook_secret TEXT NOT NULL,
  return_url TEXT,
  telebirr_name TEXT,
  telebirr_phone TEXT,
  cbe_name TEXT,
  cbe_account TEXT,
  pairing_code TEXT UNIQUE NOT NULL,
  allowed_device_ids TEXT,
  created_by TEXT,
  approved_by TEXT,
  approved_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_proj_merchant ON projects(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_proj_status ON projects(status);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  project_id TEXT,
  hardware_id TEXT,
  name TEXT NOT NULL,
  device_key TEXT UNIQUE NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sms_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  project_id TEXT,
  sender TEXT,
  body TEXT NOT NULL,
  provider TEXT,
  txn_id TEXT,
  amount REAL,
  payer TEXT,
  sms_time INTEGER,
  received_at INTEGER NOT NULL,
  parsed INTEGER NOT NULL DEFAULT 0,
  claimed_payment_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sms_txn
  ON sms_messages(merchant_id, provider, txn_id) WHERE txn_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_sms_txn ON sms_messages(merchant_id, txn_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  project_id TEXT,
  idempotency_key TEXT,
  reference TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'ETB',
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  txn_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  return_url TEXT,
  metadata TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_idem
  ON payments(merchant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_pay_merchant ON payments(merchant_id, created_at);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  payment_id TEXT,
  event TEXT NOT NULL,
  url TEXT NOT NULL,
  status_code INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_wh_merchant ON webhook_deliveries(merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

function migrateSqlite(conn) {
  const merchantCols = new Set(conn.prepare('PRAGMA table_info(merchants)').all().map((r) => r.name));
  for (const col of ['username', 'password_hash', 'telebirr_name', 'telebirr_phone', 'cbe_name', 'cbe_account']) {
    if (!merchantCols.has(col)) {
      conn.exec(`ALTER TABLE merchants ADD COLUMN ${col} TEXT`);
    }
  }
  conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_merchants_username ON merchants(username) WHERE username IS NOT NULL');
  conn.exec(`CREATE TABLE IF NOT EXISTS merchant_sessions (
    token_hash TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  conn.exec('CREATE INDEX IF NOT EXISTS ix_sess_merchant ON merchant_sessions(merchant_id)');
  conn.exec(`CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  conn.exec('CREATE INDEX IF NOT EXISTS ix_adm_sess_exp ON admin_sessions(expires_at)');
  conn.exec(`CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    merchant_id TEXT NOT NULL REFERENCES merchants(id),
    name TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT 'live',
    status TEXT NOT NULL DEFAULT 'pending',
    public_key TEXT UNIQUE NOT NULL,
    secret_key_hash TEXT UNIQUE NOT NULL,
    secret_key_prefix TEXT NOT NULL,
    webhook_url TEXT,
    webhook_secret TEXT NOT NULL,
    return_url TEXT,
    telebirr_name TEXT,
    telebirr_phone TEXT,
    cbe_name TEXT,
    cbe_account TEXT,
    pairing_code TEXT UNIQUE NOT NULL,
    allowed_device_ids TEXT,
    created_by TEXT,
    approved_by TEXT,
    approved_at INTEGER,
    created_at INTEGER NOT NULL
  )`);
  conn.exec('CREATE INDEX IF NOT EXISTS ix_proj_merchant ON projects(merchant_id, created_at DESC)');
  conn.exec('CREATE INDEX IF NOT EXISTS ix_proj_status ON projects(status)');
  const deviceCols = new Set(conn.prepare('PRAGMA table_info(devices)').all().map((r) => r.name));
  for (const col of ['revoked_at', 'project_id', 'hardware_id']) {
    if (!deviceCols.has(col)) {
      conn.exec(`ALTER TABLE devices ADD COLUMN ${col} ${col === 'revoked_at' ? 'INTEGER' : 'TEXT'}`);
    }
  }
  const smsCols = new Set(conn.prepare('PRAGMA table_info(sms_messages)').all().map((r) => r.name));
  if (!smsCols.has('project_id')) conn.exec('ALTER TABLE sms_messages ADD COLUMN project_id TEXT');
  const payCols = new Set(conn.prepare('PRAGMA table_info(payments)').all().map((r) => r.name));
  if (!payCols.has('project_id')) conn.exec('ALTER TABLE payments ADD COLUMN project_id TEXT');
  if (!payCols.has('idempotency_key')) conn.exec('ALTER TABLE payments ADD COLUMN idempotency_key TEXT');
  conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_idem ON payments(merchant_id, idempotency_key) WHERE idempotency_key IS NOT NULL');
}

let pool = null;
let sqliteDb = null;
let initPromise = null;
let activeMode = null;
let sqliteTxQueue = Promise.resolve();

function usePostgres() {
  return Boolean(cfg.databaseUrl && cfg.dbPath !== ':memory:');
}

function buildPgPool() {
  const url = cfg.databaseUrl;
  const isLocal = url.includes('localhost') || url.includes('127.0.0.1');
  const needsSsl = !isLocal || url.includes('sslmode=require');
  return new Pool({
    connectionString: url,
    ssl: needsSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
}

async function ensureInitialized() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (usePostgres()) {
      activeMode = 'postgres';
      pool = buildPgPool();
      pool.on('error', (err) => console.error('Postgres idle client error:', err));
      for (const stmt of PG_SCHEMA) {
        await pool.query(stmt);
      }
    } else {
      activeMode = 'sqlite';
      sqliteDb = new DatabaseSync(cfg.dbPath);
      sqliteDb.exec(SQLITE_SCHEMA);
      migrateSqlite(sqliteDb);
    }
  })();
  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

function createSqliteCtx(conn) {
  return {
    isPostgres: false,
    async get(sql, params = []) {
      return conn.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return conn.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      const res = conn.prepare(sql).run(...params);
      return {
        changes: Number(res.changes || 0),
        lastInsertRowid: res.lastInsertRowid ?? null,
      };
    },
  };
}

function createPgCtx(clientOrPool) {
  return {
    isPostgres: true,
    async get(sql, params = []) {
      const res = await clientOrPool.query(toPgSql(sql), params);
      return res.rows[0];
    },
    async all(sql, params = []) {
      const res = await clientOrPool.query(toPgSql(sql), params);
      return res.rows;
    },
    async run(sql, params = []) {
      const res = await clientOrPool.query(toPgSql(sql), params);
      return {
        changes: res.rowCount ?? 0,
        lastInsertRowid: res.rows?.[0]?.id ?? null,
      };
    },
  };
}

export function isUniqueError(err) {
  if (!err) return false;
  if (err.code === '23505') return true;
  return String(err.message || '').toUpperCase().includes('UNIQUE');
}

const db = {
  get mode() {
    return activeMode || (usePostgres() ? 'postgres' : 'sqlite');
  },
  get isPostgres() {
    return this.mode === 'postgres';
  },
  async init() {
    await ensureInitialized();
  },
  async get(sql, params = []) {
    await ensureInitialized();
    return activeMode === 'postgres'
      ? createPgCtx(pool).get(sql, params)
      : createSqliteCtx(sqliteDb).get(sql, params);
  },
  async all(sql, params = []) {
    await ensureInitialized();
    return activeMode === 'postgres'
      ? createPgCtx(pool).all(sql, params)
      : createSqliteCtx(sqliteDb).all(sql, params);
  },
  async run(sql, params = []) {
    await ensureInitialized();
    return activeMode === 'postgres'
      ? createPgCtx(pool).run(sql, params)
      : createSqliteCtx(sqliteDb).run(sql, params);
  },
  async transaction(fn) {
    await ensureInitialized();
    if (activeMode === 'postgres') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(createPgCtx(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (_) {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    }

    const runInMutex = async () => {
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(createSqliteCtx(sqliteDb));
        sqliteDb.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch (_) {
          // ignore rollback error
        }
        throw err;
      }
    };

    const next = sqliteTxQueue.then(runInMutex, runInMutex);
    sqliteTxQueue = next.catch(() => {});
    return next;
  },
  async close() {
    if (pool) {
      await pool.end();
      pool = null;
    }
    if (sqliteDb) {
      sqliteDb.close();
      sqliteDb = null;
    }
    initPromise = null;
    activeMode = null;
  },
};

export default db;
