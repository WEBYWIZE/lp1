import crypto from 'crypto';
import express, { Express, NextFunction, Request, Response } from 'express';

export function formatPayuAmount(amount: number): string {
  return Number(amount).toFixed(2);
}

// Authoritative server-side program configuration
export const PAYU_AMOUNT_INR = 27;
export const PAYU_AMOUNT_STR = formatPayuAmount(PAYU_AMOUNT_INR);
export const PAYU_CURRENCY = 'INR';
export const PAYU_PRODUCT_INFO =
  'SCALYZE Hiring Program Meta Ads and Claude AI Training';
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
const TXNID_PATTERN = /^SCZ[A-Z0-9]{6,22}$/;
const META_GRAPH_API_VERSION = 'v21.0';
const META_CONTENT_IDS = ['scalyze-hiring-intro-27'];

export interface PayuEnvConfig {
  key: string;
  salt: string;
  env: 'live' | 'test';
  checkoutUrl: string;
  verifyUrl: string;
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
  eventId?: string;
  verified?: boolean;
  capiStatus?: 'not_sent' | 'claiming' | 'sent' | 'failed';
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

function readPayuSecrets(): { key: string; salt: string } {
  const key =
    cleanEnv(process.env.PAYU_MERCHANT_KEY) || cleanEnv(process.env.PAYU_KEY);
  const salt =
    cleanEnv(process.env.PAYU_MERCHANT_SALT) || cleanEnv(process.env.PAYU_SALT);
  return { key, salt };
}

export function getPayuEnvironment(): 'live' | 'test' {
  const raw = (cleanEnv(process.env.PAYU_ENV) || 'live').toLowerCase();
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
    supabaseConfigured: Boolean(loadSupabaseConfig()),
    metaCapiConfigured: Boolean(loadMetaCapiConfig()),
  };
}

interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
}

interface MetaCapiConfig {
  pixelId: string;
  accessToken: string;
  testEventCode?: string;
}

interface SupabaseTxRow {
  id: string;
  txnid: string;
  mihpayid: string | null;
  amount: number | string;
  currency: string;
  payment_status: 'pending' | 'success' | 'failed' | 'cancelled';
  verification_status: 'unverified' | 'verified' | 'rejected';
  reverse_hash_verified: boolean;
  verify_api_confirmed: boolean;
  payment_mode: string | null;
  bank_ref_num: string | null;
  error_message: string | null;
  paid_at: string | null;
  verified_at: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  has_laptop: boolean;
  meta_fbp: string | null;
  meta_fbc: string | null;
  client_ip_address: string | null;
  client_user_agent: string | null;
  event_source_url: string | null;
  meta_event_id: string;
  meta_capi_status: 'not_sent' | 'claiming' | 'sent' | 'failed';
  meta_capi_attempts: number;
  meta_capi_claimed_at: string | null;
  meta_capi_sent_at: string | null;
  meta_capi_http_status: number | null;
  meta_capi_fbtrace_id: string | null;
  meta_capi_last_error: string | null;
  created_at: string;
  updated_at: string;
}

function makeMetaEventId(txnid: string): string {
  return `payu_${txnid}`;
}

function loadSupabaseConfig(): SupabaseConfig | null {
  const rawUrl = cleanEnv(process.env.SUPABASE_URL);
  const serviceRoleKey = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!rawUrl || !serviceRoleKey) return null;
  try {
    const parsed = new URL(rawUrl);
    const isLocal =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
      return null;
    }
    return {
      url: parsed.origin,
      serviceRoleKey,
    };
  } catch {
    return null;
  }
}

function loadMetaCapiConfig(): MetaCapiConfig | null {
  const pixelId = cleanEnv(process.env.META_PIXEL_ID);
  const accessToken = cleanEnv(process.env.META_CAPI_ACCESS_TOKEN);
  const testEventCode = cleanEnv(process.env.META_TEST_EVENT_CODE) || undefined;
  if (!pixelId || !accessToken || !/^\d{8,20}$/.test(pixelId)) {
    return null;
  }
  return { pixelId, accessToken, testEventCode };
}

function supabaseHeaders(
  cfg: SupabaseConfig,
  extra?: Record<string, string>
): Record<string, string> {
  return {
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra,
  };
}

async function supabaseFetch(
  cfg: SupabaseConfig,
  pathAndQuery: string,
  init: RequestInit,
  timeoutMs = 7000
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cfg.url}${pathAndQuery}`, {
      ...init,
      headers: {
        ...supabaseHeaders(cfg),
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function sbGetTransaction(
  txnid: string
): Promise<SupabaseTxRow | null> {
  const cfg = loadSupabaseConfig();
  if (!cfg || !TXNID_PATTERN.test(txnid)) return null;
  const res = await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?txnid=eq.${encodeURIComponent(txnid)}&select=*&limit=1`,
    { method: 'GET' }
  );
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  return res.data[0] as SupabaseTxRow;
}

async function sbFindByMihpayId(
  mihpayid: string
): Promise<SupabaseTxRow | null> {
  const cfg = loadSupabaseConfig();
  if (!cfg || !mihpayid) return null;
  const res = await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?mihpayid=eq.${encodeURIComponent(mihpayid)}&select=*&limit=1`,
    { method: 'GET' }
  );
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) return null;
  return res.data[0] as SupabaseTxRow;
}

async function sbInsertPendingTransaction(input: {
  txnid: string;
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
  fbp?: string;
  fbc?: string;
  clientIp?: string;
  clientUserAgent?: string;
  eventSourceUrl?: string;
}): Promise<{ ok: boolean; status: number }> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return { ok: false, status: 0 };

  const payload = {
    txnid: input.txnid,
    amount: PAYU_AMOUNT_STR,
    currency: PAYU_CURRENCY,
    payment_status: 'pending',
    verification_status: 'unverified',
    reverse_hash_verified: false,
    verify_api_confirmed: false,
    customer_name: input.name || null,
    customer_email: input.email || null,
    customer_phone: input.phone || null,
    has_laptop: input.hasLaptop,
    meta_fbp: input.fbp || null,
    meta_fbc: input.fbc || null,
    client_ip_address: input.clientIp || null,
    client_user_agent: input.clientUserAgent || null,
    event_source_url: input.eventSourceUrl || null,
    meta_event_id: makeMetaEventId(input.txnid),
    meta_capi_status: 'not_sent',
  };

  const res = await supabaseFetch(cfg, '/rest/v1/payu_transactions', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    console.warn('[supabase:insert_pending:failed]', {
      txnid: input.txnid,
      status: res.status,
    });
  }
  return { ok: res.ok, status: res.status };
}

async function sbEnsureRowExists(input: {
  txnid: string;
  name?: string;
  email?: string;
  phone?: string;
  hasLaptop?: boolean;
  clientIp?: string;
  clientUserAgent?: string;
  eventSourceUrl?: string;
}): Promise<void> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return;
  await supabaseFetch(
    cfg,
    '/rest/v1/payu_transactions?on_conflict=txnid',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        txnid: input.txnid,
        amount: PAYU_AMOUNT_STR,
        currency: PAYU_CURRENCY,
        payment_status: 'pending',
        verification_status: 'unverified',
        reverse_hash_verified: false,
        verify_api_confirmed: false,
        customer_name: input.name || null,
        customer_email: input.email || null,
        customer_phone: input.phone || null,
        has_laptop: typeof input.hasLaptop === 'boolean' ? input.hasLaptop : true,
        client_ip_address: input.clientIp || null,
        client_user_agent: input.clientUserAgent || null,
        event_source_url: input.eventSourceUrl || null,
        meta_event_id: makeMetaEventId(input.txnid),
        meta_capi_status: 'not_sent',
      }),
    }
  );
}

async function sbMarkReverseHashVerified(txnid: string): Promise<void> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return;
  await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?txnid=eq.${encodeURIComponent(txnid)}&verification_status=neq.verified`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ reverse_hash_verified: true }),
    }
  );
}

