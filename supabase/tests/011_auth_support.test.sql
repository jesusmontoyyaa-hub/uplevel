-- Milestone 2 database support: rate limits, invitation preview, manager store
-- assignments through invitations, and invitation/business creation limits.
begin;
\ir helpers/session.psql
select plan(27);

-- Rate limiting (server only) -------------------------------------------------------
select tests.login_service();
select is((select allowed from public.consume_rate_limit('test:key', 3, 60)), true, 'attempt 1 of 3 is allowed');
select is((select allowed from public.consume_rate_limit('test:key', 3, 60)), true, 'attempt 2 of 3 is allowed');
select is((select remaining from public.consume_rate_limit('test:key', 3, 60)), 0, 'attempt 3 of 3 is the last one allowed');
select is((select allowed from public.consume_rate_limit('test:key', 3, 60)), false, 'attempt 4 is refused');
select cmp_ok((select retry_after_seconds from public.consume_rate_limit('test:key', 3, 60, 0)), '>', 0,
  'a refused caller is told when to retry');
select is((select allowed from public.consume_rate_limit('test:other', 3, 60, 0)), true,
  'checking without consuming does not count as an attempt');
select is((select allowed from public.consume_rate_limit('test:other', 3, 60)), true, 'separate keys are counted separately');

select tests.login('olivia');
select throws_ok($$select * from public.consume_rate_limit('test:key', 1000, 60)$$, '42501', null,
  'signed-in users cannot reset or use rate limits directly');
select throws_ok($$select * from app.rate_limit_counters$$, '42501', null, 'signed-in users cannot read rate limit counters');
select throws_ok($$select * from public.get_invitation_preview('x')$$, '42501', null,
  'only the server can preview invitations');

-- Invitation preview ------------------------------------------------------------------
select public.create_invitation(tests.org('northwind'), 'preview.person@example.com', 'manager') as preview_token \gset
select tests.login_service();
select results_eq(format($$select is_valid, organization_name, role::text, email_hint from public.get_invitation_preview(%L)$$, :'preview_token'),
  $$values (true, 'Northwind Wireless', 'manager', 'p***@example.com')$$,
  'a valid invitation shows the business, role and a masked email only');
select is((select viewer_is_recipient from public.get_invitation_preview(:'preview_token', 'Preview.Person@example.com')), true,
  'the invited person is recognised');
select is((select viewer_is_recipient from public.get_invitation_preview(:'preview_token', 'someone.else@example.com')), false,
  'anyone else is not');
select results_eq($$select is_valid, organization_name from public.get_invitation_preview('made-up-token')$$,
  $$values (false, null::text)$$, 'an unknown token reveals nothing');

-- Manager invitations with store assignments ------------------------------------------------
select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'new.manager@example.com', 'manager', null, 7,
  array[tests.store('Riverside')]) as manager_token \gset
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'x1@example.com', 'employee', tests.employee('Noah'), 7, array[tests.store('Downtown')])$$,
  '22023', null, 'store assignments are only for manager invitations');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'x2@example.com', 'manager', null, 7, array[tests.store('Harbor')])$$,
  '22023', null, 'a manager cannot be invited to another business''s store');
select tests.login('maya');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'x3@example.com', 'manager', null, 7, array[tests.store('Downtown')])$$,
  '42501', null, 'managers still cannot invite managers');
select is_empty($$select 1 from public.invitation_stores$$, 'managers cannot see invitation store assignments');
select tests.login('adam');
select is((select count(*)::int from public.invitation_stores), 1, 'admins can see invitation store assignments');

select tests.logout();
insert into auth.users (id, email, email_confirmed_at)
values ('a0000000-0000-0000-0000-000000000096', 'new.manager@example.com', now());
select tests.login('new');
select is(public.accept_invitation(:'manager_token'), tests.org('northwind'), 'the new manager accepts');
select results_eq($$select name from public.stores$$, array['Riverside'], 'the new manager gets exactly the invited store');
select results_eq($$select full_name from public.employees order by full_name$$, array['Casey Consult', 'Erin Employee'],
  'and sees only that store''s employees');

-- Abuse limits ---------------------------------------------------------------------------------
select tests.login('olivia');
select public.create_invitation(tests.org('northwind'), 'repeat.person@example.com', 'manager') from generate_series(1, 5);
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'repeat.person@example.com', 'manager')$$,
  'UL429', null, 'a 6th invitation to the same person in one day is refused');
select is((select count(*)::int from (
  select public.create_invitation(tests.org('northwind'), 'bulk' || g || '@example.com', 'manager') from generate_series(1, 23) g) s), 23,
  'an owner can send a normal batch of invitations');
select throws_ok($$select public.create_invitation(tests.org('northwind'), 'one.too.many@example.com', 'manager')$$,
  'UL429', null, 'more than 30 invitations an hour from one person are refused');

select tests.login('nora');
select throws_ok($$select public.create_organization('Login Co', 'login')$$, '23514', null,
  'a business cannot take a web address used by the app itself');
select public.create_organization('Fictional Shop ' || g, 'fictional-shop-' || g) from generate_series(1, 5) g;
select throws_ok($$select public.create_organization('Too Many', 'too-many')$$, 'UL429', null,
  'a person cannot create more than 5 businesses a day');

select * from finish();
rollback;
