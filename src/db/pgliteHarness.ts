/**
 * PGlite üzerinde Supabase benzeri ortam (auth şeması, anon/authenticated/service_role rolleri,
 * varsayılan yetkiler) + migration'lar. Ayrıntılı açıklama: rls.test.ts başı.
 * Yalnızca testlerde kullanılır.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

export const MIGRATIONS = ['001_initial_schema.sql', '002_b2b2c_rls_hardening.sql', '003_v3_core.sql', '004_v3_integrity.sql'];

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

export type Actor = { role: 'anon' } | { role: 'service_role' } | { role: 'authenticated'; uid: string };

export interface Harness {
  db: PGlite;
  as<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T>;
  rows<T = Record<string, unknown>>(actor: Actor, sql: string, params?: unknown[]): Promise<T[]>;
  su<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export async function createHarness(users: string[]): Promise<Harness> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(BOOTSTRAP);
  for (const f of MIGRATIONS) {
    const sql = readFileSync(resolve(process.cwd(), 'supabase', 'migrations', f), 'utf8');
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    }
  }
  for (const id of users) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@example.test`]);

  const as = <T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [actor.role === 'authenticated' ? actor.uid : '']);
      await tx.exec(`set local role ${actor.role}`);
      return fn(tx);
    });
  return {
    db,
    as,
    rows: (actor, sql, params = []) => as(actor, async (tx) => (await tx.query(sql, params)).rows as never),
    su: async (sql, params = []) => (await db.query(sql, params)).rows as never,
  };
}

export const user = (uid: string): Actor => ({ role: 'authenticated', uid });
export const anon: Actor = { role: 'anon' };
