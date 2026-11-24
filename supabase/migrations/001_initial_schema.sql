-- VardiyaPro Offline-First + Supabase Initial Schema
-- Migration: 001_initial_schema.sql
-- Security: RLS enabled on all public tables; all policies use (select auth.uid()) for per-statement evaluation.

create extension if not exists "pgcrypto";

-- ============================================================================
-- Helper: updated_at trigger
-- ============================================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ============================================================================
-- 1. profiles
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  profession_template text not null default 'healthcare',
  role_mode text not null default 'individual' check (role_mode in ('individual', 'manager')),
  locale text not null default 'tr',
  currency text not null default 'TRY',
  plan_tier text not null default 'free' check (plan_tier in ('free', 'pro', 'team')),
  ai_scans_used_month integer not null default 0 check (ai_scans_used_month >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. units
-- ============================================================================
create table if not exists public.units (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  sector text not null default 'healthcare',
  invite_code text not null unique,
  rules_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_units_owner_id on public.units using btree (owner_id);

create trigger trg_units_updated_at
  before update on public.units
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 3. unit_members
-- ============================================================================
create table if not exists public.unit_members (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null,
  role text not null default 'member' check (role in ('manager', 'member')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_unit_members_unit_id on public.unit_members using btree (unit_id);
create index if not exists idx_unit_members_user_id on public.unit_members using btree (user_id);

create trigger trg_unit_members_updated_at
  before update on public.unit_members
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 4. shifts
-- ============================================================================
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  unit_id uuid references public.units(id) on delete set null,
  shift_date date not null,
  shift_type text not null check (shift_type in ('24h', 'day', 'evening', 'night', 'on_call', 'off', 'leave')),
  start_time text not null default '08:30',
  end_time text not null default '08:30',
  hours numeric(5, 2) not null default 0 check (hours >= 0),
  is_hazard_unit boolean not null default false,
  is_holiday boolean not null default false,
  note text not null default '',
  sync_status text not null default 'synced' check (sync_status in ('pending', 'synced', 'conflict')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_shifts_user_id on public.shifts using btree (user_id);
create index if not exists idx_shifts_unit_id on public.shifts using btree (unit_id);
create index if not exists idx_shifts_shift_date on public.shifts using btree (shift_date);
create index if not exists idx_shifts_user_date on public.shifts using btree (user_id, shift_date);

create trigger trg_shifts_updated_at
  before update on public.shifts
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. shift_exchanges
-- ============================================================================
create table if not exists public.shift_exchanges (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references public.units(id) on delete set null,
  requester_id uuid not null references auth.users(id) on delete cascade,
  target_member_id uuid references public.unit_members(id) on delete set null,
  shift_date date not null,
  partner_name text not null default '',
  balance_hours numeric(6, 2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'settled')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_shift_exchanges_unit_id on public.shift_exchanges using btree (unit_id);
create index if not exists idx_shift_exchanges_requester_id on public.shift_exchanges using btree (requester_id);
create index if not exists idx_shift_exchanges_target_member_id on public.shift_exchanges using btree (target_member_id);
create index if not exists idx_shift_exchanges_shift_date on public.shift_exchanges using btree (shift_date);

create trigger trg_shift_exchanges_updated_at
  before update on public.shift_exchanges
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 6. leave_requests
-- ============================================================================
create table if not exists public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  member_id uuid not null references public.unit_members(id) on delete cascade,
  request_date date not null,
  request_type text not null check (request_type in ('off_request', 'must_work', 'annual_leave')),
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leave_requests_unit_id on public.leave_requests using btree (unit_id);
create index if not exists idx_leave_requests_member_id on public.leave_requests using btree (member_id);
create index if not exists idx_leave_requests_request_date on public.leave_requests using btree (request_date);

create trigger trg_leave_requests_updated_at
  before update on public.leave_requests
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 7. share_links
-- ============================================================================
create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  label text not null default '',
  show_notes boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_share_links_user_id on public.share_links using btree (user_id);

create trigger trg_share_links_updated_at
  before update on public.share_links
  for each row execute function public.set_updated_at();

-- ============================================================================
-- RLS Helper Functions (non-recursive, SECURITY DEFINER, fixed search_path)
-- ============================================================================
create or replace function public.is_unit_manager(p_unit_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.units u
    where u.id = p_unit_id
      and u.owner_id = p_uid
  )
  or exists (
    select 1
    from public.unit_members um
    where um.unit_id = p_unit_id
      and um.user_id = p_uid
      and um.role = 'manager'
      and um.is_active = true
  );
$$;

create or replace function public.is_unit_member(p_unit_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.units u
    where u.id = p_unit_id
      and u.owner_id = p_uid
  )
  or exists (
    select 1
    from public.unit_members um
    where um.unit_id = p_unit_id
      and um.user_id = p_uid
      and um.is_active = true
  );
$$;

-- ============================================================================
-- Enable Row-Level Security on ALL public tables
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.units enable row level security;
alter table public.unit_members enable row level security;
alter table public.shifts enable row level security;
alter table public.shift_exchanges enable row level security;
alter table public.leave_requests enable row level security;
alter table public.share_links enable row level security;

-- ============================================================================
-- RLS Policies: profiles
-- ============================================================================
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = (select auth.uid()));

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (id = (select auth.uid()));

-- ============================================================================
-- RLS Policies: units
-- ============================================================================
create policy "units_select_member_or_owner"
  on public.units for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    or public.is_unit_member(id, (select auth.uid()))
  );

create policy "units_insert_owner"
  on public.units for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

create policy "units_update_manager"
  on public.units for update
  to authenticated
  using (public.is_unit_manager(id, (select auth.uid())))
  with check (public.is_unit_manager(id, (select auth.uid())));

create policy "units_delete_owner"
  on public.units for delete
  to authenticated
  using (owner_id = (select auth.uid()));

-- ============================================================================
-- RLS Policies: unit_members
-- ============================================================================
create policy "unit_members_select_unit_access"
  on public.unit_members for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_unit_member(unit_id, (select auth.uid()))
  );

create policy "unit_members_insert_manager"
  on public.unit_members for insert
  to authenticated
  with check (public.is_unit_manager(unit_id, (select auth.uid())));

create policy "unit_members_update_manager"
  on public.unit_members for update
  to authenticated
  using (public.is_unit_manager(unit_id, (select auth.uid())))
  with check (public.is_unit_manager(unit_id, (select auth.uid())));

create policy "unit_members_delete_manager"
  on public.unit_members for delete
  to authenticated
  using (public.is_unit_manager(unit_id, (select auth.uid())));

-- ============================================================================
-- RLS Policies: shifts
-- ============================================================================
create policy "shifts_select_own_or_unit"
  on public.shifts for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_member(unit_id, (select auth.uid())))
  );

create policy "shifts_insert_own_or_manager"
  on public.shifts for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  );

