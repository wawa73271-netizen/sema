create table public.deriv_accounts (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id text not null check (account_id ~ '^[A-Za-z0-9_-]{3,64}$'),
  account_type text not null default 'unknown',
  currency text,
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, account_id)
);

alter table public.deriv_accounts enable row level security;

create policy "Users can read their linked Deriv accounts"
  on public.deriv_accounts for select to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.deriv_accounts to authenticated;

insert into public.deriv_accounts (user_id, account_id)
select user_id, deriv_account_id
from public.profiles
where deriv_account_id is not null
on conflict (user_id, account_id) do nothing;

drop index if exists public.profiles_deriv_account_uidx;

alter table public.profiles
  add column if not exists deriv_subject_hash text;

create unique index profiles_deriv_subject_hash_uidx
  on public.profiles (deriv_subject_hash)
  where deriv_subject_hash is not null;

alter table public.profiles
  add constraint profiles_active_deriv_account_fk
  foreign key (user_id, deriv_account_id)
  references public.deriv_accounts (user_id, account_id)
  on delete set null (deriv_account_id)
  deferrable initially deferred;

alter table public.bot_sessions
  drop constraint bot_sessions_config_owner_fk,
  add constraint bot_sessions_config_owner_fk
    foreign key (user_id, bot_config_id)
    references public.bot_configs (user_id, id)
    on delete set null (bot_config_id)
    deferrable initially deferred;

alter table public.trading_contracts
  drop constraint trading_contracts_session_owner_fk,
  add constraint trading_contracts_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete cascade
    deferrable initially deferred;

alter table public.trade_transactions
  drop constraint trade_transactions_session_owner_fk,
  add constraint trade_transactions_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete set null (session_id)
    deferrable initially deferred;

alter table public.trade_transactions
  drop constraint trade_transactions_contract_owner_fk,
  add constraint trade_transactions_contract_owner_fk
    foreign key (user_id, contract_id)
    references public.trading_contracts (user_id, id)
    on delete set null (contract_id)
    deferrable initially deferred;

alter table public.strategy_events
  drop constraint strategy_events_session_owner_fk,
  add constraint strategy_events_session_owner_fk
    foreign key (user_id, session_id)
    references public.bot_sessions (user_id, id)
    on delete set null (session_id)
    deferrable initially deferred;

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

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;

insert into public.profiles (user_id, deriv_subject_hash)
select id, nullif(raw_app_meta_data ->> 'deriv_subject_key', '')
from auth.users
on conflict (user_id) do update
set deriv_subject_hash = coalesce(public.profiles.deriv_subject_hash, excluded.deriv_subject_hash);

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
