import type { DateRange, ISODate } from './types';

const pad = (n: number) => (n < 10 ? '0' + n : '' + n);

export function iso(y: number, m: number, d: number): ISODate {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** UTC tabanlı: saat dilimi/yaz saati kaymalarından etkilenmez. */
export function toUTC(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function fromUTC(t: number): ISODate {
  const d = new Date(t);
  return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: ISODate, n: number): ISODate {
  return fromUTC(toUTC(date) + n * 86400000);
}

/** 0 = Pazar ... 6 = Cumartesi */
export function dow(date: ISODate): number {
  return new Date(toUTC(date)).getUTCDay();
}

export function isWeekend(date: ISODate): boolean {
  const w = dow(date);
  return w === 0 || w === 6;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function inRange(date: ISODate, r: DateRange): boolean {
  return date >= r.start && date <= r.end;
}

export function monthId(year: number, month: number): string {
  return `${year}-${pad(month)}`;
}

export function prevMonth(year: number, month: number): { year: number; month: number } {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

export function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** 'HH:MM' → saat (ondalık) */
export function parseHM(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return h + (m || 0) / 60;
}

/** Başlangıç-bitiş arası gerçek süre (saat). Bitiş başlangıçtan küçük/eşitse ertesi güne taşar. */
export function durationHours(start: string, end: string): number {
  const d = parseHM(end) - parseHM(start);
  return d > 0 ? d : d + 24;
}

/** 'HH:MM' + saat → 'HH:MM' */
export function addHours(hm: string, hours: number): string {
  const total = Math.round(((parseHM(hm) + hours) % 24) * 60);
  return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}
