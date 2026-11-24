import { describe, expect, it } from 'vitest';
import { getHolidays, HOLIDAY_SOURCE_NOTE } from './holidays';

const find = (list: ReturnType<typeof getHolidays>, d: string) => list.find((h) => h.date === d);

describe('getHolidays', () => {
  it('sabit tatiller her yıl bulunur', () => {
    for (const y of [2020, 2026, 2040]) {
      const l = getHolidays(y);
      for (const md of ['01-01', '04-23', '05-01', '05-19', '07-15', '08-30', '10-29']) {
        const h = find(l, `${y}-${md}`);
        expect(h, `${y}-${md}`).toBeDefined();
        expect(h!.half).toBe(false);
        expect(h!.kind).toBe('official');
      }
    }
  });

  it('28 Ekim yarım gündür', () => {
    const h = find(getHolidays(2026), '2026-10-28')!;
    expect(h.half).toBe(true);
    expect(h.kind).toBe('official');
  });

  it('tablo dışı yıl yalnızca sabit tatilleri döndürür', () => {
    expect(getHolidays(2040)).toHaveLength(8);
    expect(getHolidays(2020)).toHaveLength(8);
  });

  it('doğrulanmış yıllarda 3 Ramazan + 4 Kurban günü + 2 arife vardır', () => {
    for (const y of [2024, 2025, 2026, 2027]) {
      const l = getHolidays(y);
      expect(l.filter((h) => /Ramazan Bayramı \d\. Gün/.test(h.name))).toHaveLength(3);
      expect(l.filter((h) => /Kurban Bayramı \d\. Gün/.test(h.name))).toHaveLength(4);
      expect(l.filter((h) => h.kind === 'arife')).toHaveLength(2);
      expect(l.every((h) => !h.tentative)).toBe(true);
    }
  });

  it('bilinen tarihler', () => {
    expect(find(getHolidays(2026), '2026-03-20')!.name).toBe('Ramazan Bayramı 1. Gün');
    expect(find(getHolidays(2026), '2026-03-19')!.name).toBe('Ramazan Bayramı Arifesi');
    expect(find(getHolidays(2026), '2026-03-19')!.half).toBe(true);
    expect(find(getHolidays(2026), '2026-05-30')!.name).toBe('Kurban Bayramı 4. Gün');
    expect(find(getHolidays(2025), '2025-06-05')!.kind).toBe('arife');
    expect(find(getHolidays(2024), '2024-04-10')!.name).toBe('Ramazan Bayramı 1. Gün');
    expect(find(getHolidays(2027), '2027-03-09')!.name).toBe('Ramazan Bayramı 1. Gün');
  });

  it('2028 ve sonrası tahminidir', () => {
    const rel = getHolidays(2029).filter((h) => h.kind !== 'official');
    expect(rel.length).toBeGreaterThan(0);
    expect(rel.every((h) => h.tentative)).toBe(true);
    expect(getHolidays(2029).filter((h) => h.date === '2029-05-01')[0].tentative).toBe(false);
  });

  it('bir yılda iki Ramazan Bayramı (2033)', () => {
    const l = getHolidays(2033);
    expect(l.filter((h) => h.name.startsWith('Ramazan Bayramı') && h.kind === 'religious')).toHaveLength(6);
  });

  it('çakışmada tam gün kalır ve adlar birleşir (19 Mayıs 2027 Kurban 4. gün)', () => {
    const h = find(getHolidays(2027), '2027-05-19')!;
    expect(h.half).toBe(false);
    expect(h.name).toContain(' / ');
    expect(h.name).toContain('Kurban Bayramı 4. Gün');
    expect(h.name).toContain('Gençlik');
  });

  it('çakışmada yarım gün tam günle birleşir (arife 1 Ocak 2033)', () => {
    const h = find(getHolidays(2033), '2033-01-01')!;
    expect(h.half).toBe(false);
    expect(h.name).toContain('Yılbaşı');
    expect(h.name).toContain('Arifesi');
  });

  it('düzenlemeler: removed ve added', () => {
    const base = getHolidays(2026);
    const edited = getHolidays(2026, {
      removed: ['2026-05-01', '2026-03-20'],
      added: [
        { date: '2026-12-31', name: 'Ek Tatil', half: false, kind: 'official', tentative: false },
        { date: '2026-04-23', name: 'Değişti', half: true, kind: 'official', tentative: false },
      ],
    });
    expect(find(edited, '2026-05-01')).toBeUndefined();
    expect(find(edited, '2026-03-20')).toBeUndefined();
    expect(find(edited, '2026-12-31')!.name).toBe('Ek Tatil');
    expect(find(edited, '2026-04-23')!.name).toBe('Değişti');
    expect(edited.length).toBe(base.length - 2 + 1);
  });

  it('sıralı ve tarihler tekil', () => {
    for (const y of [2024, 2026, 2027, 2033, 2035, 2050]) {
      const l = getHolidays(y);
      const dates = l.map((h) => h.date);
      expect(dates).toEqual([...dates].sort());
      expect(new Set(dates).size).toBe(dates.length);
    }
  });

  it('kaynak notu Türkçe ve doludur', () => {
    expect(HOLIDAY_SOURCE_NOTE).toContain('Diyanet');
  });
});
