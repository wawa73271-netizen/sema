create table if not exists public.recovery_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  deriv_account_id text not null,
  currency text not null,
  outstanding_loss numeric(18,8) not null default 0 check (outstanding_loss >= 0),
  recovery_profit numeric(18,8) not null default 0 check (recovery_profit >= 0),
  recovery_target numeric(18,8) not null default 0.05 check (recovery_target >= 0),
  reference_balance numeric(18,8),
  loss_limit_amount numeric(18,8),
  status text not null default 'clear' check (status in ('clear','pending','paused')),
  last_market_symbol text,
  last_stop_reason text,
  updated_at timestamptz not null default now(),
  primary key (user_id, deriv_account_id, currency)
);
alter table public.recovery_accounts enable row level security;
revoke all on public.recovery_accounts from anon, authenticated, service_role, public;
grant select, insert, update on public.recovery_accounts to authenticated;
drop policy if exists "Users can view their recovery accounts" on public.recovery_accounts;
create policy "Users can view their recovery accounts" on public.recovery_accounts
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can create their recovery accounts" on public.recovery_accounts;
create policy "Users can create their recovery accounts" on public.recovery_accounts
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can update their recovery accounts" on public.recovery_accounts;
create policy "Users can update their recovery accounts" on public.recovery_accounts
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
