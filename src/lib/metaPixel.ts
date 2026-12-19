declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

const OFFER_PAYLOAD = {
  content_name: 'SCALYZE Hiring & Meta Ads + Claude AI Training',
  content_category: 'Intro Training',
  content_ids: ['scalyze-hiring-intro-27'],
  content_type: 'product',
  value: 27,
  currency: 'INR',
} as const;

const TXNID_PATTERN = /^SCZ[A-Z0-9]{6,22}$/;
const EVENT_ID_PATTERN = /^payu_SCZ[A-Z0-9]{6,22}$/;
const PURCHASE_STORAGE_PREFIX = 'scalyze_meta_purchase_';

let viewContentFired = false;
let initiateCheckoutFired = false;
const firedPurchaseEventIds = new Set<string>();

function canTrack(): boolean {
  return typeof window !== 'undefined' && typeof window.fbq === 'function';
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined' || !document.cookie) return undefined;
  const target = `${name}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      const value = trimmed.slice(target.length).trim();
      return value ? decodeURIComponent(value).slice(0, 255) : undefined;
    }
  }
  return undefined;
}

/**
 * Reads Meta browser identifiers (_fbp, _fbc) to forward to the server at checkout initiation
 * for higher Conversions API Event Match Quality.
 */
export function getMetaBrowserIdentifiers(): {
  fbp?: string;
  fbc?: string;
  eventSourceUrl?: string;
} {
  if (typeof window === 'undefined') return {};
  const fbp = readCookie('_fbp');
  let fbc = readCookie('_fbc');

  if (!fbc) {
    const params = new URLSearchParams(window.location.search);
    const fbclid = params.get('fbclid')?.trim();
    if (fbclid && /^[A-Za-z0-9._-]{8,200}$/.test(fbclid)) {
      fbc = `fb.1.${Date.now()}.${fbclid}`;
    }
  }

  let eventSourceUrl: string | undefined;
  try {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    eventSourceUrl = url.toString().slice(0, 300);
  } catch {
    eventSourceUrl = undefined;
  }

  return { fbp, fbc, eventSourceUrl };
}

/**
 * Fires Meta Pixel ViewContent once per page load when the offer content loads.
 * Uses the existing global fbq instance without re-initializing or duplicating PageView.
 */
export function trackViewContent(): void {
  if (viewContentFired || !canTrack()) return;
  viewContentFired = true;
  window.fbq!('track', 'ViewContent', { ...OFFER_PAYLOAD });
}

/**
 * Fires Meta Pixel InitiateCheckout once per page load when the user submits
 * the Register Now at ₹27 checkout form. Never fires Purchase.
 */
export function trackInitiateCheckout(): void {
  if (initiateCheckoutFired || !canTrack()) return;
  initiateCheckoutFired = true;
  window.fbq!('track', 'InitiateCheckout', {
    ...OFFER_PAYLOAD,
    num_items: 1,
  });
}

function hasStoredPurchase(eventId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${PURCHASE_STORAGE_PREFIX}${eventId}`) === '1';
  } catch {
    return false;
  }
}

function markStoredPurchase(eventId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${PURCHASE_STORAGE_PREFIX}${eventId}`, '1');
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

/**
 * Fires Meta Pixel Purchase strictly for server-verified PayU transactions.
 * Uses the deterministic eventID (`payu_<txnid>`) to deduplicate with server-side CAPI
 * and guards against duplicate browser events via in-memory Set and localStorage.
 */
export function trackVerifiedPurchase(params: {
  txnid: string;
  eventId: string;
  value: number;
  currency: string;
}): boolean {
  if (!canTrack()) return false;
  if (!TXNID_PATTERN.test(params.txnid)) return false;
  if (!EVENT_ID_PATTERN.test(params.eventId)) return false;
  if (params.eventId !== `payu_${params.txnid}`) return false;
  if (!Number.isFinite(params.value) || params.value <= 0) return false;
  if (!/^[A-Z]{3}$/.test(params.currency)) return false;

  if (
    firedPurchaseEventIds.has(params.eventId) ||
    hasStoredPurchase(params.eventId)
  ) {
    return false;
  }

  firedPurchaseEventIds.add(params.eventId);
  markStoredPurchase(params.eventId);

  window.fbq!(
    'track',
    'Purchase',
    {
      ...OFFER_PAYLOAD,
      value: params.value,
      currency: params.currency,
      order_id: params.txnid,
      num_items: 1,
    },
    { eventID: params.eventId }
  );

  return true;
}
