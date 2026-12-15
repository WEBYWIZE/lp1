import crypto from 'crypto';

// Authoritative server-side program configuration
export const PAYU_AMOUNT_INR = 27;
export const PAYU_AMOUNT_STR = '27.00';
export const PAYU_CURRENCY = 'INR';
export const PAYU_PRODUCT_INFO =
  'SCALYZE Hiring Program - Meta Ads and Claude AI Intro Training';
export const PAYU_PROGRAM_TITLE =
  'SCALYZE Hiring & Meta Ads + Claude AI Training';
export const PAYU_ACCESS_URL = 'https://portal.scalyze.in/intro-training';

export const PAYU_LIVE_CHECKOUT_URL = 'https://secure.payu.in/_payment';
export const PAYU_TEST_CHECKOUT_URL = 'https://test.payu.in/_payment';
export const PAYU_LIVE_VERIFY_URL =
  'https://info.payu.in/merchant/postservice?form=2';
export const PAYU_TEST_VERIFY_URL =
  'https://test.payu.in/merchant/postservice?form=2';

const INIT_TOKEN_TTL_SEC = 2 * 60 * 60; // 2 hours
const RECEIPT_TOKEN_TTL_SEC = 24 * 60 * 60; // 24 hours
const MAX_STORE_SIZE = 500;

export interface PayuEnvConfig {
  key: string;
  salt: string;
  env: 'live' | 'test';
  checkoutUrl: string;
  verifyUrl: string;
}

export interface HeaderReader {
  get(name: string): string | undefined;
}

export interface PayuCheckoutFormFields {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4: string;
  udf5: string;
  surl: string;
  furl: string;
  hash: string;
}

export interface PayuReceipt {
  id: string;
  txnid: string;
  mihpayid: string;
  paymentMode: string;
  bankRefNum: string | null;
  amountInr: number;
  currency: string;
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
  programTitle: string;
  accessUrl: string;
  paidAt: string;
}

interface StoredTransaction {
  txnid: string;
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
  status: 'pending' | 'verified_paid' | 'failed';
  createdAt: string;
  mihpayid?: string;
  paymentMode?: string;
  bankRefNum?: string;
  paidAt?: string;
  errorMessage?: string;
}

const txMemory = new Map<string, StoredTransaction>();
const usedMihpayIds = new Set<string>();

function persistTx(record: StoredTransaction): void {
  if (txMemory.size >= MAX_STORE_SIZE && !txMemory.has(record.txnid)) {
    const oldest = txMemory.keys().next().value;
    if (oldest) txMemory.delete(oldest);
  }
  txMemory.set(record.txnid, record);

  if (record.status === 'verified_paid' && record.mihpayid) {
    if (usedMihpayIds.size >= MAX_STORE_SIZE) {
      const oldestMih = usedMihpayIds.values().next().value;
      if (oldestMih) usedMihpayIds.delete(oldestMih);
    }
    usedMihpayIds.add(record.mihpayid);
  }
}

type NetlifyGlobal = {
  Netlify?: {
    env?: {
      get?: (key: string) => string | undefined;
    };
  };
};

function cleanEnv(raw: string | undefined): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]/g, '');
}

/**
 * Reads runtime server environment variables from Netlify Functions v2 (Netlify.env.get)
 * and standard Node.js process.env without ever exposing values.
 */
function getEnvVar(name: string, literalProcessVal?: string): string {
  try {
    const netlifyEnv = (globalThis as unknown as NetlifyGlobal).Netlify?.env;
    if (netlifyEnv && typeof netlifyEnv.get === 'function') {
      const v = cleanEnv(netlifyEnv.get(name));
      if (v) return v;
    }
  } catch {
    // Not in Netlify runtime
  }

  const fromLiteral = cleanEnv(literalProcessVal);
  if (fromLiteral) return fromLiteral;

  return cleanEnv(process.env[name]);
}

function readPayuSecrets(): { key: string; salt: string } {
  const key =
    getEnvVar('PAYU_MERCHANT_KEY', process.env.PAYU_MERCHANT_KEY) ||
    getEnvVar('PAYU_KEY', process.env.PAYU_KEY);
  const salt =
    getEnvVar('PAYU_MERCHANT_SALT', process.env.PAYU_MERCHANT_SALT) ||
    getEnvVar('PAYU_SALT', process.env.PAYU_SALT);
  return { key, salt };
}

