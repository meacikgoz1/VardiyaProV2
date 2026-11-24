-- VardiyaPro v3 core schema
-- Migration: 003_v3_core.sql
--
-- Model: org -> unit -> unit_members (with or without an app account)
--        unit -> schedules (one per unit+month) -> share_links / swap_requests
--        audit_log (append-only, trigger-written), entitlements (service-role written)
--
-- What this migration replaces (the app is not in production):
--   * public.shift_exchanges  -> DROPPED, superseded by public.swap_requests.
--   * public.share_links (per-user, client-chosen token) -> DROPPED and re-created
--     per schedule with a server-generated token and revocation.
--   * public.units.owner_id   -> DROPPED; ownership now lives on public.orgs.owner_id
--     (existing units are backfilled into one org per former owner).
--   * public.unit_members.role 'member' -> enum member_role ('manager','staff','viewer');
--     is_active renamed to active; short_code / can_nobet added.
--   * public.is_unit_manager / public.is_unit_member (2-arg, callable via PostgREST RPC,
--     allowed membership probing for arbitrary user ids) -> DROPPED, replaced by helpers
--     in the non-exposed schema `private`.
--   * public.profiles.plan_tier -> DROPPED (client-writable); public.entitlements is authoritative.
--   Kept unchanged in shape: profiles (minus plan_tier), shifts (personal calendar), leave_requests
--   (policies re-created on the new helpers).
--
-- Conventions: RLS on every public table, policies use (select auth.uid()),
-- SECURITY DEFINER functions use set search_path = '' and fully-qualified names.
--
-- Cell contract (matches src/core): schedules.cells = { "<unit_members.id>": { "<day 1..31>": {"t": "...", "locked"?: bool} } }

-- ============================================================================
-- 0. Private schema for RLS helpers (not exposed through the PostgREST API)
-- ============================================================================
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ============================================================================
-- 1. Drop policies that depend on objects being restructured
-- ============================================================================
drop policy if exists "units_select_member_or_owner" on public.units;
drop policy if exists "units_insert_owner" on public.units;
drop policy if exists "units_update_manager" on public.units;
drop policy if exists "units_delete_owner" on public.units;

drop policy if exists "unit_members_select_unit_access" on public.unit_members;
drop policy if exists "unit_members_insert_manager" on public.unit_members;
drop policy if exists "unit_members_update_manager" on public.unit_members;
drop policy if exists "unit_members_delete_manager" on public.unit_members;

drop policy if exists "shifts_select_own_or_unit" on public.shifts;
drop policy if exists "shifts_insert_own_or_manager" on public.shifts;
drop policy if exists "shifts_update_own_or_manager" on public.shifts;
drop policy if exists "shifts_delete_own_or_manager" on public.shifts;

drop policy if exists "leave_requests_select_same_unit" on public.leave_requests;
drop policy if exists "leave_requests_insert_member_or_manager" on public.leave_requests;
drop policy if exists "leave_requests_update_manager_approve" on public.leave_requests;
drop policy if exists "leave_requests_update_member_pending_only" on public.leave_requests;
drop policy if exists "leave_requests_delete_member_or_manager" on public.leave_requests;

-- Superseded tables (their policies go with them).
drop table if exists public.shift_exchanges;
drop table if exists public.share_links;

drop function if exists public.is_unit_manager(uuid, uuid);
drop function if exists public.is_unit_member(uuid, uuid);

-- profiles.plan_tier was client-writable (profiles_update_own); entitlements is now the
-- only source of truth for plans, so the column is dropped.
alter table public.profiles drop column if exists plan_tier;

-- ============================================================================
-- 2. orgs
-- ============================================================================
create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_orgs_owner_id on public.orgs using btree (owner_id);

create trigger trg_orgs_updated_at
  before update on public.orgs
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 3. units -> belong to an org
-- ============================================================================
alter table public.units add column org_id uuid references public.orgs(id) on delete cascade;

-- Backfill: one org per former unit owner.
insert into public.orgs (name, owner_id)
select 'Organizasyon', x.owner_id
from (select distinct owner_id from public.units) x;

update public.units u
set org_id = o.id
from public.orgs o
where o.owner_id = u.owner_id;

alter table public.units alter column org_id set not null;
drop index if exists public.idx_units_owner_id;
alter table public.units drop column owner_id;

create index idx_units_org_id on public.units using btree (org_id);

