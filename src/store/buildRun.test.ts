/** Gerçek vaka: Anestezi birimi, Aralık 2026 (7 kişi). Kullanıcının elle kurduğu liste referanstır. */
import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '../core/calendar';
import { getHolidays } from '../core/holidays';
import { recomputeDerivedCells } from '../core/hours';
import { DEFAULT_SETTINGS, type Cells, type DayDemand, type NobetOverrides, type Settings, type Staff } from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import { runBuild, solveOverrides, type BuildResult, withPinnedWeekends } from './buildRun';
import { explainDay } from '../features/schedule/explainDay';
import { effectiveSettings } from './planning';

const range = (a: number, b: number) => ({ start: `2026-12-${String(a).padStart(2, '0')}`, end: `2026-12-${String(b).padStart(2, '0')}` });
const mk = (id: string, canNobet = true, leaves: [number, number][] = []): Staff => ({
  id, name: id, active: true, canNobet, leaves: leaves.map(([a, b]) => range(a, b)), requestsEnabled: false, requests: [], createdAt: '',
});
const others = () => [mk('sabri', true, [[1, 4]]), mk('mehmet', true, [[28, 31]]), mk('abdullah'), mk('fatma', true, [[21, 25], [28, 31]]), mk('gizem'), mk('sadiye', false, [[1, 4]])];
const dow: Record<number, DayDemand> = Object.fromEntries([3, 4, 4, 4, 3].map((m, i) => [i + 1, { nobet: 1, mesai: m }]));
const settings: Settings = { ...DEFAULT_SETTINGS, dowDemand: dow, solverTimeMs: 1500 };
const WEEKDAYS = [1, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28, 29, 30, 31];
/** Kullanıcının kendi listesindeki ilk ve son hafta sayıları */
const userDemand: Record<number, DayDemand> = Object.fromEntries(([[1, 2], [2, 3], [3, 3], [4, 2], [29, 3], [30, 3], [31, 3]] as const).map(([d, m]) => [d, { nobet: 1, mesai: m }]));

const build = (staff: Staff[], overrides: NobetOverrides, o: { settings?: Partial<Settings>; demand?: Record<number, DayDemand>; cells?: Cells; seed?: number; acceptClamp?: boolean } = {}) =>
  runBuild({
    year: 2026, month: 12, staff, settings: { ...settings, ...o.settings }, holidays: getHolidays(2026), demand: o.demand ?? {}, cells: o.cells ?? null,
    overrides, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] }, seed: o.seed, acceptClamp: o.acceptClamp,
  });
function okOf(r: BuildResult) {
  if (!r.ok) throw new Error(JSON.stringify(r.diagnoses.map((d) => [d.code, d.day, d.message])));
  return r;
}
const daysOf = (cells: Cells, id: string, t: string) => Object.entries(cells[id]).filter(([, c]) => c.t === t).map(([d]) => Number(d));
const count = (cells: Cells, d: number, t: string) => Object.values(cells).filter((r) => r[d].t === t).length;
const gunAsiri = (cells: Cells) => Object.keys(cells).flatMap((id) => daysOf(cells, id, 'NOBET').filter((d) => cells[id][d + 2]?.t === 'NOBET')).length;

