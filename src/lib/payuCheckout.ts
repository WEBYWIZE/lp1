import { PaidCandidateRecord, PaymentGatewayConfig } from '../types';
import { getMetaBrowserIdentifiers } from './metaPixel';

function isInsideIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function fetchPayuConfig(): Promise<PaymentGatewayConfig> {
  const res = await fetch('/api/payu/config?verify=1', {
    method: 'GET',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Unable to load PayU gateway status.');
  }
  return (await res.json()) as PaymentGatewayConfig;
}

export interface PayuInitiateInput {
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
}

/**
 * Requests a server-signed PayU SHA-512 payment payload for ₹27.00
 * and submits an official UTF-8 POST form directly to PayU Hosted Checkout.
 */
export async function initiatePayuPayment({
  name,
  email,
  phone,
  hasLaptop,
}: PayuInitiateInput): Promise<{ openedInNewTab: boolean }> {
  const metaCtx = getMetaBrowserIdentifiers();
  const res = await fetch('/api/payu/initiate', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      name,
      email,
      phone,
      hasLaptop,
      fbp: metaCtx.fbp,
      fbc: metaCtx.fbc,
      eventSourceUrl: metaCtx.eventSourceUrl,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    actionUrl?: string;
    fields?: Record<string, string>;
    error?: string;
  };

  if (!res.ok || !data.actionUrl || !data.fields) {
    throw new Error(
      data.error ||
        `Could not initialize PayU checkout (HTTP ${res.status}). Please try again.`
    );
  }

  const parsedUrl = new URL(data.actionUrl);
  if (
    parsedUrl.protocol !== 'https:' ||
    (parsedUrl.hostname !== 'secure.payu.in' &&
      parsedUrl.hostname !== 'test.payu.in')
  ) {
    throw new Error('Unexpected payment checkout destination.');
  }

  const inIframe = isInsideIframe();
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = data.actionUrl;
  form.acceptCharset = 'UTF-8';
  form.enctype = 'application/x-www-form-urlencoded';
  form.target = inIframe ? '_blank' : '_self';
  form.style.display = 'none';

  Object.entries(data.fields).forEach(([key, value]) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = value;
    form.appendChild(input);
  });

  document.body.appendChild(form);
  form.submit();

  if (inIframe) {
    window.setTimeout(() => form.remove(), 1000);
  }

  return { openedInNewTab: inIframe };
}

export interface PayuTransactionLookupResult {
  status: 'pending' | 'verified_paid' | 'failed';
  errorMessage: string | null;
  registration: PaidCandidateRecord | null;
}

export async function fetchVerifiedPayuTransaction(
  txnid: string,
  token?: string | null
): Promise<PayuTransactionLookupResult> {
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  const res = await fetch(
    `/api/payu/transaction/${encodeURIComponent(txnid)}${qs}`,
    {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    }
  );
  const data = (await res.json().catch(() => ({}))) as
    | PayuTransactionLookupResult
    | { error?: string };

  if (!res.ok || !('status' in data)) {
    throw new Error(
      ('error' in data && data.error) || 'Could not verify PayU transaction.'
    );
  }
  return data;
}