export function getPayuEnvironment(): 'live' | 'test' {
  const raw = (getEnvVar('PAYU_ENV', process.env.PAYU_ENV) || 'live').toLowerCase();
  return raw === 'test' ? 'test' : 'live';
}

export function loadPayuConfig(): PayuEnvConfig | null {
  const { key, salt } = readPayuSecrets();
  if (!key || !salt) return null;
  const env = getPayuEnvironment();
  return {
    key,
    salt,
    env,
    checkoutUrl: env === 'test' ? PAYU_TEST_CHECKOUT_URL : PAYU_LIVE_CHECKOUT_URL,
    verifyUrl: env === 'test' ? PAYU_TEST_VERIFY_URL : PAYU_LIVE_VERIFY_URL,
  };
}

export function getPayuPublicStatus() {
  const { key, salt } = readPayuSecrets();
  const hasMerchantKey = Boolean(key);
  const hasMerchantSalt = Boolean(salt);

  return {
    configured: hasMerchantKey && hasMerchantSalt,
    hasMerchantKey,
    hasMerchantSalt,
    gateway: 'payu' as const,
    env: getPayuEnvironment(),
    amountInr: PAYU_AMOUNT_INR,
    currency: PAYU_CURRENCY,
  };
}

function sanitizeField(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\|/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

function normalizeIndianPhone(value: unknown): string {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function isValidEmail(email: string): boolean {
  return email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseOrigin(urlStr: string): string | null {
  const trimmed = urlStr.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function originFromHostHeader(headers: HeaderReader): string | null {
  const host = (
    sanitizeField(headers.get('host') || '', 160).split(',')[0] ||
    sanitizeField(headers.get('x-forwarded-host') || '', 160).split(',')[0] ||
    ''
  ).trim();

  if (!host || !/^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) return null;

  const protoHeader = (
    sanitizeField(headers.get('x-forwarded-proto') || '', 32).split(',')[0] || ''
  )
    .trim()
    .toLowerCase();
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  const proto =
    protoHeader === 'https' || protoHeader === 'http'
      ? protoHeader
      : isLocal
        ? 'http'
        : 'https';

  return `${proto}://${host}`;
}

export function resolveBaseUrl(headers: HeaderReader): string {
  const explicit =
    parseOrigin(
      getEnvVar('PAYU_CALLBACK_BASE_URL', process.env.PAYU_CALLBACK_BASE_URL)
    ) || parseOrigin(getEnvVar('SITE_URL', process.env.SITE_URL));
  if (explicit) return explicit;

  const isNetlify = getEnvVar('NETLIFY', process.env.NETLIFY) === 'true';
  const context = getEnvVar('CONTEXT', process.env.CONTEXT);
  const netlifyUrl = parseOrigin(getEnvVar('URL', process.env.URL));
  const deployPrimeUrl = parseOrigin(
    getEnvVar('DEPLOY_PRIME_URL', process.env.DEPLOY_PRIME_URL)
  );
  const appUrl = parseOrigin(getEnvVar('APP_URL', process.env.APP_URL));

  if (isNetlify) {
    const chosen =
      context === 'production'
        ? netlifyUrl || deployPrimeUrl
        : deployPrimeUrl || netlifyUrl;
    if (chosen) return chosen;
  } else {
    const chosen = netlifyUrl || deployPrimeUrl || appUrl;
    if (chosen) return chosen;
  }

  return (
    originFromHostHeader(headers) ||
    `http://localhost:${Number(getEnvVar('PORT', process.env.PORT)) || 3000}`
  );
}

export function getCorsHeaders(headers: HeaderReader): Record<string, string> {
  const out: Record<string, string> = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };

  const reqOrigin = parseOrigin(headers.get('origin') || '');
  if (!reqOrigin) return out;

  const allowed = new Set<string>();
  const candidates = [
    getEnvVar('PAYU_CALLBACK_BASE_URL', process.env.PAYU_CALLBACK_BASE_URL),
    getEnvVar('SITE_URL', process.env.SITE_URL),
    getEnvVar('URL', process.env.URL),
    getEnvVar('DEPLOY_PRIME_URL', process.env.DEPLOY_PRIME_URL),
    getEnvVar('APP_URL', process.env.APP_URL),
    resolveBaseUrl(headers),
    originFromHostHeader(headers) || '',
  ];

  for (const item of candidates) {
    const parsed = parseOrigin(item);
    if (parsed) allowed.add(parsed);
  }

  if (allowed.has(reqOrigin)) {
    out['Access-Control-Allow-Origin'] = reqOrigin;
    out['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    out['Access-Control-Allow-Headers'] = 'Content-Type, Accept';
  }

  return out;
}

function hmacKey(cfg: PayuEnvConfig, scope: string): Buffer {
  return crypto
    .createHmac('sha256', cfg.salt)
    .update(`scalyze:${scope}:${cfg.key}:${cfg.env}`, 'utf8')
    .digest();
}

function signInitUdf3(
  data: {
    txnid: string;
    amount: string;
    email: string;
    udf1: string;
    udf2: string;
  },
  cfg: PayuEnvConfig
): string {
  const ts = Math.floor(Date.now() / 1000);
  const msg = [
    data.txnid,
    Number(data.amount).toFixed(2),
    data.email.toLowerCase(),
    data.udf1,
    data.udf2,
    String(ts),
  ].join('|');
  const mac = crypto
    .createHmac('sha256', hmacKey(cfg, 'init'))
    .update(msg, 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `${ts}.${mac}`;
}

function verifyInitUdf3(
  udf3: string,
  data: {
    txnid: string;
    amount: string;
    email: string;
    udf1: string;
    udf2: string;
  },
  cfg: PayuEnvConfig
): boolean {
  const parts = udf3.trim().split('.');
  if (parts.length !== 2) return false;
  const [tsRaw, receivedMac] = parts;
  if (!/^\d{10,12}$/.test(tsRaw) || !/^[a-f0-9]{32}$/.test(receivedMac)) {
    return false;
  }

  const ts = Number(tsRaw);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || ts > now + 300 || now - ts > INIT_TOKEN_TTL_SEC) {
    return false;
  }

  const msg = [
    data.txnid,
    Number(data.amount).toFixed(2),
    data.email.toLowerCase(),
    data.udf1,
    data.udf2,
    tsRaw,
  ].join('|');
  const expectedMac = crypto
    .createHmac('sha256', hmacKey(cfg, 'init'))
    .update(msg, 'utf8')
    .digest('hex')
    .slice(0, 32);

  const a = Buffer.from(expectedMac, 'hex');
  const b = Buffer.from(receivedMac, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createReceiptToken(
  receipt: PayuReceipt,
  cfg: PayuEnvConfig
): string {
  const body = Buffer.from(
    JSON.stringify({
      v: 1,
      exp: Math.floor(Date.now() / 1000) + RECEIPT_TOKEN_TTL_SEC,
      receipt,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', hmacKey(cfg, 'receipt'))
    .update(body, 'utf8')
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyReceiptToken(
  token: string,
  expectedTxnid: string,
  cfg: PayuEnvConfig
): PayuReceipt | null {
  const trimmed = token.trim();
  const dot = trimmed.indexOf('.');
  if (dot <= 0 || dot === trimmed.length - 1) return null;

  const body = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  const expectedSig = crypto
    .createHmac('sha256', hmacKey(cfg, 'receipt'))
    .update(body, 'utf8')
    .digest('base64url');

  const a = Buffer.from(expectedSig, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as { v?: number; exp?: number; receipt?: PayuReceipt };

    if (
      parsed.v !== 1 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000) ||
      !parsed.receipt ||
      parsed.receipt.txnid !== expectedTxnid
    ) {
      return null;
    }
    return parsed.receipt;
  } catch {
    return null;
  }
}

/**
 * Official PayU India Hosted Checkout Forward SHA-512 Hash:
 * sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)
 * Exactly 16 pipe separators (17 fields).
 */
export function generatePayuForwardHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4: string;
  udf5: string;
  salt: string;
}): string {
  const hashString = [
    params.key,
    params.txnid,
    params.amount,
    params.productinfo,
    params.firstname,
    params.email,
    params.udf1,
    params.udf2,
    params.udf3,
    params.udf4,
    params.udf5,
    '',
    '',
    '',
    '',
    '',
    params.salt,
  ].join('|');

  return crypto
    .createHash('sha512')
    .update(hashString, 'utf8')
    .digest('hex')
    .toLowerCase();
}

/**
 * Official PayU India Hosted Checkout Reverse SHA-512 Hash Verification:
 * sha512([additionalCharges|]SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)
 */
export function verifyPayuReverseHash(
  payload: Record<string, unknown>,
  salt: string
): boolean {
  const received =
    typeof payload.hash === 'string' ? payload.hash.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{128}$/.test(received)) return false;

  const field = (k: string) =>
    typeof payload[k] === 'string' ? (payload[k] as string) : '';

  const core = [
    salt,
    field('status'),
    '',
    '',
    '',
    '',
    '',
    field('udf5'),
    field('udf4'),
    field('udf3'),
    field('udf2'),
    field('udf1'),
    field('email'),
    field('firstname'),
    field('productinfo'),
    field('amount'),
    field('txnid'),
    field('key'),
  ].join('|');

  const additionalCharges = field('additionalCharges');
  const reverseString = additionalCharges
    ? `${additionalCharges}|${core}`
    : core;

  const expected = crypto
    .createHash('sha512')
    .update(reverseString, 'utf8')
    .digest('hex')
    .toLowerCase();

  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(received, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface PayuVerifyResult {
  reachable: boolean;
  paid: boolean;
  status: 'verified_paid' | 'pending' | 'failed' | 'unknown';
  mihpayid?: string;
  paymentMode?: string;
  bankRefNum?: string;
  firstname?: string;
  email?: string;
  phone?: string;
  errorMessage?: string;
}

export async function verifyWithPayuServer(
  txnid: string,
  cfg: PayuEnvConfig
): Promise<PayuVerifyResult> {
  const command = 'verify_payment';
  const hash = crypto
    .createHash('sha512')
    .update(`${cfg.key}|${command}|${txnid}|${cfg.salt}`, 'utf8')
    .digest('hex')
    .toLowerCase();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);

  try {
    const response = await fetch(cfg.verifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        key: cfg.key,
        command,
        var1: txnid,
        hash,
      }).toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        reachable: false,
        paid: false,
        status: 'unknown',
        errorMessage: 'PayU verification service returned an error.',
      };
    }

    const json = (await response.json().catch(() => null)) as {
      status?: number | string;
      transaction_details?: Record<string, Record<string, unknown>>;
    } | null;

    if (!json || Number(json.status) !== 1 || !json.transaction_details) {
      return {
        reachable: true,
        paid: false,
        status: 'failed',
        errorMessage: 'Transaction was not confirmed by PayU.',
      };
    }

    const tx = json.transaction_details[txnid];
    if (!tx || typeof tx !== 'object') {
      return {
        reachable: true,
        paid: false,
        status: 'failed',
        errorMessage: 'Transaction record not found on PayU.',
      };
    }

    const txStatus = sanitizeField(tx.status, 32).toLowerCase();
    const rawAmt =
      tx.transaction_amount !== undefined && tx.transaction_amount !== ''
        ? Number(tx.transaction_amount)
        : Number(tx.amt);
    const amountOk =
      Number.isFinite(rawAmt) && Math.abs(rawAmt - PAYU_AMOUNT_INR) < 0.01;

    if (txStatus === 'success' && amountOk) {
      return {
        reachable: true,
        paid: true,
        status: 'verified_paid',
        mihpayid: sanitizeField(tx.mihpayid, 64) || undefined,
        paymentMode: sanitizeField(tx.mode, 32) || undefined,
        bankRefNum: sanitizeField(tx.bank_ref_num, 64) || undefined,
        firstname: sanitizeField(tx.firstname, 80) || undefined,
        email: sanitizeField(tx.email, 160).toLowerCase() || undefined,
        phone: normalizeIndianPhone(tx.phone) || undefined,
      };
    }

    if (txStatus === 'pending' || txStatus === 'in progress') {
      return {
        reachable: true,
        paid: false,
        status: 'pending',
        errorMessage: 'Payment is still pending confirmation with PayU.',
      };
    }

    return {
      reachable: true,
      paid: false,
      status: 'failed',
      errorMessage:
        sanitizeField(tx.error_Message, 180) ||
        sanitizeField(tx.field9, 180) ||
        'Payment was not completed on PayU.',
    };
  } catch {
    return {
      reachable: false,
      paid: false,
      status: 'unknown',
      errorMessage: 'Could not reach PayU verification service.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function createPayuInitiation(
  input: Record<string, unknown>,
  headers: HeaderReader
):
  | { ok: true; data: { actionUrl: string; fields: PayuCheckoutFormFields } }
  | { ok: false; status: number; code?: string; error: string } {
  const cfg = loadPayuConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      code: 'GATEWAY_NOT_CONFIGURED',
      error:
        'PayU credentials are not configured yet. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in your server environment variables and redeploy.',
    };
  }

  const firstname = sanitizeField(input.name, 80);
  const email = sanitizeField(input.email, 160).toLowerCase();
  const phone = normalizeIndianPhone(input.phone);
  const hasLaptop = Boolean(input.hasLaptop);

  if (firstname.length < 2) {
    return { ok: false, status: 400, error: 'Please enter your full name.' };
  }
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter a valid 10-digit WhatsApp / Mobile number.',
    };
  }
  if (!isValidEmail(email)) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter a valid email address.',
    };
  }
  if (!hasLaptop) {
    return {
      ok: false,
      status: 400,
      error:
        'A laptop is required for practical training and live client projects.',
    };
  }

  const txnid = `SCZ${Date.now().toString(36).toUpperCase()}${crypto
    .randomBytes(5)
    .toString('hex')
    .toUpperCase()}`;

  const baseUrl = resolveBaseUrl(headers);
  const surl = `${baseUrl}/api/payu/callback/success`;
  const furl = `${baseUrl}/api/payu/callback/failure`;
  const amount = PAYU_AMOUNT_STR;
  const productinfo = PAYU_PRODUCT_INFO;
  const udf1 = 'laptop_confirmed';
  const udf2 = 'scalyze_hiring';
  const udf3 = signInitUdf3({ txnid, amount, email, udf1, udf2 }, cfg);
  const udf4 = '';
  const udf5 = '';

  const hash = generatePayuForwardHash({
    key: cfg.key,
    txnid,
    amount,
    productinfo,
    firstname,
    email,
    udf1,
    udf2,
    udf3,
    udf4,
    udf5,
    salt: cfg.salt,
  });

  console.info('[payu:initiate]', {
    txnid,
    env: cfg.env,
    checkoutUrl: cfg.checkoutUrl,
    amount,
    keyLen: cfg.key.length,
    saltLen: cfg.salt.length,
    hashLen: hash.length,
    surl,
    furl,
  });

  persistTx({
    txnid,
    name: firstname,
    email,
    phone,
    hasLaptop,
    status: 'pending',
    createdAt: new Date().toISOString(),
  });

  return {
    ok: true,
    data: {
      actionUrl: cfg.checkoutUrl,
      fields: {
        key: cfg.key,
        txnid,
        amount,
        productinfo,
        firstname,
        email,
        phone,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        surl,
        furl,
        hash,
      },
    },
  };
}

