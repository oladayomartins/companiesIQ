-- ============================================================
-- Public contract wins
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE merging: the production build stops
-- if these tables are missing. Additive: no existing table is changed.
--
-- contract_wins   one row per company per contract award, from the official
--                 notices on Find a Tender and Contracts Finder (Open
--                 Government Licence). Only winners matched safely to a
--                 Companies House number are stored; see lib/contracts/match.ts.
-- contract_days   which days of each service have been collected, so a failed
--                 run is picked up by the next one.
-- Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.contract_wins (
  id             text primary key,          -- ocid | company number | won_on
  company_number text not null,
  company_name   text not null,
  company_status text,
  sector         text,
  category       text,
  region         text,
  title          text not null,
  buyer          text not null,
  value_gbp      bigint,                    -- null when not given, zero or not in pounds
  winners        integer not null default 1, -- above 1, value_gbp is shared between them
  smaller_firm   boolean,                   -- as stated by the buyer; null = not stated
  award_date     date,                      -- null when missing or after publication
  published_on   date not null,
  won_on         date not null,             -- award_date, else published_on
  source         text not null check (source in ('fts', 'cf')),
  notice_url     text not null,
  matched_by     text not null check (matched_by in ('number', 'name-postcode')),
  win_key        text not null,             -- same win in both services = same key
  created_at     timestamptz not null default now()
);
create index if not exists contract_wins_won_on_idx on public.contract_wins (won_on desc);
create index if not exists contract_wins_company_idx on public.contract_wins (company_number, won_on desc);
create index if not exists contract_wins_key_idx on public.contract_wins (win_key);
alter table public.contract_wins enable row level security;

create table if not exists public.contract_days (
  source    text not null check (source in ('fts', 'cf')),
  day       date not null,
  notices   integer not null,
  winners   integer not null,
  linked    integer not null,
  done_at   timestamptz not null default now(),
  primary key (source, day)
);
alter table public.contract_days enable row level security;
