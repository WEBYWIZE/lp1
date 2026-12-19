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

let viewContentFired = false;
let initiateCheckoutFired = false;

function canTrack(): boolean {
  return typeof window !== 'undefined' && typeof window.fbq === 'function';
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
