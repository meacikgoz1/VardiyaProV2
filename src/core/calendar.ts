import { addDays, daysInMonth, dow, inRange, isWeekend, iso } from './dates';
import type {
  BlockReason,
  DayDemand,
  DayKind,
  Holiday,
  ISODate,
  LeaveWeekendRule,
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
  const rule: LeaveWeekendRule = {
    sides: settings.leaveWeekend ?? 'both',
    touch: settings.leaveWeekendTouch ?? 'nearest',
    ...(settings.leaveWeekendDuty && settings.leaveWeekendDuty !== 'both' ? { duty: settings.leaveWeekendDuty } : {}),
    ...(settings.fridayNobet === false ? { fridayNobet: false } : {}),
    ...(settings.fridayMesai === false ? { fridayMesai: false } : {}),
  };
  // Varsayılan kuralda alan hiç yazılmaz (takvim nesnesi önceki sürümlerle aynı kalır)
  const plain = rule.sides === 'both' && rule.touch === 'nearest' && Object.keys(rule).length === 2;
  const leaveWeekend = plain ? {} : { leaveWeekend: rule };
  return { year, month, daysInMonth: n, days, ...leaveWeekend };
}

const DEFAULT_LEAVE_WEEKEND: LeaveWeekendRule = { sides: 'both', touch: 'nearest' };

/** Bir izin döneminin öncesindeki ve sonrasındaki hafta sonu günleri (izin süresine dahil değildir). */
export function leaveAdjacentWeekendDates(leave: { start: ISODate; end: ISODate }, rule: LeaveWeekendRule = DEFAULT_LEAVE_WEEKEND): ISODate[] {
  const out: ISODate[] = [];
  const weekend = (date: ISODate) => dow(date) === 0 || dow(date) === 6;
  const adjacentOnly = rule.touch === 'adjacent';
  if (rule.sides === 'both' || rule.sides === 'before') {
    // Öncesi: başlangıçtan geriye doğru ilk Pazar'ı bul → o Pazar ve bir önceki Cumartesi
    let p = addDays(leave.start, -1);
    // izin hafta sonu günüyle başlıyorsa o günler zaten izin aralığında; yine de önceki hafta sonunu boşalt
    if (weekend(p) || !adjacentOnly) {
      while (!weekend(p)) p = addDays(p, -1);
      if (dow(p) === 0) out.push(addDays(p, -1), p);
      else out.push(p); // p Cumartesi: izin Pazar başlıyor
    }
  }
  if (rule.sides === 'both' || rule.sides === 'after') {
    // Sonrası: bitişten ileri doğru ilk Cumartesi → o Cumartesi ve Pazar
    let q = addDays(leave.end, 1);
    if (weekend(q) || !adjacentOnly) {
      while (!weekend(q)) q = addDays(q, 1);
      if (dow(q) === 6) out.push(q, addDays(q, 1));
      else out.push(q); // q Pazar: izin Cumartesi bitiyor
    }
  }
  return out;
}

/** Bir tarihin personel için engel nedeni (önceki ay dinlenmesi hariç). */
export function blockReasonForDate(staff: Staff, date: ISODate, rule?: LeaveWeekendRule): BlockReason | undefined {
  if (staff.pinnedWeekend?.includes(date)) return undefined;
  for (const l of staff.leaves) if (inRange(date, l)) return 'IZIN';
  if (staff.requestsEnabled) for (const r of staff.requests) if (inRange(date, r)) return 'ISTEK';
  if (isWeekend(date)) {
    for (const l of staff.leaves) if (leaveAdjacentWeekendDates(l, rule).includes(date)) return 'IZIN_HS';
  }
  if (weeklyBlocks(staff, date, 'weeklyOff')) return 'HAFTALIK';
  return undefined;
}

/** Haftalık kişisel kural bu tarihte geçerli mi (elle verilen/kilitlenen günde geçerli değildir) */
export function weeklyBlocks(staff: Staff, date: ISODate, rule: 'weeklyOff' | 'weeklyNoNobet'): boolean {
  if (!staff[rule]?.includes(dow(date))) return false;
  return !staff.liftedWeekly?.includes(date) && !staff.pinnedWeekend?.includes(date);
}

/** Gün kapalı değil ama izin çevresi kuralı yüzünden nöbet ya da mesai yazılamıyor mu? */
export function leaveDutyBan(staff: Staff, date: ISODate, rule?: LeaveWeekendRule): { nobet: boolean; mesai: boolean } {
  const ban = { nobet: false, mesai: false };
  if (!rule || staff.pinnedWeekend?.includes(date)) return ban;
  for (const l of staff.leaves) {
    if (rule.duty && isWeekend(date) && leaveAdjacentWeekendDates(l, { sides: 'both', touch: 'adjacent' }).includes(date)) {
      if (rule.duty === 'mesai') ban.nobet = true;
      if (rule.duty === 'nobet') ban.mesai = true;
    }
    if (rule.fridayNobet === false || rule.fridayMesai === false) {
      // Cuma: izin pazartesi ya da hafta sonu içinde başlıyorsa, ondan önceki cuma
      let f = addDays(l.start, -1);
      while (dow(f) === 0 || dow(f) === 6) f = addDays(f, -1);
      if (f === date && dow(f) === 5) {
        if (rule.fridayNobet === false) ban.nobet = true;
        if (rule.fridayMesai === false) ban.mesai = true;
      }
    }
  }
  return ban;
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
  const noNobet: Record<number, true> = {};
  const noMesai: Record<number, true> = {};
  for (const di of cal.days) {
    const r = blockReasonForDate(staff, di.date, cal.leaveWeekend);
    if (r) byDay[di.day] = r;
    else if (cal.leaveWeekend) {
      const ban = leaveDutyBan(staff, di.date, cal.leaveWeekend);
      if (ban.nobet) noNobet[di.day] = true;
      if (ban.mesai) noMesai[di.day] = true;
    }
    if (!r && weeklyBlocks(staff, di.date, 'weeklyNoNobet')) noNobet[di.day] = true;
  }
  if (!byDay[1] && prev.nobetOnLastDay.includes(staff.id)) byDay[1] = 'DINLENME_PREV';
  const nextFirst = addDays(cal.days[cal.daysInMonth - 1].date, 1);
  const nextReason = blockReasonForDate(staff, nextFirst, cal.leaveWeekend);
  return {
    byDay,
    // Haftalık boş gün bir önceki günün nöbetini engellemez (nöbet o sabah biter)
    nextMonthFirstDayBlocked: !!nextReason && nextReason !== 'HAFTALIK',
    ...(nextReason === 'IZIN_HS' ? { nextMonthFirstDayLeaveWeekend: true } : {}),
    ...(Object.keys(noNobet).length ? { noNobet } : {}),
    ...(Object.keys(noMesai).length ? { noMesai } : {}),
  };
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
