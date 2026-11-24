import { addDays } from './dates';
import type { Holiday, HolidayEdits, ISODate } from './types';

/**
 * Türkiye resmî tatilleri.
 *
 * Sabit tatiller her yıl aynı tarihtedir. Dinî bayramlar (Hicrî takvim) tablo olarak tutulur.
 * Tablodaki değerler 1. bayram gününü (arife bir gün öncesidir) gösterir.
 */

export const HOLIDAY_SOURCE_NOTE =
  'Sabit tatiller 2429 sayılı Kanun ve 2859 sayılı Kanun uyarınca alınmıştır. Dinî bayram tarihleri: ' +
  '2024–2027 için Diyanet İşleri Başkanlığı dinî günler takvimi ve Resmî Gazete/basında yayımlanan ' +
  'resmî tatil listeleri (2027 için Diyanet\'in Ağustos 2026\'da duyurduğu 2027 takvimi), ' +
  'Vikipedi "Ramazan Bayramı" ve timeanddate.com ile karşılaştırılarak doğrulanmıştır. ' +
  '2028 ve sonrası için Diyanet henüz kesin takvim yayımlamamıştır; tarihler astronomik hesap ve ' +
  'timeanddate.com / Diyanet kaynaklı yayınlarla çapraz kontrol edilmiş TAHMİNİ değerlerdir ' +
  've kesinleşince değişebilir (bu yıllar "tahmini" olarak işaretlenir).';

/** Bu yıla kadar (dahil) Diyanet/Resmî Gazete ile kesinleşmiş sayılır; sonrası tahminidir. */
export const HOLIDAY_FINAL_UNTIL_YEAR = 2027;

/** Ramazan Bayramı 1. gün (3 gün sürer; arife bir gün önce). Bir takvim yılında iki kez olabilir. */
const RAMAZAN_FIRST_DAYS: ISODate[] = [
  '2024-04-10',
  '2025-03-30',
  '2026-03-20',
  '2027-03-09',
  '2028-02-26',
  '2029-02-14',
  '2030-02-04',
  '2031-01-24',
  '2032-01-14',
  '2033-01-02',
  '2033-12-23',
  '2034-12-12',
  '2035-12-01',
];

/** Kurban Bayramı 1. gün (4 gün sürer; arife bir gün önce). */
const KURBAN_FIRST_DAYS: ISODate[] = [
  '2024-06-16',
  '2025-06-06',
  '2026-05-27',
  '2027-05-16',
  '2028-05-05',
  '2029-04-24',
  '2030-04-13',
  '2031-04-02',
  '2032-03-22',
  '2033-03-11',
  '2034-03-01',
  '2035-02-18',
];

const TABLE_MIN_YEAR = 2024;
const TABLE_MAX_YEAR = 2035;

function fixedHolidays(year: number): Holiday[] {
  const mk = (md: string, name: string, half = false): Holiday => ({
    date: `${year}-${md}`,
    name,
    half,
    kind: 'official',
    tentative: false,
  });
  return [
    mk('01-01', 'Yılbaşı'),
    mk('04-23', 'Ulusal Egemenlik ve Çocuk Bayramı'),
    mk('05-01', 'Emek ve Dayanışma Günü'),
    mk('05-19', "Atatürk'ü Anma, Gençlik ve Spor Bayramı"),
    mk('07-15', 'Demokrasi ve Millî Birlik Günü'),
    mk('08-30', 'Zafer Bayramı'),
    mk('10-28', 'Cumhuriyet Bayramı Arifesi', true),
    mk('10-29', 'Cumhuriyet Bayramı'),
  ];
}

function bayram(
  first: ISODate,
  label: string,
  days: number,
  tentative: boolean,
): Holiday[] {
  const out: Holiday[] = [
    { date: addDays(first, -1), name: `${label} Arifesi`, half: true, kind: 'arife', tentative },
  ];
  for (let i = 0; i < days; i++) {
    out.push({
      date: addDays(first, i),
      name: `${label} ${i + 1}. Gün`,
      half: false,
      kind: 'religious',
      tentative,
    });
  }
  return out;
}

function religiousHolidays(year: number): Holiday[] {
  if (year < TABLE_MIN_YEAR || year > TABLE_MAX_YEAR) return [];
  const all: Holiday[] = [];
  for (const f of RAMAZAN_FIRST_DAYS) {
    const tentative = Number(f.slice(0, 4)) > HOLIDAY_FINAL_UNTIL_YEAR;
    all.push(...bayram(f, 'Ramazan Bayramı', 3, tentative));
  }
  for (const f of KURBAN_FIRST_DAYS) {
    const tentative = Number(f.slice(0, 4)) > HOLIDAY_FINAL_UNTIL_YEAR;
    all.push(...bayram(f, 'Kurban Bayramı', 4, tentative));
  }
  const prefix = `${year}-`;
  return all.filter((h) => h.date.startsWith(prefix));
}

/** Aynı tarihe düşen tatilleri birleştirir: tam gün kazanır, adlar ' / ' ile birleşir. */
function mergeSameDate(list: Holiday[]): Holiday[] {
  const byDate = new Map<ISODate, Holiday>();
  for (const h of list) {
    const ex = byDate.get(h.date);
    if (!ex) {
      byDate.set(h.date, { ...h });
      continue;
    }
    const names = ex.name === h.name ? ex.name : `${ex.name} / ${h.name}`;
    if (ex.half && !h.half) {
      byDate.set(h.date, { ...h, name: `${h.name} / ${ex.name}` });
    } else {
      byDate.set(h.date, { ...ex, name: names, tentative: ex.tentative || h.tentative });
    }
  }
  return [...byDate.values()];
}

export function getHolidays(year: number, edits?: HolidayEdits | null): Holiday[] {
  let list = mergeSameDate([...fixedHolidays(year), ...religiousHolidays(year)]);
  if (edits) {
    const removed = new Set(edits.removed);
    list = list.filter((h) => !removed.has(h.date));
    const map = new Map<ISODate, Holiday>(list.map((h) => [h.date, h]));
    for (const a of edits.added) map.set(a.date, { ...a });
    list = [...map.values()];
  }
  return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
