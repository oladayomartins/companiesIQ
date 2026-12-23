-- ============================================================
-- Change history for companies
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying the code that ships with it
-- (a production build stops until the table exists). Additive: no existing
-- table, column or row is changed.
--
-- Until now a refreshed company row overwrote the old one, so nothing recorded
-- that it had moved region, gone overdue or been struck off. A trigger on
-- `companies` now writes one row per changed field, whichever job made the
-- change. It costs no Companies House requests, and it starts from the day it
-- is run: earlier changes can't be recovered.
--
-- Not a change, so not recorded: a field filled in for the first time, and a
-- field that comes back empty (a look-up that didn't answer).
--
-- Service-role only: RLS on, no policies.
-- ============================================================
create table if not exists public.company_changes (
  id             bigint generated always as identity primary key,
  company_number text not null,
  field          text not null,
  old_value      jsonb not null,
  new_value      jsonb not null,
  changed_at     timestamptz not null default now()
);
create index if not exists company_changes_company_idx on public.company_changes (company_number, changed_at desc);
create index if not exists company_changes_recent_idx on public.company_changes (changed_at desc, field);
alter table public.company_changes enable row level security;

create or replace function public.log_company_changes() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row jsonb := to_jsonb(old);
  after_row  jsonb := to_jsonb(new);
  tracked    text[] := array[
    'name', 'status', 'type', 'dissolved', 'sic_codes', 'region', 'postcode',
    'accounts_next_due', 'accounts_overdue', 'accounts_last_made_up',
    'confirmation_next_due', 'confirmation_overdue', 'psc_nationalities',
    'fin_accounts_type', 'fin_period_end', 'fin_turnover', 'fin_net_assets', 'fin_cash', 'fin_employees'
  ];
begin
  insert into public.company_changes (company_number, field, old_value, new_value)
  select new.number, f, before_row -> f, after_row -> f
  from unnest(tracked) as f
  where before_row -> f is distinct from after_row -> f
    and coalesce(before_row -> f, 'null'::jsonb) not in ('null'::jsonb, '[]'::jsonb)
    and coalesce(after_row -> f, 'null'::jsonb) not in ('null'::jsonb, '[]'::jsonb);
  return null;
exception when others then
  -- History must never stop a company from being saved.
  raise warning 'company_changes: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.log_company_changes() from public, anon, authenticated;

drop trigger if exists companies_log_changes on public.companies;
create trigger companies_log_changes
  after update on public.companies
  for each row when (old.* is distinct from new.*)
  execute function public.log_company_changes();
