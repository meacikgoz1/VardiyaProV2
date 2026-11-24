import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from './calendar';
import { getHolidays } from './holidays';
import { findLongGaps, staffGapRuns } from './gaps';
import { solve } from './solver';
import type { Cells, CellType, PrevMonthInfo, Settings, Staff } from './types';
import { DEFAULT_SETTINGS } from './types';
import { hasHardViolations, validateSchedule } from './validate';

const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});
const noPrev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
const DEM1: Settings['demandDefaults'] = {
  weekday: { nobet: 1, mesai: 3 },
  halfHoliday: { nobet: 1, mesai: 3 },
  saturday: { nobet: 1, mesai: 0 },
  sunday: { nobet: 1, mesai: 0 },
  holiday: { nobet: 1, mesai: 0 },
};
const S = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, demandDefaults: DEM1, ...o });
const NOV = (s: Settings) => buildMonthCalendar(2026, 11, [...getHolidays(2026), ...getHolidays(2027)], s); // 1 Kasım = Pazar

/** Tüm günleri BOS, verilen günleri ata. */
function row(days: Record<number, CellType | [CellType, true]>, n = 30) {
  const r: Cells[string] = {};
  for (let d = 1; d <= n; d++) r[d] = { t: 'BOS' };
  for (const [d, v] of Object.entries(days)) r[Number(d)] = Array.isArray(v) ? { t: v[0], locked: true } : { t: v };
  return r;
}

describe('boşluk hesabı', () => {
  it('yalnız-mesai personelde iş yapılamayan hafta sonu atlanır (Cuma + Pazartesi → 0 boşluk)', () => {
    const s = S();
    const cal = NOV(s);
    const st = mk('m', { canNobet: false });
    const work: Record<number, CellType> = {};
    for (const di of cal.days) if (di.targetHours > 0) work[di.day] = 'MESAI';
    const runs = staffGapRuns(cal, st, { m: row(work) }, s, noPrev);
    expect(runs).toEqual([]);
    // 10 Kasım (Salı) boş → tek günlük boşluk; 6 Cuma + 9 Pzt boş → hafta sonu atlanır, 2 gün
    delete work[10];
    delete work[6];
    delete work[9];
    const r2 = staffGapRuns(cal, st, { m: row(work) }, s, noPrev);
    expect(r2.map((r) => [r.from, r.to, r.length])).toEqual([[6, 10, 3]]);
  });

  it('nöbet sonrası dinlenme boşluğa sayılır; istek ve görevsiz kilit diziyi keser', () => {
    const s = S();
    const cal = NOV(s);
    const st = mk('a', { requestsEnabled: true, requests: [{ start: '2026-11-17', end: '2026-11-18' }] });
    const cells: Cells = {
      a: row({
        ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, 'MESAI' as CellType])),
        10: 'NOBET', 11: 'DINLENME', 12: 'BOS', 13: 'MESAI',
        15: 'MESAI', 16: 'BOS', 17: 'ISTEK', 18: 'ISTEK', 19: 'BOS', 20: 'MESAI',
        24: 'BOS', 25: ['BOS', true], 26: 'BOS',
      }),
    };
    const runs = staffGapRuns(cal, st, cells, s, noPrev).map((r) => [r.from, r.to, r.length]);
    expect(runs).toEqual([[11, 12, 2], [16, 16, 1], [19, 19, 1], [24, 24, 1], [26, 26, 1]]);
  });

  it('yıllık izin ve izne bitişik hafta sonu diziyi keser, sayılmaz', () => {
    const s = S();
    const cal = NOV(s);
    // izin 16–18 Kasım (Pzt–Çar) → 14–15 ve 21–22 izne bitişik hafta sonu
    const st = mk('a', { leaves: [{ start: '2026-11-16', end: '2026-11-18' }] });
    const work = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, 'MESAI' as CellType]));
    for (const d of [12, 13, 14, 15, 19, 20, 21, 22, 23]) work[d] = 'BOS';
    for (const d of [16, 17, 18]) work[d] = 'IZIN';
    const runs = staffGapRuns(cal, st, { a: row(work) }, s, noPrev).map((r) => [r.from, r.to, r.length]);
    expect(runs).toEqual([[12, 13, 2], [19, 20, 2], [23, 23, 1]]);
  });

  it('önceki ayın sondan bir önceki günü nöbet → ayın 1\'inden başlayan diziye +1', () => {
    const s = S();
    const cal = NOV(s);
    const st = mk('a');
    const cells: Cells = { a: row({ 4: 'MESAI', 5: 'MESAI' }) };
    const prev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: ['a'] };
    expect(staffGapRuns(cal, st, cells, s, prev)[0]).toEqual({ from: 1, to: 3, length: 4 });
    expect(staffGapRuns(cal, st, cells, s, noPrev)[0]).toEqual({ from: 1, to: 3, length: 3 });
  });

  it('LONG_GAP: hard modda kesin, soft modda uyarı', () => {
    const cal = NOV(S());
    const st = mk('a');
    const work = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, 'MESAI' as CellType]));
    for (let d = 10; d <= 15; d++) work[d] = 'BOS';
    const cells: Cells = { a: row(work) };
    const vh = validateSchedule(cal, [st], cells, S({ gapMode: 'hard' }), noPrev).filter((v) => v.code === 'LONG_GAP');
    expect(vh).toHaveLength(1);
    expect(vh[0].severity).toBe('hard');
    expect(vh[0].message).toMatch(/6 gün/);
    const vs = validateSchedule(cal, [st], cells, S({ gapMode: 'soft' }), noPrev).filter((v) => v.code === 'LONG_GAP');
    expect(vs[0].severity).toBe('soft');
    expect(validateSchedule(cal, [st], cells, S({ maxGap: 0 }), noPrev).filter((v) => v.code === 'LONG_GAP')).toHaveLength(0);
    expect(validateSchedule(cal, [st], cells, S({ maxGap: 6 }), noPrev).filter((v) => v.code === 'LONG_GAP')).toHaveLength(0);
  });
});

