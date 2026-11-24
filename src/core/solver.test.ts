import { describe, expect, it } from 'vitest';
import { buildMonthCalendar, computeBlocks } from './calendar';
import { addDays, dow, iso } from './dates';
import { getHolidays } from './holidays';
import { mesaiHours } from './hours';
import { __testNobetLayer, solve, solveWithOptions } from './solver';
import type { Cells, Holiday, Locks, MonthCalendar, PrevMonthInfo, Settings, SolveInput, SolveResult, Staff } from './types';
import { DEFAULT_SETTINGS } from './types';
import { hasHardViolations, validateSchedule } from './validate';

// ---------------------------------------------------------------- yardımcılar
const hol = (date: string, half = false): Holiday => ({ date, name: 'T', half, kind: half ? 'arife' : 'official', tentative: false });
const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});
const team = (n: number, prefix = 's') => Array.from({ length: n }, (_, i) => mk(`${prefix}${i + 1}`));
const noPrev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
/** Testler açıkça günde 2 nöbet + hafta içi 3 mesai ihtiyacıyla çalışır (varsayılanlardan bağımsız). */
const DEM2: Settings['demandDefaults'] = {
  weekday: { nobet: 2, mesai: 3 },
  halfHoliday: { nobet: 2, mesai: 3 },
  saturday: { nobet: 2, mesai: 0 },
  sunday: { nobet: 2, mesai: 0 },
  holiday: { nobet: 2, mesai: 0 },
};
const S = (o: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, demandDefaults: DEM2, solverTimeMs: 700, ...o });

async function run(cal: MonthCalendar, staff: Staff[], settings: Settings, o: Partial<SolveInput> = {}): Promise<SolveResult> {
  return solve({ calendar: cal, staff, settings, prev: noPrev, locks: {}, seed: 1, ...o });
}
function okOf(r: SolveResult) {
  if (!r.ok) throw new Error('beklenmeyen ok:false: ' + JSON.stringify(r.diagnoses));
  return r;
}

/** Bağımsız kaba kesin kural denetimi (çözücü kodunu kullanmaz). Hata listesi döner. */
function checkHard(cal: MonthCalendar, staff: Staff[], cells: Cells, settings: Settings, prev: PrevMonthInfo, locks: Locks = {}, hardGA = false): string[] {
  const errs: string[] = [];
  const n = cal.daysInMonth;
  const t = (id: string, d: number) => cells[id]?.[d]?.t;
  const nextFirst = addDays(cal.days[n - 1].date, 1);
  const inR = (date: string, r: { start: string; end: string }) => date >= r.start && date <= r.end;
  for (const s of staff) {
    const leaveOrReq = (date: string) =>
      s.leaves.some((l) => inR(date, l)) || (s.requestsEnabled && s.requests.some((r) => inR(date, r)));
    const blocks = computeBlocks(s, cal, prev).byDay;
    for (let d = 1; d <= n; d++) {
      const c = t(s.id, d);
      const work = c === 'NOBET' || c === 'MESAI';
      const date = cal.days[d - 1].date;
      if (work && leaveOrReq(date)) errs.push(`${s.id} ${d}: izin/istek gününde görev`);
      if (work && blocks[d]) errs.push(`${s.id} ${d}: engelli günde görev (${blocks[d]})`);
      if (c === 'NOBET' && !s.canNobet) errs.push(`${s.id} ${d}: nöbet tutamaz`);
      if (c === 'NOBET' && d < n && t(s.id, d + 1) !== 'DINLENME') errs.push(`${s.id} ${d}: nöbet ertesi dinlenme değil (${t(s.id, d + 1)})`);
      if (c === 'NOBET' && d < n && blocks[d + 1]) errs.push(`${s.id} ${d}: nöbet engelli güne taşıyor`);
      if (c === 'NOBET' && d === n && (leaveOrReq(nextFirst) || computeBlocks(s, cal, prev) .nextMonthFirstDayBlocked)) errs.push(`${s.id}: son gün nöbeti sonraki aya taşıyor`);
      if (d === 1 && prev.nobetOnLastDay.includes(s.id) && work) errs.push(`${s.id}: 1'inde önceki ay dinlenmesi`);
      const lk = locks[s.id]?.[d];
      if (lk === 'NOBET' && c !== 'NOBET') errs.push(`${s.id} ${d}: kilit NOBET bozuldu`);
      if (lk === 'MESAI' && c !== 'MESAI') errs.push(`${s.id} ${d}: kilit MESAI bozuldu`);
      if (lk === 'BOS' && work) errs.push(`${s.id} ${d}: kilit BOS bozuldu`);
      if (hardGA && c === 'NOBET') {
        if (d > 2 && t(s.id, d - 2) === 'NOBET') errs.push(`${s.id} ${d}: gün aşırı`);
        if (d === 1 && prev.nobetOnSecondLastDay.includes(s.id)) errs.push(`${s.id}: gün aşırı (ay geçişi)`);
        if (d === 2 && prev.nobetOnLastDay.includes(s.id)) errs.push(`${s.id}: gün aşırı (ay geçişi)`);
      }
    }
  }
  for (let d = 1; d <= n; d++) {
    const di = cal.days[d - 1];
    let nb = 0;
    let ms = 0;
    for (const s of staff) {
      if (t(s.id, d) === 'NOBET') nb++;
      if (t(s.id, d) === 'MESAI') ms++;
    }
    if (nb !== di.demand.nobet) errs.push(`gün ${d}: nöbet ${nb} != ${di.demand.nobet}`);
    const exact = settings.mesaiDemandMode === 'exact' || di.targetHours <= 0;
    if (exact ? ms !== di.demand.mesai : ms < di.demand.mesai) errs.push(`gün ${d}: mesai ${ms} / ${di.demand.mesai}`);
  }
  return errs;
}

