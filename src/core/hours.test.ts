import { describe, expect, it } from 'vitest';
import { buildMonthCalendar, computeBlocks } from './calendar';
import { buildCells, computeStats, mesaiHours, nobetParts, recomputeDerivedCells, targetInfo } from './hours';
import type { Cells, CellType, Holiday, PrevMonthInfo, Settings, Staff, StaffBlocks } from './types';
import { DEFAULT_SETTINGS } from './types';

const hol = (date: string, half = false): Holiday => ({ date, name: 'T', half, kind: half ? 'arife' : 'official', tentative: false });
const staffOf = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});
const noPrev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
const S: Settings = { ...DEFAULT_SETTINGS };

/** gün → tip haritasından hücre tablosu */
function cellsFrom(n: number, rows: Record<string, Record<number, CellType>>): Cells {
  const out: Cells = {};
  for (const [id, r] of Object.entries(rows)) {
    out[id] = {};
    for (let d = 1; d <= n; d++) out[id][d] = { t: r[d] ?? 'BOS' };
  }
  return out;
}

describe('saat yardımcıları', () => {
  it('mesai ve yarım gün süresi', () => {
    const cal = buildMonthCalendar(2026, 10, [hol('2026-10-28', true), hol('2026-10-29')], S);
    expect(mesaiHours(cal.days[0], S)).toBe(8);
    expect(cal.days[27].kind).toBe('halfHoliday');
    expect(mesaiHours(cal.days[27], S)).toBe(4);
    expect(cal.days[28].kind).toBe('holiday');
  });

  it('nöbet kredisinin d / d+1 bölünmesi (08:30)', () => {
    expect(nobetParts(S)).toEqual({ total: 1440, first: 930, second: 510 });
  });

  it('hedef: 176 saat, 5 hafta içi izin → 136 saat; izne bitişik hafta sonları hedefi düşürmez', () => {
    const cal = buildMonthCalendar(2026, 6, [], S); // Haziran 2026: 22 iş günü
    const st = staffOf('a', { leaves: [{ start: '2026-06-08', end: '2026-06-12' }] });
    const ti = targetInfo(st, cal);
    expect(ti.baseTargetMin / 60).toBe(176);
    expect(ti.leaveDays).toBe(5);
    expect(ti.targetMin / 60).toBe(136);
    const b = computeBlocks(st, cal, noPrev);
    expect(b.byDay[6]).toBe('IZIN_HS');
    expect(b.byDay[14]).toBe('IZIN_HS');
  });
});

