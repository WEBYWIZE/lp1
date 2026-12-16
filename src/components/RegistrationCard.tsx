import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  User,
  Mail,
  Phone,
  Laptop,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  CreditCard,
} from 'lucide-react';
import { PaidCandidateRecord, PaymentGatewayConfig } from '../types';

interface RegistrationCardProps {
  gatewayConfig: PaymentGatewayConfig | null;
  activeRegistration: PaidCandidateRecord | null;
  paymentPhase: 'idle' | 'redirecting' | 'verifying';
  paymentError: string | null;
  nameInputRef: React.RefObject<HTMLInputElement | null>;
  onPayAndRegister: (data: {
    name: string;
    email: string;
    phone: string;
    hasLaptop: boolean;
  }) => void;
  onResetRegistration: () => void;
}

export function RegistrationCard({
  gatewayConfig,
  activeRegistration,
  paymentPhase,
  paymentError,
  nameInputRef,
  onPayAndRegister,
  onResetRegistration,
}: RegistrationCardProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [hasLaptop, setHasLaptop] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [errors, setErrors] = useState<{
    name?: string;
    phone?: string;
    email?: string;
    hasLaptop?: string;
  }>({});

  const isBusy = paymentPhase !== 'idle';

  const validate = () => {
    const nextErrors: {
      name?: string;
      phone?: string;
      email?: string;
      hasLaptop?: string;
    } = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const cleanDigits = phone.replace(/\D/g, '').replace(/^(91|0)/, '');

    if (trimmedName.length < 2) {
      nextErrors.name = 'Enter your full name.';
    }
    if (!/^[6-9]\d{9}$/.test(cleanDigits)) {
      nextErrors.phone = 'Enter a valid 10-digit WhatsApp / mobile number.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address for receipt & access.';
    }
    if (!hasLaptop) {
      nextErrors.hasLaptop =
        'A laptop is required to practice Meta Ads + Claude AI and join projects.';
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    if (!validate()) return;

    onPayAndRegister({
      name: name.trim(),
      phone: phone.replace(/\D/g, '').replace(/^(91|0)/, ''),
      email: email.trim(),
      hasLaptop,
    });
  };

  const handleCopyAccessLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  };

  const buttonLabel =
    paymentPhase === 'redirecting'
      ? 'Redirecting to PayU...'
      : paymentPhase === 'verifying'
        ? 'Verifying PayU Payment...'
        : 'Register Now at ₹27';

  if (activeRegistration) {
    return (
      <motion.div
        id="register-card"
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative rounded-[24px] sm:rounded-[28px] bg-white border border-[#EAE2FF] shadow-[0_20px_54px_-14px_rgba(109,29,242,0.18)] p-5 sm:p-8"
      >
        <div className="flex items-start justify-between gap-3 mb-4 sm:mb-5">
          <div>
            <div className="flex items-center gap-1.5 text-emerald-700 text-xs font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>PayU Verified · ₹{activeRegistration.amountInr} Paid</span>
            </div>
            <h2 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight text-[#121224]">
              Registration Confirmed
            </h2>
          </div>
          <button
            type="button"
            onClick={onResetRegistration}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#6D1DF2] transition-colors min-h-[36px] px-2.5 rounded-lg hover:bg-[#F5EEFF] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            New Entry
          </button>
        </div>

        <div className="rounded-2xl bg-[#FAF8FF] border border-[#EAE2FF] p-4 space-y-2.5 mb-5">
          <div className="text-sm font-bold text-[#121224]">
            {activeRegistration.programTitle}
          </div>

          <div className="pt-2 border-t border-[#EAE2FF] text-xs text-slate-600 space-y-1.5">
            <div className="truncate">
              <span className="text-slate-400">Candidate: </span>
              <span className="font-medium text-[#121224]">
                {activeRegistration.name}
              </span>
            </div>
            <div>
              <span className="text-slate-400">WhatsApp: </span>
              <span className="font-mono tabular-nums font-medium text-[#121224]">
                {activeRegistration.phone}
              </span>
            </div>
            <div className="truncate">
              <span className="text-slate-400">Email: </span>
              <span className="font-medium text-[#121224]">
                {activeRegistration.email}
              </span>
            </div>
            <div className="pt-2 border-t border-[#EAE2FF]/70 font-mono tabular-nums text-[11px] space-y-1">
              <div className="truncate">
                <span className="text-slate-400">PayU ID: </span>
                <span className="font-semibold text-emerald-700">
                  {activeRegistration.mihpayid}
                </span>
              </div>
              <div className="truncate">
                <span className="text-slate-400">Txn ID: </span>
                <span className="text-slate-600">
                  {activeRegistration.txnid}
                </span>
              </div>
              <div>
                <span className="text-slate-400">Mode: </span>
                <span className="text-slate-700">
                  {activeRegistration.paymentMode}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            Intro Training &amp; Interview Portal Link
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-[#F6F5FA] border border-[#E3DFF0] px-3 py-2">
            <span className="text-xs font-mono text-slate-700 truncate flex-1">
              {activeRegistration.accessUrl}
            </span>
            <button
              type="button"
              onClick={() => handleCopyAccessLink(activeRegistration.accessUrl)}
              className="inline-flex items-center gap-1 rounded-lg bg-white border border-[#DED5F5] min-h-[34px] px-3 text-xs font-semibold text-[#6D1DF2] hover:bg-[#F5EEFF] transition-colors shrink-0 cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      id="register-card"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
      className="relative rounded-[24px] sm:rounded-[28px] bg-white border border-[#EAE2FF] shadow-[0_20px_56px_-14px_rgba(109,29,242,0.18)] p-5 sm:p-8"
    >
      <div className="text-center mb-5 sm:mb-6">
        <h2 className="text-[22px] sm:text-[28px] font-extrabold tracking-tight text-[#121224]">
          Register Now
        </h2>
        <p className="mt-1 text-xs sm:text-sm text-slate-600">
          Get Instant Access to Intro Training &amp; Hiring Interview
        </p>

        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="mt-3 sm:mt-3.5 flex items-baseline justify-center gap-2"
        >
          <span className="font-display text-[46px] sm:text-[54px] font-extrabold tracking-tight text-[#6D1DF2] tabular-nums leading-none">
            ₹27
          </span>
          <span className="font-display text-[22px] sm:text-[28px] font-extrabold tracking-tight text-[#121224] leading-none">
            Only
          </span>
        </motion.div>
      </div>

      {gatewayConfig && !gatewayConfig.configured && (
        <div
          role="note"
          className="mb-4 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[11.5px] sm:text-xs text-amber-900 leading-relaxed flex items-start gap-2"
        >
          <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            PayU checkout is waiting for server credentials
            {gatewayConfig.hasMerchantKey === false &&
            gatewayConfig.hasMerchantSalt === true ? (
              <>
                —missing{' '}
                <code className="font-mono font-semibold">
                  PAYU_MERCHANT_KEY
                </code>
              </>
            ) : gatewayConfig.hasMerchantKey === true &&
              gatewayConfig.hasMerchantSalt === false ? (
              <>
                —missing{' '}
                <code className="font-mono font-semibold">
                  PAYU_MERCHANT_SALT
                </code>
              </>
            ) : (
              <>
                —add{' '}
                <code className="font-mono font-semibold">
                  PAYU_MERCHANT_KEY
                </code>{' '}
                and{' '}
                <code className="font-mono font-semibold">
                  PAYU_MERCHANT_SALT
                </code>
              </>
            )}{' '}
            in your server / Vercel environment variables and redeploy.
          </span>
        </div>
      )}

      {gatewayConfig &&
        gatewayConfig.configured &&
        gatewayConfig.credentialCheck?.credentialsMatch === false && (
          <div
            role="note"
            className="mb-4 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[11.5px] sm:text-xs text-amber-900 leading-relaxed flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{gatewayConfig.credentialCheck.reason}</span>
          </div>
        )}

      {paymentError && (
        <div
          role="alert"
          className="mb-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 leading-relaxed flex items-start gap-2"
        >
          <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
          <span>{paymentError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-3 sm:space-y-3.5">
        {/* Full Name (16px on mobile prevents iOS Safari auto-zoom on focus) */}
        <div>
          <label htmlFor="reg-name" className="sr-only">
            Your Full Name
          </label>
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-[18px] w-[18px] sm:h-4 sm:w-4 text-slate-500" />
            <input
              ref={nameInputRef}
              id="reg-name"
              name="name"
              type="text"
              autoComplete="name"
              placeholder="Your Full Name"
              disabled={isBusy}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
              }}
              aria-invalid={Boolean(errors.name)}
              className={`w-full min-h-[48px] sm:min-h-[46px] rounded-xl border bg-[#F6F5FA] pl-10 pr-3.5 py-3 text-base sm:text-sm text-[#121224] placeholder:text-slate-500 transition-colors focus:bg-white focus:outline-none focus:ring-2 disabled:opacity-60 ${
                errors.name
                  ? 'border-red-300 focus:border-red-500 focus:ring-red-100'
                  : 'border-[#E3DFF0] focus:border-[#6D1DF2] focus:ring-[#EDE4FF]'
              }`}
            />
          </div>
          {errors.name && (
            <p className="mt-1 text-xs text-red-600">{errors.name}</p>
          )}
        </div>

        {/* WhatsApp / Mobile Number */}
        <div>
          <label htmlFor="reg-phone" className="sr-only">
            WhatsApp Number
          </label>
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-[18px] w-[18px] sm:h-4 sm:w-4 text-slate-500" />
            <input
              id="reg-phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              placeholder="WhatsApp Number (10 Digits)"
              disabled={isBusy}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }));
              }}
              aria-invalid={Boolean(errors.phone)}
              className={`w-full min-h-[48px] sm:min-h-[46px] rounded-xl border bg-[#F6F5FA] pl-10 pr-3.5 py-3 text-base sm:text-sm text-[#121224] placeholder:text-slate-500 transition-colors focus:bg-white focus:outline-none focus:ring-2 disabled:opacity-60 ${
                errors.phone
                  ? 'border-red-300 focus:border-red-500 focus:ring-red-100'
                  : 'border-[#E3DFF0] focus:border-[#6D1DF2] focus:ring-[#EDE4FF]'
              }`}
            />
          </div>
          {errors.phone && (
            <p className="mt-1 text-xs text-red-600">{errors.phone}</p>
          )}
        </div>

        {/* Email */}
        <div>
          <label htmlFor="reg-email" className="sr-only">
            Your Email
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-[18px] w-[18px] sm:h-4 sm:w-4 text-slate-500" />
            <input
              id="reg-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="Your Email Address"
              disabled={isBusy}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
              }}
              aria-invalid={Boolean(errors.email)}
              className={`w-full min-h-[48px] sm:min-h-[46px] rounded-xl border bg-[#F6F5FA] pl-10 pr-3.5 py-3 text-base sm:text-sm text-[#121224] placeholder:text-slate-500 transition-colors focus:bg-white focus:outline-none focus:ring-2 disabled:opacity-60 ${
                errors.email
                  ? 'border-red-300 focus:border-red-500 focus:ring-red-100'
                  : 'border-[#E3DFF0] focus:border-[#6D1DF2] focus:ring-[#EDE4FF]'
              }`}
            />
          </div>
          {errors.email && (
            <p className="mt-1 text-xs text-red-600">{errors.email}</p>
          )}
        </div>

        {/* Laptop Confirmation */}
        <div>
          <label className="flex items-start gap-2.5 rounded-xl bg-[#FAF8FF] border border-[#EAE2FF] px-3.5 py-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hasLaptop}
              disabled={isBusy}
              onChange={(e) => {
                setHasLaptop(e.target.checked);
                if (errors.hasLaptop)
                  setErrors((prev) => ({ ...prev, hasLaptop: undefined }));
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#6D1DF2] focus:ring-[#6D1DF2] shrink-0"
            />
            <span className="flex items-start sm:items-center gap-1.5 text-xs text-slate-700 leading-snug">
              <Laptop className="h-3.5 w-3.5 text-[#6D1DF2] shrink-0 mt-0.5 sm:mt-0" />
              <span>I have a laptop for hands-on training &amp; real projects</span>
            </span>
          </label>
          {errors.hasLaptop && (
            <p className="mt-1 text-xs text-red-600">{errors.hasLaptop}</p>
          )}
        </div>

        {/* PayU Payment Methods */}
        <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
          <CreditCard className="h-3.5 w-3.5 text-[#6D1DF2] shrink-0" />
          <span>UPI (GPay, PhonePe, Paytm)</span>
          <span aria-hidden="true">·</span>
          <span>Cards</span>
          <span aria-hidden="true">·</span>
          <span>Netbanking</span>
        </div>

        {/* Animated CTA Button (50px mobile tap target) */}
        <motion.button
          type="submit"
          disabled={isBusy}
          whileHover={isBusy ? undefined : { scale: 1.015, y: -1 }}
          whileTap={isBusy ? undefined : { scale: 0.985 }}
          transition={{ duration: 0.15 }}
          className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8D41FF] via-[#7525F2] to-[#6113DF] hover:brightness-105 text-white font-bold text-[15px] py-3.5 px-6 shadow-[0_14px_30px_-8px_rgba(109,29,242,0.55)] transition-all cursor-pointer whitespace-nowrap disabled:opacity-70 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D1DF2]"
        >
          {isBusy ? (
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          ) : null}
          <span>{buttonLabel}</span>
          {!isBusy ? <ArrowRight className="h-4 w-4 shrink-0" /> : null}
        </motion.button>

        {/* Trust Line */}
        <div className="pt-1 flex items-center justify-center gap-1.5 text-xs text-slate-600">
          <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>Secured by PayU</span>
          <span aria-hidden="true">·</span>
          <span>Instant Access</span>
        </div>
      </form>
    </motion.div>
  );
}