function countGA(cal: MonthCalendar, staff: Staff[], cells: Cells, prev: PrevMonthInfo = noPrev) {
  let c = 0;
  for (const s of staff)
    for (let d = 1; d <= cal.daysInMonth; d++) {
      if (cells[s.id][d].t !== 'NOBET') continue;
      if (d > 2 && cells[s.id][d - 2].t === 'NOBET') c++;
      if (d === 1 && prev.nobetOnSecondLastDay.includes(s.id)) c++;
      if (d === 2 && prev.nobetOnLastDay.includes(s.id)) c++;
    }
  return c;
}

// ---------------------------------------------------------------- testler
describe('solve — kesin kurallar', () => {
  const months: [number, number, Holiday[]][] = [
    [2026, 2, []], // 28 gün, Pazar başlar
    [2028, 2, []], // 29 gün
    [2026, 8, [hol('2026-08-30')]], // 31 gün, Cumartesi başlar
    [2026, 11, []], // 30 gün, Pazar başlar
    [2026, 10, [hol('2026-10-28', true), hol('2026-10-29')]], // yarım + tam tatil
  ];
  for (const [y, mo, hs] of months) {
    for (const seed of [1, 2]) {
      it(`${y}-${mo} tohum ${seed}: ihlal yok, nöbet ertesi tamamen boş`, async () => {
        const settings = S({ solverTimeMs: 500 });
        const cal = buildMonthCalendar(y, mo, hs, settings);
        const staff = team(9);
        staff[8].canNobet = false;
        staff[2].leaves = [{ start: iso(y, mo, 10), end: iso(y, mo, 14) }];
        staff[4].requestsEnabled = true;
        staff[4].requests = [{ start: iso(y, mo, 5), end: iso(y, mo, 6) }];
        const r = okOf(await run(cal, staff, settings, { seed }));
        expect(checkHard(cal, staff, r.cells, settings, noPrev, {}, true)).toEqual([]);
        expect(r.gunAsiriHardApplied).toBe(true);
        expect(r.stats.persons.find((p) => p.staffId === 's9')!.nobetCount).toBe(0);
        for (const s of staff)
          for (let d = 1; d < cal.daysInMonth; d++)
            if (r.cells[s.id][d].t === 'NOBET') expect(r.cells[s.id][d + 1].t).toBe('DINLENME');
        // izin ve istek görünümü
        expect(r.cells.s3[10].t).toBe('IZIN');
        expect(r.cells.s5[5].t).toBe('ISTEK');
        // izin bitişik hafta sonu boş ve işaretli
        for (let d = 1; d <= cal.daysInMonth; d++) {
          const b = computeBlocks(staff[2], cal, noPrev).byDay[d];
          if (b === 'IZIN_HS') expect(r.cells.s3[d]).toMatchObject({ t: 'BOS', leaveWeekend: true });
        }
        expect(hasHardViolations(validateSchedule(cal, staff, r.cells, settings, noPrev))).toBe(false);
      });
    }
  }

  it('önceki ay son gün nöbeti → 1\'i dinlenme; sonraki ayın 1\'i izinse son gün nöbet yok', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 6, [], settings); // 30 Haz Salı
    const staff = team(8);
    staff[0].leaves = [{ start: '2026-07-01', end: '2026-07-03' }];
    staff[1].leaves = [{ start: '2026-07-01', end: '2026-07-01' }];
    const prev: PrevMonthInfo = { nobetOnLastDay: ['s3', 's4'], nobetOnSecondLastDay: ['s5', 's6'] };
    const r = okOf(await run(cal, staff, settings, { prev }));
    expect(r.cells.s3[1].t).toBe('DINLENME');
    expect(r.cells.s4[1].t).toBe('DINLENME');
    expect(r.cells.s1[30].t).not.toBe('NOBET');
    expect(r.cells.s2[30].t).not.toBe('NOBET');
    expect(checkHard(cal, staff, r.cells, settings, prev, {}, true)).toEqual([]);
  });

  it('saat çift sayılmaz: Σ toplam saat = nöbet × 24 + Σ mesai saati', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 10, [hol('2026-10-28', true), hol('2026-10-29')], settings);
    const staff = team(8);
    const r = okOf(await run(cal, staff, settings));
    let expected = 0;
    for (const s of staff)
      for (let d = 1; d <= cal.daysInMonth; d++) {
        const c = r.cells[s.id][d].t;
        if (c === 'NOBET') expected += 24;
        if (c === 'MESAI') expected += mesaiHours(cal.days[d - 1], settings);
      }
    const sum = r.stats.persons.reduce((a, p) => a + p.totalHours, 0);
    expect(sum).toBeCloseTo(expected, 6);
  });

  it("'split' modu: ay sınırında saatler bölünür", async () => {
    const settings = S({ nobetAttribution: 'split' });
    const cal = buildMonthCalendar(2026, 6, [], settings);
    const staff = team(8);
    const prev: PrevMonthInfo = { nobetOnLastDay: ['s1', 's2'], nobetOnSecondLastDay: [] };
    const r = okOf(await run(cal, staff, settings, { prev }));
    expect(checkHard(cal, staff, r.cells, settings, prev, {}, true)).toEqual([]);
    let expected = 0;
    for (const s of staff) {
      if (prev.nobetOnLastDay.includes(s.id)) expected += 8.5;
      for (let d = 1; d <= 30; d++) {
        const c = r.cells[s.id][d].t;
        if (c === 'NOBET') expected += d === 30 ? 15.5 : 24;
        if (c === 'MESAI') expected += 8;
      }
    }
    expect(r.stats.persons.reduce((a, p) => a + p.totalHours, 0)).toBeCloseTo(expected, 6);
  });

  it("'exact' mesai modu: mesai tam ihtiyaç kadar", async () => {
    const settings = S({ mesaiDemandMode: 'exact' });
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(8);
    const r = okOf(await run(cal, staff, settings));
    expect(checkHard(cal, staff, r.cells, settings, noPrev, {}, true)).toEqual([]);
  });

  it("'min' modu: hafta sonu/tatilde fazladan mesai yazılmaz", async () => {
    const settings = S({ demandDefaults: { ...DEM2, saturday: { nobet: 2, mesai: 1 } } });
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(8);
    const r = okOf(await run(cal, staff, settings));
    for (const di of cal.days) {
      if (di.targetHours > 0) continue;
      const ms = staff.filter((s) => r.cells[s.id][di.day].t === 'MESAI').length;
      expect(ms).toBe(di.demand.mesai);
    }
  });
});

