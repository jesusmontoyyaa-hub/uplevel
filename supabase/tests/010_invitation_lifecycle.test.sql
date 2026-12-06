-- Invitations expire, are single-use, and work only for their intended recipient.
begin;
\ir helpers/session.psql
select plan(10);

-- Expiry limits ----------------------------------------------------------------
select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'first.try@example.com', 'manager') as t1 \gset
select tests.logout();
select is((select expires_at from public.invitations where token_hash = sha256(convert_to(:'t1', 'UTF8'))),
  now() + interval '7 days', 'invitations expire after 7 days by default');

select tests.login('olivia');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'long@example.com', 'manager', null, 30)$$,
  '22023', null, 'invitations cannot last longer than 14 days');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'never@example.com', 'manager', null, 0)$$,
  '22023', null, 'invitations must expire');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'nobody@example.com', 'employee')$$,
  '22023', null, 'employee invitations must name a specific roster entry');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'eli.employee@example.com', 'manager')$$,
  '23505', null, 'existing members cannot be invited again');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'x@example.com', 'employee', tests.employee('Eli'))$$,
  '22023', null, 'a roster entry already linked to a login cannot be invited again');

-- Re-inviting the same person cancels the earlier link -------------------------
select tests.logout();
insert into auth.users (id, email, email_confirmed_at)
values ('a0000000-0000-0000-0000-000000000097', 'first.try@example.com', now());
select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'first.try@example.com', 'manager') as t2 \gset
select tests.login('first');
select throws_ok(format('select public.accept_invitation(%L)', :'t1'), '22023', null,
  'an older invitation stops working when a new one is sent');

-- Revoked invitations cannot be used ------------------------------------------------
select tests.login('olivia');
select public.revoke_invitation(id) from public.invitations
  where email = 'first.try@example.com' and accepted_at is null and revoked_at is null;
select tests.login('first');
select throws_ok(format('select public.accept_invitation(%L)', :'t2'), '22023', null,
  'a revoked invitation cannot be accepted');

-- Only admins or the sending manager can revoke ---------------------------------------
select tests.login('maya');
select public.create_invitation(tests.org('northwind'), 'nora.newuser@example.com', 'employee', tests.employee('Noah')) as t3 \gset
select tests.login('rory');
select throws_ok($$select public.revoke_invitation((select id from public.invitations where email = 'nora.newuser@example.com' limit 1))$$,
  '42501', null, 'another manager cannot revoke someone else''s invitation');
select tests.login('eli');
select is_empty($$select 1 from public.invitations$$, 'employees cannot see any invitations');

select * from finish();
rollback;