-- Invite codes move out of `units` (readable by every member) into a manager-only table.
create table public.unit_invites (
  unit_id uuid primary key references public.units(id) on delete cascade,
  code text not null unique
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
    check (length(code) between 6 and 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_unit_invites_updated_at
  before update on public.unit_invites
  for each row execute function public.set_updated_at();

insert into public.unit_invites (unit_id, code)
select id, invite_code from public.units where invite_code is not null;

alter table public.units drop column invite_code;

-- ============================================================================
-- 4. unit_members
-- ============================================================================
create type public.member_role as enum ('manager', 'staff', 'viewer');

alter table public.unit_members drop constraint if exists unit_members_role_check;
alter table public.unit_members alter column role drop default;
update public.unit_members set role = 'staff' where role not in ('manager', 'staff', 'viewer');
alter table public.unit_members
  alter column role type public.member_role using role::public.member_role,
  alter column role set default 'staff';

alter table public.unit_members rename column is_active to active;
alter table public.unit_members add column short_code text check (short_code is null or length(short_code) <= 16);
alter table public.unit_members add column can_nobet boolean not null default true;
alter table public.unit_members
  add constraint unit_members_display_name_len check (length(trim(display_name)) between 1 and 120);

-- Target for composite FKs that pin child rows to the same unit.
alter table public.unit_members add constraint unit_members_id_unit_key unique (id, unit_id);

-- One account can hold at most one member row per unit.
create unique index uq_unit_members_unit_user
  on public.unit_members using btree (unit_id, user_id)
  where user_id is not null;

-- Join requests: holding an invite code only lets an account ASK to join (optionally
-- naming the name-only member row it believes is theirs); a manager approves.
create table public.unit_join_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_id uuid,
  display_name text not null default '' check (length(display_name) <= 120),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint unit_join_requests_member_fk foreign key (member_id, unit_id)
    references public.unit_members (id, unit_id) on delete set null (member_id)
);

create unique index uq_unit_join_requests_pending
  on public.unit_join_requests using btree (unit_id, user_id) where status = 'pending';
create index idx_unit_join_requests_user on public.unit_join_requests using btree (user_id);
create index idx_unit_join_requests_member on public.unit_join_requests using btree (member_id, unit_id);

create trigger trg_unit_join_requests_updated_at
  before update on public.unit_join_requests
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. RLS helper functions (private schema, SECURITY DEFINER, no RLS recursion)
-- ============================================================================
create or replace function private.is_org_owner(p_org_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and exists (
    select 1 from public.orgs o where o.id = p_org_id and o.owner_id = p_uid
  );
$$;

-- Org owner or a manager of any unit of the org.
create or replace function private.is_org_manager(p_org_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and (
    exists (select 1 from public.orgs o where o.id = p_org_id and o.owner_id = p_uid)
    or exists (
      select 1
      from public.unit_members um
      join public.units u on u.id = um.unit_id
      where u.org_id = p_org_id
        and um.user_id = p_uid
        and um.role = 'manager'
        and um.active
    )
  );
$$;

-- Org owner or an active member (any role) of any unit of the org.
create or replace function private.is_org_member(p_org_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and (
    exists (select 1 from public.orgs o where o.id = p_org_id and o.owner_id = p_uid)
    or exists (
      select 1
      from public.unit_members um
      join public.units u on u.id = um.unit_id
      where u.org_id = p_org_id
        and um.user_id = p_uid
        and um.active
    )
  );
$$;

-- Org owner (implicit manager of every unit) or active manager member of the unit.
create or replace function private.is_unit_manager(p_unit_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and (
    exists (
      select 1
      from public.units u
      join public.orgs o on o.id = u.org_id
      where u.id = p_unit_id and o.owner_id = p_uid
    )
    or exists (
      select 1
      from public.unit_members um
      where um.unit_id = p_unit_id
        and um.user_id = p_uid
        and um.role = 'manager'
        and um.active
    )
  );
$$;

-- Org owner or active member (any role) of the unit.
create or replace function private.is_unit_member(p_unit_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and (
    exists (
      select 1
      from public.units u
      join public.orgs o on o.id = u.org_id
      where u.id = p_unit_id and o.owner_id = p_uid
    )
    or exists (
      select 1
      from public.unit_members um
      where um.unit_id = p_unit_id
        and um.user_id = p_uid
        and um.active
    )
  );
$$;

-- The member row belongs to the caller (active, in that unit, optionally restricted by role).
create or replace function private.is_own_member(
  p_member_id uuid,
  p_unit_id uuid,
  p_uid uuid,
  p_roles public.member_role[] default array['manager', 'staff', 'viewer']::public.member_role[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_uid is not null and exists (
    select 1
    from public.unit_members um
    where um.id = p_member_id
      and um.unit_id = p_unit_id
      and um.user_id = p_uid
      and um.active
      and um.role = any (p_roles)
  );
$$;

-- Policy predicates must stay executable by `authenticated` (RLS expressions run with the
-- querying role's privileges); everything else in `private` is revoked (see section 15).
grant execute on function private.is_org_owner(uuid, uuid) to authenticated;
grant execute on function private.is_org_manager(uuid, uuid) to authenticated;
grant execute on function private.is_org_member(uuid, uuid) to authenticated;
grant execute on function private.is_unit_manager(uuid, uuid) to authenticated;
grant execute on function private.is_unit_member(uuid, uuid) to authenticated;
grant execute on function private.is_own_member(uuid, uuid, uuid, public.member_role[]) to authenticated;

-- 128+ bit token from the core CSPRNG (gen_random_uuid -> pg_strong_random); two v4 UUIDs
-- give 244 random bits. Avoids pgcrypto, which lives in the `extensions` schema on Supabase.
create or replace function private.new_share_token()
returns text
language sql
volatile
security invoker
set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

-- Actor columns (created_by) are immutable for clients. The only allowed change is to NULL
-- by ON DELETE SET NULL when the referenced auth user is erased (KVKK).
create or replace function private.keep_actor(p_old uuid, p_new uuid)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select case
    when p_old is not null and p_new is null
         and not exists (select 1 from auth.users u where u.id = p_old) then null
    else p_old
  end;
$$;

-- ============================================================================
-- 6. schedules (one per unit + month)
-- ============================================================================
create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  year integer not null check (year between 2000 and 2100),
  month integer not null check (month between 1 and 12),
  status text not null default 'draft' check (status in ('draft', 'published')),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  cells jsonb not null default '{}'::jsonb check (jsonb_typeof(cells) = 'object'),
  version integer not null default 1,
  published_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint schedules_unit_month_key unique (unit_id, year, month),
  constraint schedules_id_unit_key unique (id, unit_id)
);

create trigger trg_schedules_updated_at
  before update on public.schedules
  for each row execute function public.set_updated_at();

-- Server owns version / published_at. Clients do optimistic concurrency with
-- `update ... where id = $1 and version = $2`.
create or replace function private.schedules_bookkeeping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_by := auth.uid();
    new.published_at := case when new.status = 'published' then now() else null end;
  else
    if new.cells is distinct from old.cells
       or new.settings is distinct from old.settings
       or new.status is distinct from old.status
       or new.unit_id is distinct from old.unit_id
       or new.year is distinct from old.year
       or new.month is distinct from old.month then
      new.version := old.version + 1;
    else
      new.version := old.version;
    end if;
    if new.status = 'published' and old.status <> 'published' then
      new.published_at := now();
    elsif new.status = 'draft' then
      new.published_at := null;
    else
      new.published_at := old.published_at;
    end if;
    new.created_by := private.keep_actor(old.created_by, new.created_by);
  end if;
  return new;
end;
$$;

create trigger trg_schedules_bookkeeping
  before insert or update on public.schedules
  for each row execute function private.schedules_bookkeeping();

-- ============================================================================
-- 7. share_links (per schedule, server-generated token, revocable)
-- ============================================================================
create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  schedule_id uuid not null,
  token text not null unique,
  label text not null default '' check (length(label) <= 120),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint share_links_schedule_fk foreign key (schedule_id, unit_id)
    references public.schedules (id, unit_id) on delete cascade
);

create index idx_share_links_unit_id on public.share_links using btree (unit_id);
create index idx_share_links_schedule_unit on public.share_links using btree (schedule_id, unit_id);

create trigger trg_share_links_updated_at
  before update on public.share_links
  for each row execute function public.set_updated_at();

-- Token is always generated server-side and immutable; a revocation cannot be undone.
create or replace function private.share_links_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.token := private.new_share_token();
    new.revoked_at := null;
    new.created_by := auth.uid();
  else
    new.token := old.token;
    new.unit_id := old.unit_id;
    new.schedule_id := old.schedule_id;
    new.created_by := private.keep_actor(old.created_by, new.created_by);
    if old.revoked_at is not null then
      new.revoked_at := old.revoked_at;
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_share_links_guard
  before insert or update on public.share_links
  for each row execute function private.share_links_guard();

-- ============================================================================
-- 8. swap_requests
-- ============================================================================
-- Semantics (approve_swap): the cells of requester and counterpart are exchanged on
-- requester_date, and additionally on counterpart_date when it is given and differs.
-- E.g. A has NOBET on the 5th, B has NOBET on the 12th -> after approval B has the 5th,
-- A has the 12th. counterpart_date = null means "counterpart covers requester_date".
--
-- Lifecycle (enforced by private.swap_requests_guard + RLS):
--   requester inserts            -> pending_counterpart
--   counterpart respond_swap()   -> pending_manager | declined
--   manager approve_swap()       -> approved   (only from pending_manager)
--   manager direct update        -> rejected   (only from pending_manager)
--   requester or manager update  -> cancelled  (from pending_counterpart / pending_manager)
create table public.swap_requests (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  schedule_id uuid not null,
  requester_member_id uuid not null,
  counterpart_member_id uuid not null,
  requester_date date not null,
  counterpart_date date,
  note text not null default '' check (length(note) <= 500),
  status text not null default 'pending_counterpart' check (status in (
    'pending_counterpart', 'pending_manager', 'declined', 'approved', 'rejected', 'cancelled')),
  counterpart_responded_at timestamptz,
  -- Snapshot of the affected cells at request time; approve_swap refuses if they changed.
  expected_cells jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint swap_requests_distinct_members check (requester_member_id <> counterpart_member_id),
  constraint swap_requests_schedule_fk foreign key (schedule_id, unit_id)
    references public.schedules (id, unit_id) on delete cascade,
  constraint swap_requests_requester_fk foreign key (requester_member_id, unit_id)
    references public.unit_members (id, unit_id) on delete cascade,
  constraint swap_requests_counterpart_fk foreign key (counterpart_member_id, unit_id)
    references public.unit_members (id, unit_id) on delete cascade
);

create index idx_swap_requests_unit_status on public.swap_requests using btree (unit_id, status);
create index idx_swap_requests_schedule_unit on public.swap_requests using btree (schedule_id, unit_id);
create index idx_swap_requests_requester on public.swap_requests using btree (requester_member_id, unit_id);
create index idx_swap_requests_counterpart on public.swap_requests using btree (counterpart_member_id, unit_id);

create trigger trg_swap_requests_updated_at
  before update on public.swap_requests
  for each row execute function public.set_updated_at();

-- Cells touched by a swap: {"<member>": {"<day>": cell|null}} for both members on both days.
create or replace function private.swap_cells_snapshot(
  p_cells jsonb, p_a uuid, p_b uuid, p_d1 date, p_d2 date)
returns jsonb
language sql
immutable
security invoker
set search_path = ''
as $$
  select jsonb_object_agg(m, (
           select jsonb_object_agg(d, coalesce(p_cells -> m -> d, 'null'::jsonb))
           from unnest(array_remove(array[extract(day from p_d1)::int::text,
                                          extract(day from p_d2)::int::text], null)) as dd(d)))
  from unnest(array[p_a::text, p_b::text]) as mm(m);
$$;

create or replace function private.swap_snapshot_has_lock(p_snapshot jsonb)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from jsonb_each(p_snapshot) m(member, days), jsonb_each(m.days) d(day, cell)
    where jsonb_typeof(d.cell) = 'object' and coalesce((d.cell ->> 'locked')::boolean, false)
  );
$$;

-- Integrity guard: dates inside the schedule month, schedule published, and the
-- status state machine above. Transitions made by respond_swap()/approve_swap() require
-- a transaction-local marker those SECURITY DEFINER functions set; clients cannot reach them.
create or replace function private.swap_requests_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year integer;
  v_month integer;
  v_status text;
  v_op text;
  v_cells jsonb;
begin
  if tg_op = 'INSERT' then
    select s.year, s.month, s.status, s.cells into v_year, v_month, v_status, v_cells
    from public.schedules s
    where s.id = new.schedule_id and s.unit_id = new.unit_id;
    if not found or v_status <> 'published' then
      raise exception 'swap_requests: schedule not available' using errcode = '42501';
    end if;
    if extract(year from new.requester_date)::int <> v_year
       or extract(month from new.requester_date)::int <> v_month
       or (new.counterpart_date is not null and (
            extract(year from new.counterpart_date)::int <> v_year
            or extract(month from new.counterpart_date)::int <> v_month)) then
      raise exception 'swap_requests: dates must be inside the schedule month' using errcode = '22023';
    end if;
    new.status := 'pending_counterpart';
    new.expected_cells := private.swap_cells_snapshot(
      v_cells, new.requester_member_id, new.counterpart_member_id, new.requester_date, new.counterpart_date);
    new.counterpart_responded_at := null;
    new.decided_by := null;
    new.decided_at := null;
    new.created_by := auth.uid();
    return new;
  end if;

  -- UPDATE: the request content is immutable. (created_by / decided_by are additionally
  -- protected by column privileges -- clients may only UPDATE (status) -- and must stay
  -- nullable by ON DELETE SET NULL for account erasure.)
  if (new.unit_id, new.schedule_id, new.requester_member_id, new.counterpart_member_id,
      new.requester_date, new.counterpart_date, new.note, new.expected_cells, new.created_at)
     is distinct from
     (old.unit_id, old.schedule_id, old.requester_member_id, old.counterpart_member_id,
      old.requester_date, old.counterpart_date, old.note, old.expected_cells, old.created_at) then
    raise exception 'swap_requests: only status can change' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    v_op := coalesce(current_setting('vardiyapro.swap_op', true), '');
    if old.status = 'pending_counterpart' and new.status in ('pending_manager', 'declined') then
      if v_op <> 'respond:' || new.id::text then
        raise exception 'swap_requests: use respond_swap()' using errcode = '42501';
      end if;
      new.counterpart_responded_at := now();
    elsif old.status = 'pending_manager' and new.status = 'approved' then
      if v_op <> 'approve:' || new.id::text then
        raise exception 'swap_requests: use approve_swap()' using errcode = '42501';
      end if;
      new.decided_by := auth.uid();
      new.decided_at := now();
    elsif old.status = 'pending_manager' and new.status = 'rejected' then
      new.decided_by := auth.uid();
      new.decided_at := now();
    elsif old.status in ('pending_counterpart', 'pending_manager') and new.status = 'cancelled' then
      new.decided_by := auth.uid();
      new.decided_at := now();
    else
      raise exception 'swap_requests: invalid status transition % -> %', old.status, new.status
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_swap_requests_guard
  before insert or update on public.swap_requests
  for each row execute function private.swap_requests_guard();

-- ============================================================================
-- 9. audit_log (append-only)
-- ============================================================================
-- No FK on unit_id/entity_id: history must survive deletes and cascades.
create table public.audit_log (
  id bigint generated always as identity primary key,
  unit_id uuid,
  actor uuid,
  action text not null,
  entity text not null,
  entity_id uuid,
  at timestamptz not null default now(),
  diff jsonb
);

create index idx_audit_log_unit_at on public.audit_log using btree (unit_id, at desc);
create index idx_audit_log_entity on public.audit_log using btree (entity, entity_id);

-- Minimal diff: scalar changes as [old, new]; large/secret columns only flagged.
create or replace function private.audit_row_diff(p_old jsonb, p_new jsonb)
returns jsonb
language sql
immutable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(
           k,
           case
             when k in ('cells', 'settings') then to_jsonb(true)
             when k = 'token' then to_jsonb('[redacted]'::text)
             else jsonb_build_array(p_old -> k, p_new -> k)
           end), '{}'::jsonb)
  from (
    select key as k from jsonb_object_keys(coalesce(p_new, '{}'::jsonb)) as t(key)
    union
    select key from jsonb_object_keys(coalesce(p_old, '{}'::jsonb)) as t(key)
  ) keys
  where k not in ('updated_at', 'created_at')
    and (p_old -> k) is distinct from (p_new -> k);
$$;

create or replace function private.audit_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_diff jsonb;
begin
  if tg_op = 'UPDATE' then
    v_diff := private.audit_row_diff(v_old, v_new);
    if v_diff = '{}'::jsonb then
      return null;
    end if;
  else
    v_diff := private.audit_row_diff(
      case when tg_op = 'DELETE' then v_old else '{}'::jsonb end,
      case when tg_op = 'INSERT' then v_new else '{}'::jsonb end);
  end if;

  insert into public.audit_log (unit_id, actor, action, entity, entity_id, diff)
  values (
    (v_row ->> 'unit_id')::uuid,
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    (v_row ->> 'id')::uuid,
    v_diff
  );
  return null;
end;
$$;

create trigger trg_audit_schedules
  after insert or update or delete on public.schedules
  for each row execute function private.audit_trigger();
create trigger trg_audit_unit_members
  after insert or update or delete on public.unit_members
  for each row execute function private.audit_trigger();
create trigger trg_audit_swap_requests
  after insert or update or delete on public.swap_requests
  for each row execute function private.audit_trigger();
create trigger trg_audit_share_links
  after insert or update or delete on public.share_links
  for each row execute function private.audit_trigger();
create trigger trg_audit_unit_join_requests
  after insert or update or delete on public.unit_join_requests
  for each row execute function private.audit_trigger();

-- ============================================================================
-- 10. entitlements (written only by the service role, e.g. RevenueCat webhook)
-- ============================================================================
create table public.entitlements (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'team15', 'unit40', 'enterprise')),
  seats integer not null default 0 check (seats >= 0),
  valid_until timestamptz,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_entitlements_updated_at
  before update on public.entitlements
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 11. Org/unit integrity: a unit cannot be moved out of its org by a unit manager
-- ============================================================================
create or replace function private.units_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.org_id is distinct from old.org_id
     and not (private.is_org_owner(old.org_id, auth.uid()) and private.is_org_owner(new.org_id, auth.uid())) then
    raise exception 'units: org_id can only be changed by the owner of both orgs' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_units_guard
  before update on public.units
  for each row execute function private.units_guard();


-- ============================================================================
-- 12. Row-Level Security
-- ============================================================================
alter table public.orgs enable row level security;
alter table public.schedules enable row level security;
alter table public.share_links enable row level security;
alter table public.swap_requests enable row level security;
alter table public.audit_log enable row level security;
alter table public.entitlements enable row level security;
alter table public.unit_invites enable row level security;
alter table public.unit_join_requests enable row level security;

-- unit_invites: managers only
create policy "unit_invites_select_manager"
  on public.unit_invites for select to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));
create policy "unit_invites_insert_manager"
  on public.unit_invites for insert to authenticated
  with check (private.is_unit_manager(unit_id, (select auth.uid())));
create policy "unit_invites_update_manager"
  on public.unit_invites for update to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())))
  with check (private.is_unit_manager(unit_id, (select auth.uid())));
