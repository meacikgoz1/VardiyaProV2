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