describe('solve — kilitler', () => {
  it('kilitler korunur, yeniden çözümde de', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 3, [], settings);
    const staff = team(8);
    const locks: Locks = { s1: { 3: 'NOBET', 10: 'MESAI', 11: 'BOS' }, s2: { 3: 'BOS', 4: 'NOBET' }, s5: { 23: 'MESAI' } };
    const r1 = okOf(await run(cal, staff, settings, { locks }));
    expect(checkHard(cal, staff, r1.cells, settings, noPrev, locks, true)).toEqual([]);
    expect(r1.cells.s1[3]).toMatchObject({ t: 'NOBET', locked: true });
    expect(r1.cells.s1[10]).toMatchObject({ t: 'MESAI', locked: true });
    expect(r1.cells.s1[11].locked).toBe(true);
    // kullanıcı s3'ün 15. günündeki durumunu da kilitleyip yeniden çözer
    const t15 = r1.cells.s3[15].t;
    const lk2: Locks = { ...locks, s3: { 15: t15 === 'NOBET' || t15 === 'MESAI' ? t15 : 'BOS' } };
    const r2 = okOf(await run(cal, staff, settings, { locks: lk2, seed: 99 }));
    expect(checkHard(cal, staff, r2.cells, settings, noPrev, lk2, true)).toEqual([]);
    expect(r2.cells.s3[15].locked).toBe(true);
  });

  it('kurala aykırı kilit → ok:false ve adı geçen teşhis', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 3, [], settings);
    const staff = team(8);
    staff[7].canNobet = false;
    const r = await run(cal, staff, settings, { locks: { s1: { 5: 'NOBET', 6: 'MESAI' }, s8: { 9: 'NOBET' } } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses.some((d) => d.staffId === 's1' && /dinlenme/.test(d.message))).toBe(true);
    expect(r.diagnoses.some((d) => d.staffId === 's8' && /nöbet tutamaz/.test(d.message))).toBe(true);
    for (const d of r.diagnoses) expect(d.suggestion.length).toBeGreaterThan(0);
  });
});