create policy "unit_invites_delete_manager"
  on public.unit_invites for delete to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));

-- unit_join_requests: created only by join_unit_by_invite_code(); approved only by
-- approve_join_request(). Requester may cancel, manager may reject.
create policy "unit_join_requests_select_own_or_manager"
  on public.unit_join_requests for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_unit_manager(unit_id, (select auth.uid()))
  );
create policy "unit_join_requests_update_requester_cancel"
  on public.unit_join_requests for update to authenticated
  using (status = 'pending' and user_id = (select auth.uid()))
  with check (status = 'cancelled' and user_id = (select auth.uid()));
create policy "unit_join_requests_update_manager_reject"
  on public.unit_join_requests for update to authenticated
  using (status = 'pending' and private.is_unit_manager(unit_id, (select auth.uid())))
  with check (status = 'rejected' and private.is_unit_manager(unit_id, (select auth.uid())));

-- orgs ----------------------------------------------------------------------
create policy "orgs_select_member"
  on public.orgs for select to authenticated
  using (private.is_org_member(id, (select auth.uid())));

create policy "orgs_insert_owner"
  on public.orgs for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "orgs_update_owner"
  on public.orgs for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "orgs_delete_owner"
  on public.orgs for delete to authenticated
  using (owner_id = (select auth.uid()));

