-- =============================================================================
-- UPLEVEL 0003: AI coaching sessions, private transcripts, consent-based sharing
--
-- Plain-language summary
--   * coaching_sessions holds what managers ARE allowed to see: completion,
--     coaching topic, skills practiced, skill assessment, progress summary.
--   * coaching_messages holds the private conversation. Only the employee can
--     read it, unless they explicitly share ONE session with ONE specific
--     manager or admin (transcript_shares). They can revoke that at any time.
--   * Owners and admins do NOT get automatic access to transcripts.
--   * Session results are written by the server after the AI finishes, not by
--     the browser, so an employee cannot fake an assessment.
-- =============================================================================

create type public.coaching_channel as enum ('text', 'voice');
create type public.coaching_mode as enum ('guided', 'teach', 'practice', 'assess');
create type public.coaching_status as enum ('scheduled', 'in_progress', 'completed', 'abandoned');
create type public.coaching_message_role as enum ('employee', 'coach');

create table public.coaching_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null,
  -- Who created the session: the employee themself, or a manager assigning it.
  requested_by uuid default auth.uid() references public.profiles (id) on delete set null,
  channel public.coaching_channel not null default 'text',
  mode public.coaching_mode not null default 'guided',
  status public.coaching_status not null default 'scheduled',
  focus_metric_id uuid,
  focus_topic text check (focus_topic is null or char_length(focus_topic) <= 200),

  -- Manager-visible results (summaries only, never quotes from the chat).
  skills_practiced text[] not null default '{}',
  strengths text[] not null default '{}',
  growth_areas text[] not null default '{}',
  next_steps text[] not null default '{}',
  skill_assessment jsonb check (skill_assessment is null or jsonb_typeof(skill_assessment) = 'object'),
  progress_summary text check (progress_summary is null or char_length(progress_summary) <= 4000),

  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, id, employee_id),
  foreign key (organization_id, employee_id)
    references public.employees (organization_id, id) on delete cascade,
  foreign key (organization_id, focus_metric_id)
    references public.metric_definitions (organization_id, id) on delete set null (focus_metric_id),
  check (status <> 'completed' or completed_at is not null)
);

create index coaching_sessions_employee_idx on public.coaching_sessions (organization_id, employee_id, created_at desc);

create trigger coaching_sessions_set_updated_at before update on public.coaching_sessions
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Private transcript
-- -----------------------------------------------------------------------------
create table public.coaching_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  session_id uuid not null,
  employee_id uuid not null,
  role public.coaching_message_role not null,
  content text not null check (char_length(content) between 1 and 8000),
  created_at timestamptz not null default now(),
  -- The message must belong to the same organization AND employee as its session.
  foreign key (organization_id, session_id, employee_id)
    references public.coaching_sessions (organization_id, id, employee_id) on delete cascade
);

create index coaching_messages_session_idx on public.coaching_messages (session_id, created_at);

-- -----------------------------------------------------------------------------
-- Consent: an employee shares one session's transcript with one person
-- -----------------------------------------------------------------------------
create table public.transcript_shares (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  session_id uuid not null,
  employee_id uuid not null,
  shared_with_member_id uuid not null,
  granted_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (organization_id, session_id, employee_id)
    references public.coaching_sessions (organization_id, id, employee_id) on delete cascade,
  foreign key (organization_id, shared_with_member_id)
    references public.organization_members (organization_id, id) on delete cascade
);

create unique index transcript_shares_one_active on public.transcript_shares (session_id, shared_with_member_id)
  where revoked_at is null;
create index transcript_shares_member_idx on public.transcript_shares (shared_with_member_id) where revoked_at is null;
