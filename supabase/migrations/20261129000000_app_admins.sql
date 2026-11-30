-- App admins are the only people who can bring brand-new people into Frostbox or make someone an owner.
-- Household owners who are not admins can add existing Frostbox users to their own household, as members only.
-- Add an admin with: insert into public.app_admins (user_id) select id from auth.users where email = '...';

create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

create function public.is_app_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins a where a.user_id = auth.uid());
$$;

-- Kept out of the public schema so the API cannot be used to probe which emails have accounts.
create schema if not exists private;
grant usage on schema private to authenticated;

create function private.account_exists(p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where lower(u.email) = lower(btrim(p_email)));
$$;

revoke execute on function public.is_app_admin() from public, anon;
revoke execute on function private.account_exists(text) from public, anon;
grant execute on function private.account_exists(text) to authenticated;
grant execute on function public.is_app_admin() to authenticated;

drop policy invites_insert on public.invites;
create policy invites_insert on public.invites for insert to authenticated with check (
  public.is_owner(household_id)
  and invited_by = auth.uid()
  and (public.is_app_admin() or (role = 'member' and private.account_exists(email)))
);

drop policy memberships_update on public.memberships;
create policy memberships_update on public.memberships for update to authenticated
  using (public.is_owner(household_id))
  with check (public.is_owner(household_id) and (role = 'member' or public.is_app_admin()));
