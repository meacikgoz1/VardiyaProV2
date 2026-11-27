/**
 * Adalet grupları — o ayın verisinden hesaplanır, kişi adı ya da gün içermez. Saf TypeScript.
 *
 * - Eşitlik grubu (nöbet sayısı, fazla mesai, uzun boşluk): nöbet tutan, o ay özel nöbet sayısı
 *   verilmemiş ve izin/istek/kurallar yüzünden ortalamanın belirgin altında kalmak zorunda OLMAYANLAR.
 * - Hafta sonu grubu: eşitlik grubundan, hafta sonu payını alabilecek kadar uygun hafta sonu günü olanlar.
 */
import { computeBlocks } from './calendar';
import type { MonthCalendar, NobetOverrides, PrevMonthInfo, Settings, Staff, StaffBlocks } from './types';

/** O gün nöbete başlanabilir mi (nöbet ertesi sabah biter: ertesi gün izin/istek olmamalı) */
export function canStartNobet(cal: MonthCalendar, blocks: StaffBlocks, settings: Settings, d: number): boolean {
  if (blocks.byDay[d] || blocks.noNobet?.[d]) return false;
  if (d < cal.daysInMonth) {
    const next = blocks.byDay[d + 1];
    return !(next === 'IZIN' || (next === 'IZIN_HS' && !settings.nobetBeforeLeaveWeekend) || next === 'ISTEK');
  }
  return !(blocks.nextMonthFirstDayBlocked && !(settings.nobetBeforeLeaveWeekend && blocks.nextMonthFirstDayLeaveWeekend));
}

/** Üst üste olmadan alınabilecek en çok nöbet */
function maxDuties(days: number[]): number {
  let count = 0;
  let last = -2;
  for (const d of days) {
    if (d - last >= 2) {
      count++;
      last = d;
    }
  }
  return count;
}

export function fairGroups(
  cal: MonthCalendar,
  staff: Staff[],
  settings: Settings,
  prev: PrevMonthInfo,
  overrides: NobetOverrides = {},
): { eq: Set<string>; weekend: Set<string> } {
  const fixed = (id: string) => (typeof overrides[id]?.count === 'number' ? Math.max(0, overrides[id].count!) : -1);
  const base = staff.filter((s) => s.active && s.canNobet && fixed(s.id) < 0);
  const open = new Map(
    base.map((s) => {
      const b = computeBlocks(s, cal, prev);
      return [s.id, cal.days.map((d) => d.day).filter((d) => canStartNobet(cal, b, settings, d))];
    }),
  );
  const total = cal.days.reduce((n, d) => n + d.demand.nobet, 0) - staff.reduce((n, s) => n + Math.max(0, fixed(s.id)), 0);
  const average = base.length ? Math.max(0, total) / base.length : 0;
  const eq = base.filter((s) => maxDuties(open.get(s.id)!) >= Math.floor(average) - 1);

  const weekendDay = (d: number) => (cal.days[d - 1].dow === 0 || cal.days[d - 1].dow === 6) && cal.days[d - 1].demand.nobet > 0;
  const weekendTotal = cal.days.reduce((n, d) => n + (weekendDay(d.day) ? d.demand.nobet : 0), 0);
  const share = eq.length ? Math.ceil(weekendTotal / eq.length) : 0;
  const weekend = eq.filter((s) => maxDuties(open.get(s.id)!.filter(weekendDay)) >= share);
  return { eq: new Set(eq.map((s) => s.id)), weekend: new Set(weekend.map((s) => s.id)) };
}
