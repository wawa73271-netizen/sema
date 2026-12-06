-- SEMA application schema snapshot
-- Applied to Supabase project issbqjtgbryqgpugijja.
-- User-owned data is protected by RLS. Never add service-role keys to browser code.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  deriv_account_id text,
  deriv_subject_hash text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.deriv_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null check (account_id ~ '^[A-Za-z0-9_-]{3,64}$'),
  account_type text not null default 'unknown',
  currency text,
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, account_id)
);

create unique index profiles_deriv_subject_hash_uidx
  on public.profiles (deriv_subject_hash)
  where deriv_subject_hash is not null;

alter table public.profiles
  add constraint profiles_active_deriv_account_fk
  foreign key (user_id, deriv_account_id)
  references public.deriv_accounts (user_id, account_id)
  on delete set null (deriv_account_id)
  deferrable initially deferred;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, deriv_subject_hash)
  values (new.id, nullif(new.raw_app_meta_data ->> 'deriv_subject_key', ''))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created_create_profile
after insert on auth.users
for each row execute function public.handle_new_user_profile();

create table public.bot_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'My bot',
  underlying_symbol text,
  contract_type text check (contract_type in ('DIGITEVEN', 'DIGITODD')),
  stake numeric(18, 8) not null default 0.35 check (stake >= 0.35),
  currency text,
  duration integer not null default 1 check (duration between 1 and 100),
  duration_unit text not null default 't' check (duration_unit = 't'),
  amount_basis text not null default 'stake' check (amount_basis = 'stake'),
  operating_mode text not null default 'strategy' check (operating_mode in ('run', 'strategy')),
  strategy_confirmation_trigger text,
  strategy_settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create index bot_configs_user_updated_idx
  on public.bot_configs (user_id, updated_at desc);

create trigger bot_configs_set_updated_at
before update on public.bot_configs
for each row execute function public.set_updated_at();

create table public.bot_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bot_config_id uuid,
  operating_mode text not null check (operating_mode in ('run', 'strategy')),
  underlying_symbol text not null,
  status text not null default 'created'
    check (status in ('created', 'running', 'waiting', 'stopped', 'completed', 'error')),
  start_balance numeric(18, 8),
  end_balance numeric(18, 8),
  currency text,
  started_at timestamptz,
  ended_at timestamptz,
  stop_reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  constraint bot_sessions_config_owner_fk
    foreign key (user_id, bot_config_id)
    references public.bot_configs (user_id, id)
    on delete set null (bot_config_id)
    deferrable initially deferred
);

create index bot_sessions_user_created_idx
  on public.bot_sessions (user_id, created_at desc);
create index bot_sessions_user_status_idx
  on public.bot_sessions (user_id, status);
create index bot_sessions_config_owner_idx
  on public.bot_sessions (user_id, bot_config_id)
  where bot_config_id is not null;

create table public.trading_contracts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  deriv_contract_id text,
  deriv_transaction_id text,
  contract_type text not null check (contract_type in ('DIGITEVEN', 'DIGITODD')),
  underlying_symbol text not null,
  stake numeric(18, 8) not null check (stake >= 0.35),
  currency text not null,
  buy_price numeric(18, 8),
  payout numeric(18, 8),
  profit numeric(18, 8),
  status text not null default 'pending'
    check (status in ('pending', 'open', 'won', 'lost', 'sold', 'expired', 'error')),
  entry_tick text,
  exit_tick text,
  purchased_at timestamptz,
  settled_at timestamptz,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  constraint trading_contracts_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete cascade
    deferrable initially deferred
);

create index trading_contracts_user_created_idx
  on public.trading_contracts (user_id, created_at desc);
create index trading_contracts_session_idx
  on public.trading_contracts (user_id, session_id, created_at desc);
create index trading_contracts_deriv_contract_idx
  on public.trading_contracts (deriv_contract_id)
  where deriv_contract_id is not null;
create unique index trading_contracts_deriv_contract_uidx
  on public.trading_contracts (deriv_contract_id)
  where deriv_contract_id is not null;