describe('Aralık 2026 vakası', () => {
  for (const seed of [undefined, 1, 2])
    it(`Samed'e 2 ve 5 nöbet: her gün 1 nöbetçi, gün aşırı yok, sayı aşılmaz (tohum ${seed ?? 'varsayılan'})`, async () => {
      const { cells } = okOf(await build([...others(), mk('samed', false)], { samed: { days: [2, 5] } }, { seed }));
      for (let d = 1; d <= 31; d++) {
        expect(count(cells, d, 'NOBET')).toBe(1);
        const dowN = new Date(Date.UTC(2026, 11, d)).getUTCDay();
        expect(count(cells, d, 'MESAI')).toBeLessThanOrEqual(dow[dowN]?.mesai ?? 0);
        // İzin baskısı olmayan günlerde sayı TAM tutar
        if (d >= 7 && d <= 25) expect(count(cells, d, 'MESAI')).toBe(dow[dowN]?.mesai ?? 0);
      }
      expect(gunAsiri(cells)).toBe(0);
      // Üçüncü nöbet yazılmaz (26 Aralık'ın boşalmasına yol açan hata)
      expect(daysOf(cells, 'samed', 'NOBET')).toEqual([2, 5]);
      expect(daysOf(cells, 'samed', 'MESAI')).toEqual(WEEKDAYS);
      // Sabit günler çizelgede kalıcı kilit bırakmaz
      expect(Object.values(cells).flatMap((r) => Object.values(r)).filter((c) => c.locked)).toHaveLength(0);
    });

  it('gün aşırıya izin verilse bile izinsiz çözüm varken gün aşırı yazılmaz', async () => {
    const r = okOf(await build([...others(), mk('samed', false)], { samed: { days: [2, 5] } }, { settings: { gunAsiriMode: 'soft', gapMode: 'soft' }, seed: 1 }));
    expect(gunAsiri(r.cells)).toBe(0);
    expect(r.gunAsiriHardApplied).toBe(true);
  });

  it('kullanıcının kendi gün sayılarıyla fazla mesailer onun listesi gibi eşit çıkar (40 saat)', async () => {
    const r = okOf(await build([...others(), mk('samed', false)], { samed: { days: [2, 5] } }, { demand: userDemand, settings: { solverTimeMs: 4000 } }));
    const net = Object.fromEntries(r.stats.persons.map((p) => [p.staffId, p.net]));
    expect(net).toEqual({ sabri: 40, mehmet: 40, abdullah: 40, fatma: 40, gizem: 40, sadiye: 0, samed: 32 });
  });

  it('Samed 2–5 nöbet, 1–4 mesai, kalanı izin: büyük eksik için önce izin ister, izinle kurulur ve ne yaptığını söyler', async () => {
    const samed = mk('samed', false, [[7, 11], [14, 18], [21, 25], [28, 31]]);
    const ov = { samed: { days: [2, 5], mesaiDays: WEEKDAYS } };
    const ask = await build([...others(), samed], ov);
    expect(ask.ok).toBe(false);
    if (!ask.ok) expect(ask.diagnoses.map((d) => d.day)).toEqual([29, 30, 31]);
    const { cells, notes } = okOf(await build([...others(), samed], ov, { acceptClamp: true }));
    // İzin istenen sayı ile yazılan sayı aynıdır
    if (!ask.ok)
      for (const d of ask.diagnoses) {
        const n = notes.find((x) => x.kind === 'clamp' && x.day === d.day);
        expect(n && n.kind === 'clamp' && n.want - n.got).toBe(d.need! - d.available!);
      }
    const clampDays = notes.flatMap((x) => (x.kind === 'clamp' ? [x.day] : []));
    const always = await build([...others(), samed], ov, { settings: { shortStaff: 'ask' } });
    expect(always.ok ? [] : always.diagnoses.map((d) => d.day)).toEqual(clampDays);
    expect((await build([...others(), samed], ov, { settings: { shortStaff: 'reduce' } })).ok).toBe(true);
    expect(notes).toContainEqual({ kind: 'clamp', day: 31, want: 4, got: 2 });
    expect(notes).toContainEqual({ kind: 'pinDropped', staffId: 'samed', days: WEEKDAYS.slice(2) });
    expect(daysOf(cells, 'samed', 'NOBET')).toEqual([2, 5]);
    expect(daysOf(cells, 'samed', 'MESAI')).toEqual([1, 4]);
    for (let d = 1; d <= 31; d++) expect(count(cells, d, 'NOBET')).toBe(1);
  });

  it('önceki oluşturmadan kalan çelişen kilit oluşturmayı bozmaz', async () => {
    const samed = mk('samed', false, [[7, 11]]);
    const stale: Cells = { samed: { 8: { t: 'MESAI', locked: true }, 26: { t: 'NOBET', locked: true }, 6: { t: 'MESAI', locked: true } } };
    const { cells } = okOf(await build([...others(), samed], { samed: { days: [2, 5] } }, { cells: stale }));
    expect(daysOf(cells, 'samed', 'NOBET')).toEqual([2, 5]);
  });

  it('kullanıcının elle koyduğu geçerli kilit korunur ve kilitli kalır', async () => {
    const { cells } = okOf(await build([...others(), mk('samed', false)], { samed: { days: [2, 5] } }, { cells: { gizem: { 16: { t: 'NOBET', locked: true } } } }));
    expect(cells.gizem[16]).toMatchObject({ t: 'NOBET', locked: true });
  });

  it('nöbet günü açık izne denk geliyorsa sessizce silinmez, sorun olarak bildirilir', async () => {
    const r = await build([...others(), mk('samed', false, [[2, 2]])], { samed: { days: [2] } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnoses[0]).toMatchObject({ code: 'LOCK_ON_BLOCKED', day: 2, staffId: 'samed' });
  });
});

describe('yardımcılar', () => {
  it('hafta sonu engeli yalnız elle verilen gün ve bitiş günü için kalkar; elle verilmeyen kişi etkilenmez', () => {
    const [samed, mehmet] = withPinnedWeekends([mk('samed', false, [[7, 11]]), mk('mehmet', true, [[28, 31]])], { samed: { days: [5] } }, 2026, 12);
    expect(samed.pinnedWeekend).toEqual(['2026-12-05', '2026-12-06']);
    expect(mehmet.pinnedWeekend).toBeUndefined();
  });
  it('nöbet tutabilen kişide sabit gün sayıyı sınırlamaz', () => {
    expect(solveOverrides({ a: { days: [3] } }, [mk('a')], 2026, 12).a.count).toBeUndefined();
    expect(solveOverrides({ a: { days: [3, 9] } }, [mk('a', false)], 2026, 12).a.count).toBe(2);
  });
});

describe('izinden önceki cuma nöbeti', () => {
  const free = { weekday: { nobet: 1, mesai: 0 }, halfHoliday: { nobet: 1, mesai: 0 }, saturday: { nobet: 1, mesai: 0 }, sunday: { nobet: 1, mesai: 0 }, holiday: { nobet: 1, mesai: 0 } };
  const easy: Partial<Settings> = { dowDemand: {}, demandDefaults: free, maxGap: 0, gapRule: { mode: 'none' }, solverTimeMs: 600 };

  it('"yalnızca gerekirse" seçiliyse gerekmeyince yazılmaz', async () => {
    const { cells } = okOf(await build([...others(), mk('samed', false)], { samed: { days: [2, 5] } }, { settings: { fridayBeforeLeave: 'ifNeeded' } }));
    expect(cells.mehmet[25].t).not.toBe('NOBET');
  });

  it('başka çözüm yoksa yazılır; cumartesi dinlenme, pazar boş, izin öncesi hafta sonuna görev yok', async () => {
    // 25 Aralık Cuma: izne çıkacak a dışında herkes o gün izinli
    const staff = [mk('a', true, [[28, 31]]), mk('b', true, [[25, 25]]), mk('c', true, [[25, 25]]), mk('d', true, [[25, 25]]), mk('e', false)];
    const demand = { 26: { nobet: 0, mesai: 0 }, 27: { nobet: 0, mesai: 0 }, 19: { nobet: 0, mesai: 0 }, 20: { nobet: 0, mesai: 0 }, 24: { nobet: 0, mesai: 0 } };
    const { cells, notes } = okOf(await build(staff, {}, { settings: easy, demand }));
    // Resmî olarak yazılabilir: kullanıcıya istisna gibi bildirilmez
    expect(notes).toEqual([]);
    expect(cells.a[25].t).toBe('NOBET');
    expect(cells.a[26].t).toBe('DINLENME');
    expect(cells.a[27].t).toBe('BOS');
    expect(cells.a[28].t).toBe('IZIN');
  });

  it('gün aşırıya izin verilmişse bile önce cuma nöbeti denenir ("yalnızca gerekirse" seçili)', async () => {
    const seen: string[] = [];
    await runBuild({
      year: 2026, month: 12, staff: others(), settings: { ...settings, fridayBeforeLeave: 'ifNeeded', gunAsiriMode: 'soft', gapMode: 'soft' }, holidays: [], demand: {}, cells: null, overrides: {},
      prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] },
      solve: async (i) => {
        seen.push(`${i.settings.gunAsiriMode}/${i.settings.nobetBeforeLeaveWeekend ? 'cuma' : '-'}`);
        return { ok: false, diagnoses: [{ message: '', suggestion: '', code: 'SEARCH_FAILED' }] };
      },
    });
    // Her yol üç farklı başlangıçla denenir
    expect(seen.slice(0, 6)).toEqual(['hard/-', 'hard/-', 'hard/-', 'hard/cuma', 'hard/cuma', 'hard/cuma']);
    expect(seen.slice(3).every((x) => x.endsWith('cuma'))).toBe(true);
  });

  it('varsayılan: cuma normal gündür, ayrıca denenmez', async () => {
    const seen: boolean[] = [];
    await runBuild({
      year: 2026, month: 12, staff: others(), settings, holidays: [], demand: {}, cells: null, overrides: {},
      prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] },
      solve: async (i) => {
        seen.push(!!i.settings.nobetBeforeLeaveWeekend);
        return { ok: false, diagnoses: [{ message: '', suggestion: '', code: 'SEARCH_FAILED' }] };
      },
    });
    expect(seen.every(Boolean)).toBe(true);
  });

  it('izin (hafta içi) gününden bir gün önce nöbet yine yasak', async () => {
    const staff = [mk('a', true, [[16, 16]]), mk('b', true, [[15, 15]]), mk('c', true, [[15, 15]]), mk('d', true, [[15, 15]])];
    const r = await build(staff, {}, { settings: easy });
    expect(r.ok).toBe(false);
  });
});