async function sbMarkTransactionRejected(
  txnid: string,
  status: 'failed' | 'cancelled',
  errorMessage: string,
  rejectedVerification = false
): Promise<void> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return;
  const patch: Record<string, unknown> = {
    payment_status: status,
    error_message: sanitizeField(errorMessage, 240) || 'Payment failed.',
  };
  if (rejectedVerification) {
    patch.verification_status = 'rejected';
  }
  await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?txnid=eq.${encodeURIComponent(txnid)}&verification_status=neq.verified`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    }
  );
}

async function sbMarkTransactionVerified(input: {
  txnid: string;
  mihpayid: string;
  paymentMode?: string;
  bankRefNum?: string;
  name?: string;
  email?: string;
  phone?: string;
  hasLaptop?: boolean;
  paidAt: string;
}): Promise<{ row: SupabaseTxRow | null; conflict: boolean }> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return { row: null, conflict: false };

  await sbEnsureRowExists({
    txnid: input.txnid,
    name: input.name,
    email: input.email,
    phone: input.phone,
    hasLaptop: input.hasLaptop,
  });

  const existing = await sbGetTransaction(input.txnid);
  if (existing && existing.verification_status === 'verified') {
    return { row: existing, conflict: false };
  }

  const res = await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?txnid=eq.${encodeURIComponent(input.txnid)}&verification_status=neq.verified`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        mihpayid: input.mihpayid || null,
        amount: PAYU_AMOUNT_STR,
        currency: PAYU_CURRENCY,
        payment_status: 'success',
        verification_status: 'verified',
        reverse_hash_verified: true,
        verify_api_confirmed: true,
        payment_mode: input.paymentMode || 'PayU',
        bank_ref_num: input.bankRefNum || null,
        error_message: null,
        paid_at: input.paidAt,
        verified_at: new Date().toISOString(),
        customer_name: existing?.customer_name || input.name || null,
        customer_email: existing?.customer_email || input.email || null,
        customer_phone: existing?.customer_phone || input.phone || null,
      }),
    }
  );

  if (res.status === 409) {
    return { row: null, conflict: true };
  }

  if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
    return { row: res.data[0] as SupabaseTxRow, conflict: false };
  }

  const refetched = await sbGetTransaction(input.txnid);
  return { row: refetched, conflict: false };
}

async function sbClaimMetaPurchase(
  txnid: string
): Promise<SupabaseTxRow | null> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return null;
  const res = await supabaseFetch(
    cfg,
    '/rest/v1/rpc/claim_meta_purchase_event',
    {
      method: 'POST',
      body: JSON.stringify({ p_txnid: txnid }),
    }
  );
  if (!res.ok) {
    console.warn('[supabase:claim_meta_purchase:failed]', {
      txnid,
      status: res.status,
    });
    return null;
  }
  if (!Array.isArray(res.data) || res.data.length === 0) {
    return null;
  }
  return res.data[0] as SupabaseTxRow;
}