create table public.trade_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid,
  contract_id uuid,
  deriv_transaction_id text,
  transaction_type text not null check (transaction_type in ('buy', 'sell', 'settlement', 'adjustment')),
  amount numeric(18, 8) not null,
  currency text not null,
  balance_after numeric(18, 8),
  occurred_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint trade_transactions_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete set null (session_id)
    deferrable initially deferred,
  constraint trade_transactions_contract_owner_fk
    foreign key (user_id, contract_id)
    references public.trading_contracts (user_id, id)
    on delete set null (contract_id)
    deferrable initially deferred
);

create index trade_transactions_user_occurred_idx
  on public.trade_transactions (user_id, occurred_at desc);
create index trade_transactions_contract_idx
  on public.trade_transactions (user_id, contract_id);
create index trade_transactions_session_owner_idx
  on public.trade_transactions (user_id, session_id)
  where session_id is not null;
create unique index trade_transactions_deriv_tx_type_uidx
  on public.trade_transactions (deriv_transaction_id, transaction_type)
  where deriv_transaction_id is not null;

create table public.strategy_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid,
  event_type text not null,
  message text,
  signal_side text check (signal_side in ('even', 'odd')),
  tick_window integer,
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint strategy_events_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete set null (session_id)
    deferrable initially deferred
);

create index strategy_events_user_created_idx
  on public.strategy_events (user_id, created_at desc);
