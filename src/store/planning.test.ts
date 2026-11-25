import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '../core/calendar';
import { getHolidays } from '../core/holidays';
import { recomputeDerivedCells } from '../core/hours';
import { solve } from '../core/solver';
import { DEFAULT_SETTINGS, type Cells, type Diagnosis, type Settings, type Staff } from '../core/types';
import {
  addAutoMesaiLocks,
  buildLocks,
  dayShortfall,
  previewCellEdit,
  previewExchange,
  addLeaveDay,
  monthDaysIn,
  nextDuty,
  emptyPlan,
  replaceMonthDays,
  previewLeave,
  problemDayCount,
  reducedDemand,
  visibleDiagnoses,
  type PlanContext,
} from './planning';

const settings: Settings = { ...DEFAULT_SETTINGS, maxGap: 0, gapRule: { mode: 'none' } };
const mk = (id: string, canNobet = true, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase() + ' Test',
  active: true,
  canNobet,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt: '2026-01-01',
  ...extra,
});
const staff = [mk('a'), mk('b'), mk('c', false, { leaves: [{ start: '2026-12-20', end: '2026-12-22' }] })];
const calendar = buildMonthCalendar(2026, 12, getHolidays(2026), settings);
const prev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
const ctx: PlanContext = { calendar, staff, settings, prev, overrides: {} };

function base(): Cells {
  const raw: Cells = { a: {}, b: {}, c: {} };
  raw.a[5] = { t: 'NOBET' };
  raw.b[10] = { t: 'NOBET' };
  return recomputeDerivedCells(calendar, staff, raw, prev);
}

describe('previewCellEdit', () => {
  it('blocks work on the rest day after duty (legal)', () => {
    const p = previewCellEdit(ctx, base(), 'a', 6, 'MESAI');
    expect(p.level).toBe('legal');
    expect(p.violations.some((v) => v.code === 'REST_AFTER_NOBET')).toBe(true);
  });

  it('blocks duty for staff who cannot take duty and work on leave', () => {
    expect(previewCellEdit(ctx, base(), 'c', 3, 'NOBET').level).toBe('legal');
    expect(previewCellEdit(ctx, base(), 'c', 21, 'MESAI').level).toBe('legal');
  });

  it('treats every-other-day duty as preference even when the mode is hard', () => {
    const p = previewCellEdit(ctx, base(), 'a', 7, 'NOBET');
    expect(p.level).toBe('preference');
    expect(p.violations.map((v) => v.code)).toContain('GUN_ASIRI');
    expect(p.cells.a[7]).toEqual({ t: 'NOBET', locked: true });
    expect(p.cells.a[8]?.t).toBe('DINLENME');
  });

  it('allows a clean edit and locks the cell', () => {
    const p = previewCellEdit(ctx, base(), 'b', 3, 'MESAI');
    expect(p.level).toBe('ok');
    expect(p.cells.b[3]).toEqual({ t: 'MESAI', locked: true });
  });

  it('ignores daily demand violations while editing', () => {
    const p = previewCellEdit(ctx, base(), 'a', 5, 'BOS');
    expect(p.level).toBe('ok');
  });
});

describe('previewExchange', () => {
  it('swaps duties across two days', () => {
    const p = previewExchange(ctx, base(), 'a', 5, 'b', 10);
    expect(p.cells.a[10]?.t).toBe('NOBET');
    expect(p.cells.b[5]?.t).toBe('NOBET');
    expect(p.cells.a[5]?.t).not.toBe('NOBET');
    expect(p.level).toBe('ok');
  });
});

describe('diagnosis helpers', () => {
  const ds: Diagnosis[] = [
    { day: 3, message: '', suggestion: '', code: 'CAP_WORK', need: 4, available: 3 },
    { day: 3, message: '', suggestion: '', code: 'LONG_GAP', staffId: 'a' },
    { day: 9, message: '', suggestion: '', code: 'CAP_NOBET', need: 1, available: 0 },
    { message: '', suggestion: '', code: 'CANCELLED' },
  ];
  it('hides cancellation and counts distinct days', () => {
    expect(visibleDiagnoses(ds)).toHaveLength(3);
    expect(problemDayCount(ds)).toBe(2);
    expect(problemDayCount([{ message: '', suggestion: '', code: 'NO_STAFF' }])).toBe(1);
  });
  it('reduces demand by the gap, day shift first', () => {
    expect(reducedDemand({ nobet: 1, mesai: 3 }, ds[0])).toEqual({ nobet: 1, mesai: 2 });
    expect(reducedDemand({ nobet: 1, mesai: 0 }, ds[2])).toEqual({ nobet: 0, mesai: 0 });
    expect(reducedDemand({ nobet: 0, mesai: 0 }, ds[0])).toBeNull();
  });
});

