-- Coaching transcripts are private by default. Managers see summaries only,
-- unless the employee explicitly shares one session with one person.
-- Session 8...1 is Eli's (completed). Session 8...2 is Erin's (in progress).
begin;
\ir helpers/session.psql
select plan(29);

-- The employee -----------------------------------------------------------------
select tests.login('eli');
select is((select count(*)::int from public.coaching_messages), 2, 'Eli can read his own transcript');

-- Managers, admins and owners: summary yes, transcript no -------------------------
select tests.login('maya');
select isnt((select progress_summary from public.coaching_sessions where id = '80000000-0000-0000-0000-000000000001'), null,
  'Maya can see the progress summary of Eli''s session');
select is((select array_length(skills_practiced, 1) from public.coaching_sessions where id = '80000000-0000-0000-0000-000000000001'), 2,
  'Maya can see which skills Eli practiced');
select is_empty($$select 1 from public.coaching_messages$$, 'Maya cannot read Eli''s transcript');

select tests.login('adam');
select is_empty($$select 1 from public.coaching_messages$$, 'an admin cannot read any transcript by default');
select tests.login('olivia');
select is_empty($$select 1 from public.coaching_messages$$, 'the owner cannot read any transcript by default');
select is((select count(*)::int from public.coaching_sessions), 2, 'the owner still sees every session summary');

-- Who may write what ---------------------------------------------------------------
select tests.login('eli');
select throws_ok($$insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), '80000000-0000-0000-0000-000000000001', tests.employee('Eli'), 'employee', 'late message')$$,
  '42501', null, 'no new messages can be added to a completed session');
select throws_ok($$update public.coaching_sessions set progress_summary = 'I was perfect'$$,
  '42501', null, 'employees cannot write their own assessment');
select throws_ok($$insert into public.coaching_sessions (organization_id, employee_id, status)
  values (tests.org('northwind'), tests.employee('Eli'), 'completed')$$,
  '42501', null, 'employees cannot create a session that is already completed');
select throws_ok($$insert into public.coaching_sessions (organization_id, employee_id, status)
  values (tests.org('northwind'), tests.employee('Erin'), 'in_progress')$$,
  '42501', null, 'employees cannot start sessions for coworkers');
select lives_ok($$insert into public.coaching_sessions (organization_id, employee_id, status, focus_topic)
  values (tests.org('northwind'), tests.employee('Eli'), 'in_progress', 'Practice: switching carriers')$$,
  'Eli can start his own practice session');

select tests.login('erin');
select lives_ok($$insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), '80000000-0000-0000-0000-000000000002', tests.employee('Erin'), 'employee', 'Can we try again?')$$,
  'Erin can add her own message to her in-progress session');
select throws_ok($$insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), '80000000-0000-0000-0000-000000000002', tests.employee('Erin'), 'coach', 'You did great!')$$,
  '42501', null, 'employees cannot write the AI coach''s side of the conversation');

select tests.login('maya');
select lives_ok($$insert into public.coaching_sessions (organization_id, employee_id, status, focus_topic)
  values (tests.org('northwind'), tests.employee('Eli'), 'scheduled', 'Accessory attach follow-up')$$,
  'Maya can assign a coaching session to Eli');
select throws_ok($$insert into public.coaching_sessions (organization_id, employee_id, status)
  values (tests.org('northwind'), tests.employee('Erin'), 'scheduled')$$,
  '42501', null, 'Maya cannot assign sessions to employees outside her store');
select throws_ok($$insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), '80000000-0000-0000-0000-000000000001', tests.employee('Eli'), 'employee', 'pretending to be Eli')$$,
  '42501', null, 'managers cannot post messages as an employee');
select throws_ok($$select public.share_coaching_transcript('80000000-0000-0000-0000-000000000001', tests.member('maya', 'northwind'))$$,
  '42501', null, 'a manager cannot grant herself transcript access');

-- Consent: Eli shares ONE session with Maya ----------------------------------------
select tests.login('eli');
select throws_ok($$select public.share_coaching_transcript('80000000-0000-0000-0000-000000000001', tests.member('rory', 'northwind'))$$,
  '42501', null, 'Eli cannot share with a manager who does not oversee him');
select throws_ok($$select public.share_coaching_transcript('80000000-0000-0000-0000-000000000001', tests.member('erin', 'northwind'))$$,
  '42501', null, 'Eli cannot share with a coworker');
select isnt(public.share_coaching_transcript('80000000-0000-0000-0000-000000000001', tests.member('maya', 'northwind')), null,
  'Eli can share this session with his manager Maya');

select tests.login('maya');
select is((select count(*)::int from public.coaching_messages), 2, 'Maya can now read the shared session');
select tests.login('olivia');
select is_empty($$select 1 from public.coaching_messages$$, 'sharing with Maya does not expose it to the owner');

select tests.login('eli');
select lives_ok($$select public.revoke_coaching_transcript_share(
  (select id from public.transcript_shares where revoked_at is null limit 1))$$, 'Eli can revoke his consent');
select tests.login('maya');
select is_empty($$select 1 from public.coaching_messages$$, 'after revoking, Maya can no longer read it');

-- A share stops working if the manager no longer oversees the employee ------------
select tests.login('eli');
select public.share_coaching_transcript('80000000-0000-0000-0000-000000000001', tests.member('maya', 'northwind'));
select tests.login('olivia');
select lives_ok($$delete from public.store_assignments where member_id = tests.member('maya', 'northwind')$$,
  'the owner removes Maya from Downtown');
select tests.login('maya');
select is_empty($$select 1 from public.coaching_messages$$, 'Maya loses transcript access when she stops managing Eli');

-- The audit trail records consent without copying any conversation ----------------
select tests.login('olivia');
select is((select count(*)::int from public.audit_log where action in ('transcript.shared', 'transcript.share_revoked')), 3,
  'sharing and revoking are recorded in the audit log');
select is_empty($$select 1 from public.audit_log where details::text ilike '%pushy%'$$,
  'the audit log never contains transcript content');

select * from finish();
rollback;