function toReceipt(record: StoredTransaction): PayuReceipt {
  return {
    id: record.txnid,
    txnid: record.txnid,
    mihpayid: record.mihpayid || record.txnid,
    paymentMode: record.paymentMode || 'PayU',
    bankRefNum: record.bankRefNum || null,
    amountInr: PAYU_AMOUNT_INR,
    currency: PAYU_CURRENCY,
    name: record.name,
    email: record.email,
    phone: record.phone,
    hasLaptop: record.hasLaptop,
    programTitle: PAYU_PROGRAM_TITLE,
    accessUrl: PAYU_ACCESS_URL,
    paidAt: record.paidAt || new Date().toISOString(),
  };
}

export async function handlePayuSuccessCallback(
  body: Record<string, unknown>
): Promise<string> {
  const cfg = loadPayuConfig();
  const txnid = sanitizeField(body.txnid, 64);

  if (!cfg || !txnid || !/^SCZ[A-Z0-9]+$/.test(txnid)) {
    console.warn('[payu:success:rejected]', {
      step: !cfg ? 'missing_config' : 'invalid_txnid',
    });
    return '/?payu_error=invalid_callback';
  }

  const existing = txMemory.get(txnid);
  if (existing && existing.status === 'verified_paid') {
    const token = createReceiptToken(toReceipt(existing), cfg);
    return `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`;
  }

  const reverseHashOk = verifyPayuReverseHash(body, cfg.salt);
  const statusStr =
    typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  const paidAmt = typeof body.amount === 'string' ? Number(body.amount) : NaN;
  const keyOk = typeof body.key === 'string' && body.key === cfg.key;
  const amtOk =
    Number.isFinite(paidAmt) && Math.abs(paidAmt - PAYU_AMOUNT_INR) < 0.01;

  const email = sanitizeField(body.email, 160).toLowerCase();
  const firstname = sanitizeField(body.firstname, 80);
  const phone = normalizeIndianPhone(body.phone);
  const udf1 = sanitizeField(body.udf1, 64);
  const udf2 = sanitizeField(body.udf2, 64);
  const udf3 = sanitizeField(body.udf3, 128);

  const initOk =
    Boolean(existing) ||
    verifyInitUdf3(
      udf3,
      {
        txnid,
        amount: Number.isFinite(paidAmt) ? paidAmt.toFixed(2) : PAYU_AMOUNT_STR,
        email,
        udf1,
        udf2,
      },
      cfg
    );

  if (!reverseHashOk || !keyOk || statusStr !== 'success' || !amtOk || !initOk) {
    const step = !reverseHashOk
      ? 'reverse_hash_mismatch'
      : !keyOk
        ? 'key_mismatch'
        : statusStr !== 'success'
          ? 'non_success_status'
          : !amtOk
            ? 'amount_mismatch'
            : 'initiation_signature_mismatch';

    console.warn('[payu:success:rejected]', { step, txnid, env: cfg.env });
    if (existing) {
      existing.status = 'failed';
      existing.errorMessage = 'Payment verification failed on the server.';
      persistTx(existing);
    }
    return '/?payu_error=verification_failed';
  }

  const serverCheck = await verifyWithPayuServer(txnid, cfg);
  if (serverCheck.reachable && !serverCheck.paid) {
    console.warn('[payu:success:rejected]', {
      step: 'payu_verify_api_rejected',
      txnid,
      env: cfg.env,
      apiStatus: serverCheck.status,
    });
    if (existing) {
      existing.status = 'failed';
      existing.errorMessage =
        serverCheck.errorMessage || 'PayU server did not confirm payment.';
      persistTx(existing);
    }
    return '/?payu_error=verification_failed';
  }

  if (!serverCheck.reachable) {
    console.warn('[payu:success:deferred]', {
      step: 'payu_verify_api_unreachable',
      txnid,
      env: cfg.env,
    });
    return `/?payu_txnid=${encodeURIComponent(txnid)}`;
  }

  const mihpayid =
    serverCheck.mihpayid || sanitizeField(body.mihpayid, 64) || txnid;

  if (mihpayid && usedMihpayIds.has(mihpayid)) {
    console.warn('[payu:success:rejected]', {
      step: 'duplicate_mihpayid',
      txnid,
      env: cfg.env,
    });
    return '/?payu_error=verification_failed';
  }

  const confirmed: StoredTransaction = {
    txnid,
    name: existing?.name || firstname || serverCheck.firstname || 'Candidate',
    email: existing?.email || email || serverCheck.email || '',
    phone: existing?.phone || phone || serverCheck.phone || '',
    hasLaptop: existing ? existing.hasLaptop : udf1 === 'laptop_confirmed',
    status: 'verified_paid',
    createdAt: existing?.createdAt || new Date().toISOString(),
    mihpayid,
    paymentMode:
      serverCheck.paymentMode || sanitizeField(body.mode, 32) || 'PayU',
    bankRefNum:
      serverCheck.bankRefNum || sanitizeField(body.bank_ref_num, 64) || undefined,
    paidAt: new Date().toISOString(),
  };

  persistTx(confirmed);
  const token = createReceiptToken(toReceipt(confirmed), cfg);
  return `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`;
}

