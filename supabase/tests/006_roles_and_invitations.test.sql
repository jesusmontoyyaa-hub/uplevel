-- Signing up a business, invitations, and role changes.
begin;
\ir helpers/session.psql
select plan(30);

-- Creating a business ---------------------------------------------------------------
select tests.login_anon();
select throws_ok($$select public.create_organization('Anon Co', 'anon-co')$$, '42501', null,
  'signed-out visitors cannot create a business');

select tests.login('nora');
select isnt(public.create_organization('Fictional Cellular', 'fictional-cellular'), null,
  'a signed-in user can create a business');
select results_eq($$select role::text from public.organization_members$$, array['owner'],
  'the creator becomes its owner');
select throws_ok($$select public.create_organization('Bad', 'Not A Slug!')$$, '23514', null,
  'unsafe URL slugs are rejected');
select throws_ok($$select public.create_organization('Copy', 'northwind-wireless')$$, '23505', null,
  'URL slugs are unique');
select throws_ok($$insert into public.organization_members (organization_id, user_id, role)
  values (tests.org('northwind'), tests.uid('nora'), 'admin')$$, '42501', null,
  'nobody can add themselves to a business directly');

-- Invitation permissions ----------------------------------------------------------------
select tests.login('eli');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'friend@example.com', 'employee', tests.employee('Noah'))$$,
  '42501', null, 'employees cannot invite people');
select tests.login('maya');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'boss@example.com', 'manager')$$,
  '42501', null, 'managers cannot invite managers');
select tests.login('rory');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'nora.newuser@example.com', 'employee', tests.employee('Noah'))$$,
  '42501', null, 'managers cannot invite employees from another store');
select tests.login('adam');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'peer@example.com', 'admin')$$,
  '42501', null, 'only owners can invite administrators');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'boss@example.com', 'owner')$$,
  '42501', null, 'nobody can be invited directly as owner');

-- Maya invites Nora as the login for roster entry "Noah Newhire" (Downtown)
select tests.login('maya');
select public.create_invitation(tests.org('northwind'), ' Nora.Newuser@Example.com ', 'employee', tests.employee('Noah')) as invite_token \gset
select is(length(:'invite_token'), 64, 'the invitation returns a long random token');

select tests.logout();
select is((select count(*)::int from public.invitations where token_hash = sha256(convert_to(:'invite_token', 'UTF8'))), 1,
  'only a hash of the token is stored');
select is((select email from public.invitations where token_hash = sha256(convert_to(:'invite_token', 'UTF8'))),
  'nora.newuser@example.com', 'invited emails are normalized');

-- Accepting ---------------------------------------------------------------------------------
select tests.login('bella');
select throws_ok(format('select public.accept_invitation(%L)', :'invite_token'), '22023', null,
  'someone with a different email cannot use a forwarded invite link');
select tests.login('nora');
select throws_ok($$select public.accept_invitation('not-a-real-token')$$, '22023', null,
  'made-up tokens are rejected');
select is(public.accept_invitation(:'invite_token'), tests.org('northwind'),
  'the invited person can accept and joins the business');
select is((select user_id from public.employees where id = tests.employee('Noah')), tests.uid('nora'),
  'accepting links the login to the roster entry');
select throws_ok(format('select public.accept_invitation(%L)', :'invite_token'), '22023', null,
  'an invitation can only be used once');

-- Expired invitation and unverified email
select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'late.person@example.com', 'manager') as late_token \gset
select tests.logout();
insert into auth.users (id, email, email_confirmed_at) values
  ('a0000000-0000-0000-0000-000000000098', 'late.person@example.com', now()),
  ('a0000000-0000-0000-0000-000000000099', 'unverified.person@example.com', null);
update public.invitations set expires_at = now() - interval '1 minute'
  where token_hash = sha256(convert_to(:'late_token', 'UTF8'));
select tests.login('late');
select throws_ok(format('select public.accept_invitation(%L)', :'late_token'), '22023', null,
  'expired invitations are rejected');

select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'unverified.person@example.com', 'manager') as unverified_token \gset
select tests.login('unverified');
select throws_ok(format('select public.accept_invitation(%L)', :'unverified_token'), '22023', null,
  'invitations require a verified email address');

-- Role changes ------------------------------------------------------------------------------
select tests.login('olivia');
select throws_ok($$select public.change_member_role(tests.member('olivia', 'northwind'), 'employee')$$,
  '42501', null, 'nobody can change their own role');
select tests.login('adam');
select throws_ok($$select public.change_member_role(tests.member('olivia', 'northwind'), 'employee')$$,
  '42501', null, 'admins cannot demote owners');
select throws_ok($$select public.change_member_role(tests.member('maya', 'northwind'), 'admin')$$,
  '42501', null, 'admins cannot create admins');
select lives_ok($$select public.change_member_role(tests.member('eli', 'northwind'), 'manager')$$,
  'admins can promote an employee to manager');
select tests.login('maya');
select throws_ok($$select public.change_member_role(tests.member('eli', 'northwind'), 'employee')$$,
  '42501', null, 'managers cannot change roles');

-- The last owner is protected
select tests.login('olivia');
select throws_ok($$select public.remove_member(tests.member('olivia', 'northwind'))$$,
  '23514', null, 'the last owner cannot leave the business');
select lives_ok($$select public.change_member_role(tests.member('adam', 'northwind'), 'owner')$$,
  'an owner can make a co-owner');
select tests.login('adam');
select lives_ok($$select public.change_member_role(tests.member('olivia', 'northwind'), 'admin')$$,
  'with two owners, one can step down');
select tests.login('olivia');
select is((select count(*)::int from public.audit_log where action = 'member.role_changed'), 3,
  'every role change is in the audit log');

select * from finish();
rollback;
