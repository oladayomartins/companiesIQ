-- ============================================================
-- Email choice at sign-up (run in the Supabase SQL editor; idempotent)
-- ------------------------------------------------------------
-- When this account was offered the choice to refuse tips and offers, on the
-- sign-up form. Null: never offered it, so never sent any
-- (lib/growth/playbook.ts). A refusal is profiles.marketing_opt_out.
-- Accounts that already exist stay null on purpose.
-- ============================================================
alter table public.profiles add column if not exists email_choice_at timestamptz;
