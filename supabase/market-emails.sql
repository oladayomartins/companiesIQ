-- ============================================================
-- Daily emails for saved markets
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying /api/cron/markets (a
-- production build stops until it exists). Additive: no existing table is
-- changed.
--
-- One row per saved search with daily emails switched on; switching off, or
-- deleting the search, deletes the row. `seen` holds the companies already
-- emailed, so each is sent once. `token` is the stop link in the email.
-- Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.market_emails (
  saved_search_id uuid primary key references public.saved_searches (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  token           uuid not null default gen_random_uuid() unique,
  enabled_at      timestamptz not null default now(),
  checked_at      timestamptz,
  seen            text[] not null default '{}'
);
create index if not exists market_emails_user_idx on public.market_emails (user_id);
alter table public.market_emails enable row level security;
