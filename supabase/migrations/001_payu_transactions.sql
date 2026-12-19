-- SCALYZE PayU Transactions & Meta Conversions API (CAPI) Tracking Schema
-- Run this migration in your Supabase SQL Editor (project: scalyze-tracking).
-- NOTE: Never store PayU Merchant Key/Salt or Meta Access Tokens in this table.

create extension if not exists pgcrypto;

create table if not exists public.payu_transactions (
  id uuid primary key default gen_random_uuid(),

  -- Unique PayU identifiers (enforced at database level)
  txnid text not null unique
    check (txnid ~ '^SCZ[A-Z0-9]{6,22}$'),
  mihpayid text unique,

  -- Authoritative payment amount & currency
  amount numeric(10, 2) not null default 27.00
    check (amount > 0),
  currency char(3) not null default 'INR'
    check (currency ~ '^[A-Z]{3}$'),

  -- Payment & server-side verification state
  payment_status text not null default 'pending'
    check (payment_status in ('pending', 'success', 'failed', 'cancelled')),
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'rejected')),
  reverse_hash_verified boolean not null default false,
  verify_api_confirmed boolean not null default false,
  payment_mode text,
  bank_ref_num text,
  error_message text,
  paid_at timestamptz,
  verified_at timestamptz,

  -- Customer & Meta matching context captured at initiation (no secrets)
  customer_name text,
  customer_email text,
  customer_phone text,
  has_laptop boolean not null default true,
  meta_fbp text,
  meta_fbc text,
  client_ip_address text,
  client_user_agent text,
  event_source_url text,

  -- Deterministic Meta event deduplication & CAPI delivery tracking
  meta_event_id text not null unique
    check (meta_event_id ~ '^payu_SCZ[A-Z0-9]{6,22}$'),
  meta_capi_status text not null default 'not_sent'
    check (meta_capi_status in ('not_sent', 'claiming', 'sent', 'failed')),
  meta_capi_attempts integer not null default 0
    check (meta_capi_attempts >= 0),
  meta_capi_claimed_at timestamptz,
  meta_capi_sent_at timestamptz,
  meta_capi_http_status integer,
  meta_capi_fbtrace_id text,
  meta_capi_last_error text,

  -- Audit timestamps
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Database-level safety: verified records require successful payment status
  constraint chk_verified_requires_success
    check (
      verification_status <> 'verified'
      or (
        payment_status = 'success'
        and reverse_hash_verified = true
        and verify_api_confirmed = true
      )
    ),
  -- Database-level safety: CAPI cannot be marked sent unless transaction is verified
  constraint chk_capi_requires_verified
    check (
      meta_capi_status <> 'sent'
      or (
        verification_status = 'verified'
        and meta_capi_sent_at is not null
      )
    )
);

-- Index for reconciliation / retrying unsent verified purchases
create index if not exists idx_payu_tx_unsent_verified
  on public.payu_transactions (meta_capi_status, updated_at)
  where verification_status = 'verified' and meta_capi_status <> 'sent';

-- Automatically maintain updated_at
create or replace function public.set_payu_transactions_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_payu_transactions_updated_at on public.payu_transactions;
create trigger trg_payu_transactions_updated_at
  before update on public.payu_transactions
  for each row
  execute function public.set_payu_transactions_updated_at();

-- Atomic duplicate-prevention claim function for Meta CAPI Purchase delivery.
-- Only ONE concurrent callback/webhook call can claim a verified row for sending.
-- Stale claims older than 2 minutes can be safely reclaimed if a function crashed mid-send.
create or replace function public.claim_meta_purchase_event(p_txnid text)
returns setof public.payu_transactions
language sql
security definer
set search_path = public
as $$
  update public.payu_transactions
  set
    meta_capi_status = 'claiming',
    meta_capi_attempts = meta_capi_attempts + 1,
    meta_capi_claimed_at = now(),
    meta_capi_last_error = null
  where
    txnid = p_txnid
    and payment_status = 'success'
    and verification_status = 'verified'
    and reverse_hash_verified = true
    and verify_api_confirmed = true
    and (
      meta_capi_status in ('not_sent', 'failed')
      or (
        meta_capi_status = 'claiming'
        and meta_capi_claimed_at < now() - interval '2 minutes'
      )
    )
  returning *;
$$;

-- Lock down access: server-side service_role only (no browser/anon access)
alter table public.payu_transactions enable row level security;

revoke all on table public.payu_transactions from public, anon, authenticated;
grant select, insert, update on table public.payu_transactions to service_role;

revoke all on function public.claim_meta_purchase_event(text) from public, anon, authenticated;
grant execute on function public.claim_meta_purchase_event(text) to service_role;