it('kullanıcının elle kurduğu Aralık listesi kurallara uygun sayılır (25 Aralık Mehmet dahil)', () => {
  const N: Record<string, number[]> = { sabri: [11, 15, 20, 23, 28, 31], mehmet: [1, 8, 14, 18, 21, 25], abdullah: [4, 12, 19, 22, 26, 29], fatma: [3, 7, 10, 13, 17], gizem: [6, 9, 16, 24, 27, 30], sadiye: [], samed: [2, 5] };
  const M: Record<string, number[]> = {
    sabri: [8, 10, 18, 22, 25, 30], mehmet: [3, 11, 16, 17, 23, 24], abdullah: [1, 2, 3, 7, 9, 10, 17, 24, 28, 31], fatma: [2, 9, 15, 16],
    gizem: [2, 3, 4, 8, 14, 15, 21, 22, 23, 29], sadiye: WEEKDAYS.filter((d) => d > 4), samed: WEEKDAYS,
  };
  const staff = [...others(), mk('samed', false)];
  const prev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  const eff = effectiveSettings(settings, {});
  const cal = buildMonthCalendar(2026, 12, getHolidays(2026), eff, userDemand);
  const raw: Cells = {};
  for (const st of staff) {
    raw[st.id] = {};
    for (let d = 1; d <= 31; d++) raw[st.id][d] = { t: N[st.id].includes(d) ? 'NOBET' : M[st.id].includes(d) ? 'MESAI' : 'BOS' };
  }
  const v = validateSchedule(cal, staff, recomputeDerivedCells(cal, staff, raw, prev), eff, prev, { samed: { days: [2, 5] } });
  expect(v.filter((x) => x.severity === 'hard').map((x) => x.message)).toEqual([]);
  expect(hasHardViolations(v)).toBe(false);
});

