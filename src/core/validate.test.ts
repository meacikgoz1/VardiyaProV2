import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from './calendar';
import { hasHardViolations, validateSchedule } from './validate';
import { DEFAULT_SETTINGS } from './types';
import type { Cells, CellType, Holiday, MonthCalendar, PrevMonthInfo, Settings, Staff } from './types';

// Mart 2026: 1 Mart = Pazar. Hafta sonları: 1; 7-8; 14-15; 21-22; 28-29.
const HOL: Holiday[] = [];
const noPrev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };

function settings(over: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...over };
}
function mkStaff(id: string, over: Partial<Staff> = {}): Staff {
  return {
    id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [],
    requestsEnabled: false, requests: [], createdAt: '2026-01-01', ...over,
  };
}
function cal(demand = { nobet: 0, mesai: 0 }, year = 2026, month = 3): MonthCalendar {
  const n = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ov: Record<number, { nobet: number; mesai: number }> = {};
  for (let d = 1; d <= n; d++) ov[d] = { ...demand };
  return buildMonthCalendar(year, month, HOL, settings(), ov);
}
function setCells(spec: Record<string, Record<number, CellType>>): Cells {
  const c: Cells = {};
  for (const [id, days] of Object.entries(spec)) {
    c[id] = {};
    for (const [d, t] of Object.entries(days)) c[id][Number(d)] = { t };
  }
  return c;
}
const codes = (v: { code: string }[]) => v.map((x) => x.code);

