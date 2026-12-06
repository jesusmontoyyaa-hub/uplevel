-- =============================================================================
-- UPLEVEL fictional seed data. LOCAL DEVELOPMENT AND TESTS ONLY.
--
-- Every business, store and person here is invented. Emails use the reserved
-- example.com domain. No passwords are set; Milestone 2 adds a local-only
-- script that creates sign-in credentials through the Supabase Auth API.
--
-- Fixed IDs make the security tests readable:
--   1000...  organizations     2000...  stores        3000...  memberships
--   4000...  employees         5000...  metrics       6000...  goals
--   7000...  uploads           8000...  sessions      9000...  markets
--   a000...  logins
--
-- NORTHWIND WIRELESS (org 1)
--   Olivia Owner   owner
--   Adam Admin     admin
--   Maya Manager   manager of Downtown
--   Rory Manager   manager of Riverside
--   Eli Employee   employee, Downtown (has login)
--   Erin Employee  employee, Riverside (has login)
--   Noah Newhire   employee, Downtown (NO login yet)
--   Casey Consult  employee, Riverside  -- ALSO manager at Bluepeak (multi-org)
--
-- BLUEPEAK MOBILE (org 2)
--   Blake Owner    owner
--   Casey Consult  manager of Harbor
--   Bella Employee employee, Harbor (has login)
--   Sam Seasonal   employee, Hilltop (NO login yet)
-- =============================================================================

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'olivia.owner@example.com',  now(), '{"full_name":"Olivia Owner"}',   '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'adam.admin@example.com',    now(), '{"full_name":"Adam Admin"}',     '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'maya.manager@example.com',  now(), '{"full_name":"Maya Manager"}',   '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'eli.employee@example.com',  now(), '{"full_name":"Eli Employee"}',   '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000005', 'authenticated', 'authenticated', 'erin.employee@example.com', now(), '{"full_name":"Erin Employee"}',  '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'authenticated', 'authenticated', 'rory.manager@example.com',  now(), '{"full_name":"Rory Manager"}',   '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'authenticated', 'authenticated', 'blake.owner@example.com',   now(), '{"full_name":"Blake Owner"}',    '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000008', 'authenticated', 'authenticated', 'bella.employee@example.com',now(), '{"full_name":"Bella Employee"}', '{}'),
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000009', 'authenticated', 'authenticated', 'casey.consult@example.com', now(), '{"full_name":"Casey Consult"}',  '{}'),
  -- A signed-up user who belongs to no organization yet (used by invite tests).
  ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000010', 'authenticated', 'authenticated', 'nora.newuser@example.com',  now(), '{"full_name":"Nora Newuser"}',   '{}');

insert into public.organizations (id, name, slug, created_by, legal_name, business_type, timezone, currency_code) values
  ('10000000-0000-0000-0000-000000000001', 'Northwind Wireless', 'northwind-wireless', 'a0000000-0000-0000-0000-000000000001',
   'Northwind Wireless Retail LLC (fictional)', 'authorized_dealer', 'America/Chicago', 'USD'),
  ('10000000-0000-0000-0000-000000000002', 'Bluepeak Mobile',    'bluepeak-mobile',    'a0000000-0000-0000-0000-000000000007',
   null, 'independent_retailer', 'America/Los_Angeles', 'USD');

-- Markets group stores. Northwind has one per store so manager scoping is testable.
insert into public.markets (id, organization_id, name, code) values
  ('90000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Central Market', 'NW-C'),
  ('90000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'River Market',   'NW-R'),
  ('90000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', 'Coastal Market', null);

insert into public.organization_members (id, organization_id, user_id, role) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'admin'),
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003', 'manager'),
  ('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004', 'employee'),
  ('30000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000005', 'employee'),
  ('30000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000006', 'manager'),
  ('30000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000009', 'employee'),
  ('30000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000007', 'owner'),
  ('30000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000008', 'employee'),
  ('30000000-0000-0000-0000-000000000019', '10000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000009', 'manager');

insert into public.stores (id, organization_id, name, store_code, location, market_id) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Downtown',  'NW-001', 'Fictional City', '90000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Riverside', 'NW-002', 'Fictional City', '90000000-0000-0000-0000-000000000002'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'Harbor',    'BP-101', 'Imaginary Bay',  '90000000-0000-0000-0000-000000000011'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000002', 'Hilltop',   'BP-102', 'Imaginary Bay',  null);

insert into public.store_assignments (organization_id, member_id, store_id) values
  ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000019', '20000000-0000-0000-0000-000000000003');

