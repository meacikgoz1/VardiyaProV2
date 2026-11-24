/**
 * `Remote` arayüzünün Supabase (PostgREST) uygulaması. Yalnızca anon anahtar + kullanıcı oturumu;
 * yetki tamamen RLS ile (003_v3_core.sql). Bu dosyadaki her çağrının SQL karşılığı
 * `src/cloud/flows.test.ts` içinde PGlite üzerinde RLS açıkken test edilir.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Membership, Remote } from './engine';
import type { LeaveRow, MemberRole, MemberRow, ScheduleRow } from './mapping';

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new CloudError(res.error.message, res.error.code);
  return res.data;
}

const MEMBER_COLS = 'id, unit_id, user_id, display_name, role, active, can_nobet, short_code';
const LEAVE_COLS = 'id, unit_id, member_id, request_date, request_type, reason, status';
const SCHEDULE_COLS = 'id, unit_id, year, month, status, settings, cells, version, published_at';
export function newUuid(): string {
  const c = globalThis.crypto;
  if (!c?.randomUUID) throw new CloudError('crypto.randomUUID unavailable', 'no_crypto');
  return c.randomUUID();
}

const ROLE_RANK: Record<MemberRole, number> = { manager: 0, staff: 1, viewer: 2 };

export function supabaseRemote(db: SupabaseClient): Remote {
  /** Kullanıcının sahibi olduğu ilk birim (sahip = örtük yönetici, üye satırı olmayabilir). */
  async function ownedUnit(uid: string): Promise<Membership | null> {
    const orgs = check(await db.from('orgs').select('id').eq('owner_id', uid).order('created_at').limit(1)) as { id: string }[];
    if (!orgs.length) return null;
    const units = check(await db.from('units').select('id, name').eq('org_id', orgs[0].id).order('created_at').limit(1)) as { id: string; name: string }[];
    if (!units.length) return null;
    return { orgId: orgs[0].id, unitId: units[0].id, unitName: units[0].name, role: 'manager', memberId: null };
  }

  return {
    async findMembership(uid) {
      const own = check(
        await db.from('unit_members').select('id, unit_id, role, units(name, org_id)').eq('user_id', uid).eq('active', true),
      ) as unknown as { id: string; unit_id: string; role: MemberRole; units: { name: string; org_id: string } | null }[];
      // Önce yönetici olduğu üyelik; yoksa sahibi olduğu birim; en son personel/izleyici üyeliği
      const best = [...own].sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role])[0];
      const asMembership = (m: (typeof own)[number]): Membership => ({
        orgId: m.units?.org_id ?? null,
        unitId: m.unit_id,
        unitName: m.units?.name ?? '',
        role: m.role,
        memberId: m.id,
      });
      if (best?.role === 'manager') return asMembership(best);
      return (await ownedUnit(uid)) ?? (best ? asMembership(best) : null);
    },

    async createUnit(uid, name) {
      // Kimlikler istemcide üretilir ve satır geri okunmaz: `insert … returning` okuma politikası
      // (is_org_member) aynı komutta eklenen satırı göremez, PostgREST'te 42501 döner.
      const orgId = newUuid();
      const unitId = newUuid();
      check(await db.from('orgs').insert({ id: orgId, name, owner_id: uid }));
      check(await db.from('units').insert({ id: unitId, org_id: orgId, name }));
      // Davet kodu (yalnızca yönetici görür); katılma akışı için
      check(await db.from('unit_invites').insert({ unit_id: unitId }));
      return { orgId, unitId, unitName: name, role: 'manager', memberId: null };
    },

    async getUnit(unitId) {
      return check(await db.from('units').select('name, rules_json').eq('id', unitId).single()) as { name: string; rules_json: unknown };
    },

    async updateUnit(unitId, patch) {
      check(await db.from('units').update(patch).eq('id', unitId));
    },

    async listMembers(unitId) {
      return check(await db.from('unit_members').select(MEMBER_COLS).eq('unit_id', unitId).order('display_name')) as MemberRow[];
    },

    async upsertMembers(rows) {
      if (!rows.length) return;
      // Rol ve hesap bağlantısı istemciden yazılmaz (yalnızca katılma onayı bağlar)
      const body = rows.map(({ id, unit_id, display_name, active, can_nobet }) => ({ id, unit_id, display_name, active, can_nobet }));
      check(await db.from('unit_members').upsert(body, { onConflict: 'id' }));
    },

    async deleteMembers(ids) {
      if (ids.length) check(await db.from('unit_members').delete().in('id', ids));
    },

    async listLeaves(unitId) {
      return check(await db.from('leave_requests').select(LEAVE_COLS).eq('unit_id', unitId)) as LeaveRow[];
    },

    async insertLeaves(rows) {
      for (let i = 0; i < rows.length; i += 500) check(await db.from('leave_requests').insert(rows.slice(i, i + 500)));
    },

    async deleteLeaves(ids) {
      for (let i = 0; i < ids.length; i += 200) check(await db.from('leave_requests').delete().in('id', ids.slice(i, i + 200)));
    },

    async listSchedules(unitId) {
      return check(await db.from('schedules').select(SCHEDULE_COLS).eq('unit_id', unitId)) as ScheduleRow[];
    },

    async getSchedule(unitId, year, month) {
      return check(
        await db.from('schedules').select(SCHEDULE_COLS).eq('unit_id', unitId).eq('year', year).eq('month', month).maybeSingle(),
      ) as ScheduleRow | null;
    },

    async insertSchedule(row) {
      const res = await db.from('schedules').insert({ ...row, status: 'draft' }).select(SCHEDULE_COLS).single();
      if (res.error?.code === '23505') return 'exists';
      return check(res) as ScheduleRow;
    },

    async updateSchedule(id, version, patch) {
      const rows = check(await db.from('schedules').update(patch).eq('id', id).eq('version', version).select(SCHEDULE_COLS)) as ScheduleRow[];
      return rows[0] ?? null;
    },
  };
}
