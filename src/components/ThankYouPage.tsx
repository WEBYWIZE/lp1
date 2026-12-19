import { useEffect, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { PaidCandidateRecord } from '../types';
import { fetchVerifiedPayuTransaction } from '../lib/payuCheckout';
import { trackVerifiedPurchase } from '../lib/metaPixel';
import { ScalyzeLogo } from './ScalyzeLogo';
import { LiveBackground } from './LiveBackground';

const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];
const LAST_TX_SESSION_KEY = 'scalyze_last_verified_txnid';
const TXNID_PATTERN = /^SCZ[A-Z0-9]{6,22}$/;

function saveSessionTxnid(txnid: string): void {
  try {
    window.sessionStorage.setItem(LAST_TX_SESSION_KEY, txnid);
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

function readSessionTxnid(): string | null {
  try {
    const val = window.sessionStorage.getItem(LAST_TX_SESSION_KEY);
    return val && TXNID_PATTERN.test(val) ? val : null;
  } catch {
    return null;
  }
}

function clearSessionTxnid(): void {
  try {
    window.sessionStorage.removeItem(LAST_TX_SESSION_KEY);
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

interface ThankYouPageProps {
  initialRegistration?: PaidCandidateRecord | null;
}

export function ThankYouPage({ initialRegistration = null }: ThankYouPageProps) {
  const handledRef = useRef(false);
  const [phase, setPhase] = useState<'verifying' | 'verified' | 'rejected'>(
    initialRegistration ? 'verified' : 'verifying'
  );
  const [registration, setRegistration] = useState<PaidCandidateRecord | null>(
    initialRegistration
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isDesignPreview, setIsDesignPreview] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    if (phase === 'verified') {
      document.title =
        import.meta.env.DEV && isDesignPreview
          ? 'Thank You Page Design Preview — SCALYZE'
          : 'Payment Successful — SCALYZE Registration Confirmed';
    }
    return () => {
      document.title = previousTitle;
    };
  }, [phase, isDesignPreview]);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    // If passed directly after a server-verified lookup on '/', record txnid for safe refresh re-verification
    if (initialRegistration) {
      saveSessionTxnid(initialRegistration.txnid);
      if (
        initialRegistration.verified === true &&
        initialRegistration.eventId
      ) {
        trackVerifiedPurchase({
          txnid: initialRegistration.txnid,
          eventId: initialRegistration.eventId,
          value: initialRegistration.amountInr,
          currency: initialRegistration.currency,
        });
      }
      return;
    }

    const params = new URLSearchParams(window.location.search);

    // Strictly dev-only visual preview (dead-code eliminated in production builds).
    // Never fires Meta Pixel Purchase, never calls Supabase/PayU, never persists state.
    if (import.meta.env.DEV && params.get('preview') === '1') {
      setIsDesignPreview(true);
      setRegistration({
        id: 'SCZPREVIEW000000',
        txnid: 'SCZPREVIEW000000',
        mihpayid: 'PREVIEW-ONLY',
        paymentMode: 'UPI (Sample)',
        amountInr: 27,
        currency: 'INR',
        name: 'Aarav Sharma',
        email: 'sample@example.com',
        phone: '9876543210',
        hasLaptop: true,
        programTitle: 'SCALYZE Hiring & Meta Ads + Claude AI Training',
        accessUrl: 'https://portal.scalyze.in/intro-training',
        paidAt: new Date().toISOString(),
        verified: false,
      });
      setPhase('verified');
      return;
    }

    const urlTxnid = params.get('payu_txnid')?.trim() || '';
    const urlToken = params.get('payu_token')?.trim() || null;

    // Strip query parameters immediately; never trust URL params alone
    if (window.location.search) {
      window.history.replaceState({}, '', '/thank-you');
    }

    const txnid =
      (urlTxnid && TXNID_PATTERN.test(urlTxnid) ? urlTxnid : null) ||
      readSessionTxnid();

    if (!txnid) {
      clearSessionTxnid();
      window.location.replace('/');
      return;
    }

    let cancelled = false;

    fetchVerifiedPayuTransaction(txnid, urlToken)
      .then((result) => {
        if (cancelled) return;
        if (result.status === 'verified_paid' && result.registration) {
          const reg = result.registration;
          saveSessionTxnid(reg.txnid);
          setRegistration(reg);
          setPhase('verified');

          if (reg.verified === true && reg.eventId) {
            trackVerifiedPurchase({
              txnid: reg.txnid,
              eventId: reg.eventId,
              value: reg.amountInr,
              currency: reg.currency,
            });
          }
          return;
        }

        clearSessionTxnid();
        const errCode =
          result.status === 'pending' ? 'payment_pending' : 'verification_failed';
        setErrorMessage(
          result.errorMessage ||
            'Your payment could not be confirmed on the server.'
        );
        setPhase('rejected');
        window.setTimeout(() => {
          window.location.replace(`/?payu_error=${encodeURIComponent(errCode)}`);
        }, 1200);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        clearSessionTxnid();
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Could not verify your payment status right now.'
        );
        setPhase('rejected');
        window.setTimeout(() => {
          window.location.replace('/?payu_error=verification_failed');
        }, 1500);
      });

    return () => {
      cancelled = true;
    };
  }, [initialRegistration]);

  const handleCopyAccessLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  };

  const formattedPaidDate = registration?.paidAt
    ? new Date(registration.paidAt).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#FAF8FF] text-[#121224] relative overflow-x-clip flex flex-col justify-between">
        <LiveBackground />

        <header className="relative z-20">
          <div className="max-w-[1100px] mx-auto px-4 sm:px-8 h-[68px] sm:h-[76px] flex items-center justify-between gap-8">
            <a
              href="/"
              className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6D1DF2] rounded-xl shrink-0"
            >
              <ScalyzeLogo />
            </a>

            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#6D1DF2] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6D1DF2] rounded-lg"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              <span>Back to Home</span>
            </a>
          </div>
        </header>

        <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-8 py-8 sm:py-12">
          {phase === 'verifying' && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT }}
              className="w-full max-w-[520px] rounded-[28px] bg-white border border-[#EAE2FF] shadow-[0_20px_56px_-14px_rgba(109,29,242,0.16)] p-8 sm:p-10 text-center"
            >
              <Loader2 className="h-8 w-8 animate-spin text-[#6D1DF2] mx-auto" />
              <h1 className="mt-5 font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#121224] text-balance">
                Verifying your payment
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Confirming your ₹27 transaction directly with PayU before unlocking your registration.
              </p>
            </motion.div>
          )}

          {phase === 'rejected' && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT }}
              className="w-full max-w-[520px] rounded-[28px] bg-white border border-red-200 shadow-[0_20px_56px_-14px_rgba(18,18,36,0.1)] p-8 sm:p-10 text-center"
            >
              <div className="mx-auto h-12 w-12 rounded-2xl bg-red-50 flex items-center justify-center">
                <AlertCircle className="h-6 w-6 text-red-600" />
              </div>
              <h1 className="mt-5 font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#121224] text-balance">
                Payment Not Confirmed
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                {errorMessage ||
                  'This transaction has not been confirmed as paid. Redirecting you back to the registration page.'}
              </p>
              <a
                href="/"
                className="mt-6 inline-flex items-center justify-center gap-2 min-h-[48px] rounded-2xl bg-[#121224] hover:bg-[#232342] text-white text-sm font-bold px-6 py-3 transition-colors whitespace-nowrap"
              >
                <span>Return to Registration</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </a>
            </motion.div>
          )}

          {phase === 'verified' && registration && (
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE_OUT }}
              className="w-full max-w-[680px] rounded-[28px] bg-white border border-[#EAE2FF] shadow-[0_20px_56px_-14px_rgba(109,29,242,0.18)] p-6 sm:p-10"
            >
              {import.meta.env.DEV && isDesignPreview && (
                <div
                  role="note"
                  className="mb-6 rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-medium text-amber-900 text-center"
                >
                  Design preview only — sample data shown. No payment was made and no tracking event fired. Disabled automatically in production builds.
                </div>
              )}

              <div className="text-center">
                <motion.div
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.4, delay: 0.08, ease: EASE_OUT }}
                  className="mx-auto h-14 w-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center"
                >
                  <CheckCircle2 className="h-7 w-7 text-emerald-600" />
                </motion.div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-emerald-700">
                  <span>Payment Successful</span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>Registration Confirmed</span>
                </div>

                <h1 className="mt-2 font-display text-[30px] sm:text-[40px] font-extrabold tracking-[-0.025em] leading-[1.12] text-[#121224] text-balance">
                  Thank you, {registration.name}!
                </h1>

                <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed max-w-[48ch] mx-auto">
                  Your seat for the{' '}
                  <strong className="font-semibold text-[#121224]">
                    {registration.programTitle}
                  </strong>{' '}
                  is confirmed and verified with PayU.
                </p>
              </div>

              <div className="mt-8 pt-6 border-t border-[#EAE2FF] flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    Amount Paid
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-[#121224]">
                    {registration.programTitle}
                  </div>
                </div>
                <div className="font-display text-[36px] sm:text-[42px] font-extrabold tracking-tight text-[#6D1DF2] tabular-nums leading-none shrink-0">
                  ₹{registration.amountInr}
                  <span className="ml-1.5 text-sm font-bold text-slate-500">
                    {registration.currency}
                  </span>
                </div>
              </div>

              <dl className="mt-6 pt-6 border-t border-[#EAE2FF] grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Registered Name</dt>
                  <dd className="mt-0.5 font-semibold text-[#121224] truncate">
                    {registration.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Email Address</dt>
                  <dd className="mt-0.5 font-semibold text-[#121224] truncate">
                    {registration.email || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">WhatsApp Number</dt>
                  <dd className="mt-0.5 font-mono tabular-nums font-medium text-[#121224]">
                    {registration.phone || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Payment Mode</dt>
                  <dd className="mt-0.5 font-semibold text-[#121224]">
                    {registration.paymentMode}
                    {formattedPaidDate ? (
                      <span className="font-normal text-slate-500">
                        {' '}
                        · {formattedPaidDate}
                      </span>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Transaction ID</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-xs sm:text-[13px] font-medium text-slate-700 truncate">
                    {registration.txnid}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">PayU Payment ID</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-xs sm:text-[13px] font-semibold text-emerald-700 truncate">
                    {registration.mihpayid}
                  </dd>
                </div>
              </dl>

              {isSafeHttpUrl(registration.accessUrl) && (
                <div className="mt-8 pt-6 border-t border-[#EAE2FF]">
                  <div className="text-sm font-bold text-[#121224]">
                    Intro Training &amp; Interview Portal
                  </div>
                  <p className="mt-1 text-xs sm:text-sm text-slate-600">
                    Open your portal now or copy the link to save it for later.
                  </p>

                  <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <a
                      href={registration.accessUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8D41FF] via-[#7525F2] to-[#6113DF] hover:brightness-105 text-white font-bold text-[15px] px-6 py-3 shadow-[0_14px_30px_-8px_rgba(109,29,242,0.52)] transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D1DF2]"
                    >
                      <span>Open Training Portal</span>
                      <ExternalLink className="h-4 w-4 shrink-0" />
                    </a>

                    <button
                      type="button"
                      onClick={() => handleCopyAccessLink(registration.accessUrl)}
                      className="min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#F6F5FA] hover:bg-[#EFE8FF] border border-[#DED5F5] text-sm font-semibold text-[#6D1DF2] px-5 py-3 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D1DF2]"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span>Link Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 shrink-0" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-8 pt-6 border-t border-[#EAE2FF]">
                <h2 className="text-sm font-bold text-[#121224]">
                  What Happens Next
                </h2>
                <ol className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                  <li>
                    <span className="block font-semibold text-[#121224]">
                      01. Keep your laptop ready
                    </span>
                    You will practice Meta Ads + Claude AI workflows hands-on.
                  </li>
                  <li>
                    <span className="block font-semibold text-[#121224]">
                      02. Join the intro training
                    </span>
                    Use the portal link above to access your session details.
                  </li>
                  <li>
                    <span className="block font-semibold text-[#121224]">
                      03. Interview &amp; projects
                    </span>
                    Complete the session to qualify for real SCALYZE client projects.
                  </li>
                </ol>
              </div>
            </motion.div>
          )}
        </main>

        <footer className="relative z-10 py-6 px-4 sm:px-8">
          <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>Verified by PayU</span>
            <span aria-hidden="true">·</span>
            <span>SCALYZE Hiring Program</span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
