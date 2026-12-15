import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PROGRAM_FEE_INR = 27;
const PROGRAM_FEE_FIXED = '27.00'; // Authoritative server-side amount for PayU
const PROGRAM_CURRENCY = 'INR';
const PRODUCT_INFO = 'SCALYZE Hiring Program - Meta Ads and Claude AI Intro Training';
const ONBOARDING_PORTAL_URL = 'https://portal.scalyze.in/intro-training';

const PAYU_LIVE_URL = 'https://secure.payu.in/_payment';
const PAYU_TEST_URL = 'https://test.payu.in/_payment';

interface PayuCandidateRecord {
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

const MAX_TX_CACHE = 500;
const txStore = new Map<string, PayuCandidateRecord>();

function saveTxRecord(record: PayuCandidateRecord) {
  if (txStore.size >= MAX_TX_CACHE) {
    const oldestKey = txStore.keys().next().value;
    if (oldestKey) txStore.delete(oldestKey);
  }
  txStore.set(record.txnid, record);
}

function getPayuConfig(): {
  key: string;
  salt: string;
  env: 'live' | 'test';
  actionUrl: string;
} | null {
  const key = (process.env.PAYU_MERCHANT_KEY || '').trim();
  const salt = (process.env.PAYU_MERCHANT_SALT || '').trim();
  const envRaw = (process.env.PAYU_ENV || 'live').trim().toLowerCase();
  const env: 'live' | 'test' = envRaw === 'test' ? 'test' : 'live';

  if (!key || !salt) return null;
  return {
    key,
    salt,
    env,
    actionUrl: env === 'test' ? PAYU_TEST_URL : PAYU_LIVE_URL,
  };
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\|/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

function isValidEmail(email: string): boolean {
  return email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function sanitizeIndianPhone(value: unknown): string {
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

function resolvePublicBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }

  const forwardedHost = sanitizeText(req.get('x-forwarded-host') || '', 160);
  const directHost = sanitizeText(req.get('host') || '', 160);
  const candidateHost = forwardedHost || directHost;
  const protoHeader = sanitizeText(req.get('x-forwarded-proto') || '', 16);
  const proto =
    protoHeader === 'https' || protoHeader === 'http'
      ? protoHeader
      : req.protocol || 'http';

  if (/^[a-zA-Z0-9.-]+(:\d+)?$/.test(candidateHost)) {
    return `${proto}://${candidateHost}`;
  }

  return `http://localhost:${PORT}`;
}

/**
 * PayU India SHA-512 Request Hash:
 * sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)
 */
function computePayuRequestHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1: string;
  udf2: string;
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
    '',
    '',
    '',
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
function verifyPayuResponseHash(body: Record<string, unknown>, salt: string): boolean {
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));

  app.get('/api/payu/config', (_req: Request, res: Response) => {
    const cfg = getPayuConfig();
    const envRaw = (process.env.PAYU_ENV || 'live').trim().toLowerCase();
    res.json({
      configured: Boolean(cfg),
      gateway: 'payu',
      env: envRaw === 'test' ? 'test' : 'live',
      amountInr: PROGRAM_FEE_INR,
      currency: PROGRAM_CURRENCY,
    });
  });

  app.post('/api/payu/initiate', (req: Request, res: Response) => {
    const cfg = getPayuConfig();
    if (!cfg) {
      res.status(503).json({
        code: 'GATEWAY_NOT_CONFIGURED',
        error:
          'PayU credentials are not configured yet. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in Settings -> Secrets to accept live ₹27 payments.',
      });
      return;
    }

    const name = sanitizeText(req.body?.name, 80);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const phone = sanitizeIndianPhone(req.body?.phone);
    const hasLaptop = Boolean(req.body?.hasLaptop);

    if (name.length < 2) {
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
        error: 'A laptop is required for practical training and live client projects.',
      });
      return;
    }

