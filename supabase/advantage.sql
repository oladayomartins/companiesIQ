-- ============================================================
-- Advantage: outcome learning, lookalike companies, territory view
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying the code that ships with it
-- (a production build stops until the tables exist). Additive: no existing
-- table, column or row is changed.
--
--   lead_outcomes      how each customer's leads turned out, with what was true
--                      of the company at the time (that can't be looked up later)
--   company_traits     trade, place and age of a company read from the register,
--                      kept a month so comparing clients costs little
--   lookalikes         each customer's latest list of companies like their clients
--   territory_counts   companies counted by town, shared by all customers
--
-- Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.lead_outcomes (
  user_id        uuid not null references auth.users (id) on delete cascade,
  company_number text not null,
  status         text not null check (status in ('contacted', 'replied', 'won', 'bad_fit')),
  changed_at     timestamptz not null default now(),
  lens           text,
  traits         jsonb,
  primary key (user_id, company_number)
);
alter table public.lead_outcomes enable row level security;

create table if not exists public.company_traits (
  company_number text primary key,
  traits         jsonb not null,
  read_at        timestamptz not null default now()
);
alter table public.company_traits enable row level security;

create table if not exists public.lookalikes (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  made_at   timestamptz not null default now(),
  basis     jsonb not null,
  companies jsonb not null default '[]'::jsonb
);
alter table public.lookalikes enable row level security;

create table if not exists public.territory_counts (
  measure text not null,
  town    text not null,
  n       integer not null,
  about   boolean not null default false,
  read_at timestamptz not null default now(),
  primary key (measure, town)
);
alter table public.territory_counts enable row level security;
