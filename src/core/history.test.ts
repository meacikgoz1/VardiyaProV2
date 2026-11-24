import { describe, expect, it } from 'vitest';
import { aggregateAll, aggregateHistory, aggregateYear, buildHistory } from './history';
import type { Cells, CellType, MonthPlan, Staff } from './types';
import { DEFAULT_SETTINGS } from './types';

const staffOf = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});

function cellsFrom(n: number, rows: Record<string, Record<number, CellType>>): Cells {
  const out: Cells = {};
  for (const [id, r] of Object.entries(rows)) {
    out[id] = {};
    for (let d = 1; d <= n; d++) out[id][d] = { t: r[d] ?? 'BOS' };
  }
  return out;
}

const plan = (year: number, month: number, n: number, staff: Staff[], rows: Record<string, Record<number, CellType>>): MonthPlan => ({
  id: `${year}-${String(month).padStart(2, '0')}`,
  year,
  month,
  demandOverrides: {},
  demandConfirmed: true,
  cells: cellsFrom(n, rows),
  status: 'generated',
  staffSnapshot: staff,
  warnings: [],
  diagnoses: [],
});

describe('geçmiş toplamları', () => {
  // Ocak 2026: 1 Ocak Perşembe (resmî tatil), 3 ve 31 Cumartesi. Şubat 2026: 1 Pazar.
  const a = staffOf('a');
  const b = staffOf('b');
  const c = staffOf('c', { canNobet: false });
  const aFeb = staffOf('a', { leaves: [{ start: '2026-02-09', end: '2026-02-10' }] });
  const jan = plan(2026, 1, 31, [a, b], {
    a: { 3: 'NOBET', 5: 'MESAI', 31: 'NOBET' },
    b: { 1: 'MESAI', 5: 'MESAI' },
  });
  // b Şubat'ta yok (silinmiş), c yeni
  const feb = plan(2026, 2, 28, [aFeb, c], {
    a: { 3: 'NOBET' },
    c: { 2: 'MESAI', 4: 'MESAI' },
  });

  const settings = { ...DEFAULT_SETTINGS };

  it('aylık satırlar ve silinmiş personel korunur', () => {
    const h = buildHistory([feb, jan], settings);
    expect(h.map((m) => m.id)).toEqual(['2026-01', '2026-02']);
    const janA = h[0].rows.find((r) => r.staffId === 'a')!;
    expect(janA.nobetCount).toBe(2);
    expect(janA.weekendNobetCount).toBe(2);
    expect(janA.mesaiCount).toBe(1);
    const janB = h[0].rows.find((r) => r.staffId === 'b')!;
    expect(janB.holidayDutyCount).toBe(1);
    expect(janB.mesaiCount).toBe(2);
    expect(h[1].rows.map((r) => r.staffId).sort()).toEqual(['a', 'c']);
  });

  it('yıllık ve tüm zamanlar toplamı', () => {
    const { months, years, byYear, all } = aggregateHistory([jan, feb], settings);
    expect(years).toEqual([2026]);
    expect(byYear[2026]).toEqual(aggregateYear(months, 2026));
    expect(all).toEqual(aggregateAll(months));
    const A = all.find((r) => r.staffId === 'a')!;
    expect(A.months).toBe(2);
    expect(A.nobetCount).toBe(3);
    expect(A.nobetHours).toBe(72);
    expect(A.mesaiHours).toBe(8);
    expect(A.totalHours).toBe(80);
    expect(A.weekendNobetCount).toBe(2);
    expect(A.leaveDays).toBe(2);
    // net = toplam - hedef (ocak hedefi + şubat hedefi - 16 sa izin)
    expect(A.net).toBeCloseTo(A.totalHours - A.target, 5);
    expect(A.overtime - A.deficit).toBeCloseTo(A.net, 5);
    // ayrılan personel b yalnızca ocakta, c yalnızca şubatta
    expect(all.find((r) => r.staffId === 'b')!.months).toBe(1);
    expect(all.find((r) => r.staffId === 'c')!.months).toBe(1);
    expect(all.find((r) => r.staffId === 'c')!.mesaiCount).toBe(2);
  });

  it('yıl filtresi ve boş çizelge', () => {
    const empty = { ...feb, id: '2027-01', year: 2027, month: 1, cells: null };
    const h = buildHistory([jan, empty], settings);
    expect(h).toHaveLength(1);
    expect(aggregateYear(h, 2027)).toEqual([]);
  });
});
