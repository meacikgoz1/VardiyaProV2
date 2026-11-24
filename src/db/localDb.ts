import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dexie, type Table } from 'dexie';
import type { HolidayEdits, MonthPlan, Settings, Staff } from '../core/types';

export type SyncStatus = 'pending' | 'synced' | 'conflict';
export type RoleMode = 'individual' | 'manager';
export type PlanTier = 'free' | 'pro' | 'team';
export type UnitMemberRole = 'manager' | 'member';
export type ShiftType = '24h' | 'day' | 'evening' | 'night' | 'on_call' | 'off' | 'leave';
export type ExchangeStatus = 'pending' | 'approved' | 'rejected' | 'settled';
export type LeaveRequestType = 'off_request' | 'must_work' | 'annual_leave';
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ProfileRecord {
  id: string;
  full_name: string;
  profession_template: string;
  role_mode: RoleMode;
  locale: string;
  currency: string;
  plan_tier: PlanTier;
  ai_scans_used_month: number;
  created_at: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

export interface UnitRecord {
  id: string;
  owner_id: string;
  name: string;
  sector: string;
  invite_code: string;
  rules_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

export interface UnitMemberRecord {
  id: string;
  unit_id: string;
  user_id: string | null;
  display_name: string;
  role: UnitMemberRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

export interface ShiftRecord {
  id: string;
  user_id: string;
  unit_id: string | null;
  shift_date: string; // YYYY-MM-DD
  shift_type: ShiftType;
  start_time: string;
  end_time: string;
  hours: number;
  is_hazard_unit: boolean;
  is_holiday: boolean;
  note: string;
  sync_status: SyncStatus;
  created_at?: string;
  updated_at: string;
}

export interface ShiftExchangeRecord {
  id: string;
  unit_id: string | null;
  requester_id: string;
  target_member_id: string | null;
  shift_date: string; // YYYY-MM-DD
  partner_name: string;
  balance_hours: number;
  status: ExchangeStatus;
  note: string;
  created_at?: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

export interface LeaveRequestRecord {
  id: string;
  unit_id: string;
  member_id: string;
  request_date: string; // YYYY-MM-DD
  request_type: LeaveRequestType;
  reason: string;
  status: LeaveRequestStatus;
  created_at?: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

export interface ShareLinkRecord {
  id: string;
  user_id: string;
  token: string;
  label: string;
  show_notes: boolean;
  expires_at: string | null;
  created_at?: string;
  updated_at: string;
  sync_status?: SyncStatus;
}

/** Mevcut VardiyaPro yerel modellerinin Dexie tablolarındaki karşılıkları (kırıcı değişiklik yapmadan saklama). */
export interface LegacyStaffRecord extends Staff {
  updated_at: string;
  sync_status: SyncStatus;
}

export interface LegacySettingsRecord {
  id: string; // 'default'
  data: Settings;
  updated_at: string;
  sync_status: SyncStatus;
}

export interface LegacyHolidayEditsRecord {
  id: string; // 'default'
  data: HolidayEdits;
  updated_at: string;
  sync_status: SyncStatus;
}

export interface LegacyMonthPlanRecord extends MonthPlan {
  updated_at: string;
  sync_status: SyncStatus;
}

export interface SyncMetaRecord {
  key: string;
  value: string;
  updated_at: string;
}

export class VardiyaProLocalDB extends Dexie {
  profiles!: Table<ProfileRecord, string>;
  units!: Table<UnitRecord, string>;
  unit_members!: Table<UnitMemberRecord, string>;
  shifts!: Table<ShiftRecord, string>;
  shift_exchanges!: Table<ShiftExchangeRecord, string>;
  leave_requests!: Table<LeaveRequestRecord, string>;
  share_links!: Table<ShareLinkRecord, string>;

  // Mevcut uygulama veri katmanı için geriye dönük uyumlu yerel tablolar
  legacy_staff!: Table<LegacyStaffRecord, string>;
  legacy_settings!: Table<LegacySettingsRecord, string>;
  legacy_holiday_edits!: Table<LegacyHolidayEditsRecord, string>;
  legacy_month_plans!: Table<LegacyMonthPlanRecord, string>;
  sync_meta!: Table<SyncMetaRecord, string>;

  constructor() {
    super('VardiyaProDB');
    this.version(1).stores({
      profiles: 'id, updated_at, sync_status',
      units: 'id, owner_id, &invite_code, updated_at, sync_status',
      unit_members: 'id, unit_id, user_id, is_active, updated_at, sync_status',
      shifts: 'id, user_id, unit_id, shift_date, [user_id+shift_date], sync_status, updated_at',
      shift_exchanges: 'id, unit_id, requester_id, target_member_id, shift_date, status, updated_at, sync_status',
      leave_requests: 'id, unit_id, member_id, request_date, status, updated_at, sync_status',
      share_links: 'id, user_id, &token, expires_at, updated_at, sync_status',
      legacy_staff: 'id, active, updated_at, sync_status',
      legacy_settings: 'id, updated_at, sync_status',
      legacy_holiday_edits: 'id, updated_at, sync_status',
      legacy_month_plans: 'id, year, month, status, updated_at, sync_status',
      sync_meta: 'key',
    });
  }
}

export const isIndexedDbAvailable = (): boolean =>
  typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined';

let dbInstance: VardiyaProLocalDB | null = null;

export function getLocalDb(): VardiyaProLocalDB | null {
  if (!isIndexedDbAvailable()) return null;
  if (!dbInstance) {
    dbInstance = new VardiyaProLocalDB();
  }
  return dbInstance;
}

export const localDb = getLocalDb();

const LEGACY_PREFIX = 'vardiyapro:';
const MIGRATION_FLAG_KEY = 'legacy_localstorage_migrated_v1';

async function readLegacyValue<T>(key: string): Promise<T | null> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const direct = window.localStorage.getItem(key);
      if (direct) return JSON.parse(direct) as T;
    }
  } catch {
    // localStorage erişilemiyorsa AsyncStorage'a düş
  }
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export interface LegacyMigrationResult {
  ran: boolean;
  staffCount: number;
  monthPlanCount: number;
  hasSettings: boolean;
  hasHolidayEdits: boolean;
}

let migrationPromise: Promise<LegacyMigrationResult> | null = null;

/**
 * Mevcut localStorage / AsyncStorage (vardiyapro:*) verilerini tek seferde otomatik olarak
 * Dexie (IndexedDB) tablolarına taşır. Eski verileri silmez (kırıcı değişiklik yapmaz).
 */
export function migrateLegacyLocalData(): Promise<LegacyMigrationResult> {
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async (): Promise<LegacyMigrationResult> => {
    const db = getLocalDb();
    if (!db) {
      return { ran: false, staffCount: 0, monthPlanCount: 0, hasSettings: false, hasHolidayEdits: false };
    }

    const existingFlag = await db.sync_meta.get(MIGRATION_FLAG_KEY);
    if (existingFlag?.value === '1') {
      return { ran: false, staffCount: 0, monthPlanCount: 0, hasSettings: false, hasHolidayEdits: false };
    }

    const now = new Date().toISOString();
    const staffList = (await readLegacyValue<Staff[]>(`${LEGACY_PREFIX}staff`)) ?? [];
    const settings = await readLegacyValue<Settings>(`${LEGACY_PREFIX}settings`);
    const holidayEdits = await readLegacyValue<HolidayEdits>(`${LEGACY_PREFIX}holidayEdits`);
    const planIndex = (await readLegacyValue<string[]>(`${LEGACY_PREFIX}monthPlanIndex`)) ?? [];

    const monthPlans: MonthPlan[] = [];
    for (const id of planIndex) {
      const plan = await readLegacyValue<MonthPlan>(`${LEGACY_PREFIX}monthPlan:${id}`);
      if (plan) monthPlans.push(plan);
    }

    await db.transaction(
      'rw',
      [db.legacy_staff, db.legacy_settings, db.legacy_holiday_edits, db.legacy_month_plans, db.sync_meta],
      async () => {
        if (staffList.length > 0) {
          await db.legacy_staff.bulkPut(
            staffList.map((s) => ({
              ...s,
              updated_at: now,
              sync_status: 'pending' as const,
            })),
          );
        }

        if (settings) {
          await db.legacy_settings.put({
            id: 'default',
            data: settings,
            updated_at: now,
            sync_status: 'pending',
          });
        }

        if (holidayEdits) {
          await db.legacy_holiday_edits.put({
            id: 'default',
            data: holidayEdits,
            updated_at: now,
            sync_status: 'pending',
          });
        }

        if (monthPlans.length > 0) {
          await db.legacy_month_plans.bulkPut(
            monthPlans.map((p) => ({
              ...p,
              updated_at: p.generatedAt ?? now,
              sync_status: 'pending' as const,
            })),
          );
        }

        await db.sync_meta.put({
          key: MIGRATION_FLAG_KEY,
          value: '1',
          updated_at: now,
        });
      },
    );

    return {
      ran: true,
      staffCount: staffList.length,
      monthPlanCount: monthPlans.length,
      hasSettings: Boolean(settings),
      hasHolidayEdits: Boolean(holidayEdits),
    };
  })();

  return migrationPromise;
}

export async function getLastSyncTimestamp(): Promise<string | null> {
  const db = getLocalDb();
  if (!db) return null;
  const row = await db.sync_meta.get('last_synced_at');
  return row?.value ?? null;
}

export async function setLastSyncTimestamp(iso: string): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  await db.sync_meta.put({
    key: 'last_synced_at',
    value: iso,
    updated_at: iso,
  });
}

export async function countPendingSyncRecords(): Promise<number> {
  const db = getLocalDb();
  if (!db) return 0;
  const counts = await Promise.all([
    db.profiles.where('sync_status').equals('pending').count(),
    db.units.where('sync_status').equals('pending').count(),
    db.unit_members.where('sync_status').equals('pending').count(),
    db.shifts.where('sync_status').equals('pending').count(),
    db.shift_exchanges.where('sync_status').equals('pending').count(),
    db.leave_requests.where('sync_status').equals('pending').count(),
    db.share_links.where('sync_status').equals('pending').count(),
  ]);
  return counts.reduce((acc, n) => acc + n, 0);
}
