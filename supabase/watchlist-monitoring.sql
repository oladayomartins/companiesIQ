-- ============================================================
-- Watchlist monitoring state
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying /api/cron/watchlist (until
-- then the job reports an error and sends nothing). Additive: no existing
-- table is changed.
--
-- One row per watched company: when it was last checked, and the Companies
-- House transaction ids already seen, so each filing is emailed once. Un-watching
-- a company deletes its row. Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.watchlist_checks (
  watchlist_id   uuid not null,
  company_number text not null,
  checked_at     timestamptz not null default now(),
  seen_filings   text[] not null default '{}',
  primary key (watchlist_id, company_number),
  foreign key (watchlist_id, company_number)
    references public.watchlist_companies (watchlist_id, company_number) on delete cascade
);
alter table public.watchlist_checks enable row level security;