insert into public.employees (id, organization_id, store_id, user_id, full_name, employee_code, email) values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004', 'Eli Employee',   'E1001', 'eli.employee@example.com'),
  ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000005', 'Erin Employee',  'E1002', 'erin.employee@example.com'),
  ('40000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', null,                                   'Noah Newhire',   'E1003', null),
  ('40000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000009', 'Casey Consult',  'E1009', 'casey.consult@example.com'),
  ('40000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000008', 'Bella Employee', 'B2001', 'bella.employee@example.com'),
  ('40000000-0000-0000-0000-000000000012', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000004', null,                                   'Sam Seasonal',   'B2002', null);

insert into public.metric_definitions (id, organization_id, key, name, value_type, direction, header_aliases, display_order, category, priority_weight) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'accessory_attach_rate', 'Accessory attach rate', 'percent', 'higher_is_better', '{"Accy Attach %","Accessory %"}', 1, 'Attach', 1),
  ('50000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'new_lines',             'New lines',             'count',   'higher_is_better', '{"New Lines","NL"}', 2, 'Sales', 1.5),
  ('50000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'protection_attach',     'Device protection attach', 'percent', 'higher_is_better', '{"Protection %","Insurance Attach"}', 3, 'Attach', 1),
  ('50000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', 'returns',               'Returns',               'count',   'lower_is_better',  '{"Returns","RMA"}', 4, 'Operations', 1),
  ('50000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', 'upgrades',              'Upgrades',              'count',   'higher_is_better', '{"Upgrades","UPG"}', 1, null, 1);

insert into public.goals (id, organization_id, metric_id, scope, store_id, employee_id, target_value, effective_from) values
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'organization', null, null, 35, '2026-01-01'),
  ('60000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 'store', '20000000-0000-0000-0000-000000000001', null, 40, '2026-01-01'),
  ('60000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 'store', '20000000-0000-0000-0000-000000000002', null, 30, '2026-01-01'),
  ('60000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000004', 'organization', null, null, 3,  '2026-01-01'),
  ('60000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000011', 'organization', null, null, 25, '2026-01-01');

insert into public.performance_uploads (id, organization_id, store_id, uploaded_by, original_file_name, file_format, file_size_bytes, sha256, status) values
  ('70000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
   'downtown-october.xlsx', 'xlsx', 20480, repeat('a', 64), 'imported'),
  ('70000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000006',
   'riverside-october.csv', 'csv', 4096, repeat('b', 64), 'imported'),
  ('70000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000009',
   'harbor-october.csv', 'csv', 2048, repeat('c', 64), 'imported');

insert into public.upload_rows (organization_id, upload_id, row_number, raw, normalized, status, employee_id, store_id) values
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 2,
   '{"Rep":"Eli Employee","Store":"NW-001","Accy Attach %":"31%"}', '{"accessory_attach_rate":31}', 'imported',
   '40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', 3,
   '{"Rep":"","Store":"NW-001","Accy Attach %":"40%"}', null, 'error', null, '20000000-0000-0000-0000-000000000001');

insert into public.performance_records (organization_id, upload_id, employee_id, store_id, metric_id, period_start, period_end, actual_value, target_value, source_row_number) values
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '2026-10-01', '2026-10-31', 31,   35, 2),
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', '2026-10-01', '2026-10-31', 44,   40, 2),
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', '2026-10-01', '2026-10-31', null, 35, 4),
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', '2026-10-01', '2026-10-31', 37.5, 35, 2),
  ('10000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000004', '2026-10-01', '2026-10-31', 2,    3,  3),
  ('10000000-0000-0000-0000-000000000002', '70000000-0000-0000-0000-000000000011', '40000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000011', '2026-10-01', '2026-10-31', 21,   25, 2);

insert into public.coaching_sessions (id, organization_id, employee_id, requested_by, channel, mode, status, focus_metric_id, focus_topic,
                                      skills_practiced, strengths, growth_areas, next_steps, progress_summary, started_at, completed_at) values
  ('80000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004',
   'text', 'guided', 'completed', '50000000-0000-0000-0000-000000000001', 'Introducing accessories naturally',
   '{"discovery questions","value presentation"}', '{"friendly rapport"}', '{"connecting accessories to customer needs"}',
   '{"Practice one more accessory roleplay"}', 'Practiced linking accessories to how the customer uses their phone.',
   now() - interval '2 days', now() - interval '2 days' + interval '20 minutes'),
  ('80000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000005',
   'text', 'practice', 'in_progress', null, 'Handling price objections', '{}', '{}', '{}', '{}', null, now(), null),
  ('80000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000008',
   'text', 'teach', 'in_progress', null, 'Explaining upgrade value', '{}', '{}', '{}', '{}', null, now(), null);

insert into public.coaching_messages (organization_id, session_id, employee_id, role, content) values
  ('10000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'coach',
   'Hi Eli, I am your AI coach. Today we will practice introducing accessories. What feels hardest about it?'),
  ('10000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'employee',
   'Honestly I feel pushy bringing up cases when someone just wants their phone.'),
  ('10000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'employee',
   'Customers keep saying the plan is too expensive.'),
  ('10000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000011', '40000000-0000-0000-0000-000000000011', 'employee',
   'How do I explain why upgrading now is worth it?');
