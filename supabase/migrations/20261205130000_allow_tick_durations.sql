alter table public.bot_configs
  drop constraint if exists bot_configs_duration_check;

alter table public.bot_configs
  add constraint bot_configs_duration_check
  check (duration between 1 and 100);
