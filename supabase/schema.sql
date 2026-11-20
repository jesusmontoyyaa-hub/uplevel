
-- UPLEVEL DATABASE
-- Initial database foundation
-- PostgreSQL / Supabase

create extension if not exists pgcrypto;

-- 1. Businesses
create table public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz default now()
);

-- 2. User profiles
create table public.profiles (
    id uuid primary key references auth.users(id)
        on delete cascade,
    full_name text not null,
    email text,
    created_at timestamptz default now()
);

-- 3. Business memberships and roles
create table public.organization_members (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    user_id uuid not null
        references public.profiles(id) on delete cascade,
    role text not null
        check (role in ('owner', 'admin', 'manager', 'employee')),
    created_at timestamptz default now(),
    unique (organization_id, user_id)
);

-- 4. Stores
create table public.stores (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    name text not null,
    location text,
    created_at timestamptz default now()
);

-- 5. KPI definitions
create table public.metric_definitions (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    name text not null,
    description text,
    unit text default 'percentage',
    higher_is_better boolean default true,
    created_at timestamptz default now()
);

-- 6. Performance goals
create table public.goals (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    metric_id uuid not null
        references public.metric_definitions(id) on delete cascade,
    store_id uuid references public.stores(id) on delete cascade,
    employee_id uuid references public.profiles(id) on delete cascade,
    target_value numeric not null,
    created_at timestamptz default now()
);

-- 7. Spreadsheet upload history
create table public.performance_uploads (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    uploaded_by uuid not null
        references public.profiles(id),
    file_name text not null,
    reporting_period_start date,
    reporting_period_end date,
    status text default 'pending'
        check (status in ('pending', 'processed', 'failed')),
    created_at timestamptz default now()
);

-- 8. Employee performance records
create table public.performance_records (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    upload_id uuid not null
        references public.performance_uploads(id) on delete cascade,
    employee_id uuid not null
        references public.profiles(id),
    store_id uuid references public.stores(id),
    metric_id uuid not null
        references public.metric_definitions(id),
    actual_value numeric not null,
    target_value numeric,
    reporting_period_start date,
    reporting_period_end date,
    created_at timestamptz default now()
);

-- 9. AI coaching sessions
create table public.coaching_sessions (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null
        references public.organizations(id) on delete cascade,
    employee_id uuid not null
        references public.profiles(id),
    manager_id uuid references public.profiles(id),
    metric_id uuid references public.metric_definitions(id),
    session_type text not null
        check (session_type in ('text', 'voice', 'roleplay')),
    focus text,
    summary text,
    status text default 'scheduled'
        check (status in ('scheduled', 'in_progress', 'completed')),
    created_at timestamptz default now()
);

-- Enable row-level security.
-- Access policies must be added before exposing data
-- through the application.
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.stores enable row level security;
alter table public.metric_definitions enable row level security;
alter table public.goals enable row level security;
alter table public.performance_uploads enable row level security;
alter table public.performance_records enable row level security;
alter table public.coaching_sessions enable row level security;
