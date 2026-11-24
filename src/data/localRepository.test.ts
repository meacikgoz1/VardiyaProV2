import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MonthPlan, Staff } from '../core/types';
import { DEFAULT_SETTINGS } from '../core/types';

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

import { createLocalRepository } from './localRepository';

const staff = (id: string, name: string, createdAt: string): Staff => ({
  id,
  name,
  active: true,
  canNobet: true,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt,
});

const plan = (id: string, status: MonthPlan['status'] = 'generated'): MonthPlan => ({
  id,
  year: Number(id.slice(0, 4)),
  month: Number(id.slice(5, 7)),
  demandOverrides: {},
  demandConfirmed: true,
  cells: { a: { 1: { t: 'NOBET' } } },
  status,
  generatedAt: '2026-01-01T00:00:00.000Z',
  staffSnapshot: [],
  warnings: [],
  diagnoses: [],
});

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => store.clear());

describe('localRepository', () => {
  it('onAuth hemen yerel admin döner', () => {
    const repo = createLocalRepository();
    const cb = vi.fn();
    repo.onAuth(cb);
    expect(cb).toHaveBeenCalledWith({ uid: 'local', email: 'yerel@cihaz', role: 'admin' });
  });

  it('personel kaydı, sıralama ve abonelik', async () => {
    const repo = createLocalRepository();
    const seen: Staff[][] = [];
    repo.subscribeStaff((s) => seen.push(s));
    await tick();
    expect(seen[0]).toEqual([]);
    await repo.saveStaff(staff('2', 'Zeynep', '2026-01-02'));
    await repo.saveStaff(staff('1', 'Ali', '2026-01-03'));
    await repo.saveStaff(staff('3', 'Can', '2026-01-02'));
    expect(seen.at(-1)!.map((s) => s.id)).toEqual(['3', '2', '1']);
    await repo.deleteStaff('3');
    expect(seen.at(-1)!.map((s) => s.id)).toEqual(['2', '1']);
    // yeni örnek aynı depolamadan okur
    const repo2 = createLocalRepository();
    const got = vi.fn();
    repo2.subscribeStaff(got);
    await tick();
    expect(got.mock.calls[0][0]).toHaveLength(2);
  });

  it('ayarlar ve tatil düzenlemeleri', async () => {
    const repo = createLocalRepository();
    const s = vi.fn();
    const h = vi.fn();
    repo.subscribeSettings(s);
    repo.subscribeHolidayEdits(h);
    await tick();
    expect(s).toHaveBeenLastCalledWith(null);
    expect(h).toHaveBeenLastCalledWith(null);
    await repo.saveSettings({ ...DEFAULT_SETTINGS, unitName: 'TEST' });
    await repo.saveHolidayEdits({ added: [], removed: ['2026-05-01'] });
    expect(s.mock.lastCall![0].unitName).toBe('TEST');
    expect(h.mock.lastCall![0].removed).toEqual(['2026-05-01']);
  });

  it('ay planı kaydı, listeleme ve önceki ay korunur', async () => {
    const repo = createLocalRepository();
    const cb = vi.fn();
    repo.subscribeMonthPlan('2026-03', cb);
    await tick();
    expect(cb).toHaveBeenLastCalledWith(null);
    await repo.saveMonthPlan(plan('2026-03'));
    expect(cb.mock.lastCall![0].id).toBe('2026-03');
    await repo.saveMonthPlan(plan('2026-04', 'edited'));
    expect((await repo.getMonthPlan('2026-03'))?.status).toBe('generated');
    expect(await repo.getMonthPlan('2026-09')).toBeNull();
    const list = await repo.listMonthPlans();
    expect(list.map((x) => x.id)).toEqual(['2026-04', '2026-03']);
    expect(list[0].status).toBe('edited');
  });

  it('yedek dışa/içe aktarma gidiş-dönüşü', async () => {
    const repo = createLocalRepository();
    await repo.saveStaff(staff('1', 'Ali', '2026-01-01'));
    await repo.saveSettings(DEFAULT_SETTINGS);
    await repo.saveMonthPlan(plan('2026-03'));
    const backup = await repo.exportBackup();
    expect(backup.app).toBe('VardiyaPro');
    expect(backup.monthPlans).toHaveLength(1);

    store.clear();
    const fresh = createLocalRepository();
    await fresh.saveMonthPlan(plan('2025-01'));
    await fresh.importBackup(backup);
    const again = await fresh.exportBackup();
    expect(again.staff).toEqual(backup.staff);
    expect(again.settings).toEqual(backup.settings);
    expect(again.monthPlans).toEqual(backup.monthPlans);
    expect(await fresh.getMonthPlan('2025-01')).toBeNull();
    expect((await fresh.listMonthPlans()).map((x) => x.id)).toEqual(['2026-03']);
  });
});