it('31 Aralık: Abdullah da izinliyken 3 mesai istenirse 2 yazılır, nedeni not edilir ve açıklanır', async () => {
  const staff = [...others().map((s) => (s.id === 'abdullah' ? { ...s, leaves: [range(31, 31)] } : s)), mk('samed', false)];
  const demand = { ...userDemand, 31: { nobet: 1, mesai: 3 } };
  const r = okOf(await build(staff, { samed: { days: [2, 5] } }, { demand }));
  // Hafta ortası (perşembe) izin yüzünden kapanan 26–27 hafta sonu gerekince açılır, gün aşırı yine yazılmaz
  expect(gunAsiri(r.cells)).toBe(0);
  expect(r.notes.filter((n) => n.kind === 'midweek').map((n) => n.kind === 'midweek' && n.staffId)).toContain('abdullah');
  expect(r.notes).toContainEqual({ kind: 'clamp', day: 31, want: 3, got: 2 });
  const eff = effectiveSettings(settings, {});
  const ctx = { calendar: buildMonthCalendar(2026, 12, getHolidays(2026), eff, demand), staff, settings: eff, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] }, overrides: {} };
  const x = explainDay(ctx, r.cells, 31)!;
  expect(x).toMatchObject({ missing: 'MESAI', want: { mesai: 3 }, got: { nobet: 1, mesai: 2 } });
  expect(x.byReason.leave).toEqual(['mehmet', 'abdullah', 'fatma']);
  expect(x.byReason.free).toBeUndefined();
});

it('boşta biri varsa açıklama onu gösterir', async () => {
  const staff = [...others(), mk('samed', false)];
  const r = okOf(await build(staff, { samed: { days: [2, 5] } }, { demand: userDemand }));
  const eff = effectiveSettings(settings, {});
  const ctx = { calendar: buildMonthCalendar(2026, 12, getHolidays(2026), eff, userDemand), staff, settings: eff, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] }, overrides: {} };
  const worker = daysOf(r.cells, 'sadiye', 'MESAI').includes(16);
  expect(worker).toBe(true);
  const cells = { ...r.cells, sadiye: { ...r.cells.sadiye, 16: { t: 'BOS' as const } } };
  expect(explainDay(ctx, cells, 16)!.byReason.free).toContain('sadiye');
});