create policy "shifts_update_own_or_manager"
  on public.shifts for update
  to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  )
  with check (
    user_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  );

create policy "shifts_delete_own_or_manager"
  on public.shifts for delete
  to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  );

-- ============================================================================
-- RLS Policies: shift_exchanges
-- ============================================================================
create policy "shift_exchanges_select_participant_or_unit"
  on public.shift_exchanges for select
  to authenticated
  using (
    requester_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_member(unit_id, (select auth.uid())))
    or exists (
      select 1
      from public.unit_members um
      where um.id = target_member_id
        and um.user_id = (select auth.uid())
    )
  );

create policy "shift_exchanges_insert_requester"
  on public.shift_exchanges for insert
  to authenticated
  with check (
    requester_id = (select auth.uid())
    and (unit_id is null or public.is_unit_member(unit_id, (select auth.uid())))
  );

create policy "shift_exchanges_update_participant_or_manager"
  on public.shift_exchanges for update
  to authenticated
  using (
    requester_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
    or exists (
      select 1
      from public.unit_members um
      where um.id = target_member_id
        and um.user_id = (select auth.uid())
    )
  )
  with check (
    requester_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
    or exists (
      select 1
      from public.unit_members um
      where um.id = target_member_id
        and um.user_id = (select auth.uid())
    )
  );

create policy "shift_exchanges_delete_requester_or_manager"
  on public.shift_exchanges for delete
  to authenticated
  using (
    requester_id = (select auth.uid())
    or (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  );

-- ============================================================================
-- RLS Policies: leave_requests
-- ============================================================================
create policy "leave_requests_select_member_or_manager"
  on public.leave_requests for select
  to authenticated
  using (
    public.is_unit_manager(unit_id, (select auth.uid()))
    or exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.user_id = (select auth.uid())
    )
  );

create policy "leave_requests_insert_member_or_manager"
  on public.leave_requests for insert
  to authenticated
  with check (
    public.is_unit_manager(unit_id, (select auth.uid()))
    or exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.unit_id = unit_id
        and um.user_id = (select auth.uid())
    )
  );

create policy "leave_requests_update_member_or_manager"
  on public.leave_requests for update
  to authenticated
  using (
    public.is_unit_manager(unit_id, (select auth.uid()))
    or exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.user_id = (select auth.uid())
    )
  )
  with check (
    public.is_unit_manager(unit_id, (select auth.uid()))
    or exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.user_id = (select auth.uid())
    )
  );

create policy "leave_requests_delete_member_or_manager"
  on public.leave_requests for delete
  to authenticated
  using (
    public.is_unit_manager(unit_id, (select auth.uid()))
    or exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.user_id = (select auth.uid())
    )
  );

-- ============================================================================
-- RLS Policies: share_links
-- ============================================================================
create policy "share_links_select_own"
  on public.share_links for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "share_links_insert_own"
  on public.share_links for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "share_links_update_own"
  on public.share_links for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "share_links_delete_own"
  on public.share_links for delete
  to authenticated
  using (user_id = (select auth.uid()));