describe('locks and shortfall', () => {
  it('collects locked cells and override days', () => {
    const cells = base();
    cells.b[3] = { t: 'MESAI', locked: true };
    expect(buildLocks(cells, staff, { a: { days: [12] } })).toEqual({ b: { 3: 'MESAI' }, a: { 12: 'NOBET' } });
  });
  it('reports missing duty and day shift for a day', () => {
    const s = dayShortfall(ctx, base(), 1);
    expect(s.nobet).toBe(calendar.days[0].demand.nobet);
  });
});

describe('duty into a blocked next day', () => {
  it('is a preference when the next day is only a day-off request, legal when it is leave', () => {
    const withReq: Staff[] = [mk('a'), mk('b', true, { requestsEnabled: true, requests: [{ start: '2026-12-15', end: '2026-12-15' }] }), staff[2]];
    const c2: PlanContext = { ...ctx, staff: withReq };
    const cells = recomputeDerivedCells(calendar, withReq, { a: {}, b: {}, c: {} }, prev);
    const p = previewCellEdit(c2, cells, 'b', 14, 'NOBET');
    expect(p.violations.map((v) => v.code)).toContain('NOBET_INTO_BLOCKED');
    expect(p.level).toBe('preference');
    const withLeave: Staff[] = [mk('a'), mk('b', true, { leaves: [{ start: '2026-12-15', end: '2026-12-16' }] }), staff[2]];
    const c3: PlanContext = { ...ctx, staff: withLeave };
    const cells3 = recomputeDerivedCells(calendar, withLeave, { a: {}, b: {}, c: {} }, prev);
    expect(previewCellEdit(c3, cells3, 'b', 14, 'NOBET').level).toBe('legal');
  });
});

describe('leave from a cell', () => {
  it('merges a single day into adjacent ranges', () => {
    expect(addLeaveDay([{ start: '2026-12-01', end: '2026-12-02' }, { start: '2026-12-04', end: '2026-12-05' }], '2026-12-03')).toEqual([
      { start: '2026-12-01', end: '2026-12-05' },
    ]);
    expect(addLeaveDay([], '2026-12-09')).toEqual([{ start: '2026-12-09', end: '2026-12-09' }]);
  });
  it('clears the duty, marks the day as leave and keeps it legal', () => {
    const p = previewLeave(ctx, base(), 'b', 10);
    expect(p.staff.find((s) => s.id === 'b')?.leaves).toEqual([{ start: '2026-12-10', end: '2026-12-10' }]);
    expect(p.cells.b[10]?.t).toBe('IZIN');
    expect(p.cells.b[11]?.t).not.toBe('DINLENME');
    expect(p.level).toBe('ok');
  });
  it('blocks leave right after a duty (the duty runs into the leave)', () => {
    expect(previewLeave(ctx, base(), 'a', 6).level).toBe('legal');
  });
});

describe('long gaps while editing', () => {
  const gapSettings: Settings = { ...DEFAULT_SETTINGS, maxGap: 3, gapRule: { mode: 'max_days', maxDays: 3 } };
  const gctx: PlanContext = { ...ctx, settings: gapSettings };
  it('does not report an existing gap again when leave splits it', () => {
    const cells = recomputeDerivedCells(calendar, staff, { a: {}, b: {}, c: {} }, prev);
    expect(previewLeave(gctx, cells, 'b', 15).violations.filter((v) => v.code === 'LONG_GAP')).toEqual([]);
  });
});

