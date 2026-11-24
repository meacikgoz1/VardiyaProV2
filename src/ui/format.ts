/** Yerele duyarlı tarih biçimleri (Intl). Çekirdekteki Türkçe MONTHS_TR yerine UI'da bunlar kullanılır. */
import type { Locale } from '../i18n';

const tag = (l: Locale) => (l === 'en' ? 'en-US' : 'tr-TR');
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d, 12));

/** "Aralık 2026" / "December 2026" */
export function fmtMonthYear(y: number, m: number, l: Locale): string {
  const s = new Intl.DateTimeFormat(tag(l), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(y, m, 1));
  return s.charAt(0).toLocaleUpperCase(tag(l)) + s.slice(1);
}

/** "Aralık" / "December" */
export function fmtMonth(y: number, m: number, l: Locale): string {
  const s = new Intl.DateTimeFormat(tag(l), { month: 'long', timeZone: 'UTC' }).format(utc(y, m, 1));
  return s.charAt(0).toLocaleUpperCase(tag(l)) + s.slice(1);
}

/** "12 Aralık, Cumartesi" / "Saturday, December 12" */
export function fmtDayLong(y: number, m: number, d: number, l: Locale): string {
  const date = utc(y, m, d);
  if (l === 'en') return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date);
  const dm = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
  const wd = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', timeZone: 'UTC' }).format(date);
  return `${dm}, ${wd}`;
}

/** "12 Ara" / "Dec 12" */
export function fmtDayShort(y: number, m: number, d: number, l: Locale): string {
  return new Intl.DateTimeFormat(tag(l), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utc(y, m, d));
}

/** Haftanın günü kısaltması: "Pt" / "Mo" (0 = Pazar) */
export function fmtWeekdayShort(y: number, m: number, d: number, l: Locale): string {
  const s = new Intl.DateTimeFormat(tag(l), { weekday: 'short', timeZone: 'UTC' }).format(utc(y, m, d));
  return s.slice(0, 2);
}

/** "12.450 ₺" / "₺12,450" — kuruşsuz */
export function fmtMoney(v: number, l: Locale): string {
  return new Intl.NumberFormat(tag(l), { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(v);
}

/** Saat: "176" / "176,5" */
export function fmtHours(v: number, l: Locale): string {
  return new Intl.NumberFormat(tag(l), { maximumFractionDigits: 1 }).format(v);
}
