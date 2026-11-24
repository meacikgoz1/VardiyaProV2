import type { SupabaseClient } from '@supabase/supabase-js';
import type { Table } from 'dexie';
import { getCurrentSupabaseUser, getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';
import {
  getLocalDb,
  migrateLegacyLocalData,
  setLastSyncTimestamp,
  type ProfileRecord,
  type SyncStatus,
} from './localDb';

export interface SyncResult {
  ok: boolean;
  reason?: 'not_configured' | 'not_signed_in' | 'no_indexeddb' | 'error';
  error?: string;
  pushed: number;
  pulled: number;
  syncedAt: string | null;
}

interface SyncableRow {
  id: string;
  updated_at?: string;
  sync_status?: SyncStatus;
}

function toEpoch(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function stripLocalOnlyFields<T extends SyncableRow>(row: T, keepSyncStatus: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(row as unknown as Record<string, unknown>) };
  if (keepSyncStatus) {
    out.sync_status = 'synced';
  } else {
    delete out.sync_status;
  }
  return out;
}

async function syncTable<T extends SyncableRow>(
  client: SupabaseClient,
  tableName: string,
  dexieTable: Table<T, string>,
  options: { hasRemoteSyncStatus?: boolean } = {},
): Promise<{ pushed: number; pulled: number }> {
  const { data: remoteRows, error: pullError } = await client.from(tableName).select('*');
  if (pullError) {
    throw new Error(`${tableName} okuma hatası: ${pullError.message}`);
  }

  const remotes = (remoteRows ?? []) as SyncableRow[];
  const locals = (await dexieTable.toArray()) as SyncableRow[];

  const remoteById = new Map<string, SyncableRow>();
  for (const r of remotes) remoteById.set(r.id, r);

  const localById = new Map<string, SyncableRow>();
  for (const l of locals) localById.set(l.id, l);

  const toPush: Record<string, unknown>[] = [];
  const toMarkSynced: T[] = [];
  const toPullIntoLocal: T[] = [];

  // 1. Yerel kayıtları uzak kayıtlarla updated_at bazlı karşılaştır
  for (const local of locals) {
    const remote = remoteById.get(local.id);
    if (!remote) {
      // Yalnız yerelde var → Supabase'e gönder
      toPush.push(stripLocalOnlyFields(local, Boolean(options.hasRemoteSyncStatus)));
      toMarkSynced.push({ ...local, sync_status: 'synced' } as T);
      continue;
    }

    const localTs = toEpoch(local.updated_at);
    const remoteTs = toEpoch(remote.updated_at);

    if (localTs > remoteTs) {
      // Yerel kayıt daha güncel → Supabase'i güncelle
      toPush.push(stripLocalOnlyFields(local, Boolean(options.hasRemoteSyncStatus)));
      toMarkSynced.push({ ...local, sync_status: 'synced' } as T);
    } else if (remoteTs > localTs || local.sync_status !== 'synced') {
      // Uzak kayıt daha güncel (veya eşit ama yerel pending) → yereli güncelle
      toPullIntoLocal.push({
        ...remote,
        sync_status: 'synced',
      } as T);
    }
  }

  // 2. Yalnız uzakta olan kayıtları yerele al
  for (const remote of remotes) {
    if (!localById.has(remote.id)) {
      toPullIntoLocal.push({
        ...remote,
        sync_status: 'synced',
      } as T);
    }
  }

  if (toPush.length > 0) {
    const { error: pushError } = await client.from(tableName).upsert(toPush, { onConflict: 'id' });
    if (pushError) {
      throw new Error(`${tableName} yazma hatası: ${pushError.message}`);
    }
    await dexieTable.bulkPut(toMarkSynced);
  }

  if (toPullIntoLocal.length > 0) {
    await dexieTable.bulkPut(toPullIntoLocal);
  }

  return { pushed: toPush.length, pulled: toPullIntoLocal.length };
}

let inFlightSync: Promise<SyncResult> | null = null;

/**
 * Dexie ↔ Supabase çift yönlü senkronizasyonu (updated_at bazlı çakışma çözümü).
 * Giriş yapılmadıysa veya Supabase yapılandırılmadıysa hata fırlatmadan sessizce döner.
 */
export function syncNow(): Promise<SyncResult> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async (): Promise<SyncResult> => {
    if (!isSupabaseConfigured) {
      return { ok: false, reason: 'not_configured', pushed: 0, pulled: 0, syncedAt: null };
    }

    const client = getSupabaseClient();
    const user = await getCurrentSupabaseUser();
    if (!client || !user) {
      return { ok: false, reason: 'not_signed_in', pushed: 0, pulled: 0, syncedAt: null };
    }

    const db = getLocalDb();
    if (!db) {
      return { ok: false, reason: 'no_indexeddb', pushed: 0, pulled: 0, syncedAt: null };
    }

    try {
      await migrateLegacyLocalData();

      // Kullanıcı profili yerelde yoksa otomatik oluştur (ilk senkronizasyonda Supabase'e yazılır)
      const existingProfile = await db.profiles.get(user.id);
      if (!existingProfile) {
        const now = new Date().toISOString();
        const metaName =
          typeof user.user_metadata?.full_name === 'string'
            ? user.user_metadata.full_name
            : typeof user.user_metadata?.name === 'string'
              ? user.user_metadata.name
              : (user.email ?? '').split('@')[0] ?? '';

        const seedProfile: ProfileRecord = {
          id: user.id,
          full_name: metaName,
          profession_template: 'healthcare',
          role_mode: 'individual',
          locale: 'tr',
          currency: 'TRY',
          plan_tier: 'free',
          ai_scans_used_month: 0,
          created_at: now,
          updated_at: now,
          sync_status: 'pending',
        };
        await db.profiles.put(seedProfile);
      }

      let pushed = 0;
      let pulled = 0;

      // FK bağımlılık sırasına göre çift yönlü senkronizasyon
      const steps: (() => Promise<{ pushed: number; pulled: number }>)[] = [
        () => syncTable(client, 'profiles', db.profiles),
        () => syncTable(client, 'units', db.units),
        () => syncTable(client, 'unit_members', db.unit_members),
        () => syncTable(client, 'shifts', db.shifts, { hasRemoteSyncStatus: true }),
        () => syncTable(client, 'shift_exchanges', db.shift_exchanges),
        () => syncTable(client, 'leave_requests', db.leave_requests),
        () => syncTable(client, 'share_links', db.share_links),
      ];

      for (const run of steps) {
        const r = await run();
        pushed += r.pushed;
        pulled += r.pulled;
      }

      const syncedAt = new Date().toISOString();
      await setLastSyncTimestamp(syncedAt);
      return { ok: true, pushed, pulled, syncedAt };
    } catch (e) {
      return {
        ok: false,
        reason: 'error',
        error: e instanceof Error ? e.message : String(e),
        pushed: 0,
        pulled: 0,
        syncedAt: null,
      };
    }
  })().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}
