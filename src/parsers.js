// SMS parsers. Each provider: which sender IDs it uses + how to read amount / txn number.
// IMPORTANT: bank SMS formats change. Always test against REAL messages from your phone
// and adjust the regexes below.

const AMOUNT_PREFIX = /\b(?:ETB|Birr)\s*([\d,]+(?:\.\d{1,2})?)\b/i;
const AMOUNT_SUFFIX = /\b([\d,]+(?:\.\d{1,2})?)\s*(?:ETB|Birr)\b/i;
const CREDIT_WORDS = /\b(received|credited|deposited)\b/i;
const DEBIT_WORDS = /\b(transferred|debited|withdrawn|sent\s+to|paid\s+to)\b/i;

function extractAmount(body) {
  const pre = body.match(AMOUNT_PREFIX);
  const suf = body.match(AMOUNT_SUFFIX);
  if (pre && suf) {
    return toNum(pre.index <= suf.index ? pre[1] : suf[1]);
  }
  const m = pre || suf;
  return m ? toNum(m[1]) : null;
}

export const providers = [
  {
    name: 'telebirr',
    senders: [/^127$/, /telebirr/i],
    parse(body) {
      if (DEBIT_WORDS.test(body) || !CREDIT_WORDS.test(body)) return null;
      const amount = extractAmount(body);
      const txn = body.match(/transaction\s*(?:number|no\.?|id)\s*(?:is|:)?\s*([A-Z0-9]{8,})/i);
      const payer = body.match(/from\s+(.+?)\s*(?:\(|on\s|\.)/i);
      if (amount === null || !txn) return null;
      return { txnId: txn[1], amount, payer: payer && payer[1].trim() };
    },
  },
  {
    name: 'cbe',
    senders: [/^CBE/i, /commercial\s*bank/i],
    parse(body) {
      if (DEBIT_WORDS.test(body) || !CREDIT_WORDS.test(body)) return null;
      const amount = extractAmount(body);
      const txn = body.match(/ref(?:erence)?\s*(?:no\.?|number|id)?\s*[:\-]?\s*(FT[A-Z0-9]{8,}|[A-Z0-9]{9,})/i);
      const payer = body.match(/from\s+(.+?)\s*(?:,|on\s|\.)/i);
      if (amount === null || !txn) return null;
      return { txnId: txn[1], amount, payer: payer && payer[1].trim() };
    },
  },
  {
    // Fallback for any other sender you whitelist or add later
    name: 'generic',
    senders: [],
    parse(body) {
      if (DEBIT_WORDS.test(body) || !CREDIT_WORDS.test(body)) return null;
      const amount = extractAmount(body);
      const txn = body.match(/(?:transaction|txn|ref(?:erence)?|receipt)\s*(?:number|no\.?|id)?\s*(?:is|:|-)?\s*([A-Z0-9]{8,})/i);
      if (amount === null || !txn) return null;
      return { txnId: txn[1], amount, payer: null };
    },
  },
];

function toNum(s) {
  return parseFloat(String(s).replace(/,/g, ''));
}

export const normalizeTxn = (t) => String(t || '').replace(/\s+/g, '').toUpperCase();

export function parseSms(sender, body) {
  const s = String(sender || '').trim();
  const known = providers.find((p) => p.senders.some((r) => r.test(s)));
  const candidates = known ? [known] : [providers.find((p) => p.name === 'generic')];
  for (const p of candidates) {
    const r = p.parse(String(body || ''));
    if (r) return { provider: p.name, txnId: normalizeTxn(r.txnId), amount: r.amount, payer: r.payer };
  }
  return null;
}