    const txnid = `SCZ${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const baseUrl = resolvePublicBaseUrl(req);
    const surl = `${baseUrl}/api/payu/callback/success`;
    const furl = `${baseUrl}/api/payu/callback/failure`;

    const udf1 = 'laptop_confirmed';
    const udf2 = 'hiring_meta_ads_claude_ai';

    const hash = computePayuRequestHash({
      key: cfg.key,
      txnid,
      amount: PROGRAM_FEE_FIXED,
      productinfo: PRODUCT_INFO,
      firstname: name,
      email,
      udf1,
      udf2,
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

    res.json({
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
        surl,
        furl,
        hash,
      },
    });
  });

  app.post('/api/payu/callback/success', (req: Request, res: Response) => {
    const cfg = getPayuConfig();
    const body = (req.body || {}) as Record<string, unknown>;
    const txnid = sanitizeText(body.txnid, 64);

    if (!cfg || !txnid) {
      res.redirect(303, '/?payu_error=invalid_callback');
      return;
    }

    const stored = txStore.get(txnid);
    const hashValid = verifyPayuResponseHash(body, cfg.salt);
    const payuStatus =
      typeof body.status === 'string' ? body.status.toLowerCase() : '';
    const paidAmount =
      typeof body.amount === 'string' ? Number(body.amount) : NaN;
    const keyMatches = typeof body.key === 'string' && body.key === cfg.key;

    if (
      stored &&
      hashValid &&
      keyMatches &&
      payuStatus === 'success' &&
      Math.abs(paidAmount - PROGRAM_FEE_INR) < 0.01
    ) {
      stored.status = 'verified_paid';
      stored.mihpayid = sanitizeText(body.mihpayid, 64) || undefined;
      stored.paymentMode = sanitizeText(body.mode, 32) || undefined;
      stored.bankRefNum = sanitizeText(body.bank_ref_num, 64) || undefined;
      stored.paidAt = new Date().toISOString();
      stored.errorMessage = undefined;
      txStore.set(txnid, stored);
    } else if (stored) {
      stored.status = 'failed';
      stored.errorMessage = 'Payment signature or amount verification failed.';
      txStore.set(txnid, stored);
    }

    res.redirect(303, `/?payu_txnid=${encodeURIComponent(txnid)}`);
  });

  app.post('/api/payu/callback/failure', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const txnid = sanitizeText(body.txnid, 64);
    const reason =
      sanitizeText(body.error_Message, 180) ||
      sanitizeText(body.field9, 180) ||
      'Payment was not completed on PayU.';

    if (txnid) {
      const stored = txStore.get(txnid);
      if (stored && stored.status !== 'verified_paid') {
        stored.status = 'failed';
        stored.errorMessage = reason;
        txStore.set(txnid, stored);
      }
      res.redirect(303, `/?payu_txnid=${encodeURIComponent(txnid)}`);
      return;
    }

    res.redirect(303, '/?payu_error=payment_cancelled');
  });

  app.get('/api/payu/transaction/:txnid', (req: Request, res: Response) => {
    const txnid = sanitizeText(req.params.txnid, 64);
    if (!/^SCZ[A-Z0-9]+$/.test(txnid)) {
      res.status(400).json({ error: 'Invalid transaction reference.' });
      return;
    }

    const record = txStore.get(txnid);
    if (!record) {
      res.status(404).json({ error: 'Transaction not found or expired.' });
      return;
    }

    res.json({
      status: record.status,
      errorMessage: record.errorMessage || null,
      registration:
        record.status === 'verified_paid'
          ? {
              id: record.txnid,
              txnid: record.txnid,
              mihpayid: record.mihpayid || record.txnid,
              paymentMode: record.paymentMode || 'PayU',
              bankRefNum: record.bankRefNum || null,
              amountInr: PROGRAM_FEE_INR,
              currency: record.currency,
              name: record.name,
              email: record.email,
              phone: record.phone,
              hasLaptop: record.hasLaptop,
              programTitle: 'SCALYZE Hiring & Meta Ads + Claude AI Training',
              accessUrl: ONBOARDING_PORTAL_URL,
              paidAt: record.paidAt || new Date().toISOString(),
            }
          : null,
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SCALYZE Hiring server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
