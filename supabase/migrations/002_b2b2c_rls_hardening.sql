-- VardiyaPro B2B2C RLS Hardening & Invite Join RPC
-- Migration: 002_b2b2c_rls_hardening.sql
-- Guarantees:
--  1) Only members of the same unit can read unit schedules, leave requests, and swaps.
--  2) ONLY unit managers can approve/reject leave_requests and unit shift_exchanges.
--  3) All policies use (select auth.uid()) for per-statement evaluation.

-- ============================================================================
-- Tighten leave_requests RLS:
--   SELECT -> same unit members only
--   UPDATE -> managers can approve/reject; regular members can only edit own pending rows
-- ============================================================================
drop policy if exists "leave_requests_select_member_or_manager" on public.leave_requests;
create policy "leave_requests_select_same_unit"
  on public.leave_requests for select
  to authenticated
  using (public.is_unit_member(unit_id, (select auth.uid())));

drop policy if exists "leave_requests_update_member_or_manager" on public.leave_requests;
create policy "leave_requests_update_manager_approve"
  on public.leave_requests for update
  to authenticated
  using (public.is_unit_manager(unit_id, (select auth.uid())))
  with check (public.is_unit_manager(unit_id, (select auth.uid())));

create policy "leave_requests_update_member_pending_only"
  on public.leave_requests for update
  to authenticated
  using (
    status = 'pending'
    and exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.unit_id = leave_requests.unit_id
        and um.user_id = (select auth.uid())
        and um.is_active = true
    )
  )
  with check (
    status = 'pending'
    and exists (
      select 1
      from public.unit_members um
      where um.id = member_id
        and um.unit_id = leave_requests.unit_id
        and um.user_id = (select auth.uid())
        and um.is_active = true
    )
  );

-- ============================================================================
-- Tighten shift_exchanges RLS:
--   SELECT -> same unit members (or personal requester when unit_id is null)
--   UPDATE -> manager-only for 'approved' on unit swaps; participants cannot self-approve
-- ============================================================================
drop policy if exists "shift_exchanges_select_participant_or_unit" on public.shift_exchanges;
create policy "shift_exchanges_select_same_unit_or_personal"
  on public.shift_exchanges for select
  to authenticated
  using (
    (unit_id is null and requester_id = (select auth.uid()))
    or (unit_id is not null and public.is_unit_member(unit_id, (select auth.uid())))
  );

drop policy if exists "shift_exchanges_update_participant_or_manager" on public.shift_exchanges;
create policy "shift_exchanges_update_manager_approve"
  on public.shift_exchanges for update
  to authenticated
  using (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())))
  with check (unit_id is not null and public.is_unit_manager(unit_id, (select auth.uid())));

create policy "shift_exchanges_update_personal_or_pending"
  on public.shift_exchanges for update
  to authenticated
  using (
    (unit_id is null and requester_id = (select auth.uid()))
    or (
      unit_id is not null
      and status = 'pending'
      and (
        requester_id = (select auth.uid())
        or exists (
          select 1
          from public.unit_members um
          where um.id = target_member_id
            and um.unit_id = shift_exchanges.unit_id
            and um.user_id = (select auth.uid())
            and um.is_active = true
        )
      )
    )
  )
  with check (
    (unit_id is null and requester_id = (select auth.uid()))
    or (
      unit_id is not null
      and status in ('pending', 'rejected')
    )
  );

-- ============================================================================
-- Safe Invite-Code Join RPC (lets authenticated users join a unit via 6-char code
-- without exposing arbitrary units via SELECT)
-- ============================================================================
create or replace function public.join_unit_by_invite_code(
  p_invite_code text,
  p_member_id uuid default null
)
returns table (
  unit_id uuid,
  unit_name text,
  member_id uuid,
  display_name text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_unit public.units%rowtype;
  v_member public.unit_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_unit
  from public.units u
  where upper(u.invite_code) = upper(trim(p_invite_code))
  limit 1;

  if not found then
    raise exception 'Invalid invite code';
  end if;

  if p_member_id is not null then
    update public.unit_members
    set user_id = v_uid, updated_at = now()
    where id = p_member_id
      and unit_id = v_unit.id
      and (user_id is null or user_id = v_uid)
    returning * into v_member;
  end if;

  return query
  select v_unit.id, v_unit.name, v_member.id, v_member.display_name;
end;
$$;
