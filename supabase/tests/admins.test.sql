begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@test.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'friend-owner@test.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'existing@test.dev');
insert into public.app_admins (user_id) values ('00000000-0000-0000-0000-0000000000a1');

create function pg_temp.act_as(uid uuid, email text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'email', email, 'role', 'authenticated')::text, true);
$$;

create temp table ctx (key text primary key, id uuid);
grant all on ctx to authenticated;
set local role authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1', 'admin@test.dev');
insert into ctx values ('admin_home', public.create_household('Admin home'));
select ok(public.is_app_admin(), 'the admin is recognised');
select lives_ok($$ insert into public.invites (household_id, email) select id, 'brand-new@test.dev' from ctx where key = 'admin_home' $$,
  'the admin can invite a brand-new person as a member');
select throws_ok($$ insert into public.invites (household_id, email, role) select id, 'other-new@test.dev', 'owner' from ctx where key = 'admin_home' $$,
  null, null, 'a household invite can never make someone an owner of that household, even from the admin');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', 'friend-owner@test.dev');
insert into ctx values ('friend_home', public.create_household('Friend home'));
select ok(not public.is_app_admin(), 'a household owner is not an admin');
select throws_ok($$ insert into public.invites (household_id, email) select id, 'stranger@test.dev' from ctx where key = 'friend_home' $$,
  '42501', null, 'an owner cannot bring a brand-new person into Frostbox');
select throws_ok($$ insert into public.invites (household_id, email, role) select id, 'existing@test.dev', 'owner' from ctx where key = 'friend_home' $$,
  '42501', null, 'an owner cannot invite someone as an owner');
select lives_ok($$ insert into public.invites (household_id, email) select id, 'existing@test.dev' from ctx where key = 'friend_home' $$,
  'an owner can add an existing Frostbox user to their own household as a member');
select throws_ok($$ insert into public.invites (household_id, email) select id, 'existing@test.dev' from ctx where key = 'admin_home' $$,
  '42501', null, 'an owner cannot add people to someone else''s household');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1', 'existing@test.dev');
select is(public.accept_my_invites(), 1, 'the existing user joins the friend''s household');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1', 'friend-owner@test.dev');
select throws_ok($$ update public.memberships set role = 'owner' where user_id = '00000000-0000-0000-0000-0000000000c1' $$,
  '42501', null, 'an owner cannot promote a member to owner');

select * from finish();
rollback;
