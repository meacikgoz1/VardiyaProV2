/** Gerçek vaka: Anestezi birimi, Aralık 2026 (7 kişi). Kullanıcının elle kurduğu liste referanstır. */
import { describe, expect, it } from 'vitest';
import { getHolidays } from '../core/holidays';
import { DEFAULT_SETTINGS, type Cells, type DayDemand, type NobetOverrides, type Settings, type SolveResult, type Staff } from '../core/types';
import { runBuild, solveOverrides, withPinnedWeekends } from './buildRun';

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

const build = (staff: Staff[], overrides: NobetOverrides, o: { settings?: Partial<Settings>; demand?: Record<number, DayDemand>; cells?: Cells; seed?: number } = {}) =>
  runBuild({
    year: 2026, month: 12, staff, settings: { ...settings, ...o.settings }, holidays: getHolidays(2026), demand: o.demand ?? {}, cells: o.cells ?? null,
    overrides, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] }, seed: o.seed,
  });
function okOf(r: SolveResult) {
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

  it('Samed 2–5 nöbet, 1–4 mesai, kalanı izin: eski mesai günleri izinle çakışsa da kurulur', async () => {
    const samed = mk('samed', false, [[7, 11], [14, 18], [21, 25], [28, 31]]);
    const { cells } = okOf(await build([...others(), samed], { samed: { days: [2, 5], mesaiDays: WEEKDAYS } }));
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