-- units ---------------------------------------------------------------------
create policy "units_select_member"
  on public.units for select to authenticated
  using (private.is_unit_member(id, (select auth.uid())));

create policy "units_insert_org_owner"
  on public.units for insert to authenticated
  with check (private.is_org_owner(org_id, (select auth.uid())));

create policy "units_update_manager"
  on public.units for update to authenticated
  using (private.is_unit_manager(id, (select auth.uid())))
  with check (private.is_unit_manager(id, (select auth.uid())));

create policy "units_delete_org_owner"
  on public.units for delete to authenticated
  using (private.is_org_owner(org_id, (select auth.uid())));

-- unit_members --------------------------------------------------------------
create policy "unit_members_select_same_unit"
  on public.unit_members for select to authenticated
  using (private.is_unit_member(unit_id, (select auth.uid())));

create policy "unit_members_insert_manager"
  on public.unit_members for insert to authenticated
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "unit_members_update_manager"
  on public.unit_members for update to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())))
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "unit_members_delete_manager"
  on public.unit_members for delete to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));

-- shifts (personal calendar; optional unit link) ----------------------------
create policy "shifts_select_own_or_unit"
  on public.shifts for select to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null and private.is_unit_member(unit_id, (select auth.uid())))
  );

-- Own row: a unit tag is only allowed for a unit the user belongs to.
-- Manager row: only inside a unit they manage AND only for a user who is a member of it.
create policy "shifts_insert_own_or_manager"
  on public.shifts for insert to authenticated
  with check (
    (user_id = (select auth.uid())
      and (unit_id is null or private.is_unit_member(unit_id, (select auth.uid()))))
    or (unit_id is not null
      and private.is_unit_manager(unit_id, (select auth.uid()))
      and private.is_unit_member(unit_id, user_id))
  );

