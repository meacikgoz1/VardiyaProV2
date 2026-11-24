/**
 * `remote.ts` çağrılarının SQL karşılıkları, PGlite üzerinde RLS açıkken, istemcinin
 * kullanacağı sırayla: yeni yönetici birimi kurar, personel/izin/çizelge yazar, yayınlar,
 * personel yalnızca yayınlananı okur, sürüm çakışması 0 satır döndürür.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, user, type Harness } from '../db/pgliteHarness';

const MGR = '00000000-0000-4000-8000-0000000000c1';
const STAFF = '00000000-0000-4000-8000-0000000000c2';
const OTHER = '00000000-0000-4000-8000-0000000000c3';
const M1 = '00000000-0000-4000-8000-0000000001a1';
const M2 = '00000000-0000-4000-8000-0000000001a2';

let h: Harness;
const ids: Record<string, string> = {};

beforeAll(async () => {
  h = await createHarness([MGR, STAFF, OTHER]);
}, 60_000);

describe('client flow on RLS', () => {
  it('a new account creates org, unit and invite (createUnit)', async () => {
    const org = { id: '00000000-0000-4000-8000-00000000a001' };
    const unit = { id: '00000000-0000-4000-8000-00000000a002' };
    // `returning` olmadan: okuma politikası aynı komutta eklenen satırı göremez
    await expect(
      h.rows(user(MGR), `insert into public.orgs (name, owner_id) values ('Y', $1) returning id`, [MGR]),
    ).rejects.toThrow(/row-level security/);
    await h.rows(user(MGR), `insert into public.orgs (id, name, owner_id) values ($1, 'Acil', $2)`, [org.id, MGR]);
    await h.rows(user(MGR), `insert into public.units (id, org_id, name) values ($1, $2, 'Acil')`, [unit.id, org.id]);
    await h.rows(user(MGR), `insert into public.unit_invites (unit_id) values ($1)`, [unit.id]);
    ids.org = org.id;
    ids.unit = unit.id;
    // findMembership (sahip yolu)
    const found = await h.rows(user(MGR), `select id, name from public.units where org_id = $1`, [org.id]);
    expect(found).toHaveLength(1);
  });

  it('upserts members with client-chosen ids, without role or account link (upsertMembers)', async () => {
    const up = `insert into public.unit_members (id, unit_id, display_name, active, can_nobet) values ($1, $2, $3, true, $4)
                on conflict (id) do update set display_name = excluded.display_name, active = excluded.active, can_nobet = excluded.can_nobet`;
    await h.rows(user(MGR), up, [M1, ids.unit, 'Ayşe', true]);
    await h.rows(user(MGR), up, [M2, ids.unit, 'Can', false]);
    await h.rows(user(MGR), up, [M1, ids.unit, 'Ayşe K', true]);
    const rows = await h.rows<{ display_name: string; role: string }>(user(MGR), `select display_name, role from public.unit_members where unit_id = $1 order by display_name`, [ids.unit]);
    expect(rows).toEqual([
      { display_name: 'Ayşe K', role: 'staff' },
      { display_name: 'Can', role: 'staff' },
    ]);
  });

  it('a stranger cannot hijack a member id of another unit through upsert', async () => {
    const org = { id: '00000000-0000-4000-8000-00000000b001' };
    const unit = { id: '00000000-0000-4000-8000-00000000b002' };
    await h.rows(user(OTHER), `insert into public.orgs (id, name, owner_id) values ($1, 'X', $2)`, [org.id, OTHER]);
    await h.rows(user(OTHER), `insert into public.units (id, org_id, name) values ($1, $2, 'X')`, [unit.id, org.id]);
    await expect(
      h.rows(
        user(OTHER),
        `insert into public.unit_members (id, unit_id, display_name) values ($1, $2, 'x')
         on conflict (id) do update set display_name = excluded.display_name`,
        [M1, unit.id],
      ),
    ).rejects.toThrow();
  });

  it('writes approved leave days and settings (insertLeaves, updateUnit)', async () => {
    await h.rows(
      user(MGR),
      `insert into public.leave_requests (unit_id, member_id, request_date, request_type, status) values ($1, $2, '2026-12-01', 'annual_leave', 'approved')`,
      [ids.unit, M1],
    );
    await h.rows(user(MGR), `update public.units set name = 'Acil Servis', rules_json = $2 where id = $1`, [ids.unit, JSON.stringify({ v: 3, settings: {} })]);
    const [u] = await h.rows<{ name: string }>(user(MGR), `select name from public.units where id = $1`, [ids.unit]);
    expect(u.name).toBe('Acil Servis');
  });

  it('inserts a draft month, then updates only with the matching version (insert/updateSchedule)', async () => {
    const [s] = await h.rows<{ id: string; version: number }>(
      user(MGR),
      `insert into public.schedules (unit_id, year, month, status, settings, cells) values ($1, 2026, 12, 'draft', '{}', $2) returning id, version`,
      [ids.unit, JSON.stringify({ [M1]: { 3: { t: 'NOBET' } } })],
    );
    ids.schedule = s.id;
    expect(s.version).toBe(1);
    await expect(
      h.rows(user(MGR), `insert into public.schedules (unit_id, year, month) values ($1, 2026, 12)`, [ids.unit]),
    ).rejects.toThrow(/duplicate key|unique/);
    const ok = await h.rows<{ version: number }>(user(MGR), `update public.schedules set cells = '{}' where id = $1 and version = 1 returning version`, [s.id]);
    expect(ok[0].version).toBe(2);
    const stale = await h.rows(user(MGR), `update public.schedules set cells = '{}' where id = $1 and version = 1 returning version`, [s.id]);
    expect(stale).toEqual([]);
  });

  it('staff with an approved account see the month only after publishing', async () => {
    await h.su(`update public.unit_members set user_id = $1 where id = $2`, [STAFF, M2]);
    const before = await h.rows(user(STAFF), `select id from public.schedules where unit_id = $1`, [ids.unit]);
    expect(before).toEqual([]);
    const pub = await h.rows<{ status: string; version: number }>(
      user(MGR),
      `update public.schedules set status = 'published' where id = $1 and version = 2 returning status, version`,
      [ids.schedule],
    );
    expect(pub[0]).toEqual({ status: 'published', version: 3 });
    const after = await h.rows(user(STAFF), `select id from public.schedules where unit_id = $1`, [ids.unit]);
    expect(after).toHaveLength(1);
    // Personel yazamaz
    const write = await h.rows(user(STAFF), `update public.schedules set cells = '{}' where id = $1 returning id`, [ids.schedule]);
    expect(write).toEqual([]);
    // findMembership (üye yolu)
    const own = await h.rows<{ role: string }>(user(STAFF), `select role from public.unit_members where user_id = $1 and active`, [STAFF]);
    expect(own).toEqual([{ role: 'staff' }]);
  });

  it('share link: manager creates and revokes, anon reads only while active', async () => {
    await h.rows(user(MGR), `update public.schedules set cells = $2 where id = $1`, [
      ids.schedule,
      JSON.stringify({ [M1]: { 3: { t: 'NOBET' } }, [M2]: { 3: { t: 'MESAI' } } }),
    ]);
    const [l] = await h.rows<{ id: string; token: string }>(
      user(MGR),
      `insert into public.share_links (unit_id, schedule_id) values ($1, $2) returning id, token`,
      [ids.unit, ids.schedule],
    );
    expect(l.token.length).toBeGreaterThanOrEqual(32);
    const read = await h.rows<{ members: { display_name: string }[] }>({ role: 'anon' }, `select * from public.get_shared_schedule($1)`, [l.token]);
    expect(read[0].members.map((m) => m.display_name)).toEqual(['Ayşe K', 'Can']);
    await h.rows(user(MGR), `update public.share_links set revoked_at = now() where id = $1`, [l.id]);
    expect(await h.rows({ role: 'anon' }, `select * from public.get_shared_schedule($1)`, [l.token])).toEqual([]);
  });
});
