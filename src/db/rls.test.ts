/**
 * RLS / tenant-isolation tests for supabase/migrations (001 -> 002 -> 003), run on PGlite
 * (Postgres compiled to WASM, in-process; no Docker, no Supabase CLI).
 *
 * What is stubbed (Supabase provides these in production):
 *  - schema `auth` with `auth.users (id, email)` and `auth.uid()` reading
 *    current_setting('request.jwt.claim.sub', true) — same GUC PostgREST sets.
 *  - roles `anon`, `authenticated` (RLS applies) and `service_role` (BYPASSRLS).
 *  - Supabase's default grants: USAGE on schema public and
 *    `alter default privileges ... grant all on tables/functions/sequences` to the three roles,
 *    so negative tests fail because of RLS / explicit revokes, not because of a missing GRANT.
 *
 * Migrations are applied verbatim. `create extension pgcrypto` (001) works because the
 * PGlite pgcrypto contrib extension is loaded; nothing had to be stripped.
 *
 * Caveat: PGlite here is Postgres 19; Supabase runs 15/17. The migrations stick to syntax
 * available since PG15. The migration owner in PGlite is a superuser; on Supabase it is
 * `postgres` (table owner, BYPASSRLS) — SECURITY DEFINER functions behave the same in both.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = ['001_initial_schema.sql', '002_b2b2c_rls_hardening.sql', '003_v3_core.sql', '004_v3_integrity.sql'];

const BOOTSTRAP = `
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

type Actor = { role: 'anon' } | { role: 'service_role' } | { role: 'authenticated'; uid: string };

let db: PGlite;

const U = {
  ownerA: '00000000-0000-4000-8000-00000000000a',
  mgrA: '00000000-0000-4000-8000-0000000000a1',
  staffA: '00000000-0000-4000-8000-0000000000a2',
  staffA2: '00000000-0000-4000-8000-0000000000a3',
  viewerA: '00000000-0000-4000-8000-0000000000a4',
  joiner: '00000000-0000-4000-8000-0000000000a5',
  ownerB: '00000000-0000-4000-8000-00000000000b',
  staffB: '00000000-0000-4000-8000-0000000000b2',
} as const;

const anon: Actor = { role: 'anon' };
const service: Actor = { role: 'service_role' };
const user = (uid: string): Actor => ({ role: 'authenticated', uid });

// Seeded ids (filled in beforeAll).
const ids = {} as Record<string, string>;
const tokens = {} as Record<string, string>;

async function as<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [
      actor.role === 'authenticated' ? actor.uid : '',
    ]);
    await tx.exec(`set local role ${actor.role}`);
    return fn(tx);
  });
}

async function rows<T = Record<string, unknown>>(actor: Actor, sql: string, params: unknown[] = []): Promise<T[]> {
  return as(actor, async (tx) => (await tx.query<T>(sql, params)).rows);
}

async function affected(actor: Actor, sql: string, params: unknown[] = []): Promise<number> {
  return as(actor, async (tx) => (await tx.query(sql, params)).affectedRows ?? 0);
}

async function su<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

async function one(sql: string, params: unknown[] = []): Promise<string> {
  const r = await su<{ id: string }>(sql, params);
  return r[0].id;
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BOOTSTRAP);
  for (const f of MIGRATIONS) {
    const sql = readFileSync(resolve(process.cwd(), 'supabase', 'migrations', f), 'utf8');
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    }
  }

  for (const [k, id] of Object.entries(U)) {
    await su(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@example.test`]);
  }

  // Tenant A: org with two units. Tenant B: separate org.
  ids.orgA = await one(`insert into public.orgs (name, owner_id) values ('Org A', $1) returning id`, [U.ownerA]);
  ids.orgB = await one(`insert into public.orgs (name, owner_id) values ('Org B', $1) returning id`, [U.ownerB]);
  ids.unitA1 = await one(
    `insert into public.units (org_id, name) values ($1, 'Acil A1') returning id`,
    [ids.orgA],
  );
  ids.unitA2 = await one(
    `insert into public.units (org_id, name) values ($1, 'Yogun Bakim A2') returning id`,
    [ids.orgA],
  );
  ids.unitB = await one(
    `insert into public.units (org_id, name) values ($1, 'Acil B') returning id`,
    [ids.orgB],
  );

  await su(`insert into public.unit_invites (unit_id, code) values ($1, 'AAA111'), ($2, 'AAA222'), ($3, 'BBB111')`, [
    ids.unitA1,
    ids.unitA2,
    ids.unitB,
  ]);

  const member = (unit: string, uid: string | null, name: string, role: string, code: string | null = null) =>
    one(
      `insert into public.unit_members (unit_id, user_id, display_name, role, short_code)
       values ($1, $2, $3, $4::public.member_role, $5) returning id`,
      [unit, uid, name, role, code],
    );
  ids.mMgrA = await member(ids.unitA1, U.mgrA, 'Sorumlu A', 'manager');
  ids.mStaffA = await member(ids.unitA1, U.staffA, 'Ayse K.', 'staff', 'AK');
  ids.mStaffA2 = await member(ids.unitA1, U.staffA2, 'Mehmet T.', 'staff', 'MT');
  ids.mViewerA = await member(ids.unitA1, U.viewerA, 'Izleyici', 'viewer');
  ids.mNameOnlyA = await member(ids.unitA1, null, 'P-07', 'staff', 'P07');
  ids.mUnclaimedMgrA = await member(ids.unitA1, null, 'Bos Sorumlu', 'manager');
  ids.mA2 = await member(ids.unitA2, null, 'A2 Personel', 'staff');
  ids.mStaffB = await member(ids.unitB, U.staffB, 'B Personel', 'staff');
  ids.mNameOnlyB = await member(ids.unitB, null, 'B-01', 'staff');

  const cellsA1 = {
    [ids.mStaffA]: { '5': { t: 'NOBET' }, '12': { t: 'BOS' } },
    [ids.mStaffA2]: { '5': { t: 'BOS' }, '12': { t: 'NOBET' } },
    [ids.mNameOnlyA]: { '5': { t: 'MESAI' } },
  };
  const sched = (unit: string, y: number, m: number, status: string, cells: object) =>
    one(
      `insert into public.schedules (unit_id, year, month, status, cells, settings)
       values ($1, $2, $3, $4, $5::jsonb, '{"secret":"settings"}'::jsonb) returning id`,
      [unit, y, m, status, JSON.stringify(cells)],
    );
  ids.sA1 = await sched(ids.unitA1, 2026, 12, 'published', cellsA1);
  ids.sA1Draft = await sched(ids.unitA1, 2027, 1, 'draft', {});
  ids.sA1Feb = await sched(ids.unitA1, 2027, 2, 'published', {
    [ids.mStaffA]: { '3': { t: 'NOBET' }, '4': { t: 'NOBET', locked: true }, '6': { t: 'NOBET' }, '8': { t: 'NOBET' } },
    [ids.mStaffA2]: { '3': { t: 'BOS' }, '4': { t: 'BOS' }, '6': { t: 'BOS' }, '8': { t: 'BOS' } },
  });
  ids.sA2 = await sched(ids.unitA2, 2026, 12, 'published', { [ids.mA2]: { '1': { t: 'MESAI' } } });
  ids.sB = await sched(ids.unitB, 2026, 12, 'published', { [ids.mStaffB]: { '1': { t: 'NOBET' } } });

  const link = async (key: string, unit: string, schedule: string, extra = '') => {
    const r = await su<{ id: string; token: string }>(
      `insert into public.share_links (unit_id, schedule_id, token${extra ? ', expires_at' : ''})
       values ($1, $2, 'client-chosen-token'${extra ? `, ${extra}` : ''}) returning id, token`,
      [unit, schedule],
    );
    ids[key] = r[0].id;
    tokens[key] = r[0].token;
  };
  await link('linkA1', ids.unitA1, ids.sA1);
  await link('linkA1Revoked', ids.unitA1, ids.sA1);
  await su(`update public.share_links set revoked_at = now() where id = $1`, [ids.linkA1Revoked]);
  await link('linkA1Expired', ids.unitA1, ids.sA1, `now() - interval '1 minute'`);
  await link('linkA1Draft', ids.unitA1, ids.sA1Draft);
  await link('linkB', ids.unitB, ids.sB);

  await su(
    `insert into public.leave_requests (unit_id, member_id, request_date, request_type)
     values ($1, $2, '2026-12-20', 'off_request'), ($3, $4, '2026-12-20', 'off_request')`,
    [ids.unitA1, ids.mStaffA, ids.unitB, ids.mStaffB],
  );
  await su(
    `insert into public.shifts (user_id, unit_id, shift_date, shift_type) values
     ($1, $2, '2026-12-01', '24h'), ($3, $4, '2026-12-01', '24h')`,
    [U.staffA, ids.unitA1, U.staffB, ids.unitB],
  );
  await su(
    `insert into public.swap_requests (unit_id, schedule_id, requester_member_id, counterpart_member_id, requester_date)
     values ($1, $2, $3, $4, '2026-12-01')`,
    [ids.unitB, ids.sB, ids.mNameOnlyB, ids.mStaffB],
  );
  await su(
    `insert into public.swap_requests (unit_id, schedule_id, requester_member_id, counterpart_member_id, requester_date)
     values ($1, $2, $3, $4, '2026-12-20')`,
    [ids.unitA1, ids.sA1, ids.mNameOnlyA, ids.mStaffA2],
  );
  await su(
    `insert into public.profiles (id, full_name) values ($1, 'Ayse'), ($2, 'B Personel'), ($3, 'Owner B')`,
    [U.staffA, U.staffB, U.ownerB],
  );
  await su(
    `insert into public.entitlements (org_id, plan, seats, source) values ($1, 'team15', 15, 'revenuecat'),
     ($2, 'unit40', 40, 'revenuecat')`,
    [ids.orgA, ids.orgB],
  );
}, 60_000);

const PUBLIC_TABLES_QUERY = `select tablename, rowsecurity from pg_tables where schemaname = 'public' order by tablename`;

describe('RLS baseline', () => {
  it('every public table has RLS enabled', async () => {
    const t = await su<{ tablename: string; rowsecurity: boolean }>(PUBLIC_TABLES_QUERY);
    expect(t.map((r) => r.tablename)).toEqual(
      expect.arrayContaining(['orgs', 'units', 'unit_members', 'schedules', 'share_links', 'swap_requests', 'audit_log', 'entitlements']),
    );
    expect(t.map((r) => r.tablename)).not.toContain('shift_exchanges');
    for (const r of t) expect({ table: r.tablename, rls: r.rowsecurity }).toEqual({ table: r.tablename, rls: true });
  });

  it('anon cannot select from any public table', async () => {
    const t = await su<{ tablename: string }>(PUBLIC_TABLES_QUERY);
    expect(t.length).toBeGreaterThanOrEqual(10);
    for (const { tablename } of t) {
      await expect(rows(anon, `select * from public.${tablename}`), tablename).rejects.toThrow(/permission denied/);
    }
  });

  it('anon cannot call privileged RPCs or the private helpers', async () => {
    await expect(rows(anon, `select public.approve_swap(gen_random_uuid())`)).rejects.toThrow(/permission denied/);
    await expect(rows(anon, `select * from public.join_unit_by_invite_code('AAA111')`)).rejects.toThrow(/permission denied/);
    await expect(rows(anon, `select public.approve_join_request(gen_random_uuid())`)).rejects.toThrow(/permission denied|does not exist/);
    await expect(rows(anon, `select public.respond_swap(gen_random_uuid(), true)`)).rejects.toThrow(/permission denied/);
    await expect(rows(anon, `select private.is_unit_member($1, $2)`, [ids.unitA1, U.staffA])).rejects.toThrow(/permission denied/);
  });

  it('no RLS policy in public targets anon or PUBLIC (RLS layer denies anon independently of grants)', async () => {
    const p = await su<{ tablename: string; policyname: string; roles: string[] | string }>(
      `select tablename, policyname, roles from pg_policies where schemaname = 'public'`,
    );
    expect(p.length).toBeGreaterThan(20);
    for (const r of p) {
      const roles = Array.isArray(r.roles) ? r.roles : String(r.roles).replace(/[{}]/g, '').split(',');
      expect({ policy: r.policyname, roles }).toEqual({ policy: r.policyname, roles: ['authenticated'] });
    }
  });

  it('old 2-arg public helpers (membership probing via RPC) are gone', async () => {
    const r = await su(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname = 'public' and proname in ('is_unit_manager','is_unit_member')`);
    expect(r).toEqual([]);
  });
});

describe('tenant isolation', () => {
  // table -> SQL returning the tenant key per visible row
  const scoped: Record<string, string> = {
    orgs: `select id as k from public.orgs`,
    units: `select org_id as k from public.units`,
    unit_members: `select unit_id as k from public.unit_members`,
    schedules: `select unit_id as k from public.schedules`,
    share_links: `select unit_id as k from public.share_links`,
    swap_requests: `select unit_id as k from public.swap_requests`,
    audit_log: `select unit_id as k from public.audit_log`,
    entitlements: `select org_id as k from public.entitlements`,
    unit_invites: `select unit_id as k from public.unit_invites`,
    leave_requests: `select unit_id as k from public.leave_requests`,
    shifts: `select unit_id as k from public.shifts`,
  };

  it('owner of org B sees B rows in every table and nothing from org A', async () => {
    const allowed = new Set([ids.orgB, ids.unitB]);
    for (const [table, sql] of Object.entries(scoped)) {
      const r = await rows<{ k: string }>(user(U.ownerB), sql);
      expect(r.length, `${table}: positive control`).toBeGreaterThan(0);
      for (const row of r) expect(allowed.has(row.k), `${table} leaked ${row.k}`).toBe(true);
    }
  });

  it('manager of unit A1 sees A1 rows and nothing from unit B', async () => {
    const forbidden = new Set([ids.orgB, ids.unitB]);
    for (const [table, sql] of Object.entries(scoped)) {
      const r = await rows<{ k: string }>(user(U.mgrA), sql);
      if (table !== 'shifts') expect(r.length, `${table}: positive control`).toBeGreaterThan(0);
      for (const row of r) expect(forbidden.has(row.k), `${table} leaked ${row.k}`).toBe(false);
    }
  });

  it('staff of unit B sees nothing from org A in any table', async () => {
    const forbidden = new Set([ids.orgA, ids.unitA1, ids.unitA2]);
    for (const [table, sql] of Object.entries(scoped)) {
      const r = await rows<{ k: string }>(user(U.staffB), sql);
      for (const row of r) expect(forbidden.has(row.k), `${table} leaked ${row.k}`).toBe(false);
    }
  });

  it('profiles: each user sees only their own row', async () => {
    expect(await rows(user(U.staffA), `select id from public.profiles`)).toEqual([{ id: U.staffA }]);
    expect(await rows(user(U.ownerB), `select id from public.profiles`)).toEqual([{ id: U.ownerB }]);
    expect(await rows(user(U.mgrA), `select id from public.profiles`)).toEqual([]);
    expect(await affected(user(U.staffA), `update public.profiles set full_name = 'x' where id = $1`, [U.staffB])).toBe(0);
  });

  it('profiles: a user cannot raise their own plan (plan_tier removed; entitlements is authoritative)', async () => {
    await expect(
      rows(user(U.staffA), `update public.profiles set plan_tier = 'team' where id = $1`, [U.staffA]),
    ).rejects.toThrow(/plan_tier/);
    expect(await affected(user(U.staffA), `update public.profiles set full_name = 'Ayse K.' where id = $1`, [U.staffA])).toBe(1);
    await expect(
      rows(user(U.ownerA), `insert into public.entitlements (org_id, plan) values ($1, 'enterprise')`, [ids.orgA]),
    ).rejects.toThrow(/permission denied/);
  });

  it('a user with no memberships sees nothing', async () => {
    for (const [table, sql] of Object.entries(scoped)) {
      expect(await rows(user(U.joiner), sql), table).toEqual([]);
    }
  });

  it('staff of unit A1 cannot see sibling unit A2 of the same org', async () => {
    const units = await rows<{ id: string }>(user(U.staffA), `select id from public.units`);
    expect(units.map((u) => u.id)).toEqual([ids.unitA1]);
    expect(await rows(user(U.staffA), `select * from public.schedules where unit_id = $1`, [ids.unitA2])).toEqual([]);
    expect(await rows(user(U.staffA), `select * from public.unit_members where unit_id = $1`, [ids.unitA2])).toEqual([]);
  });

  it('org owner is implicit manager of every unit in the org', async () => {
    const r = await rows<{ unit_id: string }>(user(U.ownerA), `select distinct unit_id from public.schedules`);
    expect(new Set(r.map((x) => x.unit_id))).toEqual(new Set([ids.unitA1, ids.unitA2]));
  });

  it('a unit manager cannot write into another tenant', async () => {
    expect(await affected(user(U.mgrA), `update public.schedules set cells = '{}' where id = $1`, [ids.sB])).toBe(0);
    expect(await affected(user(U.mgrA), `update public.unit_members set display_name = 'x' where unit_id = $1`, [ids.unitB])).toBe(0);
    await expect(
      rows(user(U.mgrA), `insert into public.schedules (unit_id, year, month) values ($1, 2027, 2)`, [ids.unitB]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      rows(user(U.mgrA), `insert into public.unit_members (unit_id, display_name) values ($1, 'spy')`, [ids.unitB]),
    ).rejects.toThrow(/row-level security/);
  });

  it('a unit manager cannot move a unit into another org', async () => {
    await expect(
      rows(user(U.mgrA), `update public.units set org_id = $1 where id = $2`, [ids.orgB, ids.unitA1]),
    ).rejects.toThrow();
  });
});

describe('schedules', () => {
  it('staff/viewers see published schedules of their unit but not drafts; managers see drafts', async () => {
    const published = new Set([ids.sA1, ids.sA1Feb]);
    const staff = await rows<{ id: string }>(user(U.staffA), `select id from public.schedules`);
    expect(new Set(staff.map((r) => r.id))).toEqual(published);
    const viewer = await rows<{ id: string }>(user(U.viewerA), `select id from public.schedules`);
    expect(new Set(viewer.map((r) => r.id))).toEqual(published);
    const mgr = await rows<{ id: string }>(user(U.mgrA), `select id from public.schedules`);
    expect(new Set(mgr.map((r) => r.id))).toEqual(new Set([ids.sA1, ids.sA1Feb, ids.sA1Draft]));
  });

  it('staff cannot insert, update or delete schedules', async () => {
    await expect(
      rows(user(U.staffA), `insert into public.schedules (unit_id, year, month) values ($1, 2027, 3)`, [ids.unitA1]),
    ).rejects.toThrow(/row-level security/);
    expect(await affected(user(U.staffA), `update public.schedules set cells = '{}' where id = $1`, [ids.sA1])).toBe(0);
    expect(await affected(user(U.staffA), `delete from public.schedules where id = $1`, [ids.sA1])).toBe(0);
    expect(await affected(user(U.viewerA), `update public.schedules set status = 'draft' where id = $1`, [ids.sA1])).toBe(0);
    const [s] = await su<{ cells: Record<string, unknown> }>(`select cells from public.schedules where id = $1`, [ids.sA1]);
    expect(Object.keys(s.cells).length).toBe(3);
  });

  it('manager can create, edit and publish; server owns version and published_at', async () => {
    const [created] = await rows<{ id: string; version: number; published_at: string | null }>(
      user(U.mgrA),
      `insert into public.schedules (unit_id, year, month, version) values ($1, 2027, 4, 99) returning id, version, published_at`,
      [ids.unitA1],
    );
    expect(created.version).toBe(1);
    expect(created.published_at).toBeNull();

    const [edited] = await rows<{ version: number }>(
      user(U.mgrA),
      `update public.schedules set cells = '{"x":{"1":{"t":"MESAI"}}}', version = 1 where id = $1 and version = 1 returning version`,
      [created.id],
    );
    expect(edited.version).toBe(2);

    const [pub] = await rows<{ version: number; published_at: string | null; status: string }>(
      user(U.mgrA),
      `update public.schedules set status = 'published' where id = $1 returning version, published_at, status`,
      [created.id],
    );
    expect(pub).toMatchObject({ version: 3, status: 'published' });
    expect(pub.published_at).not.toBeNull();

    // stale optimistic write is a no-op
    expect(
      await affected(user(U.mgrA), `update public.schedules set cells = '{}' where id = $1 and version = 1`, [created.id]),
    ).toBe(0);
  });

  it('one schedule per unit and month', async () => {
    await expect(
      rows(user(U.mgrA), `insert into public.schedules (unit_id, year, month) values ($1, 2026, 12)`, [ids.unitA1]),
    ).rejects.toThrow(/duplicate key|unique/);
  });
});

describe('share links and get_shared_schedule', () => {
  it('token is server-generated, >=128-bit, and ignores client input', () => {
    for (const t of Object.values(tokens)) {
      expect(t).toMatch(/^[0-9a-f]{64}$/);
      expect(t).not.toBe('client-chosen-token');
    }
    expect(new Set(Object.values(tokens)).size).toBe(Object.values(tokens).length);
  });

  it('anon can read a published schedule via a valid token, with names only', async () => {
    const r = await rows<{
      unit_name: string;
      year: number;
      month: number;
      cells: Record<string, Record<string, { t: string }>>;
      members: Array<{ key: string; display_name: string; short_code: string | null }>;
    }>(anon, `select * from public.get_shared_schedule($1)`, [tokens.linkA1]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ unit_name: 'Acil A1', year: 2026, month: 12 });
    const ayse = r[0].members.find((m) => m.display_name === 'Ayse K.')!;
    expect(r[0].cells[ayse.key]['5'].t).toBe('NOBET');
    expect(Object.keys(r[0])).not.toContain('settings');
    // only members present in the cells, and only opaque key/display_name/short_code
    expect(r[0].members.map((m) => m.display_name).sort()).toEqual(['Ayse K.', 'Mehmet T.', 'P-07']);
    for (const m of r[0].members) expect(Object.keys(m).sort()).toEqual(['display_name', 'key', 'short_code']);
    expect(Object.keys(r[0].cells).sort()).toEqual(r[0].members.map((m) => m.key).sort());
    expect(JSON.stringify(r[0])).not.toContain(U.staffA);
    expect(JSON.stringify(r[0])).not.toContain('@example.test');
  });

  it('returns nothing for revoked, expired, draft or unknown tokens', async () => {
    for (const t of [tokens.linkA1Revoked, tokens.linkA1Expired, tokens.linkA1Draft, 'f'.repeat(64), '', 'x']) {
      expect(await rows(anon, `select * from public.get_shared_schedule($1)`, [t]), t).toEqual([]);
    }
    expect(await rows(anon, `select * from public.get_shared_schedule(null)`)).toEqual([]);
  });

  it('staff cannot see share links; manager can revoke, and revocation is permanent', async () => {
    expect(await rows(user(U.staffA), `select * from public.share_links`)).toEqual([]);
    await expect(
      rows(user(U.staffA), `insert into public.share_links (unit_id, schedule_id) values ($1, $2)`, [ids.unitA1, ids.sA1]),
    ).rejects.toThrow(/row-level security/);

    const [l] = await rows<{ id: string; token: string }>(
      user(U.mgrA),
      `insert into public.share_links (unit_id, schedule_id, label) values ($1, $2, 'WhatsApp') returning id, token`,
      [ids.unitA1, ids.sA1],
    );
    expect(await rows(anon, `select year from public.get_shared_schedule($1)`, [l.token])).toHaveLength(1);
    expect(await affected(user(U.mgrA), `update public.share_links set revoked_at = now() where id = $1`, [l.id])).toBe(1);
    expect(await rows(anon, `select year from public.get_shared_schedule($1)`, [l.token])).toEqual([]);
    await rows(user(U.mgrA), `update public.share_links set revoked_at = null, token = 'abc' where id = $1`, [l.id]);
    const [after] = await su<{ revoked_at: string | null; token: string }>(
      `select revoked_at, token from public.share_links where id = $1`,
      [l.id],
    );
    expect(after.revoked_at).not.toBeNull();
    expect(after.token).toBe(l.token);
  });

  it('manager of B cannot create links for A schedules', async () => {
    await expect(
      rows(user(U.ownerB), `insert into public.share_links (unit_id, schedule_id) values ($1, $2)`, [ids.unitA1, ids.sA1]),
    ).rejects.toThrow(/row-level security/);
    // mixing own unit with a foreign schedule is blocked by the composite FK
    await expect(
      rows(user(U.ownerB), `insert into public.share_links (unit_id, schedule_id) values ($1, $2)`, [ids.unitB, ids.sA1]),
    ).rejects.toThrow();
  });
});

describe('swap requests', () => {
  const insertSwap = (actor: Actor, requester: string, counterpart: string, d1: string, d2: string | null, schedule = ids.sA1) =>
    rows<{ id: string; status: string }>(
      actor,
      `insert into public.swap_requests (unit_id, schedule_id, requester_member_id, counterpart_member_id, requester_date, counterpart_date)
       values ($1, $2, $3, $4, $5, $6) returning id, status`,
      [ids.unitA1, schedule, requester, counterpart, d1, d2],
    );

  const status = async (id: string) =>
    (await su<{ status: string }>(`select status from public.swap_requests where id = $1`, [id]))[0].status;
  const respond = (actor: Actor, id: string, accept: boolean) =>
    rows<{ respond_swap: string }>(actor, `select public.respond_swap($1, $2)`, [id, accept]);
  const approve = (actor: Actor, id: string) => rows<{ approve_swap: number }>(actor, `select public.approve_swap($1)`, [id]);
  const setStatus = (actor: Actor, id: string, st: string) =>
    affected(actor, `update public.swap_requests set status = $2 where id = $1`, [id, st]);
  // Blocked = RLS hides the row (0 rows) or the WITH CHECK / guard raises.
  const blocked = (p: Promise<number>) => p.then((n) => n === 0, () => true);

  it('staff can request for themselves only; viewers cannot request', async () => {
    const [own] = await insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2026-12-05', '2026-12-12');
    expect(own.status).toBe('pending_counterpart');
    ids.swap1 = own.id;

    await expect(insertSwap(user(U.staffA), ids.mStaffA2, ids.mStaffA, '2026-12-05', null)).rejects.toThrow(/row-level security/);
    await expect(insertSwap(user(U.viewerA), ids.mViewerA, ids.mStaffA, '2026-12-05', null)).rejects.toThrow(/row-level security/);
    await expect(insertSwap(user(U.staffB), ids.mStaffB, ids.mStaffA, '2026-12-05', null)).rejects.toThrow();
  });

  it('rejects dates outside the month, draft schedules and counterparts from other units', async () => {
    await expect(insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2027-01-05', null)).rejects.toThrow(/schedule month/);
    await expect(insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2027-01-05', null, ids.sA1Draft)).rejects.toThrow(
      /not available/,
    );
    await expect(insertSwap(user(U.staffA), ids.mStaffA, ids.mA2, '2026-12-05', null)).rejects.toThrow(/foreign key|counterpart is not/);
  });

  it('rejects a counterpart without a linked account (004): nobody could ever answer it', async () => {
    await expect(insertSwap(user(U.staffA), ids.mStaffA, ids.mNameOnlyA, '2026-12-05', null)).rejects.toThrow(/counterpart is not/);
    await expect(insertSwap(user(U.staffA), ids.mStaffA, ids.mViewerA, '2026-12-05', null)).rejects.toThrow(/counterpart is not/);
  });

  it('leave rows must name a member of the same unit (004)', async () => {
    await expect(
      rows(
        user(U.mgrA),
        `insert into public.leave_requests (unit_id, member_id, request_date, request_type, status) values ($1, $2, '2026-12-03', 'annual_leave', 'approved')`,
        [ids.unitA1, ids.mStaffB],
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('pending_counterpart: nobody but the counterpart can move it forward', async () => {
    // requester cannot accept on behalf of the counterpart
    await expect(respond(user(U.staffA), ids.swap1, true)).rejects.toThrow(/not permitted/);
    // manager / viewer / other tenant cannot respond either
    await expect(respond(user(U.mgrA), ids.swap1, true)).rejects.toThrow(/not permitted/);
    await expect(respond(user(U.viewerA), ids.swap1, true)).rejects.toThrow(/not permitted/);
    await expect(respond(user(U.staffB), ids.swap1, true)).rejects.toThrow(/not permitted/);
    // direct status writes to pending_manager are blocked for everyone
    for (const a of [user(U.staffA), user(U.staffA2), user(U.mgrA), user(U.viewerA)]) {
      expect(await blocked(setStatus(a, ids.swap1, 'pending_manager'))).toBe(true);
    }
    await expect(setStatus(user(U.staffA), ids.swap1, 'pending_manager')).rejects.toThrow(/row-level security|respond_swap/);
    // manager cannot approve or reject before the counterpart accepted
    await expect(approve(user(U.mgrA), ids.swap1)).rejects.toThrow(/not awaiting manager/);
    await expect(setStatus(user(U.mgrA), ids.swap1, 'rejected')).rejects.toThrow(/invalid status transition/);
    // counterpart cannot approve on behalf of the manager
    await expect(approve(user(U.staffA2), ids.swap1)).rejects.toThrow(/not permitted/);
    expect(await status(ids.swap1)).toBe('pending_counterpart');
  });

  it('counterpart accepts via respond_swap -> pending_manager (only once)', async () => {
    const [r] = await respond(user(U.staffA2), ids.swap1, true);
    expect(r.respond_swap).toBe('pending_manager');
    const [row] = await su<{ status: string; counterpart_responded_at: string | null; decided_by: string | null }>(
      `select status, counterpart_responded_at, decided_by from public.swap_requests where id = $1`,
      [ids.swap1],
    );
    expect(row.status).toBe('pending_manager');
    expect(row.counterpart_responded_at).not.toBeNull();
    expect(row.decided_by).toBeNull();
    await expect(respond(user(U.staffA2), ids.swap1, false)).rejects.toThrow(/not awaiting counterpart/);
  });

  it('pending_manager: neither party can approve; direct approve is blocked even for managers', async () => {
    await expect(approve(user(U.staffA), ids.swap1)).rejects.toThrow(/not permitted/);
    await expect(approve(user(U.staffA2), ids.swap1)).rejects.toThrow(/not permitted/);
    await expect(setStatus(user(U.staffA), ids.swap1, 'approved')).rejects.toThrow(/row-level security|approve_swap/);
    expect(await blocked(setStatus(user(U.staffA2), ids.swap1, 'approved'))).toBe(true);
    await expect(setStatus(user(U.mgrA), ids.swap1, 'approved')).rejects.toThrow(/row-level security|approve_swap/);
    expect(await setStatus(user(U.staffA2), ids.swap1, 'rejected')).toBe(0);
    await expect(approve(user(U.ownerB), ids.swap1)).rejects.toThrow(/not permitted/);
    expect(await status(ids.swap1)).toBe('pending_manager');
  });

  it('clients can only change status; other columns are not updatable', async () => {
    await expect(
      rows(user(U.mgrA), `update public.swap_requests set requester_date = '2026-12-06' where id = $1`, [ids.swap1]),
    ).rejects.toThrow(/permission denied/);
    await expect(rows(user(U.staffA), `delete from public.swap_requests where id = $1`, [ids.swap1])).rejects.toThrow(
      /permission denied/,
    );
  });

  it('approve_swap exchanges the two members cells on both days, bumps version and audits', async () => {
    const [before] = await su<{ version: number }>(`select version from public.schedules where id = $1`, [ids.sA1]);
    const [{ approve_swap: newVersion }] = await approve(user(U.mgrA), ids.swap1);
    expect(newVersion).toBe(before.version + 1);

    const [s] = await su<{ cells: Record<string, Record<string, { t: string; locked?: boolean }>>; version: number }>(
      `select cells, version from public.schedules where id = $1`,
      [ids.sA1],
    );
    expect(s.version).toBe(newVersion);
    expect(s.cells[ids.mStaffA]['5'].t).toBe('BOS');
    expect(s.cells[ids.mStaffA2]['5'].t).toBe('NOBET');
    expect(s.cells[ids.mStaffA]['12']).toEqual({ t: 'NOBET' });
    expect(s.cells[ids.mStaffA2]['12'].t).toBe('BOS');
    expect(s.cells[ids.mNameOnlyA]['5'].t).toBe('MESAI');

    const [sw] = await su<{ status: string; decided_by: string; decided_at: string }>(
      `select status, decided_by, decided_at from public.swap_requests where id = $1`,
      [ids.swap1],
    );
    expect(sw).toMatchObject({ status: 'approved', decided_by: U.mgrA });
    expect(sw.decided_at).not.toBeNull();

    const audit = await rows<{ action: string; entity: string; actor: string }>(
      user(U.mgrA),
      `select action, entity, actor from public.audit_log where actor = $1 and (entity_id = $2 or entity_id = $3)`,
      [U.mgrA, ids.sA1, ids.swap1],
    );
    expect(audit.map((a) => `${a.entity}:${a.action}`)).toEqual(
      expect.arrayContaining(['schedules:update', 'schedules:swap_approved', 'swap_requests:update']),
    );

    await expect(approve(user(U.mgrA), ids.swap1)).rejects.toThrow(/not awaiting manager/);
    await expect(setStatus(user(U.mgrA), ids.swap1, 'cancelled')).resolves.toBe(0);
    expect(await status(ids.swap1)).toBe('approved');
  });

  it('counterpart can decline; declined is terminal', async () => {
    const [d] = await insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2026-12-08', null);
    const [r] = await respond(user(U.staffA2), d.id, false);
    expect(r.respond_swap).toBe('declined');
    await expect(approve(user(U.mgrA), d.id)).rejects.toThrow(/not awaiting manager/);
    expect(await setStatus(user(U.staffA), d.id, 'cancelled')).toBe(0);
    expect(await setStatus(user(U.mgrA), d.id, 'rejected')).toBe(0);
    expect(await status(d.id)).toBe('declined');
  });

  it('requester can cancel while pending_*; cannot re-open; manager rejects only from pending_manager', async () => {
    const [a] = await insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2026-12-05', null);
    expect(await setStatus(user(U.staffA), a.id, 'cancelled')).toBe(1);
    expect(await setStatus(user(U.staffA), a.id, 'pending_counterpart')).toBe(0);
    expect(await status(a.id)).toBe('cancelled');

    const [c] = await insertSwap(user(U.staffA), ids.mStaffA, ids.mStaffA2, '2026-12-09', null);
    await respond(user(U.staffA2), c.id, true);
    // counterpart cannot cancel on the requester's behalf
    expect(await setStatus(user(U.staffA2), c.id, 'cancelled')).toBe(0);
    expect(await setStatus(user(U.staffA), c.id, 'cancelled')).toBe(1);
    expect(await status(c.id)).toBe('cancelled');

    const [b] = await insertSwap(user(U.staffA2), ids.mStaffA2, ids.mStaffA, '2026-12-07', null);
    await respond(user(U.staffA), b.id, true);
    expect(await setStatus(user(U.mgrA), b.id, 'rejected')).toBe(1);
    const [r] = await su<{ status: string; decided_by: string }>(`select status, decided_by from public.swap_requests where id = $1`, [b.id]);
    expect(r).toMatchObject({ status: 'rejected', decided_by: U.mgrA });
  });

  it('staff only see swap requests they are party to', async () => {
    const mine = await rows<{ requester_member_id: string; counterpart_member_id: string }>(
      user(U.staffA2),
      `select requester_member_id, counterpart_member_id from public.swap_requests`,
    );
    expect(mine.length).toBeGreaterThan(0);
    for (const s of mine) expect([s.requester_member_id, s.counterpart_member_id]).toContain(ids.mStaffA2);
    expect(await rows(user(U.viewerA), `select * from public.swap_requests`)).toEqual([]);
  });
});

describe('audit_log', () => {
  it('is written by triggers and readable only by managers of the unit', async () => {
    const mgr = await rows<{ unit_id: string }>(user(U.mgrA), `select unit_id from public.audit_log`);
    expect(mgr.length).toBeGreaterThan(0);
    for (const r of mgr) expect([ids.unitA1]).toContain(r.unit_id);
    expect(await rows(user(U.staffA), `select * from public.audit_log`)).toEqual([]);
  });

  it('does not store share tokens or full cells', async () => {
    const r = await su<{ diff: unknown }>(`select diff from public.audit_log where entity in ('share_links', 'schedules')`);
    const dump = JSON.stringify(r);
    for (const t of Object.values(tokens)) expect(dump).not.toContain(t);
    expect(dump).not.toContain('NOBET');
  });

  it('cannot be inserted, updated, deleted or truncated by clients', async () => {
    for (const actor of [user(U.mgrA), user(U.ownerA), anon]) {
      await expect(
        rows(actor, `insert into public.audit_log (action, entity, unit_id) values ('forged', 'x', $1)`, [ids.unitA1]),
      ).rejects.toThrow(/permission denied/);
      await expect(rows(actor, `update public.audit_log set action = 'x'`)).rejects.toThrow(/permission denied/);
      await expect(rows(actor, `delete from public.audit_log`)).rejects.toThrow(/permission denied/);
      await expect(rows(actor, `truncate public.audit_log`)).rejects.toThrow(/permission denied/);
    }
  });
});

describe('entitlements', () => {
  it('readable by org managers only', async () => {
    expect(await rows(user(U.ownerA), `select plan from public.entitlements`)).toEqual([{ plan: 'team15' }]);
    expect(await rows(user(U.mgrA), `select plan from public.entitlements`)).toEqual([{ plan: 'team15' }]);
    expect(await rows(user(U.staffA), `select plan from public.entitlements`)).toEqual([]);
  });

  it('not writable by authenticated users, even the org owner', async () => {
    await expect(rows(user(U.ownerA), `update public.entitlements set plan = 'enterprise'`)).rejects.toThrow(/permission denied/);
    await expect(rows(user(U.ownerA), `delete from public.entitlements`)).rejects.toThrow(/permission denied/);
    await expect(
      rows(user(U.ownerA), `insert into public.entitlements (org_id, plan) values ($1, 'enterprise')`, [ids.orgB]),
    ).rejects.toThrow(/permission denied/);
  });

  it('writable by the service role (RevenueCat webhook)', async () => {
    expect(
      await affected(service, `update public.entitlements set plan = 'unit40', seats = 40 where org_id = $1`, [ids.orgA]),
    ).toBe(1);
    expect(await rows(user(U.ownerA), `select plan from public.entitlements`)).toEqual([{ plan: 'unit40' }]);
  });
});

describe('join_unit_by_invite_code (pending claim, manager approval)', () => {
  const join = (uid: string, code: string, member: string | null) =>
    rows<{ request_id: string | null; unit_name: string | null; status: string | null }>(
      user(uid),
      `select * from public.join_unit_by_invite_code($1, $2)`,
      [code, member],
    );

  it('joining never grants access or claims a row by itself', async () => {
    const [r] = await join(U.joiner, 'aaa111', ids.mNameOnlyA);
    expect(r.status).toBe('pending');
    ids.joinReq = r.request_id!;
    const [m] = await su<{ user_id: string | null }>(`select user_id from public.unit_members where id = $1`, [ids.mNameOnlyA]);
    expect(m.user_id).toBeNull();
    expect(await rows(user(U.joiner), `select id from public.schedules`)).toEqual([]);
    expect(await rows(user(U.joiner), `select id from public.unit_members`)).toEqual([]);
    // the joiner sees only their own request; staff do not see it; a foreign manager does not see it
    expect(await rows(user(U.joiner), `select id from public.unit_join_requests`)).toEqual([{ id: ids.joinReq }]);
    expect(await rows(user(U.staffA), `select id from public.unit_join_requests`)).toEqual([]);
    expect(await rows(user(U.ownerB), `select id from public.unit_join_requests`)).toEqual([]);
  });

  it('requests for manager rows or rows of other units are refused', async () => {
    await expect(join(U.staffB, 'AAA111', ids.mUnclaimedMgrA)).rejects.toThrow(/not claimable/);
    await expect(join(U.staffB, 'AAA111', ids.mNameOnlyB)).rejects.toThrow(/not claimable/);
    await expect(join(U.staffB, 'NOPE00', null)).rejects.toThrow(/Invalid invite code/);
  });

  it('joiner cannot approve their own request; only a manager of that unit can', async () => {
    await expect(rows(user(U.joiner), `select public.approve_join_request($1)`, [ids.joinReq])).rejects.toThrow(/not permitted/);
    await expect(rows(user(U.staffA), `select public.approve_join_request($1)`, [ids.joinReq])).rejects.toThrow(/not permitted/);
    await expect(rows(user(U.ownerB), `select public.approve_join_request($1)`, [ids.joinReq])).rejects.toThrow(/not permitted/);
    await expect(
      rows(user(U.joiner), `update public.unit_join_requests set status = 'approved' where id = $1`, [ids.joinReq]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      rows(user(U.joiner), `update public.unit_join_requests set member_id = null where id = $1`, [ids.joinReq]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      rows(user(U.joiner), `insert into public.unit_join_requests (unit_id, user_id) values ($1, $2)`, [ids.unitB, U.joiner]),
    ).rejects.toThrow(/permission denied/);

    const [{ approve_join_request: memberId }] = await rows<{ approve_join_request: string }>(
      user(U.mgrA),
      `select public.approve_join_request($1)`,
      [ids.joinReq],
    );
    expect(memberId).toBe(ids.mNameOnlyA);
    const sched = await rows<{ id: string; unit_id: string; status: string }>(user(U.joiner), `select id, unit_id, status from public.schedules`);
    expect(sched.map((x) => x.id)).toContain(ids.sA1);
    for (const x of sched) expect(x).toMatchObject({ unit_id: ids.unitA1, status: 'published' });
  });

  it('a request without a member row creates a new staff row on approval', async () => {
    const [r] = await join(U.staffB, 'AAA111', null);
    const [{ approve_join_request: memberId }] = await rows<{ approve_join_request: string }>(
      user(U.mgrA),
      `select public.approve_join_request($1)`,
      [r.request_id],
    );
    const [m] = await su<{ unit_id: string; user_id: string; role: string }>(
      `select unit_id, user_id, role from public.unit_members where id = $1`,
      [memberId],
    );
    expect(m).toEqual({ unit_id: ids.unitA1, user_id: U.staffB, role: 'staff' });
    await su(`delete from public.unit_members where id = $1`, [memberId]); // restore isolation fixtures
  });
});

describe('security review fixes', () => {
  it('[1] shifts: cannot inject into a foreign unit or a foreign user calendar', async () => {
    await expect(
      rows(user(U.staffB), `insert into public.shifts (user_id, unit_id, shift_date, shift_type) values ($1, $2, '2026-12-02', '24h')`, [
        U.staffB,
        ids.unitA1,
      ]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      rows(user(U.ownerA), `insert into public.shifts (user_id, unit_id, shift_date, shift_type) values ($1, $2, '2026-12-02', '24h')`, [
        U.staffB,
        ids.unitA1,
      ]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      rows(user(U.staffB), `update public.shifts set unit_id = $1 where user_id = $2`, [ids.unitA1, U.staffB]),
    ).rejects.toThrow(/row-level security/);
    // positive controls
    expect(
      await affected(user(U.staffB), `insert into public.shifts (user_id, unit_id, shift_date, shift_type) values ($1, null, '2026-12-03', 'day')`, [
        U.staffB,
      ]),
    ).toBe(1);
    expect(
      await affected(user(U.ownerA), `insert into public.shifts (user_id, unit_id, shift_date, shift_type) values ($1, $2, '2026-12-03', 'day')`, [
        U.staffA,
        ids.unitA1,
      ]),
    ).toBe(1);
  });

  it('[2] invite codes are readable only by managers', async () => {
    const cols = await su<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'units'`,
    );
    expect(cols.map((c) => c.column_name)).not.toContain('invite_code');
    expect(await rows(user(U.staffA), `select code from public.unit_invites`)).toEqual([]);
    expect(await rows(user(U.viewerA), `select code from public.unit_invites`)).toEqual([]);
    expect(await rows(user(U.mgrA), `select code from public.unit_invites`)).toEqual([{ code: 'AAA111' }]);
  });

  it('[2] get_shared_schedule exposes no member ids', async () => {
    const [r] = await rows(anon, `select * from public.get_shared_schedule($1)`, [tokens.linkA1]);
    const dump = JSON.stringify(r);
    for (const id of [ids.mStaffA, ids.mStaffA2, ids.mNameOnlyA, ids.unitA1, ids.sA1]) expect(dump).not.toContain(id);
  });

  const febSwap = async (d1: string, d2: string | null, accept = true) => {
    const [r] = await rows<{ id: string }>(
      user(U.staffA),
      `insert into public.swap_requests (unit_id, schedule_id, requester_member_id, counterpart_member_id, requester_date, counterpart_date)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [ids.unitA1, ids.sA1Feb, ids.mStaffA, ids.mStaffA2, d1, d2],
    );
    if (accept) await rows(user(U.staffA2), `select public.respond_swap($1, true)`, [r.id]);
    return r.id;
  };
  const swapStatus = async (id: string) =>
    (await su<{ status: string }>(`select status from public.swap_requests where id = $1`, [id]))[0].status;

  it('[3] approve_swap refuses locked cells', async () => {
    const id = await febSwap('2027-02-04', null);
    await expect(rows(user(U.mgrA), `select public.approve_swap($1)`, [id])).rejects.toThrow(/locked/);
    expect(await swapStatus(id)).toBe('pending_manager');
  });

  it('[3] approve_swap refuses when the cells changed since the request', async () => {
    const id = await febSwap('2027-02-06', null);
    await rows(
      user(U.mgrA),
      `update public.schedules set cells = jsonb_set(cells, array[$2, '6'], '{"t":"IZIN"}') where id = $1`,
      [ids.sA1Feb, ids.mStaffA],
    );
    await expect(rows(user(U.mgrA), `select public.approve_swap($1)`, [id])).rejects.toThrow(/changed since/);
  });

  it('[3] approve_swap refuses on an unpublished schedule', async () => {
    const id = await febSwap('2027-02-08', null);
    await rows(user(U.mgrA), `update public.schedules set status = 'draft' where id = $1`, [ids.sA1Feb]);
    await expect(rows(user(U.mgrA), `select public.approve_swap($1)`, [id])).rejects.toThrow(/not published/);
    await rows(user(U.mgrA), `update public.schedules set status = 'published' where id = $1`, [ids.sA1Feb]);
  });

  it('[3] approval auto-cancels other pending swaps touching the same cells', async () => {
    const overlapping = await febSwap('2027-02-03', null, false); // still pending_counterpart
    const winner = await febSwap('2027-02-03', null);
    const unrelated = await febSwap('2027-02-08', null, false);
    await rows(user(U.mgrA), `select public.approve_swap($1)`, [winner]);
    expect(await swapStatus(winner)).toBe('approved');
    expect(await swapStatus(overlapping)).toBe('cancelled');
    expect(await swapStatus(unrelated)).toBe('pending_counterpart');
    const [c] = await su<{ cells: Record<string, Record<string, { t: string }>> }>(`select cells from public.schedules where id = $1`, [
      ids.sA1Feb,
    ]);
    expect(c.cells[ids.mStaffA]['3'].t).toBe('BOS');
    expect(c.cells[ids.mStaffA2]['3'].t).toBe('NOBET');
  });

  it('[4] created_by is immutable for clients', async () => {
    await rows(user(U.mgrA), `update public.schedules set created_by = null where id = $1`, [ids.sA1]);
    await rows(user(U.mgrA), `update public.share_links set created_by = null where unit_id = $1`, [ids.unitA1]);
    await rows(user(U.mgrA), `update public.schedules set created_by = $2 where id = $1`, [ids.sA1Draft, U.staffA]);
    const created = await rows<{ id: string }>(
      user(U.mgrA),
      `insert into public.schedules (unit_id, year, month) values ($1, 2027, 6) returning id`,
      [ids.unitA1],
    );
    await rows(user(U.mgrA), `update public.schedules set created_by = null where id = $1`, [created[0].id]);
    const [s] = await su<{ created_by: string | null }>(`select created_by from public.schedules where id = $1`, [created[0].id]);
    expect(s.created_by).toBe(U.mgrA);
    const [d] = await su<{ created_by: string | null }>(`select created_by from public.schedules where id = $1`, [ids.sA1Draft]);
    expect(d.created_by).not.toBe(U.staffA);
    const links = await su<{ created_by: string | null }>(
      `select created_by from public.share_links where unit_id = $1 and created_by is null and id in
         (select entity_id from public.audit_log where entity = 'share_links' and actor = $2 and action = 'insert')`,
      [ids.unitA1, U.mgrA],
    );
    expect(links).toEqual([]);
  });

  it('[5] private helpers that are not policy predicates are not executable by clients', async () => {
    for (const actor of [anon, user(U.staffA)]) {
      await expect(rows(actor, `select private.new_share_token()`)).rejects.toThrow(/permission denied/);
      await expect(rows(actor, `select private.audit_row_diff('{}', '{}')`)).rejects.toThrow(/permission denied/);
    }
    const r = await su<{ proname: string; anon: boolean; pub: boolean }>(
      `select p.proname,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as pub
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private'`,
    );
    expect(r.length).toBeGreaterThan(5);
    for (const f of r) expect({ f: f.proname, anon: f.anon, pub: f.pub }).toEqual({ f: f.proname, anon: false, pub: false });
  });
});

describe('account erasure (KVKK)', () => {
  it('deleting auth users nulls actor columns instead of being blocked or undone by guards', async () => {
    const [{ id: createdSched }] = await su<{ id: string }>(
      `select id from public.schedules where created_by = $1 limit 1`,
      [U.mgrA],
    );
    await su(`delete from auth.users where id = $1`, [U.staffA2]);
    await su(`delete from auth.users where id = $1`, [U.mgrA]);

    const swaps = await su(`select id from public.swap_requests where created_by in ($1, $2) or decided_by in ($1, $2)`, [
      U.staffA2,
      U.mgrA,
    ]);
    expect(swaps).toEqual([]);
    const [sched] = await su<{ created_by: string | null }>(`select created_by from public.schedules where id = $1`, [createdSched]);
    expect(sched.created_by).toBeNull();
    expect(await su(`select id from public.share_links where created_by = $1`, [U.mgrA])).toEqual([]);
    expect(await su(`select id from public.unit_members where user_id in ($1, $2)`, [U.staffA2, U.mgrA])).toEqual([]);
  });

  it('service role can create share links (guard runs without private-schema grants)', async () => {
    const [l] = await rows<{ token: string }>(
      service,
      `insert into public.share_links (unit_id, schedule_id) values ($1, $2) returning token`,
      [ids.unitA1, ids.sA1],
    );
    expect(l.token).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('004: rejoin and account linking', () => {
  it('a manager cannot link someone else’s account to a member row from the client', async () => {
    const [m] = await rows<{ id: string }>(user(U.ownerA), `insert into public.unit_members (unit_id, display_name) values ($1, 'Isim') returning id`, [ids.unitA1]);
    await expect(
      rows(user(U.ownerA), `update public.unit_members set user_id = $1 where id = $2`, [U.joiner, m.id]),
    ).rejects.toThrow(/approving a join request/);
    await expect(
      rows(user(U.ownerA), `insert into public.unit_members (unit_id, user_id, display_name) values ($1, $2, 'x')`, [ids.unitA1, U.joiner]),
    ).rejects.toThrow(/approving a join request/);
    // Ad / aktiflik düzenlemesi serbest
    expect(await affected(user(U.ownerA), `update public.unit_members set display_name = 'Isim 2' where id = $1`, [m.id])).toBe(1);
  });

  it('a deactivated member can ask to join again and is reactivated on approval', async () => {
    await su(`update public.unit_members set active = false where id = $1`, [ids.mStaffA]);
    const code = (await su<{ code: string }>(`select code from public.unit_invites where unit_id = $1`, [ids.unitA1]))[0].code;
    const [r] = await rows<{ request_id: string; status: string }>(user(U.staffA), `select * from public.join_unit_by_invite_code($1, null, 'Ayse K.')`, [code]);
    expect(r.status).toBe('pending');
    const [m] = await rows<{ approve_join_request: string }>(user(U.ownerA), `select public.approve_join_request($1)`, [r.request_id]);
    expect(m.approve_join_request).toBe(ids.mStaffA);
    const [row] = await su<{ active: boolean }>(`select active from public.unit_members where id = $1`, [ids.mStaffA]);
    expect(row.active).toBe(true);
  });
});