describe('ay içi izin günleri', () => {
  const ranges = [
    { start: '2026-11-28', end: '2026-12-03' },
    { start: '2026-12-20', end: '2026-12-21' },
    { start: '2027-01-05', end: '2027-01-05' },
  ];
  it('aya düşen günleri listeler', () => {
    expect(monthDaysIn(ranges, 2026, 12)).toEqual([1, 2, 3, 20, 21]);
  });
  it('yalnızca bu ayı değiştirir, ay dışını korur ve bitişik günleri birleştirir', () => {
    expect(replaceMonthDays(ranges, 2026, 12, [1, 10, 11])).toEqual([
      { start: '2026-11-28', end: '2026-12-01' },
      { start: '2026-12-10', end: '2026-12-11' },
      { start: '2027-01-05', end: '2027-01-05' },
    ]);
  });
  it('boş seçim bu ayın kayıtlarını siler', () => {
    expect(replaceMonthDays(ranges, 2026, 12, [])).toEqual([
      { start: '2026-11-28', end: '2026-11-30' },
      { start: '2027-01-05', end: '2027-01-05' },
    ]);
  });
});

describe('sıradaki nöbet', () => {
  const plan = (y: number, m: number, days: number[]) => ({
    ...emptyPlan(y, m),
    cells: { a: Object.fromEntries(days.map((d) => [d, { t: 'NOBET' as const }])) },
  });
  it('bugün dahil bu ayda, yoksa gelecek ayda arar', () => {
    expect(nextDuty(plan(2026, 11, [3, 25]), null, 'a', 25)).toEqual({ year: 2026, month: 11, day: 25 });
    expect(nextDuty(plan(2026, 11, [3]), plan(2026, 12, [4]), 'a', 25)).toEqual({ year: 2026, month: 12, day: 4 });
    expect(nextDuty(plan(2026, 11, [3]), null, 'a', 25)).toBeNull();
  });
});

describe('sadece mesai kişiye nöbet verilince otomatik mesai', () => {
  it('kalan çalışma günleri MESAI olur; nöbet, ertesi gün ve izin günleri hariç', () => {
    const c = staff[2]; // sadece mesai, 20–22 Aralık izinli
    const locks = addAutoMesaiLocks({}, calendar, [c], { c: { days: [3] } }, prev, settings);
    const row = locks.c ?? {};
    expect(row[3]).toBeUndefined();
    expect(row[4]).toBeUndefined();
    expect(row[21]).toBeUndefined();
    expect(row[7]).toBe('MESAI'); // Pazartesi
    expect(row[5]).toBeUndefined(); // Cumartesi: çalışma günü değil
  });
  it('nöbet verilmemişse veya kişi nöbet tutabiliyorsa dokunmaz; kişinin kendi kilidi korunur', () => {
    expect(addAutoMesaiLocks({}, calendar, [staff[2]], {}, prev, settings)).toEqual({});
    expect(addAutoMesaiLocks({}, calendar, [staff[0]], { a: { days: [3] } }, prev, settings)).toEqual({});
    const l = addAutoMesaiLocks({ c: { 7: 'BOS' } }, calendar, [staff[2]], { c: { days: [3] } }, prev, settings);
    expect(l.c[7]).toBe('BOS');
  });
});

describe('otomatik mesai kilitleriyle çözüm', () => {
  it('sadece mesai kişiye 2 nöbet verilince çözülür ve kalan günler mesai olur', async () => {
    const team = [mk('a'), mk('b'), mk('c'), mk('d'), mk('e'), mk('m', false)];
    const cal = buildMonthCalendar(2026, 12, getHolidays(2026), { ...DEFAULT_SETTINGS });
    const ov = { m: { days: [8, 15] } };
    const locks = addAutoMesaiLocks(buildLocks(null, team, ov), cal, team, ov, prev, DEFAULT_SETTINGS);
    const r = await solve({ calendar: cal, staff: team, settings: { ...DEFAULT_SETTINGS, solverTimeMs: 1500 }, prev, locks, nobetOverrides: ov, seed: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cells.m[8].t).toBe('NOBET');
    expect(r.cells.m[15].t).toBe('NOBET');
    expect(r.cells.m[9].t).not.toBe('MESAI'); // nöbet sonrası dinlenme
    expect(r.cells.m[10].t).toBe('MESAI'); // Perşembe çalışma günü
  });
});
