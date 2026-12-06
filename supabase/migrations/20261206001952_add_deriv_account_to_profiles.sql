alter table public.profiles
  add column if not exists deriv_account_id text;

create unique index if not exists profiles_deriv_account_uidx
  on public.profiles (deriv_account_id)
  where deriv_account_id is not null;

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, deriv_account_id)
  values (
    new.id,
    nullif(new.raw_app_meta_data ->> 'deriv_account_key', '')
  )
  on conflict (user_id) do update
  set deriv_account_id = excluded.deriv_account_id;
  return new;
end;
$$;

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
after insert on auth.users
for each row execute function public.handle_new_user_profile();

insert into public.profiles (user_id, deriv_account_id)
select
  id,
  nullif(raw_app_meta_data ->> 'deriv_account_key', '')
from auth.users
on conflict (user_id) do update
set deriv_account_id = excluded.deriv_account_id;
