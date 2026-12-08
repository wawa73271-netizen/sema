-- Keep strategy ownership explicit while preserving all existing Even/Odd rows.
alter table public.bot_configs
  add column if not exists strategy_type text not null default 'even_odd';
alter table public.bot_sessions
  add column if not exists strategy_type text not null default 'even_odd';
alter table public.trading_contracts
  add column if not exists strategy_type text not null default 'even_odd';
alter table public.strategy_events
  add column if not exists strategy_type text not null default 'even_odd';

alter table public.bot_configs drop constraint if exists bot_configs_contract_type_check;
alter table public.bot_configs add constraint bot_configs_contract_type_check
  check (contract_type = any (array['DIGITEVEN','DIGITODD','CALL','PUT']::text[]));
alter table public.bot_configs drop constraint if exists bot_configs_strategy_type_check;
alter table public.bot_configs add constraint bot_configs_strategy_type_check
  check (strategy_type = any (array['even_odd','rise_fall']::text[]));

alter table public.bot_sessions drop constraint if exists bot_sessions_strategy_type_check;
alter table public.bot_sessions add constraint bot_sessions_strategy_type_check
  check (strategy_type = any (array['even_odd','rise_fall']::text[]));

alter table public.trading_contracts drop constraint if exists trading_contracts_contract_type_check;
alter table public.trading_contracts add constraint trading_contracts_contract_type_check
  check (contract_type = any (array['DIGITEVEN','DIGITODD','CALL','PUT']::text[]));
alter table public.trading_contracts drop constraint if exists trading_contracts_strategy_type_check;
alter table public.trading_contracts add constraint trading_contracts_strategy_type_check
  check (strategy_type = any (array['even_odd','rise_fall']::text[]));

alter table public.strategy_events drop constraint if exists strategy_events_signal_side_check;
alter table public.strategy_events add constraint strategy_events_signal_side_check
  check (signal_side = any (array['even','odd','rise','fall']::text[]));
alter table public.strategy_events drop constraint if exists strategy_events_strategy_type_check;
alter table public.strategy_events add constraint strategy_events_strategy_type_check
  check (strategy_type = any (array['even_odd','rise_fall']::text[]));

create unique index if not exists bot_configs_user_strategy_unique_idx
  on public.bot_configs (user_id, strategy_type);
create index if not exists bot_sessions_user_strategy_started_idx
  on public.bot_sessions (user_id, strategy_type, started_at desc);
create index if not exists trading_contracts_user_strategy_created_idx
  on public.trading_contracts (user_id, strategy_type, created_at desc);
create index if not exists strategy_events_user_strategy_created_idx
  on public.strategy_events (user_id, strategy_type, created_at desc);