describe('boşluk kuralı — çözücü', () => {
  const novStaff = () => [
    mk('sabri'),
    mk('mehmetemin', { leaves: [{ start: '2026-11-09', end: '2026-11-13' }] }),
    mk('abdullah'),
    mk('fatmanur'),
    mk('gizem'),
    mk('sadiye', { canNobet: false }),
    mk('samed', { canNobet: false }),
  ];
  for (const seed of [1, 2, 3]) {
    it(`Kasım 2026, 7 kişi (5 nöbetçi + 2 mesai), günde 1 nöbet + 3 mesai: en uzun boşluk ≤ 4 (tohum ${seed})`, async () => {
      const settings = S({ solverTimeMs: 1000 });
      const cal = NOV(settings);
      const staff = novStaff();
      const r = await solve({ calendar: cal, staff, settings, prev: noPrev, locks: {}, seed });
      if (!r.ok) throw new Error(JSON.stringify(r.diagnoses));
      expect(findLongGaps(cal, staff, r.cells, settings, noPrev)).toEqual([]);
      for (const p of r.stats.persons) expect(p.maxGap).toBeLessThanOrEqual(4);
      expect(hasHardViolations(validateSchedule(cal, staff, r.cells, settings, noPrev))).toBe(false);
      // kural kapalıyken elde edilen fazla mesai eşitliğinden kötü olmamalı
      const off = await solve({ calendar: cal, staff, settings: { ...settings, maxGap: 0 }, prev: noPrev, locks: {}, seed });
      if (!off.ok) throw new Error('off');
      expect(r.stats.overtimeRange).toBeLessThanOrEqual(off.stats.overtimeRange);
      expect(r.stats.nobetRange).toBeLessThanOrEqual(off.stats.nobetRange);
    });
  }

  it("zorunlu uzun boşluk: 'hard' → ok:false reason 'gap'; 'soft' → çizelge çıkar, uzun boşluklar raporlanır", async () => {
    // 7 nöbetçi, günde 1 nöbet, hiç mesai yok (kesin): kişi başı ~4 nöbet / 30 gün → boşluklar ~6 gün
    const dem0: Settings['demandDefaults'] = {
      weekday: { nobet: 1, mesai: 0 }, halfHoliday: { nobet: 1, mesai: 0 }, saturday: { nobet: 1, mesai: 0 },
      sunday: { nobet: 1, mesai: 0 }, holiday: { nobet: 1, mesai: 0 },
    };
    const hard = S({ demandDefaults: dem0, mesaiDemandMode: 'exact', solverTimeMs: 500 });
    const cal = NOV(hard);
    const staff = Array.from({ length: 7 }, (_, i) => mk('s' + (i + 1)));
    const r = await solve({ calendar: cal, staff, settings: hard, prev: noPrev, locks: {}, seed: 1 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('gap');
    expect(r.diagnoses.length).toBeGreaterThan(0);
    const soft = { ...hard, gapMode: 'soft' as const, solverTimeMs: 800 };
    const r2 = await solve({ calendar: cal, staff, settings: soft, prev: noPrev, locks: {}, seed: 1 });
    if (!r2.ok) throw new Error(JSON.stringify(r2.diagnoses));
    const long = findLongGaps(cal, staff, r2.cells, soft, noPrev);
    expect(long.length).toBeGreaterThan(0);
    expect(r2.stats.longGapTotal).toBe(long.length);
    expect(hasHardViolations(validateSchedule(cal, staff, r2.cells, soft, noPrev))).toBe(false);
    // boşluklar eşit dağıtılır: 30 gün / ~4,3 nöbet → en uzun boşluk 6'yı geçmemeli
    for (const p of r2.stats.persons) expect(p.maxGap).toBeLessThanOrEqual(6);
  });
});
