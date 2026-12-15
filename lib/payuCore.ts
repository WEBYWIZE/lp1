import crypto from 'crypto';

export const PROGRAM_FEE_INR = 27;
export const PROGRAM_FEE_FIXED = '27.00'; // Authoritative server-side amount for PayU
export const PROGRAM_CURRENCY = 'INR';
export const PRODUCT_INFO =
  'SCALYZE Hiring Program - Meta Ads and Claude AI Intro Training';
export const PROGRAM_TITLE = 'SCALYZE Hiring & Meta Ads + Claude AI Training';
export const ONBOARDING_PORTAL_URL = 'https://portal.scalyze.in/intro-training';

export const PAYU_LIVE_PAYMENT_URL = 'https://secure.payu.in/_payment';
export const PAYU_TEST_PAYMENT_URL = 'https://test.payu.in/_payment';
export const PAYU_LIVE_VERIFY_URL =
  'https://info.payu.in/merchant/postservice?form=2';
export const PAYU_TEST_VERIFY_URL =
  'https://test.payu.in/merchant/postservice?form=2';

const INITIATION_TTL_SECONDS = 60 * 60 * 2; // 2 hours
const RECEIPT_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const DUPLICATE_INITIATE_WINDOW_MS = 10_000; // 10 seconds rapid double-click guard
const MAX_CACHE_ENTRIES = 500;

export interface PayuServerConfig {
  key: string;
  salt: string;
  env: 'live' | 'test';
  actionUrl: string;
  verifyUrl: string;
}