describe('computeStats', () => {
  const cal = buildMonthCalendar(2026, 6, [], S);
  const a = staffOf('a', { leaves: [{ start: '2026-06-08', end: '2026-06-12' }] });

  it('fazla mesai: hedef 136, çalışılan 160 → +24; 128 → −8', () => {
    // 5 nöbet (120) + 5 mesai (40) = 160
    const r1: Record<number, CellType> = { 1: 'NOBET', 3: 'NOBET', 16: 'NOBET', 18: 'NOBET', 20: 'NOBET', 22: 'MESAI', 23: 'MESAI', 24: 'MESAI', 25: 'MESAI', 26: 'MESAI' };
    for (let d = 8; d <= 12; d++) r1[d] = 'IZIN';
    const st1 = computeStats(cal, [a], cellsFrom(30, { a: r1 }), S, noPrev).persons[0];
    expect(st1.target).toBe(136);
    expect(st1.totalHours).toBe(160);
    expect(st1.net).toBe(24);
    expect(st1.overtime).toBe(24);
    expect(st1.deficit).toBe(0);
    // 4 nöbet (96) + 4 mesai (32) = 128
    const r2: Record<number, CellType> = { 1: 'NOBET', 3: 'NOBET', 16: 'NOBET', 18: 'NOBET', 22: 'MESAI', 23: 'MESAI', 24: 'MESAI', 25: 'MESAI' };
    const st2 = computeStats(cal, [a], cellsFrom(30, { a: r2 }), S, noPrev).persons[0];
    expect(st2.totalHours).toBe(128);
    expect(st2.net).toBe(-8);
    expect(st2.overtime).toBe(0);
    expect(st2.deficit).toBe(8);
  });

  it('boş gün, hafta sonu nöbet, gün aşırı (ay geçişi dahil)', () => {
    const b = staffOf('b');
    const prev: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: ['b'] };
    // 1 Haz Pzt nöbet (önceki ayın 30'u nöbet → gün aşırı), 3 nöbet (gün aşırı), 6 Cmt nöbet
    const cells = cellsFrom(30, { b: { 1: 'NOBET', 2: 'DINLENME', 3: 'NOBET', 4: 'DINLENME', 6: 'NOBET', 7: 'DINLENME', 10: 'MESAI' } });
    const s = computeStats(cal, [b], cells, S, prev).persons[0];
    expect(s.gunAsiriCount).toBe(2);
    expect(s.weekendNobetCount).toBe(1);
    expect(s.freeDays).toBe(30 - 4);
    // hafta sonu: 6 Cmt 15.5 + 7 Paz 8.5 = 24
    expect(s.weekendHours).toBe(24);
  });

  it('nöbet–boş–mesai sayımı (ay başı dahil)', () => {
    const u = staffOf('u');
    const v = staffOf('v');
    const prev: PrevMonthInfo = { nobetOnLastDay: ['v'], nobetOnSecondLastDay: ['u'] };
    // u: önceki ayın sondan bir önceki günü nöbet → 1'i mesai (sayılır); 4 nöbet → 6 mesai (sayılır); 10 nöbet → 12 boş
    // v: önceki ayın son günü nöbet → 1 dinlenme, 2 mesai (sayılır); 15 nöbet → 18 mesai (sayılmaz)
    const cells = cellsFrom(30, {
      u: { 1: 'MESAI', 4: 'NOBET', 5: 'DINLENME', 6: 'MESAI', 10: 'NOBET', 11: 'DINLENME' },
      v: { 1: 'DINLENME', 2: 'MESAI', 15: 'NOBET', 16: 'DINLENME', 18: 'MESAI' },
    });
    const st = computeStats(cal, [u, v], cells, S, prev);
    expect(st.persons[0].restThenMesaiCount).toBe(2);
    expect(st.persons[1].restThenMesaiCount).toBe(1);
    expect(st.restThenMesaiTotal).toBe(3);
    expect(st.gunAsiriTotal).toBe(0);
  });

  it("'startMonth' ve 'split' ay sınırı; çift sayım yok", () => {
    // Temmuz 2026: 31 Cuma, ertesi gün Cumartesi
    const cj = buildMonthCalendar(2026, 7, [], S);
    const x = staffOf('x');
    const prev: PrevMonthInfo = { nobetOnLastDay: ['x'], nobetOnSecondLastDay: [] };
    const cells = cellsFrom(31, { x: { 1: 'DINLENME', 31: 'NOBET', 2: 'MESAI' } });
    const sm = computeStats(cj, [x], cells, S, prev).persons[0];
    expect(sm.nobetHours).toBe(24);
    expect(sm.totalHours).toBe(32);
    expect(sm.weekendHours).toBe(8.5); // 1 Ağu Cmt'ye düşen kısım
    const sp = computeStats(cj, [x], cells, { ...S, nobetAttribution: 'split' }, prev).persons[0];
    // 31'in d kısmı 15.5 + önceki aydan taşan 8.5 = 24
    expect(sp.nobetHours).toBe(24);
    expect(sp.totalHours).toBe(32);
    expect(sp.weekendHours).toBe(0);
    // ardışık iki ay split toplamı = 2 nöbet × 24 (çift sayım yok)
    const ca = buildMonthCalendar(2026, 8, [], S);
    const next = computeStats(ca, [x], cellsFrom(31, { x: { 1: 'DINLENME' } }), { ...S, nobetAttribution: 'split' }, prev).persons[0];
    expect(next.nobetHours).toBe(8.5);
  });

  it('tatil saatleri: tam tatil tümü, yarım tatil halfDayHours üstü', () => {
    const c = buildMonthCalendar(2026, 10, [hol('2026-10-28', true), hol('2026-10-29')], S);
    const y = staffOf('y');
    const z = staffOf('z');
    const cells = cellsFrom(31, { y: { 28: 'NOBET', 29: 'DINLENME' }, z: { 28: 'MESAI', 29: 'NOBET', 30: 'DINLENME' } });
    const st = computeStats(c, [y, z], cells, S, noPrev);
    // y: 28'de 15.5 → 11.5 tatil; 29'da 8.5 tatil → 20
    expect(st.persons[0].holidayHours).toBe(20);
    // z: 28 mesai 4 → 0; 29 nöbet 15.5 tatil
    expect(st.persons[1].holidayHours).toBe(15.5);
    expect(st.persons[1].mesaiHours).toBe(4);
    expect(st.persons[1].holidayDutyCount).toBe(1);
    expect(st.totalNobet).toBe(2);
    expect(st.overtimeRange).toBe(minus(st.persons[0].net, st.persons[1].net));
  });

  it('toplu alanlar: nöbet aralığı yalnız nöbet tutabilenler, std popülasyon', () => {
    const p1 = staffOf('p1');
    const p2 = staffOf('p2');
    const q = staffOf('q', { canNobet: false });
    const cells = cellsFrom(30, { p1: { 1: 'NOBET' }, p2: { 1: 'NOBET', 3: 'NOBET' }, q: { 1: 'MESAI' } });
    const st = computeStats(cal, [p1, p2, q], cells, S, noPrev);
    expect(st.nobetRange).toBe(1);
    expect(st.mesaiRange).toBe(1);
    const nets = st.persons.map((p) => p.net);
    const mean = nets.reduce((s, v) => s + v, 0) / 3;
    const std = Math.sqrt(nets.reduce((s, v) => s + (v - mean) ** 2, 0) / 3);
    expect(st.overtimeStd).toBeCloseTo(std, 2);
    expect(st.overtimeRange).toBe(Math.max(...nets) - Math.min(...nets));
    // p2'ye bu ay için nöbet sayısı istendiyse nöbet eşitliğinden muaf
    expect(computeStats(cal, [p1, p2, q], cells, S, noPrev, { p2: { count: 2 } }).nobetRange).toBe(0);
  });
});