create index strategy_events_session_idx
  on public.strategy_events (user_id, session_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.deriv_accounts enable row level security;
alter table public.bot_configs enable row level security;
alter table public.bot_sessions enable row level security;
alter table public.trading_contracts enable row level security;
alter table public.trade_transactions enable row level security;
alter table public.strategy_events enable row level security;

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their own profile"
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can read their linked Deriv accounts"
  on public.deriv_accounts for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can manage their own bot configs"
  on public.bot_configs for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can manage their own bot sessions"
  on public.bot_sessions for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can read their own contracts"
  on public.trading_contracts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their own contracts"
  on public.trading_contracts for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their own contracts"
  on public.trading_contracts for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can read their own transactions"
  on public.trade_transactions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their own transactions"
  on public.trade_transactions for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can read their own strategy events"
  on public.strategy_events for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their own strategy events"
  on public.strategy_events for insert to authenticated
  with check ((select auth.uid()) = user_id);

grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.deriv_accounts to authenticated;
grant select, insert, update, delete on public.bot_configs to authenticated;
grant select, insert, update, delete on public.bot_sessions to authenticated;
grant select, insert, update on public.trading_contracts to authenticated;
grant select, insert on public.trade_transactions to authenticated;
grant select, insert on public.strategy_events to authenticated;

create or replace view public.bot_performance
with (security_invoker = true)
as
select
  c.user_id,
  c.session_id,
  count(*)::bigint as contracts_total,
  count(*) filter (where c.status = 'won')::bigint as contracts_won,
  count(*) filter (where c.status = 'lost')::bigint as contracts_lost,
  count(*) filter (where c.status in ('pending', 'open'))::bigint as contracts_open,
  coalesce(sum(c.stake), 0)::numeric(18, 8) as total_stake,
  coalesce(sum(c.payout), 0)::numeric(18, 8) as total_payout,
  coalesce(sum(c.profit), 0)::numeric(18, 8) as total_profit,
  max(c.currency) as currency,
  min(c.created_at) as first_contract_at,
  max(c.created_at) as last_contract_at
from public.trading_contracts c
group by c.user_id, c.session_id;

grant select on public.bot_performance to authenticated;

create or replace function public.merge_deriv_identity(
  p_canonical_user_id uuid,
  p_deriv_subject_hash text,
  p_accounts jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account_ids text[];
  v_legacy_user_ids uuid[];
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required';
  end if;
  if p_deriv_subject_hash is null or p_deriv_subject_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid Deriv subject key';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_deriv_subject_hash, 0));
  if not exists (select 1 from auth.users where id = p_canonical_user_id) then
    raise exception 'canonical user does not exist';
  end if;
  if exists (
    select 1
    from public.profiles
    where user_id = p_canonical_user_id
      and deriv_subject_hash is not null
      and deriv_subject_hash <> p_deriv_subject_hash
  ) then
    raise exception 'canonical user is linked to a different subject';
  end if;
  if p_accounts is null or jsonb_typeof(p_accounts) <> 'array' or jsonb_array_length(p_accounts) = 0 then
    raise exception 'at least one Deriv account is required';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_accounts) as account(account_id text, account_type text, currency text)
    where account.account_id is null
      or account.account_id !~ '^[A-Za-z0-9_-]{3,64}$'
      or account.account_type is null
  ) then
    raise exception 'invalid Deriv account';
  end if;

  select array_agg(distinct account.account_id)
  into v_account_ids
  from jsonb_to_recordset(p_accounts) as account(account_id text, account_type text, currency text);

  if exists (
    select 1
    from public.profiles
    where deriv_account_id = any(v_account_ids)
      and deriv_subject_hash is not null
      and deriv_subject_hash <> p_deriv_subject_hash
  ) then
    raise exception 'Deriv account is linked to a different subject';
  end if;

  select coalesce(array_agg(distinct user_id), array[]::uuid[])
  into v_legacy_user_ids
  from public.profiles
  where deriv_account_id = any(v_account_ids)
    and user_id <> p_canonical_user_id
    and deriv_subject_hash is null;

  set constraints all deferred;

  if cardinality(v_legacy_user_ids) > 0 then
    insert into public.deriv_accounts as linked (user_id, account_id, account_type, currency, linked_at, last_seen_at)
    select p_canonical_user_id, account_id, account_type, currency, linked_at, last_seen_at
    from public.deriv_accounts
    where user_id = any(v_legacy_user_ids)
    on conflict (user_id, account_id) do update
    set account_type = excluded.account_type,
        currency = coalesce(excluded.currency, linked.currency),
        last_seen_at = greatest(linked.last_seen_at, excluded.last_seen_at);

    delete from public.deriv_accounts
    where user_id = any(v_legacy_user_ids);

    update public.bot_configs
    set user_id = p_canonical_user_id
    where user_id = any(v_legacy_user_ids);

    update public.bot_sessions
    set user_id = p_canonical_user_id
    where user_id = any(v_legacy_user_ids);

    update public.trading_contracts
    set user_id = p_canonical_user_id
    where user_id = any(v_legacy_user_ids);

    update public.trade_transactions
    set user_id = p_canonical_user_id
    where user_id = any(v_legacy_user_ids);

    update public.strategy_events
    set user_id = p_canonical_user_id
    where user_id = any(v_legacy_user_ids);

    delete from public.profiles
    where user_id = any(v_legacy_user_ids);

    delete from auth.users
    where id = any(v_legacy_user_ids);
  end if;

  insert into public.deriv_accounts as linked (user_id, account_id, account_type, currency, last_seen_at)
  select
    p_canonical_user_id,
    account.account_id,
    coalesce(nullif(account.account_type, ''), 'unknown'),
    nullif(account.currency, ''),
    now()
  from jsonb_to_recordset(p_accounts) as account(account_id text, account_type text, currency text)
  on conflict (user_id, account_id) do update
  set account_type = excluded.account_type,
      currency = coalesce(excluded.currency, linked.currency),
      last_seen_at = excluded.last_seen_at;

  insert into public.profiles (user_id, deriv_subject_hash)
  values (p_canonical_user_id, p_deriv_subject_hash)
  on conflict (user_id) do update
  set deriv_subject_hash = excluded.deriv_subject_hash;

  update public.profiles
  set deriv_account_id = null
  where user_id = p_canonical_user_id
    and deriv_account_id is not null
    and not (deriv_account_id = any(v_account_ids));
end;
$$;

revoke all on function public.merge_deriv_identity(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.merge_deriv_identity(uuid, text, jsonb) to service_role;