describe('solve — imkânsız durumlar', () => {
  it('aktif personel yok', async () => {
    const r = await run(buildMonthCalendar(2026, 3, [], S()), [], S());
    expect(r.ok).toBe(false);
  });

  it('bir gün nöbete uygun kişi yetersiz → tarih ve sayılarla teşhis', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 4, [], settings);
    const staff = team(8);
    for (let i = 0; i < 7; i++) {
      staff[i].requestsEnabled = true;
      staff[i].requests = [{ start: '2026-04-15', end: '2026-04-15' }];
    }
    const r = await run(cal, staff, settings);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses[0].day).toBe(14); // 15'i izinli olanlar 14'ünde de nöbet başlatamaz
    expect(r.diagnoses.some((d) => /15 Nisan 2026/.test(d.message) || /14 Nisan 2026/.test(d.message))).toBe(true);
  });

  it('dinlenme kuralı nedeniyle kapasite yetersiz (4 kişi, günde 2 nöbet + 3 mesai)', async () => {
    const settings = S();
    const r = await run(buildMonthCalendar(2026, 4, [], settings), team(4), settings);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnoses.length).toBeGreaterThan(0);
  });
});

describe('solve — gün aşırı', () => {
  it("'hard': sıfır gün aşırı", async () => {
    const settings = S({ gunAsiriMode: 'hard' });
    const cal = buildMonthCalendar(2026, 1, [hol('2026-01-01')], settings);
    const staff = team(7);
    const prev: PrevMonthInfo = { nobetOnLastDay: ['s1'], nobetOnSecondLastDay: ['s2'] };
    const r = okOf(await run(cal, staff, settings, { prev }));
    expect(r.gunAsiriHardApplied).toBe(true);
    expect(countGA(cal, staff, r.cells, prev)).toBe(0);
    expect(r.stats.gunAsiriTotal).toBe(0);
  });

  const dem0 = { weekday: { nobet: 2, mesai: 0 }, halfHoliday: { nobet: 2, mesai: 0 }, saturday: { nobet: 2, mesai: 0 }, sunday: { nobet: 2, mesai: 0 }, holiday: { nobet: 2, mesai: 0 } };

  it("'hard' sağlanamıyorsa ok:false + gün aşırı teşhisi (5 kişi, günde 2 nöbet); 'soft' ile çözülür", async () => {
    const cal = buildMonthCalendar(2026, 6, [], S({ demandDefaults: dem0 }));
    const staff = team(5);
    const r = await run(cal, staff, S({ gunAsiriMode: 'hard', demandDefaults: dem0 }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses.some((d) => /Gün aşırı nöbet yasağı/.test(d.message) && /yalnızca azalt/.test(d.suggestion))).toBe(true);
    const soft = S({ gunAsiriMode: 'soft', demandDefaults: dem0 });
    const r2 = okOf(await run(cal, staff, soft));
    expect(r2.gunAsiriHardApplied).toBe(false);
    expect(checkHard(cal, staff, r2.cells, soft, noPrev)).toEqual([]);
  });

  it("'hard': 6 kişi, günde 2 nöbet, birinin 2 günlük isteği → 3 günlük pencere yetersiz → ok:false", async () => {
    // 6 kişi, günde 2 nöbet: her 3 günde 6 farklı kişi gerekir; s1 15-17 arası nöbet başlatamaz → imkânsız
    const cal = buildMonthCalendar(2026, 6, [], S({ demandDefaults: dem0 }));
    const staff = team(6);
    staff[0].requestsEnabled = true;
    staff[0].requests = [{ start: '2026-06-16', end: '2026-06-17' }];
    const r = await run(cal, staff, S({ gunAsiriMode: 'hard', demandDefaults: dem0 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnoses.some((d) => /Gün aşırı/.test(d.message))).toBe(true);
  });

  it("'hard': nöbet–boş–nöbet oluşturan kilit çelişkilidir (ay başı dahil)", async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 6, [], settings);
    const staff = team(8);
    const prev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: ['s2'] };
    const r = await run(cal, staff, settings, { prev, locks: { s1: { 10: 'NOBET', 12: 'NOBET' }, s2: { 1: 'NOBET' } } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses.some((d) => d.staffId === 's1' && /10 Haziran 2026/.test(d.message) && /12 Haziran 2026/.test(d.message))).toBe(true);
    expect(r.diagnoses.some((d) => d.staffId === 's2' && /önceki ay/.test(d.message))).toBe(true);
  });

  it('nöbet–boş–mesai amacı: sayıyı belirgin biçimde azaltır, T1 kötüleşmez (Kasım 2026)', async () => {
    // Bu test nöbet–boş–mesai amacını tek başına ölçer: boşluk eşitliği katmanları (daha öncelikli) kapalı.
    const settings = S({ solverTimeMs: 1000, maxGap: 0 });
    const cal = buildMonthCalendar(2026, 11, [...getHolidays(2026), ...getHolidays(2027)], settings);
    let sumBefore = 0;
    let sumAfter = 0;
    for (const [n, mesaiOnly] of [[8, 0], [8, 1], [10, 0]]) {
      const staff = team(n);
      for (let i = 0; i < mesaiOnly; i++) staff[n - 1 - i].canNobet = false;
      const inp: SolveInput = { calendar: cal, staff, settings, prev: noPrev, locks: {}, seed: 1 };
      const before = okOf(await solveWithOptions(inp, { restThenMesaiObjective: false }));
      const after = okOf(await solve(inp));
      const grp = (r: typeof after) => {
        const g = r.stats.persons.filter((p) => p.canNobet).map((p) => p.net);
        return Math.max(...g) - Math.min(...g);
      };
      expect(after.stats.overtimeRange).toBeLessThanOrEqual(before.stats.overtimeRange);
      expect(grp(after)).toBeLessThanOrEqual(grp(before));
      // 8 kişide (günde 2 nöbet + 3 mesai) hafta içi her gün en az 1 nöbet–boş–mesai yapısal olarak kaçınılmazdır (21 iş günü)
      expect(after.stats.restThenMesaiTotal).toBeLessThan(before.stats.restThenMesaiTotal);
      if (n === 10) expect(after.stats.restThenMesaiTotal).toBe(0);
      else expect(after.stats.restThenMesaiTotal).toBeLessThanOrEqual(24);
      sumBefore += before.stats.restThenMesaiTotal;
      sumAfter += after.stats.restThenMesaiTotal;
      expect(after.stats.gunAsiriTotal).toBe(0);
      // sayım bağımsız doğrulama (ay başı dahil değil: prev boş)
      let c = 0;
      for (const s of staff) for (let d = 3; d <= 30; d++) if (after.cells[s.id][d].t === 'MESAI' && after.cells[s.id][d - 2].t === 'NOBET') c++;
      expect(after.stats.restThenMesaiTotal).toBe(c);
    }
    expect(sumAfter).toBeLessThanOrEqual(sumBefore * 0.7);
  });

  it('7 nöbet tutabilen personel + varsayılan ihtiyaç (günde 2 nöbet) sert yasakla çözülebilir', async () => {
    for (const [y, mo] of [[2026, 11], [2027, 2], [2026, 3]]) {
      const settings = S({ solverTimeMs: 500 });
      const cal = buildMonthCalendar(y, mo, [...getHolidays(y), ...getHolidays(y + 1)], settings);
      const staff = team(7);
      const prev: PrevMonthInfo = { nobetOnLastDay: ['s1', 's2'], nobetOnSecondLastDay: ['s3', 's4'] };
      const r = okOf(await run(cal, staff, settings, { prev }));
      expect(r.gunAsiriHardApplied).toBe(true);
      expect(countGA(cal, staff, r.cells, prev)).toBe(0);
      expect(checkHard(cal, staff, r.cells, settings, prev, {}, true)).toEqual([]);
    }
  });

  it("'soft' modu gün aşırıyı saf bir çizelgeye göre azaltır", async () => {
    const dem = { weekday: { nobet: 2, mesai: 1 }, halfHoliday: { nobet: 2, mesai: 1 }, saturday: { nobet: 2, mesai: 0 }, sunday: { nobet: 2, mesai: 0 }, holiday: { nobet: 2, mesai: 0 } };
    const settings = S({ gunAsiriMode: 'soft', demandDefaults: dem });
    const cal = buildMonthCalendar(2026, 6, [], settings);
    const staff = team(6);
    const r = okOf(await run(cal, staff, settings));
    expect(checkHard(cal, staff, r.cells, settings, noPrev)).toEqual([]);
    // saf çizelge: 3 çift dönüşümlü (A,B) (C,D) (E,F) → herkes gün aşırı
    const naive = 2 * (30 - 2);
    expect(countGA(cal, staff, r.cells)).toBeLessThan(naive / 4);
  });
});

describe('solve — kalite ve belirlenimcilik', () => {
  it('fazla mesai eşitliği: 8 kişi, 30 gün, varsayılan ihtiyaç → net aralığı ≤ 8 saat', async () => {
    const settings = S({ solverTimeMs: 1500 });
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(8);
    staff[3].leaves = [{ start: '2026-09-14', end: '2026-09-18' }];
    const r = okOf(await run(cal, staff, settings));
    expect(r.stats.overtimeRange).toBeLessThanOrEqual(8);
    expect(r.stats.nobetRange).toBeLessThanOrEqual(2);
    // izinli kişinin hedefi düşük
    const p4 = r.stats.persons.find((p) => p.staffId === 's4')!;
    expect(p4.target).toBe(p4.baseTarget - 40);
  });

  it('nöbet tutamayan personel hiç nöbet almaz, hedefe en yakın mesai alır', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(9);
    staff[0].canNobet = false;
    const r = okOf(await run(cal, staff, settings));
    const p = r.stats.persons[0];
    expect(p.nobetCount).toBe(0);
    expect(p.net).toBe(0); // tüm iş günleri mesai: hedefe eşit
    expect(r.stats.nobetRange).toBeLessThanOrEqual(1);
  });

  for (const seed of [1, 7]) {
    it(`yalnız-mesai personel varken nöbetçi grubu kendi içinde eşitlenir (Kasım 2026, tohum ${seed})`, async () => {
      // CP-SAT (scripts/cpsat_check.py) kanıtlı optimum: genel aralık 88 sa, nöbetçi grubu aralığı 0 sa
      const settings = S({ solverTimeMs: 1000 });
      const cal = buildMonthCalendar(2026, 11, [...getHolidays(2026), ...getHolidays(2027)], settings);
      const staff = team(8);
      staff[7].canNobet = false;
      const r = okOf(await run(cal, staff, settings, { seed }));
      const group = r.stats.persons.filter((p) => p.canNobet).map((p) => p.net);
      expect(Math.max(...group) - Math.min(...group)).toBe(0);
      expect(r.stats.overtimeRange).toBe(88);
      expect(r.stats.persons[7].net).toBe(0);
      expect(checkHard(cal, staff, r.cells, settings, noPrev, {}, true)).toEqual([]);
    });
  }

  it('aynı tohum → aynı sonuç', async () => {
    const settings = S({ solverTimeMs: 400 });
    const cal = buildMonthCalendar(2026, 5, [hol('2026-05-01'), hol('2026-05-19')], settings);
    const staff = team(8);
    const a = okOf(await run(cal, staff, settings, { seed: 42 }));
    const b = okOf(await run(cal, staff, settings, { seed: 42 }));
    expect(JSON.stringify(a.cells)).toBe(JSON.stringify(b.cells));
  });

  it('ilerleme geri çağrısı çağrılır ve 1 ile biter', async () => {
    const settings = S({ solverTimeMs: 300 });
    const calls: [number, string][] = [];
    await run(buildMonthCalendar(2026, 5, [], settings), team(8), settings, { onProgress: (f, s) => calls.push([f, s]) });
    expect(calls.length).toBeGreaterThan(2);
    expect(calls[calls.length - 1][0]).toBe(1);
    for (let i = 1; i < calls.length; i++) expect(calls[i][0]).toBeGreaterThanOrEqual(calls[i - 1][0]);
  });
});

