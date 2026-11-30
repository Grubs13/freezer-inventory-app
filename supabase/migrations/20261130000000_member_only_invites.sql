-- A household invite only ever adds a member to that household. New owners get a fresh account with no
-- household (sent by an app admin through the app, outside this table) and create their own.
-- NOT VALID keeps any older pending owner invites in place; they can be cancelled from Settings.
alter table public.invites add constraint invites_member_only check (role = 'member') not valid;

drop policy invites_insert on public.invites;
create policy invites_insert on public.invites for insert to authenticated with check (
  public.is_owner(household_id)
  and invited_by = auth.uid()
  and role = 'member'
  and (public.is_app_admin() or private.account_exists(email))
);
