import { useState, useEffect, useRef } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { ArrowRight, CheckCircle2, Laptop } from 'lucide-react';
import { PaidCandidateRecord, PaymentGatewayConfig } from './types';
import {
  fetchPayuConfig,
  fetchVerifiedPayuTransaction,
  initiatePayuPayment,
} from './lib/payuCheckout';
import {
  trackInitiateCheckout,
  trackVerifiedPurchase,
  trackViewContent,
} from './lib/metaPixel';
import { ScalyzeLogo } from './components/ScalyzeLogo';
import { RegistrationCard } from './components/RegistrationCard';
import { LandingSections } from './components/LandingSections';
import { LiveBackground } from './components/LiveBackground';
import { ThankYouPage } from './components/ThankYouPage';

const EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

function isThankYouPath(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.replace(/\/+$/, '');
  return p === '/thank-you';
}

export default function App() {
  const [route, setRoute] = useState<'landing' | 'thank-you'>(() =>
    isThankYouPath() ? 'thank-you' : 'landing'
  );
  const [verifiedForThankYou, setVerifiedForThankYou] =
    useState<PaidCandidateRecord | null>(null);

  if (route === 'thank-you') {
    return <ThankYouPage initialRegistration={verifiedForThankYou} />;
  }

  return (
    <LandingPage
      onVerifiedPayment={(reg) => {
        setVerifiedForThankYou(reg);
        window.history.replaceState({}, '', '/thank-you');
        setRoute('thank-you');
      }}
    />
  );
}

