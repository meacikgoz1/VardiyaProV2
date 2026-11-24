-- ============================================================================
-- VardiyaPro v3 — 004: veri bütünlüğü (Faz 4)
--
-- 1) leave_requests: üye satırı, talebin birimiyle aynı birimde olmalı. Önceden yalnızca
--    member_id -> unit_members(id) vardı; bir birimin yöneticisi başka birimin üye kimliğiyle
--    satır yazabiliyordu (kendi biriminde görünür, karşı birimde görünmez ama bütünlük bozuk).
-- 2) swap_requests: karşı tarafın hesabı bağlı ve aktif olmalı; hesapsız kişiye açılan talep
--    hiçbir zaman yanıtlanamaz (respond_swap yalnızca hesap sahibine açık) ve askıda kalırdı.
-- ============================================================================

-- 1) Birimler arası izin satırı -------------------------------------------------
-- Var olan tutarsız satırlar (olmamalı) önce temizlenir; aksi hâlde kısıt eklenemez.
delete from public.leave_requests lr
where not exists (
  select 1 from public.unit_members um where um.id = lr.member_id and um.unit_id = lr.unit_id
);

alter table public.leave_requests
  add constraint leave_requests_member_unit_fk foreign key (member_id, unit_id)
  references public.unit_members (id, unit_id) on delete cascade;

create index if not exists idx_leave_requests_member_unit
  on public.leave_requests using btree (member_id, unit_id);

-- 2) Hesapsız karşı tarafa değişim talebi ------------------------------------------
create or replace function private.swap_requests_counterpart_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.unit_members um
    where um.id = new.counterpart_member_id
      and um.unit_id = new.unit_id
      and um.active
      and um.user_id is not null
      and um.role in ('manager', 'staff')
  ) then
    raise exception 'swap_requests: counterpart is not an active member with an account in this unit' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function private.swap_requests_counterpart_guard() from public, anon, authenticated;

create trigger trg_swap_requests_counterpart_guard
  before insert on public.swap_requests
  for each row execute function private.swap_requests_counterpart_guard();

-- 3) Pasifleştirilmiş üyenin yeniden katılması ----------------------------------------
-- 003'te join_unit_by_invite_code pasif satırı da 'already_member' sayıyordu; istemci üyeliği
-- yalnızca aktif satırlarda aradığından kullanıcı hiçbir birime bağlanamıyordu. Onayda pasif
-- satır yeniden etkinleşir (unit_id + user_id başına tek satır kuralı korunur).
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

  -- Pasifleştirilmiş eski üye 'zaten üye' sayılmaz: yeniden katılma isteği açabilir
  if exists (select 1 from public.unit_members um
             where um.unit_id = v_unit_id and um.user_id = v_uid and um.active) then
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
  -- Pasif eski üye satırı varsa (hesap başına tek satır) yeniden etkinleşir
  if v_member_id is not null then
    update public.unit_members set active = true where id = v_member_id;
  end if;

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

revoke all on function public.join_unit_by_invite_code(text, uuid, text) from public, anon, authenticated;
revoke all on function public.approve_join_request(uuid) from public, anon, authenticated;
grant execute on function public.join_unit_by_invite_code(text, uuid, text) to authenticated;
grant execute on function public.approve_join_request(uuid) to authenticated;

-- 4) Hesap bağlantısı yalnızca katılma onayıyla ---------------------------------------
-- Yönetici istemciden unit_members.user_id yazarak başka bir hesabı (rızası olmadan) birime
-- bağlayamaz. Bağlantı yalnızca SECURITY DEFINER approve_join_request() içinde kurulur
-- (orada current_user tablo sahibidir). Hesap silinince ON DELETE SET NULL serbesttir.
create or replace function private.unit_members_link_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- security invoker: current_user çağıranın rolüdür (PostgREST -> authenticated). SECURITY DEFINER
  -- fonksiyonların (approve_join_request) içinden gelen yazımda tablo sahibidir ve serbesttir.
  if current_user in ('authenticated', 'anon')
     and new.user_id is not null
     and (tg_op = 'INSERT' or new.user_id is distinct from old.user_id) then
    raise exception 'unit_members: accounts are linked only by approving a join request' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.unit_members_link_guard() from public, anon;
grant execute on function private.unit_members_link_guard() to authenticated;

create trigger trg_unit_members_link_guard
  before insert or update on public.unit_members
  for each row execute function private.unit_members_link_guard();
