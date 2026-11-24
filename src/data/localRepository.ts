import AsyncStorage from '@react-native-async-storage/async-storage';
import type { HolidayEdits, MonthPlan, Settings, Staff } from '../core/types';
import { getLocalDb } from '../db/localDb';
import type {
  AppUser,
  BackupFile,
  MonthPlanSummary,
  Repository,
  Unsubscribe,
} from './repository';

const PREFIX = 'vardiyapro:';
const K_STAFF = `${PREFIX}staff`;
const K_SETTINGS = `${PREFIX}settings`;
const K_HOLIDAYS = `${PREFIX}holidayEdits`;
const K_PLAN_INDEX = `${PREFIX}monthPlanIndex`;
const planKey = (id: string): string => `${PREFIX}monthPlan:${id}`;

const LOCAL_USER: AppUser = { uid: 'local', email: 'yerel@cihaz', role: 'admin' };

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function sortStaff(list: Staff[]): Staff[] {
  return [...list].sort(
    (a, b) =>
      (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
      a.name.localeCompare(b.name, 'tr'),
  );
}

async function readJSON<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function writeJSON(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error('Veriler cihaza kaydedilemedi. Depolama alanını kontrol edin.');
  }
}

export function createLocalRepository(): Repository {
  let staff: Staff[] = [];
  let settings: Settings | null = null;
  let holidayEdits: HolidayEdits | null = null;
  const plans = new Map<string, MonthPlan>();

  let loadPromise: Promise<void> | null = null;
  let loaded = false;

  const staffListeners = new Set<(s: Staff[]) => void>();
  const settingsListeners = new Set<(s: Settings | null) => void>();
  const holidayListeners = new Set<(e: HolidayEdits | null) => void>();
  const planListeners = new Map<string, Set<(p: MonthPlan | null) => void>>();

  function ensureLoaded(): Promise<void> {
    if (!loadPromise) {
      loadPromise = (async () => {
        staff = (await readJSON<Staff[]>(K_STAFF)) ?? [];
        settings = await readJSON<Settings>(K_SETTINGS);
        holidayEdits = await readJSON<HolidayEdits>(K_HOLIDAYS);
        const index = (await readJSON<string[]>(K_PLAN_INDEX)) ?? [];
        for (const id of index) {
          const p = await readJSON<MonthPlan>(planKey(id));
          if (p) plans.set(id, p);
        }
        loaded = true;
      })();
    }
    return loadPromise;
  }

  const emitStaff = (): void => {
    const snapshot = sortStaff(staff);
    for (const l of [...staffListeners]) l(clone(snapshot));
  };
  const emitSettings = (): void => {
    for (const l of [...settingsListeners]) l(settings ? clone(settings) : null);
  };
  const emitHolidays = (): void => {
    for (const l of [...holidayListeners]) l(holidayEdits ? clone(holidayEdits) : null);
  };
  const emitPlan = (id: string): void => {
    const set = planListeners.get(id);
    if (!set) return;
    const p = plans.get(id);
    for (const l of [...set]) l(p ? clone(p) : null);
  };

  /** Dinleyiciyi ekler; veri hazırsa hemen, değilse yüklenince ilk değeri iletir. */
  function subscribe<T>(
    set: Set<(v: T) => void>,
    cb: (v: T) => void,
    current: () => T,
  ): Unsubscribe {
    set.add(cb);
    if (loaded) {
      cb(clone(current()));
    } else {
      void ensureLoaded().then(() => {
        if (set.has(cb)) cb(clone(current()));
      });
    }
    return () => {
      set.delete(cb);
    };
  }

  const persistIndex = (): Promise<void> => writeJSON(K_PLAN_INDEX, [...plans.keys()].sort());

  return {
    kind: 'local',

    onAuth(cb) {
      cb({ ...LOCAL_USER });
      return () => {};
    },
    async signIn() {},
    async signUp() {},
    async signOut() {},

    subscribeStaff(cb) {
      return subscribe(staffListeners, cb, () => sortStaff(staff));
    },
    async saveStaff(s) {
      await ensureLoaded();
      const copy = clone(s);
      const i = staff.findIndex((x) => x.id === copy.id);
      if (i >= 0) staff[i] = copy;
      else staff.push(copy);
      emitStaff();
      await writeJSON(K_STAFF, staff);
      const db = getLocalDb();
      if (db) {
        await db.legacy_staff.put({ ...copy, updated_at: new Date().toISOString(), sync_status: 'pending' }).catch(() => {});
      }
    },
    async deleteStaff(id) {
      await ensureLoaded();
      staff = staff.filter((x) => x.id !== id);
      emitStaff();
      await writeJSON(K_STAFF, staff);
      const db = getLocalDb();
      if (db) {
        await db.legacy_staff.delete(id).catch(() => {});
      }
    },

    subscribeSettings(cb) {
      return subscribe(settingsListeners, cb, () => settings);
    },
    async saveSettings(s) {
      await ensureLoaded();
      settings = clone(s);
      emitSettings();
      await writeJSON(K_SETTINGS, settings);
      const db = getLocalDb();
      if (db) {
        await db.legacy_settings.put({ id: 'default', data: settings, updated_at: new Date().toISOString(), sync_status: 'pending' }).catch(() => {});
      }
    },

    subscribeHolidayEdits(cb) {
      return subscribe(holidayListeners, cb, () => holidayEdits);
    },
    async saveHolidayEdits(e) {
      await ensureLoaded();
      holidayEdits = clone(e);
      emitHolidays();
      await writeJSON(K_HOLIDAYS, holidayEdits);
      const db = getLocalDb();
      if (db) {
        await db.legacy_holiday_edits.put({ id: 'default', data: holidayEdits, updated_at: new Date().toISOString(), sync_status: 'pending' }).catch(() => {});
      }
    },

    async getMonthPlan(id) {
      await ensureLoaded();
      const p = plans.get(id);
      return p ? clone(p) : null;
    },
    subscribeMonthPlan(id, cb) {
      let set = planListeners.get(id);
      if (!set) {
        set = new Set();
        planListeners.set(id, set);
      }
      return subscribe(set, cb, () => plans.get(id) ?? null);
    },
    async saveMonthPlan(p) {
      await ensureLoaded();
      const copy = clone(p);
      const isNew = !plans.has(copy.id);
      plans.set(copy.id, copy);
      emitPlan(copy.id);
      await writeJSON(planKey(copy.id), copy);
      if (isNew) await persistIndex();
      const db = getLocalDb();
      if (db) {
        await db.legacy_month_plans.put({ ...copy, updated_at: new Date().toISOString(), sync_status: 'pending' }).catch(() => {});
      }
    },
    async listMonthPlans() {
      await ensureLoaded();
      const out: MonthPlanSummary[] = [...plans.values()].map((p) => ({
        id: p.id,
        status: p.status,
        ...(p.generatedAt !== undefined ? { generatedAt: p.generatedAt } : {}),
      }));
      return out.sort((a, b) => b.id.localeCompare(a.id));
    },

    async exportBackup() {
      await ensureLoaded();
      return clone<BackupFile>({
        app: 'VardiyaPro',
        version: 1,
        exportedAt: new Date().toISOString(),
        staff: sortStaff(staff),
        settings,
        holidayEdits,
        monthPlans: [...plans.values()].sort((a, b) => a.id.localeCompare(b.id)),
      });
    },
    async importBackup(b) {
      await ensureLoaded();
      const data = clone(b);
      const oldIds = [...plans.keys()];
      staff = data.staff;
      settings = data.settings;
      holidayEdits = data.holidayEdits;
      plans.clear();
      for (const p of data.monthPlans) plans.set(p.id, p);

      await writeJSON(K_STAFF, staff);
      if (settings) await writeJSON(K_SETTINGS, settings);
      else await AsyncStorage.removeItem(K_SETTINGS);
      if (holidayEdits) await writeJSON(K_HOLIDAYS, holidayEdits);
      else await AsyncStorage.removeItem(K_HOLIDAYS);
      for (const p of plans.values()) await writeJSON(planKey(p.id), p);
      const stale = oldIds.filter((id) => !plans.has(id));
      if (stale.length) await AsyncStorage.multiRemove(stale.map(planKey));
      await persistIndex();

      emitStaff();
      emitSettings();
      emitHolidays();
      for (const id of new Set([...oldIds, ...plans.keys()])) emitPlan(id);
    },
  };
}