export interface PaidRegistrationPayload {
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

export interface StoredTxRecord {
  txnid: string;
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
  amount: string;
  currency: string;
  status: 'pending' | 'verified_paid' | 'failed';
  createdAt: string;
  mihpayid?: string;
  paymentMode?: string;
  bankRefNum?: string;
  paidAt?: string;
  errorMessage?: string;
}

export interface InitiateOrderResult {
  actionUrl: string;
  fields: {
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
    surl: string;
    furl: string;
    hash: string;
  };
}

export interface RequestHeaderLookup {
  get(name: string): string | undefined;
}

// Warm-instance cache for AI Studio Preview Express & warm Netlify containers
const txStore = new Map<string, StoredTxRecord>();
const confirmedMihpayIds = new Set<string>();
const recentInitiations = new Map<
  string,
  { timestamp: number; result: InitiateOrderResult }
>();

function saveTxRecord(record: StoredTxRecord) {
  if (txStore.size >= MAX_CACHE_ENTRIES && !txStore.has(record.txnid)) {
    const oldestKey = txStore.keys().next().value;
    if (oldestKey) txStore.delete(oldestKey);
  }
  txStore.set(record.txnid, record);
  if (record.status === 'verified_paid' && record.mihpayid) {
    if (confirmedMihpayIds.size >= MAX_CACHE_ENTRIES) {
      const oldestMih = confirmedMihpayIds.values().next().value;
      if (oldestMih) confirmedMihpayIds.delete(oldestMih);
    }
    confirmedMihpayIds.add(record.mihpayid);
  }
}

export function getPayuEnv(): 'live' | 'test' {
  const envRaw = (process.env.PAYU_ENV || 'live').trim().toLowerCase();
  return envRaw === 'test' ? 'test' : 'live';
}

export function getPayuConfig(): PayuServerConfig | null {
  const key = (process.env.PAYU_MERCHANT_KEY || '').trim();
  const salt = (process.env.PAYU_MERCHANT_SALT || '').trim();
  const env = getPayuEnv();

  if (!key || !salt) return null;

  return {
    key,
    salt,
    env,
    actionUrl: env === 'test' ? PAYU_TEST_PAYMENT_URL : PAYU_LIVE_PAYMENT_URL,
    verifyUrl: env === 'test' ? PAYU_TEST_VERIFY_URL : PAYU_LIVE_VERIFY_URL,
  };
}

export function getPublicPayuConfigResponse() {
  const cfg = getPayuConfig();
  return {
    configured: Boolean(cfg),
    gateway: 'payu' as const,
    env: getPayuEnv(),
    amountInr: PROGRAM_FEE_INR,
    currency: PROGRAM_CURRENCY,
  };
}

export function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\|/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

export function isValidEmail(email: string): boolean {
  return email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function sanitizeIndianPhone(value: unknown): string {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

function isValidHttpOrigin(urlStr: string): string | null {
  const trimmed = urlStr.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the authoritative public base URL for PayU surl / furl callbacks.
 * Priority (trusted env vars first to prevent Host header tampering):
 * 1. Explicit PAYU_CALLBACK_BASE_URL or SITE_URL (if configured)
 * 2. Netlify platform env vars (URL in production, DEPLOY_PRIME_URL in previews)
 * 3. AI Studio APP_URL
 * 4. Request host header (local dev / self-hosted fallback)
 */
export function resolvePublicBaseUrl(headers: RequestHeaderLookup): string {
  const explicitOverride =
    isValidHttpOrigin(process.env.PAYU_CALLBACK_BASE_URL || '') ||
    isValidHttpOrigin(process.env.SITE_URL || '');
  if (explicitOverride) {
    return explicitOverride;
  }

  if (process.env.NETLIFY === 'true') {
    const netlifyOrigin =
      process.env.CONTEXT === 'production'
        ? isValidHttpOrigin(process.env.URL || '') ||
          isValidHttpOrigin(process.env.DEPLOY_PRIME_URL || '')
        : isValidHttpOrigin(process.env.DEPLOY_PRIME_URL || '') ||
          isValidHttpOrigin(process.env.URL || '');
    if (netlifyOrigin) {
      return netlifyOrigin;
    }
  } else {
    const platformOrigin =
      isValidHttpOrigin(process.env.URL || '') ||
      isValidHttpOrigin(process.env.DEPLOY_PRIME_URL || '') ||
      isValidHttpOrigin(process.env.APP_URL || '');
    if (platformOrigin) {
      return platformOrigin;
    }
  }

  const directHost = sanitizeText(headers.get('host') || '', 160)
    .split(',')[0]
    .trim();
  const forwardedHost = sanitizeText(headers.get('x-forwarded-host') || '', 160)
    .split(',')[0]
    .trim();
  const candidateHost = directHost || forwardedHost;

  const protoRaw = sanitizeText(headers.get('x-forwarded-proto') || '', 32)
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (candidateHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(candidateHost)) {
    const isLocalHost =
      candidateHost.startsWith('localhost') ||
      candidateHost.startsWith('127.0.0.1');
    const proto =
      protoRaw === 'https' || protoRaw === 'http'
        ? protoRaw
        : isLocalHost
          ? 'http'
          : 'https';
    return `${proto}://${candidateHost}`;
  }

  const port = Number(process.env.PORT) || 3000;
  return `http://localhost:${port}`;
}

/**
 * Builds strict same-origin CORS headers for browser API endpoints (never wildcard '*').
 */
export function buildCorsHeaders(
  headers: RequestHeaderLookup
): Record<string, string> {
  const baseHeaders: Record<string, string> = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };

  const requestOrigin = isValidHttpOrigin(headers.get('origin') || '');
  if (!requestOrigin) {
    return baseHeaders;
  }

  const allowedOrigins = new Set<string>();
  const envCandidates = [
    process.env.PAYU_CALLBACK_BASE_URL,
    process.env.SITE_URL,
    process.env.URL,
    process.env.DEPLOY_PRIME_URL,
    process.env.APP_URL,
  ];
  for (const candidate of envCandidates) {
    const origin = isValidHttpOrigin(candidate || '');
    if (origin) allowedOrigins.add(origin);
  }

  const resolvedSelf = isValidHttpOrigin(resolvePublicBaseUrl(headers));
  if (resolvedSelf) {
    allowedOrigins.add(resolvedSelf);
  }

  if (allowedOrigins.has(requestOrigin)) {
    baseHeaders['Access-Control-Allow-Origin'] = requestOrigin;
    baseHeaders['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    baseHeaders['Access-Control-Allow-Headers'] = 'Content-Type, Accept';
  }

  return baseHeaders;
}

function deriveSigningKey(cfg: PayuServerConfig, purpose: string): Buffer {
  return crypto
    .createHmac('sha256', cfg.salt)
    .update(`scalyze-payu:${purpose}:${cfg.key}:${cfg.env}`)
    .digest();
}

function createInitiationSignature(
  params: {
    txnid: string;
    amount: string;
    email: string;
    udf1: string;
    udf2: string;
  },
  cfg: PayuServerConfig
): string {
  const issuedAtSec = Math.floor(Date.now() / 1000);
  const key = deriveSigningKey(cfg, 'init-v1');
  const message = [
    params.txnid,
    Number(params.amount).toFixed(2),
    params.email.toLowerCase(),
    params.udf1,
    params.udf2,
    String(issuedAtSec),
  ].join('|');
  const mac = crypto
    .createHmac('sha256', key)
    .update(message)
    .digest('hex')
    .slice(0, 32);
  return `${issuedAtSec}.${mac}`;
}

function verifyInitiationSignature(
  udf3: string,
  params: {
    txnid: string;
    amount: string;
    email: string;
    udf1: string;
    udf2: string;
  },
  cfg: PayuServerConfig
): boolean {
  const parts = udf3.trim().split('.');
  if (parts.length !== 2) return false;
  const [issuedAtRaw, receivedMac] = parts;
  if (!/^\d{10,12}$/.test(issuedAtRaw) || !/^[a-f0-9]{32}$/.test(receivedMac)) {
    return false;
  }

  const issuedAtSec = Number(issuedAtRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(issuedAtSec) ||
    issuedAtSec > nowSec + 300 ||
    nowSec - issuedAtSec > INITIATION_TTL_SECONDS
  ) {
    return false;
  }

  const key = deriveSigningKey(cfg, 'init-v1');
  const message = [
    params.txnid,
    Number(params.amount).toFixed(2),
    params.email.toLowerCase(),
    params.udf1,
    params.udf2,
    issuedAtRaw,
  ].join('|');
  const expectedMac = crypto
    .createHmac('sha256', key)
    .update(message)
    .digest('hex')
    .slice(0, 32);

  const expectedBuf = Buffer.from(expectedMac, 'hex');
  const receivedBuf = Buffer.from(receivedMac, 'hex');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Creates a server-signed stateless receipt token for Netlify Functions.
 * Only issued after PayU callback hash + server verification succeed.
 */
export function createSignedReceiptToken(
  registration: PaidRegistrationPayload,
  cfg: PayuServerConfig
): string {
  const payload = {
    v: 1,
    exp: Math.floor(Date.now() / 1000) + RECEIPT_TTL_SECONDS,
    reg: registration,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', deriveSigningKey(cfg, 'receipt-v1'))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedReceiptToken(
  token: string,
  expectedTxnid: string,
  cfg: PayuServerConfig
): PaidRegistrationPayload | null {
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;

  const encoded = trimmed.slice(0, dotIdx);
  const receivedSig = trimmed.slice(dotIdx + 1);
  if (!encoded || !receivedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', deriveSigningKey(cfg, 'receipt-v1'))
    .update(encoded)
    .digest('base64url');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const receivedBuf = Buffer.from(receivedSig, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, receivedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as {
      v?: number;
      exp?: number;
      reg?: PaidRegistrationPayload;
    };
    if (
      parsed.v !== 1 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000) ||
      !parsed.reg ||
      parsed.reg.txnid !== expectedTxnid
    ) {
      return null;
    }
    return parsed.reg;
  } catch {
    return null;
  }
}

/**
 * PayU India SHA-512 Request Hash:
 * sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)
 */
export function computePayuRequestHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4?: string;
  udf5?: string;
  salt: string;
}): string {
  const hashSequence = [
    params.key,
    params.txnid,
    params.amount,
    params.productinfo,
    params.firstname,
    params.email,
    params.udf1,
    params.udf2,
    params.udf3,
    params.udf4 || '',
    params.udf5 || '',
    '',
    '',
    '',
    '',
    '',
    params.salt,
  ].join('|');

  return crypto.createHash('sha512').update(hashSequence).digest('hex');
}

/**
 * PayU India SHA-512 Reverse Response Hash:
 * sha512([additionalCharges|]SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)
 */
export function verifyPayuResponseHash(
  body: Record<string, unknown>,
  salt: string
): boolean {
  const receivedHash =
    typeof body.hash === 'string' ? body.hash.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{128}$/.test(receivedHash)) {
    return false;
  }

  const str = (field: string) =>
    typeof body[field] === 'string' ? (body[field] as string) : '';

  const parts = [
    salt,
    str('status'),
    '',
    '',
    '',
    '',
    '',
    str('udf5'),
    str('udf4'),
    str('udf3'),
    str('udf2'),
    str('udf1'),
    str('email'),
    str('firstname'),
    str('productinfo'),
    str('amount'),
    str('txnid'),
    str('key'),
  ];

  const additionalCharges = str('additionalCharges');
  const reverseSequence = additionalCharges
    ? `${additionalCharges}|${parts.join('|')}`
    : parts.join('|');

  const expectedHex = crypto
    .createHash('sha512')
    .update(reverseSequence)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(receivedHash, 'hex');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

interface PayuVerifyApiResult {
  reachable: boolean;
  verifiedPaid: boolean;
  status: 'verified_paid' | 'failed' | 'pending' | 'unknown';
  mihpayid?: string;
  paymentMode?: string;
  bankRefNum?: string;
  amount?: number;
  firstname?: string;
  email?: string;
  phone?: string;
  errorMessage?: string;
}

/**
 * Calls PayU India's official Server-to-Server verify_payment API
 * to confirm payment settlement directly with PayU.
 */
export async function verifyTransactionWithPayuApi(
  txnid: string,
  cfg: PayuServerConfig
): Promise<PayuVerifyApiResult> {
  const command = 'verify_payment';
  const hash = crypto
    .createHash('sha512')
    .update(`${cfg.key}|${command}|${txnid}|${cfg.salt}`)
    .digest('hex');

  const body = new URLSearchParams({
    key: cfg.key,
    command,
    var1: txnid,
    hash,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);

  try {
    const response = await fetch(cfg.verifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        reachable: false,
        verifiedPaid: false,
        status: 'unknown',
        errorMessage: 'Unable to reach PayU verification service.',
      };
    }

    const data = (await response.json().catch(() => null)) as {
      status?: number | string;
      msg?: string;
      transaction_details?: Record<string, Record<string, unknown>>;
    } | null;

    if (!data || Number(data.status) !== 1 || !data.transaction_details) {
      return {
        reachable: true,
        verifiedPaid: false,
        status: 'failed',
        errorMessage: 'Transaction was not confirmed by PayU.',
      };
    }

    const tx = data.transaction_details[txnid];
    if (!tx || typeof tx !== 'object') {
      return {
        reachable: true,
        verifiedPaid: false,
        status: 'failed',
        errorMessage: 'Transaction record not found on PayU.',
      };
    }

    const txStatus = sanitizeText(tx.status, 32).toLowerCase();
    const rawAmount =
      tx.transaction_amount !== undefined && tx.transaction_amount !== ''
        ? Number(tx.transaction_amount)
        : Number(tx.amt);
    const amountMatches =
      Number.isFinite(rawAmount) &&
      Math.abs(rawAmount - PROGRAM_FEE_INR) < 0.01;

    if (txStatus === 'success' && amountMatches) {
      return {
        reachable: true,
        verifiedPaid: true,
        status: 'verified_paid',
        mihpayid: sanitizeText(tx.mihpayid, 64) || undefined,
        paymentMode: sanitizeText(tx.mode, 32) || undefined,
        bankRefNum: sanitizeText(tx.bank_ref_num, 64) || undefined,
        amount: rawAmount,
        firstname: sanitizeText(tx.firstname, 80) || undefined,
        email: sanitizeText(tx.email, 160).toLowerCase() || undefined,
        phone: sanitizeIndianPhone(tx.phone) || undefined,
      };
    }

    if (txStatus === 'pending' || txStatus === 'in progress') {
      return {
        reachable: true,
        verifiedPaid: false,
        status: 'pending',
        errorMessage: 'Payment is still pending confirmation with PayU.',
      };
    }

    return {
      reachable: true,
      verifiedPaid: false,
      status: 'failed',
      errorMessage:
        sanitizeText(tx.error_Message, 180) ||
        sanitizeText(tx.field9, 180) ||
        'Payment was not successful on PayU.',
    };
  } catch {
    return {
      reachable: false,
      verifiedPaid: false,
      status: 'unknown',
      errorMessage: 'Could not reach PayU verification service right now.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function initiatePayuOrder(
  input: Record<string, unknown>,
  headers: RequestHeaderLookup
):
  | { ok: true; data: InitiateOrderResult }
  | { ok: false; status: number; code?: string; error: string } {
  const cfg = getPayuConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      code: 'GATEWAY_NOT_CONFIGURED',
      error:
        'PayU credentials are not configured yet. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in your server environment variables (Netlify Environment Variables or AI Studio Secrets).',
    };
  }

  const name = sanitizeText(input.name, 80);
  const email = sanitizeText(input.email, 160).toLowerCase();
  const phone = sanitizeIndianPhone(input.phone);
  const hasLaptop = Boolean(input.hasLaptop);

  if (name.length < 2) {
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

  // Idempotent guard against rapid double-click / duplicate form initiation
  const baseUrl = resolvePublicBaseUrl(headers);
  const dedupeKey = `${email}|${phone}|${baseUrl}`;
  const now = Date.now();
  const recent = recentInitiations.get(dedupeKey);
  if (recent && now - recent.timestamp < DUPLICATE_INITIATE_WINDOW_MS) {
    return { ok: true, data: recent.result };
  }

  const txnid = `SCZ${now}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const surl = `${baseUrl}/api/payu/callback/success`;
  const furl = `${baseUrl}/api/payu/callback/failure`;

  const udf1 = 'laptop_confirmed';
  const udf2 = 'hiring_meta_ads_claude_ai';
  const udf3 = createInitiationSignature(
    {
      txnid,
      amount: PROGRAM_FEE_FIXED,
      email,
      udf1,
      udf2,
    },
    cfg
  );

  const hash = computePayuRequestHash({
    key: cfg.key,
    txnid,
    amount: PROGRAM_FEE_FIXED,
    productinfo: PRODUCT_INFO,
    firstname: name,
    email,
    udf1,
    udf2,
    udf3,
    salt: cfg.salt,
  });

  saveTxRecord({
    txnid,
    name,
    email,
    phone,
    hasLaptop,
    amount: PROGRAM_FEE_FIXED,
    currency: PROGRAM_CURRENCY,
    status: 'pending',
    createdAt: new Date().toISOString(),
  });

  const result: InitiateOrderResult = {
    actionUrl: cfg.actionUrl,
    fields: {
      key: cfg.key,
      txnid,
      amount: PROGRAM_FEE_FIXED,
      productinfo: PRODUCT_INFO,
      firstname: name,
      email,
      phone,
      udf1,
      udf2,
      udf3,
      surl,
      furl,
      hash,
    },
  };

  if (recentInitiations.size >= MAX_CACHE_ENTRIES) {
    const oldest = recentInitiations.keys().next().value;
    if (oldest) recentInitiations.delete(oldest);
  }
  recentInitiations.set(dedupeKey, { timestamp: now, result });

  return { ok: true, data: result };
}

function buildRegistrationPayload(
  record: StoredTxRecord
): PaidRegistrationPayload {
  return {
    id: record.txnid,
    txnid: record.txnid,
    mihpayid: record.mihpayid || record.txnid,
    paymentMode: record.paymentMode || 'PayU',
    bankRefNum: record.bankRefNum || null,
    amountInr: PROGRAM_FEE_INR,
    currency: record.currency || PROGRAM_CURRENCY,
    name: record.name,
    email: record.email,
    phone: record.phone,
    hasLaptop: record.hasLaptop,
    programTitle: PROGRAM_TITLE,
    accessUrl: ONBOARDING_PORTAL_URL,
    paidAt: record.paidAt || new Date().toISOString(),
  };
}

/**
 * Handles PayU POST callback to surl (/api/payu/callback/success).
 * Verifies reverse SHA-512 hash, server initiation token (udf3), amount, key,
 * and confirms settlement with PayU verify_payment API before issuing a signed receipt token.
 */
export async function processPayuSuccessCallback(
  body: Record<string, unknown>
): Promise<{ redirectPath: string }> {
  const cfg = getPayuConfig();
  const txnid = sanitizeText(body.txnid, 64);

  if (!cfg || !txnid || !/^SCZ[A-Z0-9]+$/.test(txnid)) {
    return { redirectPath: '/?payu_error=invalid_callback' };
  }

  // Idempotency: if this txnid was already verified in this container, return the existing verified receipt
  const existing = txStore.get(txnid);
  if (existing && existing.status === 'verified_paid') {
    const receipt = buildRegistrationPayload(existing);
    const token = createSignedReceiptToken(receipt, cfg);
    return {
      redirectPath: `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`,
    };
  }

  const hashValid = verifyPayuResponseHash(body, cfg.salt);
  const payuStatus =
    typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  const paidAmount =
    typeof body.amount === 'string' ? Number(body.amount) : NaN;
  const keyMatches = typeof body.key === 'string' && body.key === cfg.key;
  const amountMatches =
    Number.isFinite(paidAmount) && Math.abs(paidAmount - PROGRAM_FEE_INR) < 0.01;

  const email = sanitizeText(body.email, 160).toLowerCase();
  const firstname = sanitizeText(body.firstname, 80);
  const phone = sanitizeIndianPhone(body.phone);
  const udf1 = sanitizeText(body.udf1, 64);
  const udf2 = sanitizeText(body.udf2, 64);
  const udf3 = sanitizeText(body.udf3, 128);

  const initiationValid =
    Boolean(existing) ||
    verifyInitiationSignature(
      udf3,
      {
        txnid,
        amount: Number.isFinite(paidAmount)
          ? paidAmount.toFixed(2)
          : PROGRAM_FEE_FIXED,
        email,
        udf1,
        udf2,
      },
      cfg
    );

  if (
    !hashValid ||
    !keyMatches ||
    payuStatus !== 'success' ||
    !amountMatches ||
    !initiationValid
  ) {
    if (existing) {
      existing.status = 'failed';
      existing.errorMessage = 'Payment signature or amount verification failed.';
      saveTxRecord(existing);
    }
    return { redirectPath: '/?payu_error=verification_failed' };
  }

  // Server-to-Server PayU verify_payment confirmation
  const serverVerify = await verifyTransactionWithPayuApi(txnid, cfg);
  if (serverVerify.reachable && !serverVerify.verifiedPaid) {
    if (existing) {
      existing.status = 'failed';
      existing.errorMessage =
        serverVerify.errorMessage ||
        'PayU server verification did not confirm payment.';
      saveTxRecord(existing);
    }
    return { redirectPath: '/?payu_error=verification_failed' };
  }

  // If PayU verify_payment was unreachable due to transient network error,
  // do not mark paid blindly — redirect with txnid so /api/payu/transaction retries verify_payment.
  if (!serverVerify.reachable) {
    return {
      redirectPath: `/?payu_txnid=${encodeURIComponent(txnid)}`,
    };
  }

  const mihpayid =
    serverVerify.mihpayid || sanitizeText(body.mihpayid, 64) || txnid;

  // Prevent reusing an already-confirmed PayU payment ID across different txnid values
  if (mihpayid && confirmedMihpayIds.has(mihpayid)) {
    return { redirectPath: '/?payu_error=verification_failed' };
  }

  const paymentMode =
    serverVerify.paymentMode || sanitizeText(body.mode, 32) || 'PayU';
  const bankRefNum =
    serverVerify.bankRefNum || sanitizeText(body.bank_ref_num, 64) || undefined;

  const verifiedRecord: StoredTxRecord = {
    txnid,
    name: existing?.name || firstname || serverVerify.firstname || 'Candidate',
    email: existing?.email || email || serverVerify.email || '',
    phone: existing?.phone || phone || serverVerify.phone || '',
    hasLaptop: existing ? existing.hasLaptop : udf1 === 'laptop_confirmed',
    amount: PROGRAM_FEE_FIXED,
    currency: PROGRAM_CURRENCY,
    status: 'verified_paid',
    createdAt: existing?.createdAt || new Date().toISOString(),
    mihpayid,
    paymentMode,
    bankRefNum,
    paidAt: new Date().toISOString(),
    errorMessage: undefined,
  };

  saveTxRecord(verifiedRecord);
  const registration = buildRegistrationPayload(verifiedRecord);
  const receiptToken = createSignedReceiptToken(registration, cfg);

  return {
    redirectPath: `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(receiptToken)}`,
  };
}

/**
 * Handles PayU POST callback to furl (/api/payu/callback/failure).
 */
export function processPayuFailureCallback(body: Record<string, unknown>): {
  redirectPath: string;
} {
  const txnid = sanitizeText(body.txnid, 64);
  const rawReason =
    sanitizeText(body.error_Message, 180) ||
    sanitizeText(body.field9, 180) ||
    'Payment was not completed on PayU.';

  if (txnid && /^SCZ[A-Z0-9]+$/.test(txnid)) {
    const stored = txStore.get(txnid);
    // Never downgrade an already verified paid transaction
    if (stored && stored.status === 'verified_paid') {
      const cfg = getPayuConfig();
      if (cfg) {
        const token = createSignedReceiptToken(
          buildRegistrationPayload(stored),
          cfg
        );
        return {
          redirectPath: `/?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`,
        };
      }
      return { redirectPath: `/?payu_txnid=${encodeURIComponent(txnid)}` };
    }

    if (stored) {
      stored.status = 'failed';
      stored.errorMessage = rawReason;
      saveTxRecord(stored);
    }

    const payuStatus = sanitizeText(body.status, 32).toLowerCase();
    const errorCode =
      payuStatus === 'cancel' || /cancel/i.test(rawReason)
        ? 'payment_cancelled'
        : 'payment_failed';

    return {
      redirectPath: `/?payu_error=${encodeURIComponent(errorCode)}&payu_txnid=${encodeURIComponent(txnid)}`,
    };
  }

  return { redirectPath: '/?payu_error=payment_cancelled' };
}

/**
 * Server-side transaction verification endpoint (/api/payu/transaction/:txnid).
 * Never trusts client query flags; requires either:
 * 1. A valid HMAC-SHA256 server-signed receipt token issued by callback verification, OR
 * 2. A verified record in server state / live confirmation from PayU verify_payment API.
 */
export async function lookupVerifiedPayuTransaction(
  rawTxnid: string,
  rawToken?: string
): Promise<
  | {
      ok: true;
      data: {
        status: 'pending' | 'verified_paid' | 'failed';
        errorMessage: string | null;
        registration: PaidRegistrationPayload | null;
      };
    }
  | { ok: false; status: number; error: string }
> {
  const txnid = sanitizeText(rawTxnid, 64);
  if (!/^SCZ[A-Z0-9]+$/.test(txnid)) {
    return { ok: false, status: 400, error: 'Invalid transaction reference.' };
  }

  const cfg = getPayuConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      error: 'PayU gateway is not configured on the server.',
    };
  }

  // 1. Validate server-signed receipt token (stateless Netlify-compatible verification)
  if (typeof rawToken === 'string' && rawToken.trim().length > 0) {
    const verifiedReg = verifySignedReceiptToken(rawToken, txnid, cfg);
    if (verifiedReg) {
      return {
        ok: true,
        data: {
          status: 'verified_paid',
          errorMessage: null,
          registration: verifiedReg,
        },
      };
    }
  }

  // 2. Check warm in-memory store (AI Studio Preview / warm container)
  const record = txStore.get(txnid);
  if (record && record.status === 'verified_paid') {
    return {
      ok: true,
      data: {
        status: 'verified_paid',
        errorMessage: null,
        registration: buildRegistrationPayload(record),
      },
    };
  }

  // 3. Authoritative fallback: query PayU verify_payment API directly server-to-server
  const apiResult = await verifyTransactionWithPayuApi(txnid, cfg);
  if (apiResult.reachable && apiResult.verifiedPaid) {
    const confirmed: StoredTxRecord = {
      txnid,
      name: record?.name || apiResult.firstname || 'Candidate',
      email: record?.email || apiResult.email || '',
      phone: record?.phone || apiResult.phone || '',
      hasLaptop: record ? record.hasLaptop : true,
      amount: PROGRAM_FEE_FIXED,
      currency: PROGRAM_CURRENCY,
      status: 'verified_paid',
      createdAt: record?.createdAt || new Date().toISOString(),
      mihpayid: apiResult.mihpayid || txnid,
      paymentMode: apiResult.paymentMode || 'PayU',
      bankRefNum: apiResult.bankRefNum,
      paidAt: record?.paidAt || new Date().toISOString(),
      errorMessage: undefined,
    };
    saveTxRecord(confirmed);
    return {
      ok: true,
      data: {
        status: 'verified_paid',
        errorMessage: null,
        registration: buildRegistrationPayload(confirmed),
      },
    };
  }

  if (apiResult.reachable && apiResult.status === 'pending') {
    return {
      ok: true,
      data: {
        status: 'pending',
        errorMessage:
          apiResult.errorMessage ||
          'Payment is still pending confirmation with PayU.',
        registration: null,
      },
    };
  }

  if (record && record.status === 'failed') {
    return {
      ok: true,
      data: {
        status: 'failed',
        errorMessage:
          record.errorMessage || 'PayU payment was not completed.',
        registration: null,
      },
    };
  }

  if (apiResult.reachable) {
    return {
      ok: true,
      data: {
        status: 'failed',
        errorMessage:
          apiResult.errorMessage ||
          'Payment could not be confirmed with PayU.',
        registration: null,
      },
    };
  }

  return {
    ok: false,
    status: 502,
    error:
      'Could not confirm transaction with PayU right now. Please refresh or retry in a moment.',
  };
}

/**
 * Parses URL-encoded or JSON request bodies safely (including Netlify base64-encoded bodies).
 */
export function parseBodyPayload(
  rawBody: string | null | undefined,
  contentType: string | undefined,
  isBase64Encoded?: boolean
): Record<string, unknown> {
  if (!rawBody) return {};
  const decoded = isBase64Encoded
    ? Buffer.from(rawBody, 'base64').toString('utf8')
    : rawBody;
  const ct = (contentType || '').toLowerCase();

  if (ct.includes('application/json')) {
    try {
      const parsed = JSON.parse(decoded);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  // Default / application/x-www-form-urlencoded (PayU POST callbacks)
  const params = new URLSearchParams(decoded);
  const result: Record<string, unknown> = {};
  params.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}