describe('solve — gerçek tatillerle bağımsız denetçi (validateSchedule)', () => {
  const cases: [number, number, number, number][] = [
    // yıl, ay, kişi sayısı, tohum
    [2027, 2, 8, 1],
    [2028, 2, 9, 2],
    [2026, 8, 8, 3], // Cumartesi başlar
    [2027, 5, 10, 4], // Cumartesi başlar
    [2026, 3, 8, 5], // Ramazan Bayramı
    [2026, 3, 11, 6],
    [2026, 5, 8, 7], // Kurban Bayramı
    [2026, 5, 12, 8],
    [2026, 10, 8, 9], // 28 Ekim yarım gün
    [2026, 10, 14, 10],
    [2026, 12, 8, 11],
    [2027, 1, 9, 12],
  ];
  for (const [y, mo, n, seed] of cases) {
    it(`${y}-${mo}, ${n} kişi, tohum ${seed}`, async () => {
      // 2026-5, 12 kişi: Kurban Bayramı 27–31 Mayıs'ta 10 nöbet yeri 11 nöbetçiye yetmez → 4 günden uzun boşluk zorunlu;
      // bu vakada boşluk kuralı 'soft' (yalnızca azalt) çalışır, diğerlerinde 'hard'.
      const gapMode = y === 2026 && mo === 5 && n === 12 ? 'soft' : 'hard';
      const settings = S({ solverTimeMs: 600, nobetAttribution: seed % 2 ? 'startMonth' : 'split', mesaiDemandMode: seed % 3 ? 'min' : 'exact', gapMode });
      const cal = buildMonthCalendar(y, mo, [...getHolidays(y - 1), ...getHolidays(y), ...getHolidays(y + 1)], settings);
      const staff = team(n);
      if (n >= 9) staff[n - 1].canNobet = false;
      staff[1].leaves = [{ start: iso(y, mo, 6), end: iso(y, mo, 9) }];
      staff[2].requestsEnabled = true;
      staff[2].requests = [{ start: iso(y, mo, 20), end: iso(y, mo, 20) }];
      const prev: PrevMonthInfo = { nobetOnLastDay: ['s4'], nobetOnSecondLastDay: ['s5'] };
      const r = await run(cal, staff, settings, { seed, prev });
      if (!r.ok) throw new Error(JSON.stringify(r.diagnoses));
      const v = validateSchedule(cal, staff, r.cells, settings, prev);
      expect(v.filter((x) => x.severity === 'hard')).toEqual([]);
      expect(r.gunAsiriHardApplied).toBe(true);
      expect(countGA(cal, staff, r.cells, prev)).toBe(0);
      expect(checkHard(cal, staff, r.cells, settings, prev, {}, true)).toEqual([]);
      void dow;
    });
  }
});

