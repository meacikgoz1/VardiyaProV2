import type { Cells, DayInfo, MonthCalendar, PersonStats, ScheduleStats } from '../core/types';

export const COLORS = {
  yellow: 'FFFFFF00',
  halfYellow: 'FFFFF2CC',
  nobet: 'FFF4B183',
  izin: 'FFC6E0B4',
  header: 'FFD9D9D9',
  white: 'FFFFFFFF',
  pos: 'FFC0504D',
  neg: 'FF4F81BD',
} as const;

/** Gün sütununun zemin rengi (ARGB) ya da undefined (beyaz). */
export function dayFill(di: DayInfo): string | undefined {
  if (di.kind === 'saturday' || di.kind === 'sunday' || di.kind === 'holiday') return COLORS.yellow;
  if (di.kind === 'halfHoliday') return COLORS.halfYellow;
  return undefined;
}

export interface LeaveRun {
  from: number;
  to: number;
}

/** Ay içindeki ardışık IZIN günü blokları (yalnızca hücre türüne göre). */
export function leaveRuns(cal: MonthCalendar, row: Record<number, { t: string }> | undefined): LeaveRun[] {
  const runs: LeaveRun[] = [];
  let start = 0;
  for (let d = 1; d <= cal.daysInMonth + 1; d++) {
    const isIzin = d <= cal.daysInMonth && row?.[d]?.t === 'IZIN';
    if (isIzin && !start) start = d;
    if (!isIzin && start) {
      runs.push({ from: start, to: d - 1 });
      start = 0;
    }
  }
  return runs;
}

/** Hücre metni: nöbet "08:30\n08:30", mesai "08:30\n16:30" (iki satır). */
export function dayText(
  cells: Cells,
  staffId: string,
  day: number,
  s: { nobetStart: string; mesaiStart: string; mesaiEnd: string },
): string {
  const t = cells[staffId]?.[day]?.t;
  return t === 'NOBET' ? `${s.nobetStart}\n${s.nobetStart}` : t === 'MESAI' ? `${s.mesaiStart}\n${s.mesaiEnd}` : '';
}

export function countDay(cells: Cells, staffIds: string[], day: number, t: 'NOBET' | 'MESAI'): number {
  let n = 0;
  for (const id of staffIds) if (cells[id]?.[day]?.t === t) n++;
  return n;
}

export function statOf(stats: ScheduleStats, id: string): PersonStats | undefined {
  return stats.persons.find((p) => p.staffId === id);
}

/** Fazla mesai sütunu: açık varsa negatif. */
export function netOvertime(p: PersonStats | undefined): number {
  if (!p) return 0;
  return p.deficit > 0 ? -p.deficit : p.overtime;
}

export const TR_ASCII: Record<string, string> = { İ: 'I', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O', Ç: 'C' };

export function formatDateTR(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
