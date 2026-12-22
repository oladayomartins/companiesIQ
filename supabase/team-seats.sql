-- ============================================================
-- Team seats: teammates on one Team (or Enterprise) subscription
-- ------------------------------------------------------------
-- Run in the Supabase SQL editor BEFORE deploying the code that uses it (a
-- production build stops until it exists). Additive: existing rows get 1 seat,
-- which is what they have today.
--
-- subscriptions.seats  people paid for, the account holder included. Mirrored
--                      from Stripe's quantity. Enterprise is not sold through
--                      Stripe, so set it by hand there.
-- team_members         one row per teammate; a person is in one team at most.
-- team_invites         open invitations. Only a hash of the link is stored.
--
-- Members and invites are service-role only: RLS on, no policies.
-- ============================================================
alter table public.subscriptions add column if not exists seats integer not null default 1;

create table if not exists public.team_members (
  member_id uuid primary key references auth.users (id) on delete cascade,
  owner_id  uuid not null references auth.users (id) on delete cascade,
  email     text not null,
  joined_at timestamptz not null default now(),
  check (member_id <> owner_id)
);
create index if not exists team_members_owner_idx on public.team_members (owner_id);
alter table public.team_members enable row level security;

create table if not exists public.team_invites (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users (id) on delete cascade,
  email      text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (owner_id, email)
);
alter table public.team_invites enable row level security;