// ---------------------------------------------------------------- gün aşırı fizibilite regresyonu
describe('solve — sert gün aşırı fizibilitesi (kullanıcı örneği, Kasım 2026)', () => {
  const DEM1: Settings['demandDefaults'] = {
    weekday: { nobet: 1, mesai: 3 },
    halfHoliday: { nobet: 1, mesai: 3 },
    saturday: { nobet: 1, mesai: 0 },
    sunday: { nobet: 1, mesai: 0 },
    holiday: { nobet: 1, mesai: 0 },
  };
  const novStaff = () => [
    mk('sabri'),
    mk('mehmetemin', { leaves: [{ start: '2026-11-09', end: '2026-11-13' }] }),
    mk('abdullah'),
    mk('fatmanur'),
    mk('gizem'),
    mk('sadiye', { canNobet: false, leaves: [{ start: '2026-11-30', end: '2026-11-30' }] }),
    mk('samed', { canNobet: false }),
  ];
  const prevs: PrevMonthInfo[] = [
    noPrev,
    { nobetOnLastDay: ['gizem'], nobetOnSecondLastDay: ['sabri'] },
    { nobetOnLastDay: ['mehmetemin'], nobetOnSecondLastDay: ['abdullah'] },
  ];
  for (const [k, prev] of prevs.entries()) {
    it(`hard modda ok:true, gün aşırı 0, kişi başı nöbet eşit (önceki ay durumu ${k + 1})`, async () => {
      const settings = S({ demandDefaults: DEM1, solverTimeMs: 1200 });
      const cal = buildMonthCalendar(2026, 11, [...getHolidays(2026), ...getHolidays(2027)], settings);
      const staff = novStaff();
      const r = okOf(await run(cal, staff, settings, { prev }));
      expect(r.gunAsiriHardApplied).toBe(true);
      expect(r.stats.gunAsiriTotal).toBe(0);
      expect(countGA(cal, staff, r.cells, prev)).toBe(0);
      expect(r.stats.nobetRange).toBe(0);
      expect(r.stats.persons.filter((p) => p.canNobet).map((p) => p.nobetCount)).toEqual([6, 6, 6, 6, 6]);
      expect(checkHard(cal, staff, r.cells, settings, prev, {}, true)).toEqual([]);
      expect(hasHardViolations(validateSchedule(cal, staff, r.cells, settings, prev))).toBe(false);
    });
  }
  it('her iki kurucu strateji (geri izleme, min-conflicts onarımı) tek başına da çözüm bulur', () => {
    const settings = S({ demandDefaults: DEM1 });
    const cal = buildMonthCalendar(2026, 11, [...getHolidays(2026), ...getHolidays(2027)], settings);
    for (const prev of prevs) {
      for (const seed of [1, 2, 3]) {
        const inp: SolveInput = { calendar: cal, staff: novStaff(), settings, prev, locks: {} };
        expect(__testNobetLayer(inp, 'repair', seed)).toBe(true);
        expect(__testNobetLayer(inp, 'dfs', seed)).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------- hafta sonu / tatil eşitliği
describe('solve — hafta sonu ve resmî tatil nöbet eşitliği', () => {
  const DEM1 = {
    weekday: { nobet: 1, mesai: 0 },
    halfHoliday: { nobet: 1, mesai: 0 },
    saturday: { nobet: 1, mesai: 0 },
    sunday: { nobet: 1, mesai: 0 },
    holiday: { nobet: 1, mesai: 0 },
  };
  it('equalizeWeekend: 8 hafta sonu günü, 4 kişi → herkes 2', async () => {
    for (const seed of [1, 2, 3]) {
      const settings = S({ demandDefaults: DEM1, equalizeWeekend: true });
      const cal = buildMonthCalendar(2026, 2, [], settings); // Şubat 2026: 4 Cmt + 4 Paz
      const staff = team(4);
      const r = okOf(await run(cal, staff, settings, { seed }));
      expect(r.stats.persons.map((p) => p.weekendNobetCount)).toEqual([2, 2, 2, 2]);
      expect(r.stats.nobetRange).toBeLessThanOrEqual(1);
      expect(checkHard(cal, staff, r.cells, settings, noPrev, {}, true)).toEqual([]);
    }
  });
  it('equalizeHoliday: 4 resmî tatil, 4 kişi → herkes 1', async () => {
    for (const seed of [1, 2]) {
      const settings = S({ demandDefaults: DEM1, equalizeHoliday: true });
      const hs = [hol('2026-02-03'), hol('2026-02-10'), hol('2026-02-17'), hol('2026-02-24')];
      const cal = buildMonthCalendar(2026, 2, hs, settings);
      const staff = team(4);
      const r = okOf(await run(cal, staff, settings, { seed }));
      expect(r.stats.persons.map((p) => p.holidayDutyCount)).toEqual([1, 1, 1, 1]);
      expect(checkHard(cal, staff, r.cells, settings, noPrev, {}, true)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------- kişiye özel nöbet sayısı
describe('solve — nobetOverrides', () => {
  it('yalnız-mesai personele o ay tam 2 nöbet; sayısı verilen kişi eşitlikten muaf', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(9);
    staff[8].canNobet = false; // s9: yalnız mesai
    const nobetOverrides = { s9: { count: 2 }, s1: { count: 1 }, s2: { count: 4, days: [10] } };
    const locks: Locks = { s2: { 10: 'NOBET' } };
    const r = okOf(await run(cal, staff, settings, { nobetOverrides, locks }));
    const by = (id: string) => r.stats.persons.find((p) => p.staffId === id)!;
    expect(by('s9').nobetCount).toBe(2);
    expect(by('s1').nobetCount).toBe(1);
    expect(by('s2').nobetCount).toBe(4);
    expect(r.cells.s2[10].t).toBe('NOBET');
    // diğer 6 kişi (s3..s8) kendi aralarında eşit
    const rest = ['s3', 's4', 's5', 's6', 's7', 's8'].map((id) => by(id).nobetCount);
    expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(1);
    expect(r.stats.nobetRange).toBe(Math.max(...rest) - Math.min(...rest));
    expect(checkHard(cal, staff.map((s) => (s.id === 's9' ? { ...s, canNobet: true } : s)), r.cells, settings, noPrev, locks, true)).toEqual([]);
    const v = validateSchedule(cal, staff, r.cells, settings, noPrev, nobetOverrides);
    expect(v.filter((x) => x.severity === 'hard')).toEqual([]);
    // override olmadan denetçi s9'un nöbetini ihlal sayar
    expect(validateSchedule(cal, staff, r.cells, settings, noPrev).some((x) => x.code === 'NOBET_NOT_ALLOWED')).toBe(true);
  });

  it('istenen sayı kilitlerden az ya da ulaşılamaz → ok:false', async () => {
    const settings = S();
    const cal = buildMonthCalendar(2026, 9, [], settings);
    const staff = team(8);
    const r1 = await run(cal, staff, settings, { nobetOverrides: { s1: { count: 1, days: [3, 9] } }, locks: { s1: { 3: 'NOBET', 9: 'NOBET' } } });
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.diagnoses[0].staffId).toBe('s1');
    const r2 = await run(cal, staff, settings, { nobetOverrides: { s1: { count: 25 } } });
    expect(r2.ok).toBe(false);
  });
});