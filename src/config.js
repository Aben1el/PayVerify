import 'dotenv/config';

function cleanEnv(val) {
  const s = String(val || '').trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

const cfg = {
  get port() {
    return +process.env.PORT || 3000;
  },
  get adminKey() {
    return cleanEnv(process.env.ADMIN_KEY);
  },
  get adminUsername() {
    return cleanEnv(process.env.ADMIN_USERNAME);
  },
  get adminPassword() {
    return cleanEnv(process.env.ADMIN_PASSWORD);
  },
  get databaseUrl() {
    return cleanEnv(process.env.DATABASE_URL);
  },
  get dbPath() {
    return cleanEnv(process.env.DB_PATH) || './data.db';
  },
  get paymentTtlMs() {
    return (+process.env.PAYMENT_TTL_MIN || 30) * 60000;
  },
  get smsGraceMs() {
    return (+process.env.SMS_GRACE_MIN || 15) * 60000;
  },
  get maxAttempts() {
    return +process.env.MAX_VERIFY_ATTEMPTS || 10;
  },
};

export default cfg;