function LandingPage({
  onVerifiedPayment,
}: {
  onVerifiedPayment: (reg: PaidCandidateRecord) => void;
}) {
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const handledTxRef = useRef<string | null>(null);

  const [gatewayConfig, setGatewayConfig] =
    useState<PaymentGatewayConfig | null>(null);
  const [activeRegistration, setActiveRegistration] =
    useState<PaidCandidateRecord | null>(null);

  const [paymentPhase, setPaymentPhase] = useState<
    'idle' | 'redirecting' | 'verifying'
  >('idle');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPayuConfig()
      .then((cfg) => {
        if (active) setGatewayConfig(cfg);
      })
      .catch(() => {
        // Handled cleanly if checkout is attempted
      });
    return () => {
      active = false;
    };
  }, []);

  // Track Meta Pixel ViewContent once when the landing page offer content loads
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('payu_txnid')) return;
    trackViewContent();
  }, []);

  // Verify PayU return callback strictly against server-side signature & verify_payment API
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const txnid = params.get('payu_txnid');
    const token = params.get('payu_token');
    const payuErr = params.get('payu_error');

    if (!txnid && !payuErr) return;

    window.history.replaceState({}, '', window.location.pathname);

    if (payuErr) {
      if (payuErr === 'payment_cancelled') {
        setPaymentError(
          'Payment was cancelled on PayU. You can retry anytime.'
        );
      } else if (payuErr === 'payment_failed') {
        setPaymentError(
          'PayU payment did not succeed. Please retry with UPI, Card, or Netbanking.'
        );
      } else if (payuErr === 'payment_pending') {
        setPaymentError(
          'Your payment is still pending confirmation with PayU. If money was deducted, please wait a moment and check again.'
        );
      } else if (payuErr === 'verification_failed') {
        setPaymentError(
          'PayU payment could not be verified by the server. If money was deducted, it will be auto-refunded or contact support with your transaction ID.'
        );
      } else {
        setPaymentError(
          'PayU callback could not be verified. Please try again.'
        );
      }
      return;
    }

    if (txnid) {
      if (handledTxRef.current === txnid) return;
      handledTxRef.current = txnid;

      setPaymentPhase('verifying');
      fetchVerifiedPayuTransaction(txnid, token)
        .then((result) => {
          if (result.status === 'verified_paid' && result.registration) {
            const reg = result.registration;
            if (reg.verified === true && reg.eventId) {
              trackVerifiedPurchase({
                txnid: reg.txnid,
                eventId: reg.eventId,
                value: reg.amountInr,
                currency: reg.currency,
              });
            }
            onVerifiedPayment(reg);
          } else {
            setPaymentError(
              result.errorMessage ||
                'PayU payment was not completed. Please try again.'
            );
          }
        })
        .catch((err: unknown) => {
          setPaymentError(
            err instanceof Error
              ? err.message
              : 'Could not verify PayU payment status.'
          );
        })
        .finally(() => {
          setPaymentPhase('idle');
        });
    }
  }, []);

  useEffect(() => {
    if (!statusMessage) return;
    const timer = window.setTimeout(() => setStatusMessage(null), 6500);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  const handleFocusRegister = () => {
    const card = document.getElementById('register-card');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 250);
  };

  const handlePayAndRegister = async (formData: {
    name: string;
    email: string;
    phone: string;
    hasLaptop: boolean;
  }) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setPaymentError(null);
    setStatusMessage(null);
    setPaymentPhase('redirecting');
    trackInitiateCheckout();

    try {
      const { openedInNewTab } = await initiatePayuPayment(formData);
      if (openedInNewTab) {
        setStatusMessage(
          'PayU checkout opened in a new tab. Complete your ₹27 payment there.'
        );
        setPaymentPhase('idle');
        submittingRef.current = false;
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to start PayU payment. Please try again.';
      setPaymentError(msg);
      setPaymentPhase('idle');
      submittingRef.current = false;
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        id="top"
        className="min-h-screen bg-[#FAF8FF] text-[#121224] relative overflow-x-clip flex flex-col justify-between"
      >
        {/* Live Animated Aurora, Silk Ribbons & Interactive Particle Network */}
        <LiveBackground />

        {/* Crisp Mobile-Sticky / Desktop-Clean Single-Row Header (60px on mobile <= 10% viewport) */}
        <header className="sticky top-0 z-30 bg-[#FAF8FF]/92 backdrop-blur-md border-b border-[#EFE8FF]/80 lg:static lg:bg-transparent lg:backdrop-blur-none lg:border-b-0">
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
            className="max-w-[1100px] mx-auto px-4 sm:px-8 h-[60px] sm:h-[76px] flex items-center justify-between gap-4 sm:gap-8"
          >
            <motion.a
              href="#top"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6D1DF2] rounded-xl"
            >
              <ScalyzeLogo />
            </motion.a>

            <motion.button
              type="button"
              onClick={handleFocusRegister}
              whileHover={{ scale: 1.03, y: -1 }}
              whileTap={{ scale: 0.97 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="group relative overflow-hidden inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[42px] rounded-full bg-gradient-to-r from-[#8A3DFF] via-[#7323F0] to-[#6113DF] text-white text-xs sm:text-sm font-bold px-4 sm:px-5 py-2 shadow-[0_10px_24px_-8px_rgba(109,29,242,0.58)] hover:brightness-105 transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D1DF2]"
            >
              <motion.span
                aria-hidden="true"
                initial={{ x: '-140%' }}
                animate={{ x: '240%' }}
                transition={{
                  duration: 2.2,
                  repeat: Infinity,
                  repeatDelay: 2.8,
                  ease: 'easeInOut',
                }}
                className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent"
              />
              <span className="relative z-10 sm:hidden">Register ₹27</span>
              <span className="relative z-10 hidden sm:inline">
                Register Now at ₹27
              </span>
              <ArrowRight className="relative z-10 h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
            </motion.button>
          </motion.div>
        </header>

        {/* Focused One-Page Main Content */}
        <main className="relative z-10 flex-1 flex flex-col justify-center">
          <section className="pt-5 pb-6 sm:pt-6 sm:pb-10">
            <div className="max-w-[1100px] mx-auto px-4 sm:px-8">
              {statusMessage && (
                <motion.div
                  role="status"
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mb-4 sm:mb-5 flex items-center justify-between gap-3 rounded-2xl bg-white border border-[#DCCBFF] px-4 py-2.5 text-xs sm:text-sm text-[#39147A] shadow-sm"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="h-4 w-4 text-[#6D1DF2] shrink-0" />
                    <span className="truncate">{statusMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStatusMessage(null)}
                    className="text-xs font-semibold text-[#6D1DF2] hover:text-[#4D10B5] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Dismiss
                  </button>
                </motion.div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-10 items-center">
                {/* Left Column */}
                <div className="lg:col-span-7 space-y-4 sm:space-y-5 text-center lg:text-left">
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, ease: EASE_OUT }}
                    className="flex flex-wrap items-center justify-center lg:justify-start gap-1.5 sm:gap-2 text-[12px] sm:text-sm font-bold text-[#121224]"
                  >
                    <Laptop className="h-4 w-4 text-[#6D1DF2] shrink-0" />
                    <span>Have a Laptop?</span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="text-[#6D1DF2] font-semibold">
                      SCALYZE Hiring Program
                    </span>
                  </motion.div>

                  <motion.h1
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5, delay: 0.05, ease: EASE_OUT }}
                    className="font-display text-[30px] sm:text-[44px] lg:text-[56px] font-extrabold tracking-[-0.025em] text-[#121224] leading-[1.12] sm:leading-[1.08] text-center lg:text-left mx-auto lg:mx-0 max-w-[340px] sm:max-w-none text-balance"
                  >
                    Learn the Secret Method{' '}
                    <br className="hidden sm:inline" />
                    Using{' '}
                    <span className="text-[#6D1DF2]">
                      Meta Ads +{' '}
                      <br className="hidden sm:inline" />
                      Claude AI
                    </span>
                  </motion.h1>

                  <motion.p
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5, delay: 0.12, ease: EASE_OUT }}
                    className="text-[14.5px] sm:text-base text-slate-600 leading-[1.6] max-w-[46ch] mx-auto lg:mx-0 text-center lg:text-left"
                  >
                    If you have a laptop, attend our practical, beginner-friendly
                    intro training in{' '}
                    <strong className="font-semibold text-[#121224]">
                      Meta Ads + Claude AI
                    </strong>{' '}
                    and get a chance to get hired &amp; work on real projects with{' '}
                    <strong className="font-semibold text-[#121224]">
                      SCALYZE
                    </strong>
                    .
                  </motion.p>

                  {/* 3 Crisp Animated Feature Cards (Mobile-Tuned Compact Proportions) */}
                  <div className="grid grid-cols-3 gap-2.5 sm:gap-4 max-w-[520px] mx-auto lg:mx-0 pt-0.5 sm:pt-1">
                    {/* Meta Ads */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.18, ease: EASE_OUT }}
                      whileHover={{ y: -4 }}
                      className="rounded-2xl bg-white border border-[#ECE4FF] shadow-[0_10px_24px_-12px_rgba(109,29,242,0.14)] px-2 py-3.5 sm:px-4 sm:py-5 text-center"
                    >
                      <svg
                        viewBox="0 0 40 28"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        aria-hidden="true"
                        className="mx-auto h-6 w-8 sm:h-8 sm:w-10"
                      >
                        <path
                          d="M11.2 4C6.5 4 3 8.8 3 14.3C3 19.6 6.2 24 10.6 24C14.1 24 16.4 21.4 20 15.2C23.6 21.4 25.9 24 29.4 24C33.8 24 37 19.6 37 14.3C37 8.8 33.5 4 28.8 4C25.1 4 22.6 6.8 20 11.4C17.4 6.8 14.9 4 11.2 4Z"
                          stroke="#0064E0"
                          strokeWidth="3.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <div className="mt-2 text-[12px] sm:text-sm font-bold text-[#121224] leading-tight whitespace-nowrap">
                        Meta Ads
                      </div>
                      <div className="mt-0.5 text-[10px] sm:text-xs text-slate-500 whitespace-nowrap">
                        (Real Skills)
                      </div>
                    </motion.div>

                    {/* Claude AI */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.24, ease: EASE_OUT }}
                      whileHover={{ y: -4 }}
                      className="rounded-2xl bg-white border border-[#ECE4FF] shadow-[0_10px_24px_-12px_rgba(109,29,242,0.14)] px-2 py-3.5 sm:px-4 sm:py-5 text-center"
                    >
                      <svg
                        viewBox="0 0 36 36"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        aria-hidden="true"
                        className="mx-auto h-6 w-6 sm:h-8 sm:w-8"
                      >
                        <g stroke="#D96B43" strokeWidth="2.8" strokeLinecap="round">
                          <line x1="18" y1="3" x2="18" y2="12" />
                          <line x1="18" y1="24" x2="18" y2="33" />
                          <line x1="3" y1="18" x2="12" y2="18" />
                          <line x1="24" y1="18" x2="33" y2="18" />
                          <line x1="7.4" y1="7.4" x2="13.8" y2="13.8" />
                          <line x1="22.2" y1="22.2" x2="28.6" y2="28.6" />
                          <line x1="28.6" y1="7.4" x2="22.2" y2="13.8" />
                          <line x1="13.8" y1="22.2" x2="7.4" y2="28.6" />
                        </g>
                      </svg>
                      <div className="mt-2 text-[12px] sm:text-sm font-bold text-[#121224] leading-tight whitespace-nowrap">
                        Claude AI
                      </div>
                      <div className="mt-0.5 text-[10px] sm:text-xs text-slate-500 whitespace-nowrap">
                        (AI Assistant)
                      </div>
                    </motion.div>

                    {/* Get Hired */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.45, delay: 0.3, ease: EASE_OUT }}
                      whileHover={{ y: -4 }}
                      className="rounded-2xl bg-white border border-[#ECE4FF] shadow-[0_10px_24px_-12px_rgba(109,29,242,0.14)] px-2 py-3.5 sm:px-4 sm:py-5 text-center"
                    >
                      <Laptop className="mx-auto h-6 w-6 sm:h-8 sm:w-8 text-[#1E233A] stroke-[1.9]" />
                      <div className="mt-2 text-[12px] sm:text-sm font-bold text-[#121224] leading-tight whitespace-nowrap">
                        Get Hired
                      </div>
                      <div className="mt-0.5 text-[10px] sm:text-xs text-slate-500 whitespace-nowrap">
                        (Real Projects)
                      </div>
                    </motion.div>
                  </div>
                </div>

                {/* Right Column: Tall Animated White ₹27 Registration Card */}
                <div className="lg:col-span-5">
                  <RegistrationCard
                    gatewayConfig={gatewayConfig}
                    activeRegistration={activeRegistration}
                    paymentPhase={paymentPhase}
                    paymentError={paymentError}
                    nameInputRef={nameInputRef}
                    onPayAndRegister={handlePayAndRegister}
                    onResetRegistration={() => {
                      setActiveRegistration(null);
                      setPaymentError(null);
                    }}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Compact One-Page Deliverables Box + Bottom Trust Bar */}
          <LandingSections />
        </main>
      </div>
    </MotionConfig>
  );
}
