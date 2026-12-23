-- ============================================================
-- Daily use: lead tracking and client risk alerts
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying the code that ships with it
-- (a production build stops until the columns exist). Additive: no existing
-- column or row is changed or removed.
--
--   prospect_list_items   where each lead has got to, and when to follow it up
--                         (`note` is already there)
--   watchlist_companies   which watched companies are the customer's own clients
--   watchlist_checks      the warning signs already reported for a client, and
--                         the filing deadlines last read from the register
--
-- The existing row-level security policies already cover the new columns.
-- ============================================================
alter table public.prospect_list_items
  add column if not exists status text not null default 'new'
    check (status in ('new', 'contacted', 'replied', 'won', 'bad_fit')),
  add column if not exists status_at timestamptz,
  add column if not exists follow_up_on date;

create index if not exists prospect_items_follow_up_idx
  on public.prospect_list_items (follow_up_on) where follow_up_on is not null;

alter table public.watchlist_companies
  add column if not exists is_client boolean not null default false;

alter table public.watchlist_checks
  add column if not exists warnings jsonb not null default '[]'::jsonb,
  add column if not exists profile jsonb;
