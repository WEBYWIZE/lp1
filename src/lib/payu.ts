import { PaidCandidateRecord, PaymentGatewayConfig } from '../types';

export interface PayuCandidateInput {
  name: string;
  email: string;
  phone: string;
  hasLaptop: boolean;
}

export interface PayuVerificationResponse {
  status: 'pending' | 'verified_paid' | 'failed';
  errorMessage: string | null;
  registration: PaidCandidateRecord | null;
}

function isInsideIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function getPayuConfig(): Promise<PaymentGatewayConfig> {
  const res = await fetch('/api/payu/config?verify=1', {
    method: 'GET',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error('Unable to load PayU gateway configuration.');
  }
  return (await res.json()) as PaymentGatewayConfig;
}

export async function startPayuCheckout(
  input: PayuCandidateInput
): Promise<{ openedInNewTab: boolean }> {
  const res = await fetch('/api/payu/initiate', {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(input),
  });

  const data = (await res.json().catch(() => ({}))) as {
    actionUrl?: string;
    fields?: Record<string, string>;
    error?: string;
  };

  if (!res.ok || !data.actionUrl || !data.fields) {
    throw new Error(
      data.error || 'Could not initialize PayU checkout. Please try again.'
    );
  }

  const targetUrl = new URL(data.actionUrl);
  if (
    targetUrl.protocol !== 'https:' ||
    (targetUrl.hostname !== 'secure.payu.in' &&
      targetUrl.hostname !== 'test.payu.in')
  ) {
    throw new Error('Unexpected PayU checkout URL.');
  }

  const inIframe = isInsideIframe();
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = data.actionUrl;
  form.acceptCharset = 'UTF-8';
  form.enctype = 'application/x-www-form-urlencoded';
  form.target = inIframe ? '_blank' : '_self';
  form.style.display = 'none';

  for (const [key, value] of Object.entries(data.fields)) {
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = key;
    field.value = value;
    form.appendChild(field);
  }

  document.body.appendChild(form);
  form.submit();

  if (inIframe) {
    window.setTimeout(() => form.remove(), 1000);
  }

  return { openedInNewTab: inIframe };
}

export async function verifyPayuPayment(
  txnid: string,
  token?: string | null
): Promise<PayuVerificationResponse> {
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
    | PayuVerificationResponse
    | { error?: string };

  if (!res.ok || !('status' in data)) {
    throw new Error(
      ('error' in data && data.error) || 'Could not verify PayU payment.'
    );
  }
  return data;
}
