create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role;

create table if not exists private.platform_admin_allowlist (
  email text primary key,
  created_at timestamptz not null default now(),
  constraint platform_admin_allowlist_email_lowercase check (email = lower(btrim(email)))
);

create table if not exists private.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  created_at timestamptz not null default now()
);

revoke all on table private.platform_admin_allowlist from public, anon, authenticated;
revoke all on table private.platform_admins from public, anon, authenticated;

insert into private.platform_admin_allowlist(email)
values ('mwalimueckson2104@gmail.com')
on conflict (email) do nothing;

create or replace function private.sync_allowlisted_platform_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null
     and lower(btrim(coalesce(new.email, ''))) in (select email from private.platform_admin_allowlist) then
    insert into private.platform_admins(user_id, email)
    values (new.id, lower(btrim(new.email)))
    on conflict (user_id) do update set email = excluded.email;
  else
    delete from private.platform_admins where user_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function private.sync_allowlisted_platform_admin() from public, anon, authenticated;

drop trigger if exists eam_wifi_sync_platform_admin on auth.users;
create trigger eam_wifi_sync_platform_admin
after insert or update of email, email_confirmed_at on auth.users
for each row execute function private.sync_allowlisted_platform_admin();

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.platform_admins pa
    where pa.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