create policy "shifts_update_own_or_manager"
  on public.shifts for update to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null
      and private.is_unit_manager(unit_id, (select auth.uid()))
      and private.is_unit_member(unit_id, user_id))
  )
  with check (
    (user_id = (select auth.uid())
      and (unit_id is null or private.is_unit_member(unit_id, (select auth.uid()))))
    or (unit_id is not null
      and private.is_unit_manager(unit_id, (select auth.uid()))
      and private.is_unit_member(unit_id, user_id))
  );

create policy "shifts_delete_own_or_manager"
  on public.shifts for delete to authenticated
  using (
    user_id = (select auth.uid())
    or (unit_id is not null
      and private.is_unit_manager(unit_id, (select auth.uid()))
      and private.is_unit_member(unit_id, user_id))
  );

-- leave_requests ------------------------------------------------------------
create policy "leave_requests_select_manager_or_own"
  on public.leave_requests for select to authenticated
  using (
    private.is_unit_manager(unit_id, (select auth.uid()))
    or private.is_own_member(member_id, unit_id, (select auth.uid()))
  );

create policy "leave_requests_insert_manager_or_own"
  on public.leave_requests for insert to authenticated
  with check (
    private.is_unit_manager(unit_id, (select auth.uid()))
    or (status = 'pending'
        and private.is_own_member(member_id, unit_id, (select auth.uid()),
                                  array['manager', 'staff']::public.member_role[]))
  );