export function handlePayuFailureCallback(
  body: Record<string, unknown>
): string {
  const txnid = sanitizeField(body.txnid, 64);
  const reason =
    sanitizeField(body.error_Message, 180) ||
    sanitizeField(body.field9, 180) ||
    'Payment was not completed on PayU.';

  if (txnid && /^SCZ[A-Z0-9]+$/.test(txnid)) {
    const existing = txMemory.get(txnid);
    if (existing && existing.status === 'verified_paid') {
      const cfg = loadPayuConfig();
      if (cfg) {
        const token = createReceiptToken(toReceipt(existing), cfg);
        return `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`;
      }
      return `/?payu_txnid=${encodeURIComponent(txnid)}`;
    }

    if (existing) {
      existing.status = 'failed';
      existing.errorMessage = reason;
      persistTx(existing);
    }

    const payuStatus = sanitizeField(body.status, 32).toLowerCase();
    const errCode =
      payuStatus === 'cancel' || /cancel/i.test(reason)
        ? 'payment_cancelled'
        : 'payment_failed';

    return `/?payu_error=${encodeURIComponent(errCode)}&payu_txnid=${encodeURIComponent(txnid)}`;
  }

  return '/?payu_error=payment_cancelled';
}

export async function verifyPayuTransactionStatus(
  rawTxnid: string,
  rawToken?: string
): Promise<
  | {
      ok: true;
      data: {
        status: 'pending' | 'verified_paid' | 'failed';
        errorMessage: string | null;
        registration: PayuReceipt | null;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const txnid = sanitizeField(rawTxnid, 64);
  if (!/^SCZ[A-Z0-9]+$/.test(txnid)) {
    return { ok: false, status: 400, error: 'Invalid transaction reference.' };
  }

  const cfg = loadPayuConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      error: 'PayU gateway is not configured on the server.',
    };
  }

  if (typeof rawToken === 'string' && rawToken.trim().length > 0) {
    const verifiedReceipt = verifyReceiptToken(rawToken, txnid, cfg);
    if (verifiedReceipt) {
      return {
        ok: true,
        data: {
          status: 'verified_paid',
          errorMessage: null,
          registration: verifiedReceipt,
        },
      };
    }
  }

  const existing = txMemory.get(txnid);
  if (existing && existing.status === 'verified_paid') {
    return {
      ok: true,
      data: {
        status: 'verified_paid',
        errorMessage: null,
        registration: toReceipt(existing),
      },
    };
  }

  const serverCheck = await verifyWithPayuServer(txnid, cfg);
  if (serverCheck.reachable && serverCheck.paid) {
    const confirmed: StoredTransaction = {
      txnid,
      name: existing?.name || serverCheck.firstname || 'Candidate',
      email: existing?.email || serverCheck.email || '',
      phone: existing?.phone || serverCheck.phone || '',
      hasLaptop: existing ? existing.hasLaptop : true,
      status: 'verified_paid',
      createdAt: existing?.createdAt || new Date().toISOString(),
      mihpayid: serverCheck.mihpayid || txnid,
      paymentMode: serverCheck.paymentMode || 'PayU',
      bankRefNum: serverCheck.bankRefNum,
      paidAt: existing?.paidAt || new Date().toISOString(),
    };
    persistTx(confirmed);
    return {
      ok: true,
      data: {
        status: 'verified_paid',
        errorMessage: null,
        registration: toReceipt(confirmed),
      },
    };
  }

  if (serverCheck.reachable && serverCheck.status === 'pending') {
    return {
      ok: true,
      data: {
        status: 'pending',
        errorMessage:
          serverCheck.errorMessage ||
          'Payment is still pending confirmation with PayU.',
        registration: null,
      },
    };
  }

  if (existing && existing.status === 'failed') {
    return {
      ok: true,
      data: {
        status: 'failed',
        errorMessage:
          existing.errorMessage || 'PayU payment was not completed.',
        registration: null,
      },
    };
  }

  if (serverCheck.reachable) {
    return {
      ok: true,
      data: {
        status: 'failed',
        errorMessage:
          serverCheck.errorMessage ||
          'Payment could not be confirmed with PayU.',
        registration: null,
      },
    };
  }

  return {
    ok: false,
    status: 502,
    error: 'Could not confirm payment with PayU right now. Please try again.',
  };
}

export function parseRequestPayload(
  rawBody: string,
  contentType: string | undefined
): Record<string, unknown> {
  if (!rawBody) return {};
  const ct = (contentType || '').toLowerCase();

  if (ct.includes('application/json')) {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  const params = new URLSearchParams(rawBody);
  const out: Record<string, unknown> = {};
  params.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}