async function sbUpdateMetaCapiResult(
  txnid: string,
  result: {
    status: 'sent' | 'failed';
    httpStatus: number | null;
    fbtraceId?: string | null;
    errorMessage?: string | null;
  }
): Promise<void> {
  const cfg = loadSupabaseConfig();
  if (!cfg) return;
  const patch: Record<string, unknown> = {
    meta_capi_status: result.status,
    meta_capi_http_status: result.httpStatus,
    meta_capi_fbtrace_id: result.fbtraceId
      ? sanitizeField(result.fbtraceId, 120)
      : null,
    meta_capi_last_error: result.errorMessage
      ? sanitizeField(result.errorMessage, 280)
      : null,
  };
  if (result.status === 'sent') {
    patch.meta_capi_sent_at = new Date().toISOString();
  }
  await supabaseFetch(
    cfg,
    `/rest/v1/payu_transactions?txnid=eq.${encodeURIComponent(txnid)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(patch),
    }
  );
}

function sha256Hex(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value, 'utf8')
    .digest('hex')
    .toLowerCase();
}

function normalizePhoneForMeta(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return digits;
  }
  return null;
}

function sanitizeEventSourceUrl(
  raw: unknown,
  fallbackBaseUrl: string
): string {
  const fallback = `${fallbackBaseUrl}/`;
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    const baseOrigin = new URL(fallbackBaseUrl).origin;
    if (parsed.origin !== baseOrigin) {
      return fallback;
    }
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().slice(0, 300);
  } catch {
    return fallback;
  }
}

function extractClientIp(req: Request): string | undefined {
  const forwarded = req.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim();
    if (/^[0-9a-fA-F.:]{3,45}$/.test(first)) return first;
  }
  const realIp = (req.get('x-real-ip') || '').trim();
  if (/^[0-9a-fA-F.:]{3,45}$/.test(realIp)) return realIp;
  const sockIp = (req.socket?.remoteAddress || '').trim();
  if (/^[0-9a-fA-F.:]{3,45}$/.test(sockIp)) return sockIp;
  return undefined;
}

function parseCookieHeader(
  cookieHeader: string | undefined,
  name: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const target = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      const value = trimmed.slice(target.length).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value).slice(0, 255);
      } catch {
        return value.slice(0, 255);
      }
    }
  }
  return undefined;
}

function sanitizeMetaClickId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9._-]{8,255}$/.test(trimmed) ? trimmed : undefined;
}

/**
 * Atomically claims a verified Supabase transaction via RPC and dispatches
 * exactly one Meta Conversions API Purchase event using event_id = payu_<txnid>.
 */
async function dispatchVerifiedPurchaseToMeta(
  txnid: string,
  fallbackBaseUrl: string
): Promise<'sent' | 'skipped' | 'failed' | 'unconfigured'> {
  const sbCfg = loadSupabaseConfig();
  const metaCfg = loadMetaCapiConfig();
  if (!sbCfg || !metaCfg) return 'unconfigured';

  const claimed = await sbClaimMetaPurchase(txnid);
  if (!claimed) {
    return 'skipped';
  }

  if (
    claimed.payment_status !== 'success' ||
    claimed.verification_status !== 'verified' ||
    !claimed.reverse_hash_verified ||
    !claimed.verify_api_confirmed
  ) {
    await sbUpdateMetaCapiResult(txnid, {
      status: 'failed',
      httpStatus: null,
      errorMessage: 'Row is not fully verified.',
    });
    return 'failed';
  }

  const value = Number(claimed.amount);
  const currency = (claimed.currency || PAYU_CURRENCY).trim().toUpperCase();
  if (
    !Number.isFinite(value) ||
    Math.abs(value - PAYU_AMOUNT_INR) >= 0.01 ||
    currency !== PAYU_CURRENCY
  ) {
    await sbUpdateMetaCapiResult(txnid, {
      status: 'failed',
      httpStatus: null,
      errorMessage: 'Transaction amount or currency mismatch.',
    });
    return 'failed';
  }

  const userData: Record<string, unknown> = {};
  const email = (claimed.customer_email || '').trim().toLowerCase();
  if (email && isValidEmail(email)) {
    userData.em = [sha256Hex(email)];
  }
  const normalizedPhone = normalizePhoneForMeta(claimed.customer_phone);
  if (normalizedPhone) {
    userData.ph = [sha256Hex(normalizedPhone)];
  }
  const fullName = (claimed.customer_name || '').trim().toLowerCase();
  if (fullName) {
    const parts = fullName.split(/\s+/).filter(Boolean);
    if (parts[0]) userData.fn = [sha256Hex(parts[0])];
    if (parts.length > 1) {
      userData.ln = [sha256Hex(parts[parts.length - 1])];
    }
  }
  userData.external_id = [sha256Hex(claimed.txnid)];
  userData.country = [sha256Hex('in')];

  if (claimed.meta_fbp) userData.fbp = claimed.meta_fbp;
  if (claimed.meta_fbc) userData.fbc = claimed.meta_fbc;
  if (claimed.client_ip_address) {
    userData.client_ip_address = claimed.client_ip_address;
  }
  if (claimed.client_user_agent) {
    userData.client_user_agent = claimed.client_user_agent;
  }

  const paidMs = claimed.paid_at ? Date.parse(claimed.paid_at) : Date.now();
  const eventTime = Math.floor(
    (Number.isFinite(paidMs) ? paidMs : Date.now()) / 1000
  );

  const eventPayload: Record<string, unknown> = {
    event_name: 'Purchase',
    event_time: eventTime,
    event_id: claimed.meta_event_id,
    action_source: 'website',
    event_source_url: sanitizeEventSourceUrl(
      claimed.event_source_url,
      fallbackBaseUrl
    ),
    user_data: userData,
    custom_data: {
      currency,
      value,
      content_ids: META_CONTENT_IDS,
      content_name: PAYU_PROGRAM_TITLE,
      content_category: 'Intro Training',
      content_type: 'product',
      num_items: 1,
      order_id: claimed.txnid,
    },
  };

  const body: Record<string, unknown> = {
    data: [eventPayload],
  };
  if (metaCfg.testEventCode) {
    body.test_event_code = metaCfg.testEventCode;
  }

  const endpoint = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(metaCfg.pixelId)}/events`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${metaCfg.accessToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const json = (await response.json().catch(() => null)) as {
      events_received?: number;
      fbtrace_id?: string;
      error?: { message?: string; code?: number };
    } | null;

    if (response.ok && Number(json?.events_received) >= 1) {
      await sbUpdateMetaCapiResult(txnid, {
        status: 'sent',
        httpStatus: response.status,
        fbtraceId: json?.fbtrace_id || null,
        errorMessage: null,
      });
      console.info('[meta:capi:purchase_sent]', {
        txnid,
        eventId: claimed.meta_event_id,
        httpStatus: response.status,
        eventsReceived: json?.events_received,
      });
      return 'sent';
    }

    const errMsg = sanitizeField(
      json?.error?.message || `Meta CAPI returned HTTP ${response.status}`,
      260
    );
    await sbUpdateMetaCapiResult(txnid, {
      status: 'failed',
      httpStatus: response.status,
      fbtraceId: json?.fbtrace_id || null,
      errorMessage: errMsg,
    });
    console.warn('[meta:capi:purchase_failed]', {
      txnid,
      eventId: claimed.meta_event_id,
      httpStatus: response.status,
      errorCode: json?.error?.code ?? null,
    });
    return 'failed';
  } catch {
    await sbUpdateMetaCapiResult(txnid, {
      status: 'failed',
      httpStatus: null,
      errorMessage: 'Meta CAPI request failed or timed out.',
    });
    console.warn('[meta:capi:purchase_network_error]', {
      txnid,
      eventId: claimed.meta_event_id,
    });
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}

async function checkSupabaseHealth(): Promise<{
  reachable: boolean;
  tableReady: boolean;
  rpcReady: boolean;
  httpStatus: number | null;
}> {
  const cfg = loadSupabaseConfig();
  if (!cfg) {
    return { reachable: false, tableReady: false, rpcReady: false, httpStatus: null };
  }
  const tableRes = await supabaseFetch(
    cfg,
    '/rest/v1/payu_transactions?select=id,txnid,mihpayid,amount,currency,payment_status,verification_status,reverse_hash_verified,verify_api_confirmed,meta_event_id,meta_capi_status&limit=0',
    { method: 'GET' },
    6000
  );
  const rpcRes = await supabaseFetch(
    cfg,
    '/rest/v1/rpc/claim_meta_purchase_event',
    {
      method: 'POST',
      body: JSON.stringify({ p_txnid: 'SCZNONEXISTENT00001' }),
    },
    6000
  );
  return {
    reachable: tableRes.status > 0 || rpcRes.status > 0,
    tableReady: tableRes.ok,
    rpcReady: rpcRes.ok && Array.isArray(rpcRes.data),
    httpStatus: !tableRes.ok ? tableRes.status || null : rpcRes.status || null,
  };
}

async function checkMetaCapiHealth(): Promise<{
  reachable: boolean;
  tokenValid: boolean;
  httpStatus: number | null;
  pixelIdMatches: boolean;
  errorCode: number | null;
  errorType: string | null;
  errorHint: string | null;
}> {
  const cfg = loadMetaCapiConfig();
  if (!cfg) {
    return {
      reachable: false,
      tokenValid: false,
      httpStatus: null,
      pixelIdMatches: false,
      errorCode: null,
      errorType: null,
      errorHint: 'Missing META_PIXEL_ID or META_CAPI_ACCESS_TOKEN.',
    };
  }
  const pixelIdMatches = cfg.pixelId === '1045419064595971';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    // Zero-event probe against /events: verifies auth & pixel write permission without sending any event.
    // Valid CAPI-only tokens pass auth and fail only on empty `data` (code 100 mentioning "data").
    const res = await fetch(
      `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(cfg.pixelId)}/events`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${cfg.accessToken}`,
        },
        body: JSON.stringify({ data: [] }),
        signal: controller.signal,
      }
    );
    const json = (await res.json().catch(() => null)) as {
      error?: { code?: number; type?: string; message?: string };
    } | null;

    const code = typeof json?.error?.code === 'number' ? json.error.code : null;
    const type =
      typeof json?.error?.type === 'string'
        ? sanitizeField(json.error.type, 40)
        : null;
    const rawMsg =
      typeof json?.error?.message === 'string'
        ? json.error.message.replace(cfg.accessToken, '[REDACTED]')
        : '';

    const passedAuthOnlyMissingData =
      code === 100 &&
      /\bdata\b|events?|empty|required/i.test(rawMsg) &&
      !/permission|unauthorized|invalid oauth|expired/i.test(rawMsg);

    if (res.ok || passedAuthOnlyMissingData) {
      return {
        reachable: true,
        tokenValid: true,
        httpStatus: res.status,
        pixelIdMatches,
        errorCode: null,
        errorType: null,
        errorHint: null,
      };
    }

    return {
      reachable: true,
      tokenValid: false,
      httpStatus: res.status,
      pixelIdMatches,
      errorCode: code,
      errorType: type,
      errorHint: sanitizeField(rawMsg, 180) || null,
    };
  } catch {
    return {
      reachable: false,
      tokenValid: false,
      httpStatus: null,
      pixelIdMatches,
      errorCode: null,
      errorType: null,
      errorHint: 'Could not reach Meta Graph API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function rowToReceipt(row: SupabaseTxRow): PayuReceipt {
  const isVerified =
    row.payment_status === 'success' &&
    row.verification_status === 'verified' &&
    row.reverse_hash_verified &&
    row.verify_api_confirmed;
  return {
    id: row.txnid,
    txnid: row.txnid,
    mihpayid: row.mihpayid || row.txnid,
    paymentMode: row.payment_mode || 'PayU',
    bankRefNum: row.bank_ref_num || null,
    amountInr: Number(row.amount) || PAYU_AMOUNT_INR,
    currency: (row.currency || PAYU_CURRENCY).trim().toUpperCase(),
    name: row.customer_name || 'Candidate',
    email: row.customer_email || '',
    phone: row.customer_phone || '',
    hasLaptop: row.has_laptop,
    programTitle: PAYU_PROGRAM_TITLE,
    accessUrl: PAYU_ACCESS_URL,
    paidAt: row.paid_at || new Date().toISOString(),
    eventId: isVerified ? row.meta_event_id : undefined,
    verified: isVerified,
    capiStatus: row.meta_capi_status,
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

function sanitizeFirstname(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[^a-zA-Z0-9 .'-]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 60);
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
  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-zA-Z0-9.-]+(:\d+)?$/.test(trimmed)
      ? `https://${trimmed}`
      : '';
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function originFromExpressHeaders(req: Request): string | null {
  const forwardedHost = sanitizeField(
    req.get('x-forwarded-host') || '',
    160
  ).split(',')[0];
  const directHost = sanitizeField(req.get('host') || '', 160).split(',')[0];
  const host = (forwardedHost || directHost || '').trim();

  if (!host || !/^[a-zA-Z0-9.-]+(:\d+)?$/.test(host)) return null;

  const protoHeader = (
    sanitizeField(req.get('x-forwarded-proto') || '', 32).split(',')[0] || ''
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

export function resolveBaseUrl(req: Request): string {
  const hostOrigin = originFromExpressHeaders(req);
  if (
    hostOrigin &&
    !hostOrigin.startsWith('http://localhost') &&
    !hostOrigin.startsWith('http://127.0.0.1')
  ) {
    return hostOrigin;
  }

  const explicit = parseOrigin(cleanEnv(process.env.PAYU_CALLBACK_BASE_URL));
  if (explicit) return explicit;

  const vercelProd = parseOrigin(
    cleanEnv(process.env.VERCEL_PROJECT_PRODUCTION_URL)
  );
  if (vercelProd) return vercelProd;

  const vercelUrl = parseOrigin(cleanEnv(process.env.VERCEL_URL));
  if (vercelUrl) return vercelUrl;

  const appUrl = parseOrigin(cleanEnv(process.env.APP_URL));
  if (appUrl) return appUrl;

  return (
    hostOrigin || `http://localhost:${Number(process.env.PORT) || 3000}`
  );
}

function applyCorsHeaders(req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');

  const reqOrigin = parseOrigin(req.get('origin') || '');
  if (!reqOrigin) return;

  const allowed = new Set<string>();
  const candidates = [
    originFromExpressHeaders(req) || '',
    resolveBaseUrl(req),
    cleanEnv(process.env.PAYU_CALLBACK_BASE_URL),
    cleanEnv(process.env.VERCEL_PROJECT_PRODUCTION_URL),
    cleanEnv(process.env.VERCEL_URL),
    cleanEnv(process.env.APP_URL),
  ];

  for (const item of candidates) {
    const parsed = parseOrigin(item);
    if (parsed) allowed.add(parsed);
  }

  if (allowed.has(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  }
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
    formatPayuAmount(Number(data.amount)),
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
  return `${ts}x${mac}`;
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
  const trimmed = udf3.trim();
  const sep = trimmed.includes('x') ? 'x' : '.';
  const parts = trimmed.split(sep);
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
    formatPayuAmount(Number(data.amount)),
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
  const segments = [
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
  ];

  if (segments.length !== 17) {
    throw new Error('Invalid PayU forward hash segment count.');
  }

  return crypto
    .createHash('sha512')
    .update(segments.join('|'), 'utf8')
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

  const field = (k: string) => {
    const val = payload[k];
    if (typeof val === 'string') return val;
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return '';
  };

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

async function verifyWithPayuServer(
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
      msg?: string;
      transaction_details?: Record<string, Record<string, unknown>>;
    } | null;

    if (!json || Number(json.status) !== 1 || !json.transaction_details) {
      const safeMsg = sanitizeField(json?.msg, 120);
      console.warn('[payu:verify_payment:non_ok]', {
        txnid,
        env: cfg.env,
        payuStatus: json?.status ?? null,
        payuMsg: safeMsg || 'unconfirmed',
      });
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

async function probePayuVerifyEndpoint(
  verifyUrl: string,
  key: string,
  salt: string
): Promise<{
  reachable: boolean;
  validHash: boolean | null;
  msg: string;
}> {
  const probeTxnid = 'SCZHEALTHCHECK001';
  const command = 'verify_payment';
  const hash = crypto
    .createHash('sha512')
    .update(`${key}|${command}|${probeTxnid}|${salt}`, 'utf8')
    .digest('hex')
    .toLowerCase();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(verifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        key,
        command,
        var1: probeTxnid,
        hash,
      }).toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        reachable: false,
        validHash: null,
        msg: `HTTP ${response.status}`,
      };
    }

    const json = (await response.json().catch(() => null)) as {
      status?: number | string;
      msg?: string;
    } | null;

    const msg = sanitizeField(json?.msg, 120);
    if (
      Number(json?.status) === 1 ||
      /no transaction|not found|fetched successfully/i.test(msg)
    ) {
      return { reachable: true, validHash: true, msg };
    }

    if (/hash|salt|key|invalid|unauthorized|mismatch/i.test(msg)) {
      return { reachable: true, validHash: false, msg };
    }

    return { reachable: true, validHash: null, msg };
  } catch {
    return {
      reachable: false,
      validHash: null,
      msg: 'Could not reach PayU verification service.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPayuCredentialHealth(): Promise<{
  reachable: boolean;
  credentialsMatch: boolean | null;
  reason: string;
}> {
  const cfg = loadPayuConfig();
  if (!cfg) {
    return {
      reachable: false,
      credentialsMatch: false,
      reason: 'Missing PAYU_MERCHANT_KEY or PAYU_MERCHANT_SALT.',
    };
  }

  const primary = await probePayuVerifyEndpoint(cfg.verifyUrl, cfg.key, cfg.salt);
  if (!primary.reachable) {
    return {
      reachable: false,
      credentialsMatch: null,
      reason: primary.msg,
    };
  }

  if (primary.validHash === true) {
    return {
      reachable: true,
      credentialsMatch: true,
      reason: `Verified against PayU ${cfg.env.toUpperCase()} endpoint.`,
    };
  }

  if (primary.validHash === false) {
    const altEnv = cfg.env === 'live' ? 'test' : 'live';
    const altUrl =
      altEnv === 'test' ? PAYU_TEST_VERIFY_URL : PAYU_LIVE_VERIFY_URL;
    const alt = await probePayuVerifyEndpoint(altUrl, cfg.key, cfg.salt);

    if (alt.validHash === true) {
      return {
        reachable: true,
        credentialsMatch: false,
        reason: `Your saved credentials belong to PayU ${altEnv.toUpperCase()} mode while PAYU_ENV is "${cfg.env}". Update PAYU_ENV=${altEnv} or use your ${cfg.env.toUpperCase()} Key & Salt.`,
      };
    }

    return {
      reachable: true,
      credentialsMatch: false,
      reason: `PayU ${cfg.env.toUpperCase()} rejected your saved PAYU_MERCHANT_SALT (${primary.msg}). Confirm your active Merchant Key and Salt in PayU Dashboard -> Developer -> API Details.`,
    };
  }

  return {
    reachable: true,
    credentialsMatch: null,
    reason: primary.msg || 'PayU returned an unexpected response.',
  };
}

function toReceipt(record: StoredTransaction, verified = false): PayuReceipt {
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
    eventId: verified ? makeMetaEventId(record.txnid) : undefined,
    verified,
  };
}

function safeRelativeRedirect(target: string): string {
  return target.startsWith('/') && !target.startsWith('//')
    ? target
    : '/?payu_error=invalid_callback';
}

interface PayuFinalizeOutcome {
  status: 'verified' | 'already_verified' | 'rejected' | 'deferred';
  reason?: string;
  receipt?: PayuReceipt;
}

/**
 * Shared server-side verification flow used by both PayU callback redirect and
 * PayU server-to-server webhook. Requires:
 *  1. Valid txnid format, key match, amount == 27.00, status == success
 *  2. Valid PayU reverse SHA-512 hash (timing-safe)
 *  3. Known initiation record in Supabase/memory OR valid HMAC udf3 signature
 *  4. Official PayU verify_payment server-to-server confirmation
 *  5. Unique mihpayid check in Supabase
 */
async function verifyAndFinalizePayuPayment(
  body: Record<string, unknown>,
  cfg: PayuEnvConfig,
  baseUrl: string,
  source: 'callback' | 'webhook'
): Promise<PayuFinalizeOutcome> {
  const txnid = sanitizeField(body.txnid, 64);
  if (!txnid || !TXNID_PATTERN.test(txnid)) {
    return { status: 'rejected', reason: 'invalid_txnid' };
  }

  const sbRow = await sbGetTransaction(txnid);
  if (
    sbRow &&
    sbRow.payment_status === 'success' &&
    sbRow.verification_status === 'verified' &&
    sbRow.reverse_hash_verified &&
    sbRow.verify_api_confirmed
  ) {
    if (sbRow.meta_capi_status === 'not_sent' || sbRow.meta_capi_status === 'failed') {
      await dispatchVerifiedPurchaseToMeta(txnid, baseUrl);
    }
    const refreshed = (await sbGetTransaction(txnid)) || sbRow;
    return {
      status: 'already_verified',
      receipt: rowToReceipt(refreshed),
    };
  }

  const memExisting = txMemory.get(txnid);

  const reverseHashOk = verifyPayuReverseHash(body, cfg.salt);
  const statusStr =
    typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  const paidAmt =
    typeof body.amount === 'string'
      ? Number(body.amount)
      : typeof body.amount === 'number' && Number.isFinite(body.amount)
        ? body.amount
        : NaN;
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
    Boolean(sbRow) ||
    Boolean(memExisting) ||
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

    console.warn(`[payu:${source}:rejected]`, { step, txnid, env: cfg.env });

    if (statusStr !== 'success' && reverseHashOk && keyOk && initOk) {
      const mapped =
        statusStr === 'cancel' || statusStr === 'cancelled'
          ? 'cancelled'
          : 'failed';
      await sbMarkTransactionRejected(
        txnid,
        mapped,
        sanitizeField(body.error_Message, 180) ||
          sanitizeField(body.field9, 180) ||
          'Payment was not completed on PayU.',
        false
      );
      if (memExisting && memExisting.status !== 'verified_paid') {
        memExisting.status = 'failed';
        memExisting.errorMessage = 'Payment was not completed on PayU.';
        persistTx(memExisting);
      }
    }

    return { status: 'rejected', reason: step };
  }

  // Record reverse hash verification immediately so a deferred verify_payment retry can complete cleanly
  await sbEnsureRowExists({
    txnid,
    name: firstname || undefined,
    email: email || undefined,
    phone: phone || undefined,
    hasLaptop: udf1 === 'laptop',
  });
  await sbMarkReverseHashVerified(txnid);

  const serverCheck = await verifyWithPayuServer(txnid, cfg);
  if (serverCheck.reachable && !serverCheck.paid) {
    console.warn(`[payu:${source}:rejected]`, {
      step: 'payu_verify_api_rejected',
      txnid,
      env: cfg.env,
      apiStatus: serverCheck.status,
    });
    const isPending = serverCheck.status === 'pending';
    if (!isPending) {
      await sbMarkTransactionRejected(
        txnid,
        'failed',
        serverCheck.errorMessage || 'PayU server did not confirm payment.',
        true
      );
      if (memExisting) {
        memExisting.status = 'failed';
        memExisting.errorMessage =
          serverCheck.errorMessage || 'PayU server did not confirm payment.';
        persistTx(memExisting);
      }
      return { status: 'rejected', reason: 'payu_verify_api_rejected' };
    }
    return { status: 'deferred', reason: 'payu_payment_pending' };
  }

  if (!serverCheck.reachable) {
    console.warn(`[payu:${source}:deferred]`, {
      step: 'payu_verify_api_unreachable',
      txnid,
      env: cfg.env,
    });
    return { status: 'deferred', reason: 'payu_verify_api_unreachable' };
  }

  const mihpayid =
    serverCheck.mihpayid || sanitizeField(body.mihpayid, 64) || txnid;

  if (mihpayid && usedMihpayIds.has(mihpayid) && memExisting?.mihpayid !== mihpayid) {
    return { status: 'rejected', reason: 'duplicate_mihpayid' };
  }

  const mihRow = await sbFindByMihpayId(mihpayid);
  if (mihRow && mihRow.txnid !== txnid) {
    return { status: 'rejected', reason: 'duplicate_mihpayid' };
  }

  const paidAt = new Date().toISOString();
  const paymentMode =
    serverCheck.paymentMode || sanitizeField(body.mode, 32) || 'PayU';
  const bankRefNum =
    serverCheck.bankRefNum || sanitizeField(body.bank_ref_num, 64) || undefined;
  const resolvedName =
    sbRow?.customer_name ||
    memExisting?.name ||
    firstname ||
    serverCheck.firstname ||
    'Candidate';
  const resolvedEmail =
    sbRow?.customer_email || memExisting?.email || email || serverCheck.email || '';
  const resolvedPhone =
    sbRow?.customer_phone || memExisting?.phone || phone || serverCheck.phone || '';
  const resolvedHasLaptop = sbRow
    ? sbRow.has_laptop
    : memExisting
      ? memExisting.hasLaptop
      : udf1 === 'laptop';

  const { row: verifiedRow, conflict } = await sbMarkTransactionVerified({
    txnid,
    mihpayid,
    paymentMode,
    bankRefNum,
    name: resolvedName,
    email: resolvedEmail,
    phone: resolvedPhone,
    hasLaptop: resolvedHasLaptop,
    paidAt,
  });

  if (conflict) {
    return { status: 'rejected', reason: 'duplicate_mihpayid' };
  }

  const confirmed: StoredTransaction = {
    txnid,
    name: resolvedName,
    email: resolvedEmail,
    phone: resolvedPhone,
    hasLaptop: resolvedHasLaptop,
    status: 'verified_paid',
    createdAt: sbRow?.created_at || memExisting?.createdAt || paidAt,
    mihpayid,
    paymentMode,
    bankRefNum,
    paidAt: verifiedRow?.paid_at || paidAt,
  };
  persistTx(confirmed);

  const canClaimInDb =
    verifiedRow !== null &&
    verifiedRow.payment_status === 'success' &&
    verifiedRow.verification_status === 'verified' &&
    verifiedRow.reverse_hash_verified &&
    verifiedRow.verify_api_confirmed;

  if (canClaimInDb) {
    await dispatchVerifiedPurchaseToMeta(txnid, baseUrl);
    const afterCapi = (await sbGetTransaction(txnid)) || verifiedRow;
    return {
      status: 'verified',
      receipt: rowToReceipt(afterCapi),
    };
  }

  return {
    status: 'verified',
    receipt: toReceipt(confirmed, !loadSupabaseConfig()),
  };
}

export function mountPayuRoutes(app: Express): void {
  // Normalize Vercel rewrite query (?__path=...) back to /api/...
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const rawPath = req.query?.__path;
    if (typeof rawPath === 'string' && rawPath.length > 0) {
      const cleaned = rawPath.replace(/^\/+/, '');
      const parsed = new URL(req.url, 'http://localhost');
      parsed.searchParams.delete('__path');
      const qs = parsed.searchParams.toString();
      req.url = `/api/${cleaned}${qs ? `?${qs}` : ''}`;
    }
    next();
  });

  app.options('/api/payu/*', (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    res.status(204).end();
  });

  app.get('/api/payu/config', async (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    const status = getPayuPublicStatus();
    if (req.query.verify === '1') {
      const [credentialCheck, supabaseCheck, metaCapiCheck] = await Promise.all([
        status.configured
          ? checkPayuCredentialHealth()
          : Promise.resolve(undefined),
        status.supabaseConfigured
          ? checkSupabaseHealth()
          : Promise.resolve(undefined),
        status.metaCapiConfigured
          ? checkMetaCapiHealth()
          : Promise.resolve(undefined),
      ]);
      res.json({
        ...status,
        ...(credentialCheck ? { credentialCheck } : {}),
        ...(supabaseCheck ? { supabaseCheck } : {}),
        ...(metaCapiCheck ? { metaCapiCheck } : {}),
      });
      return;
    }
    res.json(status);
  });

  app.post('/api/payu/initiate', async (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    const cfg = loadPayuConfig();
    if (!cfg) {
      res.status(503).json({
        code: 'GATEWAY_NOT_CONFIGURED',
        error:
          'PayU credentials are not configured yet. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in your Vercel / server environment variables.',
      });
      return;
    }

    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};

    const firstname = sanitizeFirstname(body.name);
    const email = sanitizeField(body.email, 160).toLowerCase();
    const phone = normalizeIndianPhone(body.phone);
    const hasLaptop = Boolean(body.hasLaptop);

    if (firstname.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
      res.status(400).json({
        error: 'Please enter a valid 10-digit WhatsApp / Mobile number.',
      });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!hasLaptop) {
      res.status(400).json({
        error:
          'A laptop is required for practical training and live client projects.',
      });
      return;
    }

    const txnid = `SCZ${Date.now().toString(36).toUpperCase()}${crypto
      .randomBytes(5)
      .toString('hex')
      .toUpperCase()}`.slice(0, 25);

    const baseUrl = resolveBaseUrl(req);
    const surl = `${baseUrl}/api/payu/callback/success`;
    const furl = `${baseUrl}/api/payu/callback/failure`;
    const amount = PAYU_AMOUNT_STR;
    const productinfo = PAYU_PRODUCT_INFO;
    const udf1 = 'laptop';
    const udf2 = 'scalyze';
    const udf3 = signInitUdf3({ txnid, amount, email, udf1, udf2 }, cfg);
    const udf4 = '';
    const udf5 = '';

    const baseFields = {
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
    };

    const hash = generatePayuForwardHash({
      key: baseFields.key,
      txnid: baseFields.txnid,
      amount: baseFields.amount,
      productinfo: baseFields.productinfo,
      firstname: baseFields.firstname,
      email: baseFields.email,
      udf1: baseFields.udf1,
      udf2: baseFields.udf2,
      udf3: baseFields.udf3,
      udf4: baseFields.udf4,
      udf5: baseFields.udf5,
      salt: cfg.salt,
    });

    const cookieHeader = req.get('cookie');
    const fbp =
      sanitizeMetaClickId(body.fbp) ||
      sanitizeMetaClickId(parseCookieHeader(cookieHeader, '_fbp'));
    const fbc =
      sanitizeMetaClickId(body.fbc) ||
      sanitizeMetaClickId(parseCookieHeader(cookieHeader, '_fbc'));
    const clientIp = extractClientIp(req);
    const clientUserAgent = sanitizeField(req.get('user-agent') || '', 400) || undefined;
    const eventSourceUrl = sanitizeEventSourceUrl(body.eventSourceUrl, baseUrl);

    console.info('[payu:initiate]', {
      txnid: baseFields.txnid,
      env: cfg.env,
      checkoutUrl: cfg.checkoutUrl,
      amount: baseFields.amount,
      keyLen: cfg.key.length,
      saltLen: cfg.salt.length,
      hashPrefix: hash.slice(0, 8),
      hashLen: hash.length,
      surl: baseFields.surl,
      furl: baseFields.furl,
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

    await sbInsertPendingTransaction({
      txnid,
      name: firstname,
      email,
      phone,
      hasLaptop,
      fbp,
      fbc,
      clientIp,
      clientUserAgent,
      eventSourceUrl,
    });

    res.json({
      actionUrl: cfg.checkoutUrl,
      fields: {
        ...baseFields,
        hash,
      },
    });
  });

  app.post('/api/payu/callback/success', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = loadPayuConfig();
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const txnid = sanitizeField(body.txnid, 64);

    if (!cfg || !txnid || !TXNID_PATTERN.test(txnid)) {
      res.redirect(303, '/?payu_error=invalid_callback');
      return;
    }

    const baseUrl = resolveBaseUrl(req);
    const outcome = await verifyAndFinalizePayuPayment(
      body,
      cfg,
      baseUrl,
      'callback'
    );

    if (
      (outcome.status === 'verified' || outcome.status === 'already_verified') &&
      outcome.receipt
    ) {
      const token = createReceiptToken(outcome.receipt, cfg);
      res.redirect(
        303,
        safeRelativeRedirect(
          `/thank-you?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`
        )
      );
      return;
    }

    if (outcome.status === 'deferred') {
      res.redirect(
        303,
        safeRelativeRedirect(`/?payu_txnid=${encodeURIComponent(txnid)}`)
      );
      return;
    }

    res.redirect(303, '/?payu_error=verification_failed');
  });

  app.get('/api/payu/callback/success', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, '/?payu_error=invalid_callback');
  });

  // Server-to-server PayU webhook endpoint (supports form-urlencoded or JSON)
  app.post('/api/payu/webhook', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = loadPayuConfig();
    if (!cfg) {
      res.status(503).json({ ok: false, error: 'Gateway not configured.' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const baseUrl = resolveBaseUrl(req);
    const outcome = await verifyAndFinalizePayuPayment(
      body,
      cfg,
      baseUrl,
      'webhook'
    );

    if (outcome.status === 'verified' || outcome.status === 'already_verified') {
      res.status(200).json({ ok: true, status: outcome.status });
      return;
    }

    if (outcome.status === 'deferred') {
      res.status(202).json({ ok: false, status: 'pending' });
      return;
    }

    res.status(400).json({ ok: false, error: 'Webhook verification failed.' });
  });

  app.get('/api/payu/webhook', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ ok: false, error: 'Method not allowed.' });
  });

  app.post('/api/payu/callback/failure', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    const txnid = sanitizeField(body.txnid, 64);
    const reason =
      sanitizeField(body.error_Message, 180) ||
      sanitizeField(body.field9, 180) ||
      'Payment was not completed on PayU.';

    if (txnid && TXNID_PATTERN.test(txnid)) {
      const sbRow = await sbGetTransaction(txnid);
      if (sbRow && sbRow.verification_status === 'verified') {
        const cfg = loadPayuConfig();
        if (cfg) {
          const token = createReceiptToken(rowToReceipt(sbRow), cfg);
          res.redirect(
            303,
            safeRelativeRedirect(
              `/thank-you?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`
            )
          );
          return;
        }
        res.redirect(
          303,
          safeRelativeRedirect(`/?payu_txnid=${encodeURIComponent(txnid)}`)
        );
        return;
      }

      const existing = txMemory.get(txnid);
      if (existing && existing.status === 'verified_paid') {
        const cfg = loadPayuConfig();
        if (cfg) {
          const token = createReceiptToken(toReceipt(existing, false), cfg);
          res.redirect(
            303,
            safeRelativeRedirect(
              `/thank-you?payu_txnid=${encodeURIComponent(txnid)}&payu_token=${encodeURIComponent(token)}`
            )
          );
          return;
        }
        res.redirect(
          303,
          safeRelativeRedirect(`/?payu_txnid=${encodeURIComponent(txnid)}`)
        );
        return;
      }

      const cfg = loadPayuConfig();
      const reverseHashOk = cfg ? verifyPayuReverseHash(body, cfg.salt) : false;
      const keyOk = cfg ? typeof body.key === 'string' && body.key === cfg.key : false;
      const payuStatus = sanitizeField(body.status, 32).toLowerCase();
      const mappedStatus =
        payuStatus === 'cancel' || /cancel/i.test(reason)
          ? 'cancelled'
          : 'failed';
      const errCode =
        mappedStatus === 'cancelled' ? 'payment_cancelled' : 'payment_failed';

      if (reverseHashOk && keyOk) {
        await sbMarkTransactionRejected(txnid, mappedStatus, reason, false);
        if (existing) {
          existing.status = 'failed';
          existing.errorMessage = reason;
          persistTx(existing);
        }
      }

      res.redirect(
        303,
        safeRelativeRedirect(
          `/?payu_error=${encodeURIComponent(errCode)}&payu_txnid=${encodeURIComponent(txnid)}`
        )
      );
      return;
    }

    res.redirect(303, '/?payu_error=payment_cancelled');
  });

  app.get('/api/payu/callback/failure', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, '/?payu_error=payment_cancelled');
  });

  app.get('/api/payu/transaction/:txnid', async (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    const txnid = sanitizeField(req.params.txnid, 64);
    if (!TXNID_PATTERN.test(txnid)) {
      res.status(400).json({ error: 'Invalid transaction reference.' });
      return;
    }

    const cfg = loadPayuConfig();
    if (!cfg) {
      res.status(503).json({ error: 'PayU gateway is not configured on the server.' });
      return;
    }

    const baseUrl = resolveBaseUrl(req);
    const sbRow = await sbGetTransaction(txnid);

    // 1. Authoritative Supabase verified record
    if (
      sbRow &&
      sbRow.payment_status === 'success' &&
      sbRow.verification_status === 'verified' &&
      sbRow.reverse_hash_verified &&
      sbRow.verify_api_confirmed
    ) {
      if (sbRow.meta_capi_status === 'not_sent' || sbRow.meta_capi_status === 'failed') {
        await dispatchVerifiedPurchaseToMeta(txnid, baseUrl);
      }
      const latest = (await sbGetTransaction(txnid)) || sbRow;
      res.json({
        status: 'verified_paid',
        errorMessage: null,
        registration: rowToReceipt(latest),
      });
      return;
    }

    // 2. Signed receipt token fallback (only accepted if HMAC validates; cross-checked with DB when present)
    const token =
      typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (token && !sbRow) {
      const verifiedReceipt = verifyReceiptToken(token, txnid, cfg);
      if (verifiedReceipt) {
        const dbConfigured = Boolean(loadSupabaseConfig());
        res.json({
          status: 'verified_paid',
          errorMessage: null,
          registration: {
            ...verifiedReceipt,
            verified: dbConfigured ? Boolean(verifiedReceipt.verified) : false,
            eventId: dbConfigured ? verifiedReceipt.eventId : undefined,
          },
        });
        return;
      }
    }

    // 3. Re-verify directly with PayU official server-to-server verify_payment API
    const existing = txMemory.get(txnid);
    const serverCheck = await verifyWithPayuServer(txnid, cfg);
    if (serverCheck.reachable && serverCheck.paid) {
      const mihpayid = serverCheck.mihpayid || txnid;

      // Only promote DB row to verified + fire Meta Purchase when reverse hash was also verified
      if (sbRow && sbRow.reverse_hash_verified) {
        const { row: verifiedRow, conflict } = await sbMarkTransactionVerified({
          txnid,
          mihpayid,
          paymentMode: serverCheck.paymentMode || 'PayU',
          bankRefNum: serverCheck.bankRefNum,
          name: sbRow.customer_name || existing?.name || serverCheck.firstname || 'Candidate',
          email: sbRow.customer_email || existing?.email || serverCheck.email || '',
          phone: sbRow.customer_phone || existing?.phone || serverCheck.phone || '',
          hasLaptop: sbRow.has_laptop,
          paidAt: sbRow.paid_at || new Date().toISOString(),
        });

        if (conflict) {
          res.json({
            status: 'failed',
            errorMessage: 'Duplicate payment reference detected.',
            registration: null,
          });
          return;
        }

        if (verifiedRow) {
          await dispatchVerifiedPurchaseToMeta(txnid, baseUrl);
          const latest = (await sbGetTransaction(txnid)) || verifiedRow;
          res.json({
            status: 'verified_paid',
            errorMessage: null,
            registration: rowToReceipt(latest),
          });
          return;
        }
      }

      // If reverse hash callback hasn't arrived yet, show receipt without firing unverified Purchase
      console.info('[payu:lookup:awaiting_reverse_hash]', { txnid });
      const confirmed: StoredTransaction = {
        txnid,
        name: sbRow?.customer_name || existing?.name || serverCheck.firstname || 'Candidate',
        email: sbRow?.customer_email || existing?.email || serverCheck.email || '',
        phone: sbRow?.customer_phone || existing?.phone || serverCheck.phone || '',
        hasLaptop: sbRow ? sbRow.has_laptop : existing ? existing.hasLaptop : true,
        status: 'verified_paid',
        createdAt: sbRow?.created_at || existing?.createdAt || new Date().toISOString(),
        mihpayid,
        paymentMode: serverCheck.paymentMode || 'PayU',
        bankRefNum: serverCheck.bankRefNum,
        paidAt: sbRow?.paid_at || existing?.paidAt || new Date().toISOString(),
      };
      persistTx(confirmed);
      res.json({
        status: 'verified_paid',
        errorMessage: null,
        registration: toReceipt(confirmed, false),
      });
      return;
    }

    if (serverCheck.reachable && serverCheck.status === 'pending') {
      res.json({
        status: 'pending',
        errorMessage:
          serverCheck.errorMessage ||
          'Payment is still pending confirmation with PayU.',
        registration: null,
      });
      return;
    }

    if (sbRow && (sbRow.payment_status === 'failed' || sbRow.payment_status === 'cancelled')) {
      res.json({
        status: 'failed',
        errorMessage:
          sbRow.error_message || 'PayU payment was not completed.',
        registration: null,
      });
      return;
    }

    if (existing && existing.status === 'failed') {
      res.json({
        status: 'failed',
        errorMessage:
          existing.errorMessage || 'PayU payment was not completed.',
        registration: null,
      });
      return;
    }

    if (serverCheck.reachable) {
      res.json({
        status: 'failed',
        errorMessage:
          serverCheck.errorMessage ||
          'Payment could not be confirmed with PayU.',
        registration: null,
      });
      return;
    }

    res.status(502).json({
      error: 'Could not confirm payment with PayU right now. Please try again.',
    });
  });

  app.all('/api/payu/*', (req: Request, res: Response) => {
    applyCorsHeaders(req, res);
    res.status(404).json({ error: 'PayU endpoint not found.' });
  });
}

const vercelApp = express();
vercelApp.disable('x-powered-by');
vercelApp.set('trust proxy', true);
vercelApp.use(express.json({ limit: '16kb' }));
vercelApp.use(express.urlencoded({ extended: false, limit: '64kb' }));
mountPayuRoutes(vercelApp);

export default vercelApp;