create policy "leave_requests_update_manager"
  on public.leave_requests for update to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())))
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "leave_requests_update_own_pending"
  on public.leave_requests for update to authenticated
  using (status = 'pending' and private.is_own_member(member_id, unit_id, (select auth.uid())))
  with check (status = 'pending' and private.is_own_member(member_id, unit_id, (select auth.uid())));

create policy "leave_requests_delete_manager_or_own_pending"
  on public.leave_requests for delete to authenticated
  using (
    private.is_unit_manager(unit_id, (select auth.uid()))
    or (status = 'pending' and private.is_own_member(member_id, unit_id, (select auth.uid())))
  );

-- schedules: managers read/write everything; members read published only ------
create policy "schedules_select_manager_or_published"
  on public.schedules for select to authenticated
  using (
    private.is_unit_manager(unit_id, (select auth.uid()))
    or (status = 'published' and private.is_unit_member(unit_id, (select auth.uid())))
  );

create policy "schedules_insert_manager"
  on public.schedules for insert to authenticated
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "schedules_update_manager"
  on public.schedules for update to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())))
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "schedules_delete_manager"
  on public.schedules for delete to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));

-- share_links: managers only (no anon policy; anon goes through get_shared_schedule)
create policy "share_links_select_manager"
  on public.share_links for select to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "share_links_insert_manager"
  on public.share_links for insert to authenticated
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "share_links_update_manager"
  on public.share_links for update to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())))
  with check (private.is_unit_manager(unit_id, (select auth.uid())));

create policy "share_links_delete_manager"
  on public.share_links for delete to authenticated
  using (private.is_unit_manager(unit_id, (select auth.uid())));

-- swap_requests ---------------------------------------------------------------
create policy "swap_requests_select_manager_or_party"
  on public.swap_requests for select to authenticated
  using (
    private.is_unit_manager(unit_id, (select auth.uid()))
    or private.is_own_member(requester_member_id, unit_id, (select auth.uid()))
    or private.is_own_member(counterpart_member_id, unit_id, (select auth.uid()))
  );

-- Staff (or a manager acting as staff) create requests only for their own member row.
create policy "swap_requests_insert_own"
  on public.swap_requests for insert to authenticated
  with check (
    status = 'pending_counterpart'
    and private.is_own_member(requester_member_id, unit_id, (select auth.uid()),
                              array['manager', 'staff']::public.member_role[])
  );

create policy "swap_requests_update_requester_cancel"
  on public.swap_requests for update to authenticated
  using (
    status in ('pending_counterpart', 'pending_manager')
    and private.is_own_member(requester_member_id, unit_id, (select auth.uid()))
  )
  with check (
    status = 'cancelled'
    and private.is_own_member(requester_member_id, unit_id, (select auth.uid()))
  );

-- Managers may reject (guard: only from pending_manager) or cancel directly;
-- approval is only through approve_swap(), counterpart response only through respond_swap().
create policy "swap_requests_update_manager_reject"
  on public.swap_requests for update to authenticated
  using (status in ('pending_counterpart', 'pending_manager')
         and private.is_unit_manager(unit_id, (select auth.uid())))
  with check (status in ('rejected', 'cancelled') and private.is_unit_manager(unit_id, (select auth.uid())));

-- No delete policy: requests are cancelled, not deleted (audit trail).

-- audit_log: read-only for unit managers; no insert/update/delete policies.
create policy "audit_log_select_manager"
  on public.audit_log for select to authenticated
  using (unit_id is not null and private.is_unit_manager(unit_id, (select auth.uid())));

-- entitlements: read-only for org managers; writes only via service role (bypasses RLS).
create policy "entitlements_select_org_manager"
  on public.entitlements for select to authenticated
  using (private.is_org_manager(org_id, (select auth.uid())));

-- ============================================================================
-- 13. Table privileges (defense in depth on top of RLS)
-- ============================================================================
-- Nothing is readable by anon directly; public sharing goes through get_shared_schedule().
revoke all on all tables in schema public from anon;

revoke insert, update, delete, truncate on public.audit_log from authenticated;
revoke insert, update, delete, truncate on public.entitlements from authenticated;
revoke truncate on all tables in schema public from authenticated;

-- swap_requests: clients may only change status (and not delete).
revoke update, delete on public.swap_requests from authenticated;
grant update (status) on public.swap_requests to authenticated;

-- unit_join_requests: inserts only through the RPC; clients may only change status.
revoke insert, update, delete on public.unit_join_requests from authenticated;
grant update (status) on public.unit_join_requests to authenticated;

-- ============================================================================
-- 14. RPCs
-- ============================================================================

-- Anonymous, read-only view of a published schedule by share token.
-- Returns zero rows for unknown / revoked / expired tokens or unpublished schedules.
-- No internal ids leave the database: members get opaque per-response keys ("0", "1", ...,
-- ordered by display name) and `cells` is re-keyed with them. Settings are not exposed.
create or replace function public.get_shared_schedule(p_token text)
returns table (
  unit_name text,
  year integer,
  month integer,
  version integer,
  published_at timestamptz,
  cells jsonb,
  members jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select u.name as unit_name, s.unit_id, s.year, s.month, s.version, s.published_at, s.cells
    from public.share_links l
    join public.schedules s on s.id = l.schedule_id and s.unit_id = l.unit_id
    join public.units u on u.id = s.unit_id
    where p_token is not null
      and length(p_token) between 32 and 128
      and l.token = p_token
      and l.revoked_at is null
      and (l.expires_at is null or l.expires_at > now())
      and s.status = 'published'
  ),
  keyed as (
    select (row_number() over (order by um.display_name, um.id) - 1)::text as k,
           um.display_name, um.short_code, t.cells -> um.id::text as row_cells
    from target t
    join public.unit_members um
      on um.unit_id = t.unit_id
     and um.id::text in (select jsonb_object_keys(t.cells))
  )
  select
    t.unit_name, t.year, t.month, t.version, t.published_at,
    coalesce((select jsonb_object_agg(k.k, k.row_cells) from keyed k), '{}'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object(
                       'key', k.k, 'display_name', k.display_name, 'short_code', k.short_code)
                     order by k.k::int)
              from keyed k), '[]'::jsonb)
  from target t;
