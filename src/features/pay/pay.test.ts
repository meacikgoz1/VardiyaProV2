import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cells, MonthPlan, Staff } from '../../core/types';
import { DEFAULT_SETTINGS } from '../../core/types';

const store = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: async (k: string) => {
      store.delete(k);
    },
    multiRemove: async (ks: string[]) => {
      ks.forEach((k) => store.delete(k));
    },
  },
}));

import { planMeta, rulesJson } from '../../cloud/mapping';
import { createLocalRepository } from '../../data/localRepository';
import { emptyPlan } from '../../store/planning';
import { completedDays, estimatePay, monthHours, teamHours, visibleEarnings } from './earnings';
import { PAY_STORAGE_KEY, parseMoney, parseRates, usePay } from './payStore';

const mk = (id: string, name: string): Staff => ({
  id,
  name,
  active: true,
  canNobet: true,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt: `2026-01-0${id === 'a' ? 1 : 2}T00:00:00.000Z`,
});

const staff = [mk('a', 'Ayşe'), mk('b', 'Burak')];

/** Aralık 2026: A her 3 günde bir nöbet; B hafta içi mesai, 10–11 Aralık izin hücresi */
function decemberPlan(): MonthPlan {
  const cells: Cells = { a: {}, b: {} };
  for (let d = 1; d <= 31; d++) {
    cells.a[d] = { t: d % 3 === 1 ? 'NOBET' : d % 3 === 2 ? 'DINLENME' : 'BOS' };
    const dow = new Date(Date.UTC(2026, 11, d)).getUTCDay();
    cells.b[d] = { t: d === 10 || d === 11 ? 'IZIN' : dow === 0 || dow === 6 ? 'BOS' : 'MESAI' };
  }
  return { ...emptyPlan(2026, 12), cells, status: 'generated', staffSnapshot: staff };
}

const input = (now: Date) => ({ plan: decemberPlan(), prevPlan: null, staff, settings: DEFAULT_SETTINGS, holidayEdits: null, now });

describe('saat ve fazla mesai', () => {
  it('tamamlanan gün sayısı', () => {
    const now = new Date(2026, 11, 15, 10);
    expect(completedDays(2026, 12, now)).toBe(14);
    expect(completedDays(2026, 11, now)).toBe(30);
    expect(completedDays(2027, 1, now)).toBe(0);
  });

  it('ay ortasında çalışılan saat planlanandan az, ay bitince eşit', () => {
    const mid = monthHours(input(new Date(2026, 11, 15, 10)));
    const end = monthHours(input(new Date(2027, 0, 2)));
    const a = mid.find((p) => p.staffId === 'a')!;
    expect(a.workedHours).toBeGreaterThan(0);
    expect(a.workedHours).toBeLessThan(a.plannedHours);
    for (const p of end) expect(p.workedHours).toBe(p.plannedHours);
    // 11 nöbet × 24 saat
    expect(a.nobetHours).toBe(11 * 24);
    expect(a.overtimeHours).toBe(Math.max(0, Math.round((a.plannedHours - a.targetHours) * 10) / 10));
  });

  it('izin kaydı gelmeyen (personel) cihazda izin hücreleri hedeften düşer', () => {
    const withLeave = monthHours({ ...input(new Date(2027, 0, 2)), staff: [staff[0], { ...staff[1], leaves: [{ start: '2026-12-10', end: '2026-12-11' }] }] });
    const fromCells = monthHours(input(new Date(2027, 0, 2)));
    expect(fromCells.find((p) => p.staffId === 'b')!.targetHours).toBe(withLeave.find((p) => p.staffId === 'b')!.targetHours);
  });

  it('ekip toplamı', () => {
    const t = teamHours(monthHours(input(new Date(2027, 0, 2))));
    expect(t.plannedHours).toBeGreaterThan(0);
    expect(t.perPersonHours).toBe(Math.round(t.plannedHours / 2));
  });
});

describe('tahmini kazanç', () => {
  it('nöbet saati × nöbet ücreti + fazla mesai × fazla mesai ücreti', () => {
    expect(estimatePay({ nobetHours: 48, overtimeHours: 10 }, { nobetHourly: 100, overtimeHourly: 50 })).toBe(5300);
    expect(estimatePay({ nobetHours: 48, overtimeHours: 10 }, { nobetHourly: null, overtimeHourly: 50 })).toBe(500);
    expect(estimatePay({ nobetHours: 48, overtimeHours: 10 }, { nobetHourly: null, overtimeHourly: null })).toBeNull();
  });

  it('para girişi ayrıştırma', () => {
    expect(parseMoney('1.234,50')).toBe(1234.5);
    expect(parseMoney('85.5')).toBe(85.5);
    expect(parseMoney('1.250')).toBe(1250);
    expect(parseMoney('1.000.000')).toBe(1000000);
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
    expect(parseMoney('-5')).toBeNull();
    expect(parseRates('{bozuk')).toEqual({ nobetHourly: null, overtimeHourly: null });
  });
});

describe('GİZLİLİK: ücret ve başkalarının kazancı sızmaz', () => {
  beforeEach(() => store.clear());

  it('personel yalnızca kendi satırını görür; kimliği bilinmeyen hiçbir şey görmez', () => {
    const rows = [{ staffId: 'a' }, { staffId: 'b' }];
    expect(visibleEarnings(rows, { role: 'manager' })).toHaveLength(2);
    expect(visibleEarnings(rows, { role: 'staff', staffId: 'b' })).toEqual([{ staffId: 'b' }]);
    expect(visibleEarnings(rows, { role: 'staff', staffId: null })).toEqual([]);
  });

  it('ücret yedeğe, buluta giden ayarlara ve çizelge verisine girmez', async () => {
    await usePay.getState().save({ nobetHourly: 123.45, overtimeHourly: 678.9 });
    expect(store.get(PAY_STORAGE_KEY)).toContain('123.45');

    const repo = createLocalRepository();
    await repo.saveSettings(DEFAULT_SETTINGS);
    for (const s of staff) await repo.saveStaff(s);
    await repo.saveMonthPlan(decemberPlan());

    const backup = JSON.stringify(await repo.exportBackup());
    const cloudSettings = JSON.stringify(rulesJson((await repo.exportBackup()).settings!));
    const shared = JSON.stringify(planMeta(decemberPlan(), { a: 'm-a', b: 'm-b' }));
    for (const payload of [backup, cloudSettings, shared]) {
      expect(payload).not.toContain('123.45');
      expect(payload).not.toContain('678.9');
      expect(payload.toLowerCase()).not.toContain('hourly');
    }
  });

  it('yedekten geri yükleme cihazdaki ücreti silmez ve yedekle taşınmaz', async () => {
    await usePay.getState().save({ nobetHourly: 200, overtimeHourly: null });
    const repo = createLocalRepository();
    await repo.importBackup({ app: 'VardiyaPro', version: 1, exportedAt: '', staff, settings: DEFAULT_SETTINGS, holidayEdits: null, monthPlans: [] });
    expect(parseRates(store.get(PAY_STORAGE_KEY) ?? null).nobetHourly).toBe(200);
  });
});
