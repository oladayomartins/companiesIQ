-- ============================================================
-- Lead value: trading check, buying triggers and the Daily Top 10
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying the code that ships with it
-- (a production build stops until the tables exist). Additive: no existing
-- table, column or row is changed.
--
--   company_signals  what a check of one company's profile and filings found,
--                    kept a week so the next search or list costs nothing
--   company_groups   whether a director has opened another company in the same
--                    trade; asked separately because it takes more requests
--   daily_leads      the ten companies each customer was shown on each day, so
--                    a list stays the same all day and nobody is shown twice
--
-- Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.company_signals (
  company_number text primary key,
  trading        text not null,
  trading_note   text not null,
  reasons        jsonb not null default '[]'::jsonb,
  checked_at     timestamptz not null default now()
);
alter table public.company_signals enable row level security;

create table if not exists public.company_groups (
  company_number text primary key,
  sibling        jsonb,
  checked_at     timestamptz not null default now()
);
alter table public.company_groups enable row level security;

create table if not exists public.daily_leads (
  user_id    uuid not null references auth.users (id) on delete cascade,
  day        date not null,
  basis      text not null,
  leads      jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists daily_leads_day_idx on public.daily_leads (day);
alter table public.daily_leads enable row level security;