$$;

-- Manager approves a pending swap: exchanges the two members' cells atomically,
-- bumps the schedule version (via trigger), marks the request approved and audits.
create or replace function public.approve_swap(p_swap_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_swap public.swap_requests%rowtype;
  v_sched public.schedules%rowtype;
  v_cells jsonb;
  v_a text;
  v_b text;
  v_day text;
  v_days text[];
  v_ca jsonb;
  v_cb jsonb;
  v_version integer;
  v_snapshot jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_swap from public.swap_requests where id = p_swap_id for update;
  if not found or not private.is_unit_manager(v_swap.unit_id, v_uid) then
    raise exception 'Swap request not found or not permitted' using errcode = '42501';
  end if;
  if v_swap.status <> 'pending_manager' then
    raise exception 'Swap request is not awaiting manager approval' using errcode = '22023';
  end if;

  select * into v_sched
  from public.schedules
  where id = v_swap.schedule_id and unit_id = v_swap.unit_id
  for update;
  if not found then
    raise exception 'Schedule not found' using errcode = '22023';
  end if;
  if v_sched.status <> 'published' then
    raise exception 'Schedule is not published' using errcode = '22023';
  end if;

  v_snapshot := private.swap_cells_snapshot(
    v_sched.cells, v_swap.requester_member_id, v_swap.counterpart_member_id,
    v_swap.requester_date, v_swap.counterpart_date);
  if private.swap_snapshot_has_lock(v_snapshot) then
    raise exception 'A cell involved in the swap is locked' using errcode = '22023';
  end if;
  if v_snapshot is distinct from v_swap.expected_cells then
    raise exception 'Schedule changed since the swap was requested' using errcode = '40001';
  end if;

  if not exists (select 1 from public.unit_members
                 where id = v_swap.requester_member_id and unit_id = v_swap.unit_id and active)
     or not exists (select 1 from public.unit_members
                    where id = v_swap.counterpart_member_id and unit_id = v_swap.unit_id and active) then
    raise exception 'Swap members are not active in this unit' using errcode = '22023';
  end if;

  v_a := v_swap.requester_member_id::text;
  v_b := v_swap.counterpart_member_id::text;
  v_days := array[extract(day from v_swap.requester_date)::int::text];
  if v_swap.counterpart_date is not null and v_swap.counterpart_date <> v_swap.requester_date then
    v_days := v_days || extract(day from v_swap.counterpart_date)::int::text;
  end if;

  v_cells := v_sched.cells;
  if jsonb_typeof(v_cells -> v_a) is distinct from 'object' then
    v_cells := jsonb_set(v_cells, array[v_a], '{}'::jsonb, true);
  end if;
  if jsonb_typeof(v_cells -> v_b) is distinct from 'object' then
    v_cells := jsonb_set(v_cells, array[v_b], '{}'::jsonb, true);
  end if;

  foreach v_day in array v_days loop
    v_ca := coalesce(v_cells -> v_a -> v_day, '{"t":"BOS"}'::jsonb);
    v_cb := coalesce(v_cells -> v_b -> v_day, '{"t":"BOS"}'::jsonb);
    v_cells := jsonb_set(v_cells, array[v_a, v_day], v_cb, true);
    v_cells := jsonb_set(v_cells, array[v_b, v_day], v_ca, true);
  end loop;

  update public.schedules
  set cells = v_cells
  where id = v_sched.id
  returning version into v_version;

  perform set_config('vardiyapro.swap_op', 'approve:' || p_swap_id::text, true);
  update public.swap_requests set status = 'approved' where id = p_swap_id;
  perform set_config('vardiyapro.swap_op', '', true);

  -- Other open requests on the same schedule touching any of the swapped cells
  -- (a shared member on a shared day) are now stale: cancel them.
  update public.swap_requests o
  set status = 'cancelled'
  where o.schedule_id = v_sched.id
    and o.id <> p_swap_id
    and o.status in ('pending_counterpart', 'pending_manager')
    and (o.requester_member_id in (v_swap.requester_member_id, v_swap.counterpart_member_id)
         or o.counterpart_member_id in (v_swap.requester_member_id, v_swap.counterpart_member_id))
    and (extract(day from o.requester_date)::int::text = any (v_days)
         or (o.counterpart_date is not null
             and extract(day from o.counterpart_date)::int::text = any (v_days)));

  insert into public.audit_log (unit_id, actor, action, entity, entity_id, diff)
  values (
    v_swap.unit_id, v_uid, 'swap_approved', 'schedules', v_sched.id,
    jsonb_build_object(
      'swap_id', p_swap_id,
      'members', jsonb_build_array(v_a, v_b),
      'days', to_jsonb(v_days),
      'version', jsonb_build_array(v_sched.version, v_version))
  );

  return v_version;
end;
$$;

-- Counterpart accepts or declines a swap addressed to them. Only the account linked to
-- counterpart_member_id (active staff/manager row) may respond, only while pending_counterpart.
create or replace function public.respond_swap(p_swap_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_swap public.swap_requests%rowtype;
  v_new text := case when p_accept then 'pending_manager' else 'declined' end;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_accept is null then
    raise exception 'accept must be true or false' using errcode = '22023';
  end if;

  select * into v_swap from public.swap_requests where id = p_swap_id for update;
  if not found or not private.is_own_member(v_swap.counterpart_member_id, v_swap.unit_id, v_uid,
                                            array['manager', 'staff']::public.member_role[]) then
    raise exception 'Swap request not found or not permitted' using errcode = '42501';
  end if;
  if v_swap.status <> 'pending_counterpart' then
    raise exception 'Swap request is not awaiting counterpart response' using errcode = '22023';
  end if;

  perform set_config('vardiyapro.swap_op', 'respond:' || p_swap_id::text, true);
  update public.swap_requests set status = v_new where id = p_swap_id;
  perform set_config('vardiyapro.swap_op', '', true);
  return v_new;
end;
$$;

-- Invite-code join: creates (or refreshes) a PENDING join request. It never grants
-- access or links a member row by itself; a manager approves via approve_join_request().
-- p_member_id may name an unclaimed, active, non-manager row of that unit.
drop function if exists public.join_unit_by_invite_code(text, uuid);
create or replace function public.join_unit_by_invite_code(
  p_invite_code text,
  p_member_id uuid default null,
  p_display_name text default ''
)
returns table (
  request_id uuid,
  unit_name text,
  status text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_unit_id uuid;
  v_unit_name text;
  v_req_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select i.unit_id, u.name into v_unit_id, v_unit_name
  from public.unit_invites i
  join public.units u on u.id = i.unit_id
  where upper(i.code) = upper(trim(p_invite_code));
  if not found then
    raise exception 'Invalid invite code' using errcode = '22023';
  end if;

  if exists (select 1 from public.unit_members um
             where um.unit_id = v_unit_id and um.user_id = v_uid) then
    return query select null::uuid, v_unit_name, 'already_member'::text;
    return;
  end if;

  if p_member_id is not null and not exists (
    select 1 from public.unit_members um
    where um.id = p_member_id
      and um.unit_id = v_unit_id
      and um.active
      and um.role <> 'manager'
      and um.user_id is null
  ) then
    raise exception 'Member row not claimable' using errcode = '22023';
  end if;

  insert into public.unit_join_requests (unit_id, user_id, member_id, display_name)
  values (v_unit_id, v_uid, p_member_id, left(coalesce(trim(p_display_name), ''), 120))
  on conflict (unit_id, user_id) where status = 'pending'
  do update set member_id = excluded.member_id, display_name = excluded.display_name
  returning id into v_req_id;

  return query select v_req_id, v_unit_name, 'pending'::text;
end;
$$;

-- Manager approves a join request: links the requested name-only row if it is still
-- unclaimed, otherwise (no row requested) creates a new staff row. Returns the member id.
create or replace function public.approve_join_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.unit_join_requests%rowtype;
  v_member_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_req from public.unit_join_requests where id = p_request_id for update;
  if not found or not private.is_unit_manager(v_req.unit_id, v_uid) then
    raise exception 'Join request not found or not permitted' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Join request is not pending' using errcode = '22023';
  end if;

  select id into v_member_id from public.unit_members
  where unit_id = v_req.unit_id and user_id = v_req.user_id;

  if v_member_id is null and v_req.member_id is not null then
    update public.unit_members
    set user_id = v_req.user_id
    where id = v_req.member_id
      and unit_id = v_req.unit_id
      and user_id is null
      and role <> 'manager'
    returning id into v_member_id;
    if v_member_id is null then
      raise exception 'Requested member row is no longer claimable' using errcode = '22023';
    end if;
  elsif v_member_id is null then
    insert into public.unit_members (unit_id, user_id, display_name, role)
    values (v_req.unit_id, v_req.user_id,
            coalesce(nullif(trim(v_req.display_name), ''), 'Personel'), 'staff')
    returning id into v_member_id;
  end if;

  update public.unit_join_requests
  set status = 'approved', decided_by = v_uid, decided_at = now()
  where id = p_request_id;

  return v_member_id;
end;
$$;

-- Functions are executable by PUBLIC by default, and Supabase additionally grants
-- EXECUTE to anon/authenticated via default privileges: lock down, then grant explicitly.
revoke all on function public.get_shared_schedule(text) from public, anon, authenticated;
revoke all on function public.approve_swap(uuid) from public, anon, authenticated;
revoke all on function public.respond_swap(uuid, boolean) from public, anon, authenticated;
revoke all on function public.join_unit_by_invite_code(text, uuid, text) from public, anon, authenticated;
revoke all on function public.approve_join_request(uuid) from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
grant execute on function public.get_shared_schedule(text) to anon, authenticated;
grant execute on function public.approve_swap(uuid) to authenticated;
grant execute on function public.respond_swap(uuid, boolean) to authenticated;
grant execute on function public.join_unit_by_invite_code(text, uuid, text) to authenticated;
grant execute on function public.approve_join_request(uuid) to authenticated;

-- ============================================================================
-- 15. private schema: nothing executable by clients except the RLS policy predicates
-- ============================================================================
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_org_owner(uuid, uuid) to authenticated;
grant execute on function private.is_org_manager(uuid, uuid) to authenticated;
grant execute on function private.is_org_member(uuid, uuid) to authenticated;
grant execute on function private.is_unit_manager(uuid, uuid) to authenticated;
grant execute on function private.is_unit_member(uuid, uuid) to authenticated;
grant execute on function private.is_own_member(uuid, uuid, uuid, public.member_role[]) to authenticated;
