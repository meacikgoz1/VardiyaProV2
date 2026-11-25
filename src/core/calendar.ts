import { addDays, daysInMonth, dow, inRange, isWeekend, iso } from './dates';
import type {
  BlockReason,
  DayDemand,
  DayKind,
  Holiday,
  ISODate,
  MonthCalendar,
  PrevMonthInfo,
  Settings,
  Staff,
  StaffBlocks,
} from './types';

/**
 * Ay takvimini kurar. `holidays`: o yılı (ve komşu yılları) kapsayan tatil listesi
 * (bkz. holidays.ts → getHolidays). Hafta sonuna denk gelen tatilde gün türü
 * 'holiday' olur (tam tatil); yarım tatil hafta sonuna denk gelirse hafta sonu sayılır.
 */
export function buildMonthCalendar(
  year: number,
  month: number,
  holidays: Holiday[],
  settings: Settings,
  demandOverrides: Record<number, DayDemand> = {},
): MonthCalendar {
  const n = daysInMonth(year, month);
  const byDate = new Map<ISODate, Holiday>();
  for (const h of holidays) {
    const ex = byDate.get(h.date);
    // Aynı güne tam + yarım denk gelirse tam tatil kazanır
    if (!ex || (ex.half && !h.half)) byDate.set(h.date, h);
  }
  const days = [];
  for (let d = 1; d <= n; d++) {
    const date = iso(year, month, d);
    const w = dow(date);
    const hol = byDate.get(date);
    let kind: DayKind;
    if (hol && !hol.half) kind = 'holiday';
    else if (w === 6) kind = 'saturday';
    else if (w === 0) kind = 'sunday';
    else if (hol && hol.half) kind = 'halfHoliday';
    else kind = 'weekday';
    const targetHours =
      kind === 'weekday' ? settings.dailyNormalHours : kind === 'halfHoliday' ? settings.halfDayHours : 0;
    const byDow = kind === 'weekday' || kind === 'saturday' || kind === 'sunday' ? settings.dowDemand?.[w] : undefined;
    const demand = demandOverrides[d] ?? byDow ?? settings.demandDefaults[kind];
    days.push({ day: d, date, dow: w, kind, holiday: hol, demand: { ...demand }, targetHours });
  }
  return { year, month, daysInMonth: n, days };
}

/** Bir izin döneminin öncesindeki ve sonrasındaki hafta sonu günleri (izin süresine dahil değildir). */
export function leaveAdjacentWeekendDates(leave: { start: ISODate; end: ISODate }): ISODate[] {
  const out: ISODate[] = [];
  // Öncesi: başlangıçtan geriye doğru ilk Pazar'ı bul → o Pazar ve bir önceki Cumartesi
  let p = addDays(leave.start, -1);
  // izin hafta sonu günüyle başlıyorsa o günler zaten izin aralığında; yine de önceki hafta sonunu boşalt
  while (dow(p) !== 0 && dow(p) !== 6) p = addDays(p, -1);
  if (dow(p) === 0) out.push(addDays(p, -1), p);
  else out.push(p); // p Cumartesi: izin Pazar başlıyor
  // Sonrası: bitişten ileri doğru ilk Cumartesi → o Cumartesi ve Pazar
  let q = addDays(leave.end, 1);
  while (dow(q) !== 0 && dow(q) !== 6) q = addDays(q, 1);
  if (dow(q) === 6) out.push(q, addDays(q, 1));
  else out.push(q); // q Pazar: izin Cumartesi bitiyor
  return out;
}

/** Bir tarihin personel için engel nedeni (önceki ay dinlenmesi hariç). */
export function blockReasonForDate(staff: Staff, date: ISODate): BlockReason | undefined {
  if (staff.pinnedWeekend?.includes(date)) return undefined;
  for (const l of staff.leaves) if (inRange(date, l)) return 'IZIN';
  if (staff.requestsEnabled) for (const r of staff.requests) if (inRange(date, r)) return 'ISTEK';
  if (isWeekend(date)) {
    for (const l of staff.leaves) if (leaveAdjacentWeekendDates(l).includes(date)) return 'IZIN_HS';
  }
  return undefined;
}

/**
 * Personelin ay içindeki kesin engelleri.
 * - IZIN: yıllık izin günü
 * - IZIN_HS: izin öncesi/sonrası hafta sonu
 * - ISTEK: boş gün talebi
 * - DINLENME_PREV: önceki ayın son günündeki nöbetin dinlenmesi (ayın 1'i)
 */
export function computeBlocks(staff: Staff, cal: MonthCalendar, prev: PrevMonthInfo): StaffBlocks {
  const byDay: Record<number, BlockReason> = {};
  for (const di of cal.days) {
    const r = blockReasonForDate(staff, di.date);
    if (r) byDay[di.day] = r;
  }
  if (!byDay[1] && prev.nobetOnLastDay.includes(staff.id)) byDay[1] = 'DINLENME_PREV';
  const nextFirst = addDays(cal.days[cal.daysInMonth - 1].date, 1);
  const nextReason = blockReasonForDate(staff, nextFirst);
  return { byDay, nextMonthFirstDayBlocked: !!nextReason, ...(nextReason === 'IZIN_HS' ? { nextMonthFirstDayLeaveWeekend: true } : {}) };
}

/** Hedeften düşen yıllık izin günleri: izin aralığındaki, hedefe katkısı > 0 olan günler. */
export function leaveTargetDays(staff: Staff, cal: MonthCalendar): number[] {
  const out: number[] = [];
  for (const di of cal.days) {
    if (di.targetHours <= 0) continue;
    if (staff.leaves.some((l) => inRange(di.date, l))) out.push(di.day);
  }
  return out;
}