const minus = (a: number, b: number) => Math.abs(a - b);

describe('buildCells / recomputeDerivedCells', () => {
  const cal = buildMonthCalendar(2026, 6, [hol('2026-06-17')], S);
  const a = staffOf('a', { leaves: [{ start: '2026-06-08', end: '2026-06-12' }] });
  const r = staffOf('r', { requestsEnabled: true, requests: [{ start: '2026-06-03', end: '2026-06-03' }] });
  const prev: PrevMonthInfo = { nobetOnLastDay: ['r'], nobetOnSecondLastDay: [] };
  const blocks: Record<string, StaffBlocks> = { a: computeBlocks(a, cal, prev), r: computeBlocks(r, cal, prev) };

  it('türetilmiş hücreler ve kilit bayrağı', () => {
    const cells = buildCells(cal, [a, r], { a: { 1: 'NOBET', 20: 'MESAI' }, r: { 4: 'NOBET' } }, blocks, { a: { 1: 'NOBET', 3: 'BOS' } });
    expect(cells.a[1]).toEqual({ t: 'NOBET', locked: true });
    expect(cells.a[2].t).toBe('DINLENME');
    expect(cells.a[3]).toEqual({ t: 'BOS', locked: true });
    expect(cells.a[6]).toEqual({ t: 'BOS', leaveWeekend: true });
    expect(cells.a[8].t).toBe('IZIN');
    expect(cells.a[17].t).toBe('TATIL');
    expect(cells.a[20].t).toBe('MESAI');
    expect(cells.r[1].t).toBe('DINLENME'); // önceki ay son gün nöbeti
    expect(cells.r[3].t).toBe('ISTEK');
    expect(cells.r[5].t).toBe('DINLENME');
    expect(cells.r[6].t).toBe('BOS');
  });

  it('elle düzenleme sonrası yeniden türetme', () => {
    const cells = buildCells(cal, [a, r], { a: { 1: 'NOBET' }, r: { 4: 'NOBET' } }, blocks, { a: { 1: 'NOBET' } });
    // r'nin nöbetini 4'ten 14'e taşı (kullanıcı düzenlemesi)
    cells.r[4] = { t: 'BOS' };
    cells.r[14] = { t: 'NOBET', locked: true };
    const out = recomputeDerivedCells(cal, [a, r], cells, prev);
    expect(out.r[5].t).toBe('BOS');
    expect(out.r[15]).toEqual({ t: 'DINLENME' });
    expect(out.r[14]).toEqual({ t: 'NOBET', locked: true });
    expect(out.a[1]).toEqual({ t: 'NOBET', locked: true });
    expect(out.a[2].t).toBe('DINLENME');
    expect(out.r[1].t).toBe('DINLENME');
    expect(out.a[17].t).toBe('TATIL');
  });
});