describe('validateSchedule', () => {
  it('temiz çizelgede sert ihlal yok', () => {
    const c = cal({ nobet: 1, mesai: 0 }, 2026, 3);
    // Her gün tek nöbetçi; a ve b dönüşümlü olamaz (gün aşırı soft); 3 kişi döngüsü
    const ids = ['a', 'b', 'c'];
    const spec: Record<string, Record<number, CellType>> = { a: {}, b: {}, c: {} };
    for (let d = 1; d <= 31; d++) spec[ids[(d - 1) % 3]][d] = 'NOBET';
    // her nöbetçi ertesi gün boş olmalı: a d=1, b d=2, c d=3, a d=4 → temiz
    const v = validateSchedule(c, ids.map((i) => mkStaff(i)), setCells(spec), settings(), noPrev);
    expect(hasHardViolations(v)).toBe(false);
    expect(v).toHaveLength(0);
  });

  it('REST_AFTER_NOBET: nöbet ertesi günü mesai/nöbet', () => {
    const c = cal();
    const v = validateSchedule(c, [mkStaff('a')], setCells({ a: { 5: 'NOBET', 6: 'MESAI' } }), settings(), noPrev);
    expect(v.find((x) => x.code === 'REST_AFTER_NOBET')).toMatchObject({ severity: 'hard', staffId: 'a', day: 6 });
    expect(v.find((x) => x.code === 'REST_AFTER_NOBET')!.message).toContain('A');
    expect(v.find((x) => x.code === 'REST_AFTER_NOBET')!.message).toContain('06.03.2026');
    const v2 = validateSchedule(c, [mkStaff('a')], setCells({ a: { 5: 'NOBET', 6: 'NOBET' } }), settings(), noPrev);
    expect(codes(v2)).toContain('REST_AFTER_NOBET');
  });

  it('nöbet ertesi DINLENME hücresi ihlal değildir', () => {
    const v = validateSchedule(cal(), [mkStaff('a')], setCells({ a: { 5: 'NOBET', 6: 'DINLENME' } }), settings(), noPrev);
    expect(codes(v)).not.toContain('REST_AFTER_NOBET');
  });

  it('REST_AFTER_NOBET: önceki ay son gün nöbeti → 1. gün çalışma', () => {
    const prev: PrevMonthInfo = { nobetOnLastDay: ['a'], nobetOnSecondLastDay: [] };
    const v = validateSchedule(cal(), [mkStaff('a')], setCells({ a: { 1: 'MESAI' } }), settings(), prev);
    expect(v.find((x) => x.code === 'REST_AFTER_NOBET')).toMatchObject({ staffId: 'a', day: 1, severity: 'hard' });
  });

  it('NOBET_NOT_ALLOWED', () => {
    const v = validateSchedule(cal(), [mkStaff('a', { canNobet: false })], setCells({ a: { 10: 'NOBET' } }), settings(), noPrev);
    expect(codes(v)).toContain('NOBET_NOT_ALLOWED');
  });

  it('WORK_ON_LEAVE', () => {
    const s = mkStaff('a', { leaves: [{ start: '2026-03-10', end: '2026-03-12' }] });
    const v = validateSchedule(cal(), [s], setCells({ a: { 11: 'MESAI' } }), settings(), noPrev);
    expect(v.find((x) => x.code === 'WORK_ON_LEAVE')).toMatchObject({ day: 11, staffId: 'a' });
  });

  it('izin Pzt–Cum: önceki ve sonraki hafta sonu kapanır (WORK_ON_LEAVE_WEEKEND)', () => {
    // 9 Mart Pzt – 13 Mart Cum izni → 7-8 Mart ve 14-15 Mart hafta sonları yasak
    const s = mkStaff('a', { leaves: [{ start: '2026-03-09', end: '2026-03-13' }] });
    const c = cal();
    for (const d of [7, 8, 14, 15]) {
      const v = validateSchedule(c, [s], setCells({ a: { [d]: 'MESAI' } }), settings(), noPrev);
      expect(v.find((x) => x.code === 'WORK_ON_LEAVE_WEEKEND'), `gün ${d}`).toMatchObject({ day: d });
    }
    const ok = validateSchedule(c, [s], setCells({ a: { 21: 'MESAI', 6: 'MESAI' } }), settings(), noPrev);
    expect(codes(ok)).not.toContain('WORK_ON_LEAVE_WEEKEND');
  });

  it('WORK_ON_REQUEST (yalnızca requestsEnabled iken)', () => {
    const s = mkStaff('a', { requestsEnabled: true, requests: [{ start: '2026-03-20', end: '2026-03-20' }] });
    const v = validateSchedule(cal(), [s], setCells({ a: { 20: 'NOBET' } }), settings(), noPrev);
    expect(codes(v)).toContain('WORK_ON_REQUEST');
    const off = { ...s, requestsEnabled: false };
    const v2 = validateSchedule(cal(), [off], setCells({ a: { 20: 'MESAI' } }), settings(), noPrev);
    expect(codes(v2)).not.toContain('WORK_ON_REQUEST');
  });

  it('NOBET_INTO_BLOCKED: ertesi gün izin/istek', () => {
    const s = mkStaff('a', { leaves: [{ start: '2026-03-11', end: '2026-03-11' }] });
    const v = validateSchedule(cal(), [s], setCells({ a: { 10: 'NOBET' } }), settings(), noPrev);
    expect(v.find((x) => x.code === 'NOBET_INTO_BLOCKED')).toMatchObject({ day: 10, severity: 'hard' });
  });

  it('NOBET_INTO_BLOCKED: ay sonu nöbeti + sonraki ay 1. gün izin', () => {
    const s = mkStaff('a', { leaves: [{ start: '2026-04-01', end: '2026-04-03' }] });
    const v = validateSchedule(cal(), [s], setCells({ a: { 31: 'NOBET' } }), settings(), noPrev);
    expect(v.find((x) => x.code === 'NOBET_INTO_BLOCKED')).toMatchObject({ day: 31 });
    const s2 = mkStaff('a');
    const v2 = validateSchedule(cal(), [s2], setCells({ a: { 31: 'NOBET' } }), settings(), noPrev);
    expect(codes(v2)).not.toContain('NOBET_INTO_BLOCKED');
  });

  it('NOBET_INTO_BLOCKED: ay sonu nöbeti + sonraki ay 1. gün izin hafta sonu', () => {
    // 2026-02: 28 gün, 28 Şubat Cumartesi; 1 Mart Pazar izin öncesi hafta sonu (izin 2 Mart Pzt)
    const feb = cal({ nobet: 0, mesai: 0 }, 2026, 2);
    const s = mkStaff('a', { leaves: [{ start: '2026-03-02', end: '2026-03-06' }] });
    const v = validateSchedule(feb, [s], setCells({ a: { 28: 'NOBET' } }), settings(), noPrev);
    expect(codes(v)).toContain('NOBET_INTO_BLOCKED');
  });

  it('DEMAND_NOBET: fazla ve eksik', () => {
    const c = cal({ nobet: 2, mesai: 0 });
    const staff = [mkStaff('a'), mkStaff('b'), mkStaff('c')];
    const v = validateSchedule(c, staff, setCells({ a: { 3: 'NOBET' }, b: { 3: 'NOBET' }, c: { 3: 'NOBET' }, }), settings(), noPrev);
    const d3 = v.filter((x) => x.code === 'DEMAND_NOBET' && x.day === 3);
    expect(d3).toHaveLength(1);
    // diğer günlerde 0 nöbet → eksik
    expect(v.filter((x) => x.code === 'DEMAND_NOBET').length).toBe(31);
  });

  it('DEMAND_MESAI: min modunda eksik ve hedefsiz günde fazla', () => {
    // 2 Mart 2026 Pazartesi (hafta içi), 7 Mart Cumartesi
    const c = cal({ nobet: 0, mesai: 1 });
    const staff = [mkStaff('a'), mkStaff('b')];
    const base: Record<number, CellType> = {};
    const full = (id: string) => { for (let d = 1; d <= 31; d++) base[d] = 'MESAI'; return base; };
    const spec: Record<string, Record<number, CellType>> = { a: { ...full('a') }, b: {} };
    // min: fazla mesai hafta içi serbest (gün 2), eksik yok; ama hedefsiz günlerde (hafta sonu) fazlalık yok çünkü her gün 1 kişi
    spec.b[2] = 'MESAI';
    let v = validateSchedule(c, staff, setCells(spec), settings({ mesaiDemandMode: 'min' }), noPrev);
    expect(v.filter((x) => x.code === 'DEMAND_MESAI')).toHaveLength(0);
    // hafta sonu (7 Mart, targetHours 0) 2 mesai → fazla
    spec.b[7] = 'MESAI';
    v = validateSchedule(c, staff, setCells(spec), settings({ mesaiDemandMode: 'min' }), noPrev);
    expect(v.filter((x) => x.code === 'DEMAND_MESAI').map((x) => x.day)).toEqual([7]);
    // eksik
    delete spec.a[4];
    v = validateSchedule(c, staff, setCells(spec), settings({ mesaiDemandMode: 'min' }), noPrev);
    expect(v.filter((x) => x.code === 'DEMAND_MESAI').map((x) => x.day)).toEqual([4, 7]);
  });

  it('DEMAND_MESAI: exact modunda fazla da ihlal', () => {
    const c = cal({ nobet: 0, mesai: 1 });
    const staff = [mkStaff('a'), mkStaff('b')];
    const a: Record<number, CellType> = {};
    const b: Record<number, CellType> = {};
    for (let d = 1; d <= 31; d++) a[d] = 'MESAI';
    b[2] = 'MESAI';
    const v = validateSchedule(c, staff, setCells({ a, b }), settings({ mesaiDemandMode: 'exact' }), noPrev);
    expect(v.filter((x) => x.code === 'DEMAND_MESAI').map((x) => x.day)).toEqual([2]);
  });

  it('INACTIVE_STAFF: pasif ve listede olmayan', () => {
    const staff = [mkStaff('a', { active: false })];
    const v = validateSchedule(cal(), staff, setCells({ a: { 3: 'MESAI' }, ghost: { 4: 'NOBET' } }), settings(), noPrev);
    const ia = v.filter((x) => x.code === 'INACTIVE_STAFF');
    expect(ia.map((x) => x.staffId).sort()).toEqual(['a', 'ghost']);
    expect(ia.every((x) => x.severity === 'hard')).toBe(true);
    // pasif personelin iş-dışı hücreleri ihlal değil
    const v2 = validateSchedule(cal(), staff, setCells({ a: { 3: 'IZIN' } }), settings(), noPrev);
    expect(codes(v2)).not.toContain('INACTIVE_STAFF');
  });

  it('GUN_ASIRI (nöbet – boş – nöbet): hard modda kesin ihlal, soft modda uyarı', () => {
    const cells = setCells({ a: { 10: 'NOBET', 12: 'NOBET' } });
    const hard = validateSchedule(cal(), [mkStaff('a')], cells, settings({ gunAsiriMode: 'hard' }), noPrev).filter((x) => x.code === 'GUN_ASIRI');
    expect(hard).toHaveLength(1);
    expect(hard[0].severity).toBe('hard');
    expect(hasHardViolations(hard)).toBe(true);
    const soft = validateSchedule(cal(), [mkStaff('a')], cells, settings({ gunAsiriMode: 'soft' }), noPrev).filter((x) => x.code === 'GUN_ASIRI');
    expect(soft).toHaveLength(1);
    expect(soft[0].severity).toBe('soft');
  });

  it('nöbet – boş – mesai ihlal değildir', () => {
    const v = validateSchedule(cal(), [mkStaff('a')], setCells({ a: { 10: 'NOBET', 12: 'MESAI' } }), settings({ gunAsiriMode: 'hard' }), noPrev);
    expect(v.filter((x) => x.code === 'GUN_ASIRI' || x.code === 'REST_AFTER_NOBET')).toHaveLength(0);
  });

  it('GUN_ASIRI ay sınırı: sondan bir önceki gün + 1. gün; son gün + 2. gün', () => {
    const p1: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: ['a'] };
    const v1 = validateSchedule(cal(), [mkStaff('a')], setCells({ a: { 1: 'NOBET' } }), settings(), p1);
    expect(v1.filter((x) => x.code === 'GUN_ASIRI')).toHaveLength(1);
    const p2: PrevMonthInfo = { nobetOnLastDay: ['a'], nobetOnSecondLastDay: [] };
    const v2 = validateSchedule(cal(), [mkStaff('a')], setCells({ a: { 2: 'NOBET' } }), settings({ gunAsiriMode: 'soft' }), p2);
    expect(v2.filter((x) => x.code === 'GUN_ASIRI')).toHaveLength(1);
    expect(v2.find((x) => x.code === 'GUN_ASIRI')!.severity).toBe('soft');
  });

  it('hasHardViolations', () => {
    expect(hasHardViolations([])).toBe(false);
    expect(hasHardViolations([{ code: 'GUN_ASIRI', severity: 'soft', message: 'x' }])).toBe(false);
    expect(hasHardViolations([{ code: 'DEMAND_NOBET', severity: 'hard', message: 'x' }])).toBe(true);
  });
});
