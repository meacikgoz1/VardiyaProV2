import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildMonthCalendar } from '../core/calendar';
import { DEFAULT_SETTINGS } from '../core/types';
import type { Cells, Holiday, PersonStats, ScheduleStats, Staff } from '../core/types';
import { buildScheduleWorkbook, excelFileName } from './excel';
import { buildReportHtml } from './reportHtml';

const holidays: Holiday[] = [
  { date: '2026-11-11', name: 'Test Bayramı', half: false, kind: 'official', tentative: false },
];
const settings = DEFAULT_SETTINGS;
const cal = buildMonthCalendar(2026, 11, holidays, settings);

const mk = (id: string, name: string, canNobet: boolean): Staff => ({
  id, name, active: true, canNobet, leaves: [], requestsEnabled: false, requests: [], createdAt: '',
});
const staff = [{ ...mk('a', 'Ayşe <Yılmaz> & Co', true), note: 'Birim Sorumlusu' }, mk('b', 'Bora Demir', true), mk('c', 'Cem Kaya', false)];

const cells: Cells = { a: {}, b: {}, c: {} };
for (let d = 1; d <= 30; d++) {
  const wk = cal.days[d - 1].kind === 'weekday';
  cells.a[d] = { t: d === 10 || d === 12 ? 'NOBET' : wk ? 'MESAI' : 'BOS' };
  cells.b[d] = { t: d >= 2 && d <= 6 ? 'IZIN' : d === 9 ? 'NOBET' : wk ? 'MESAI' : 'BOS' };
  cells.c[d] = { t: wk ? 'MESAI' : 'BOS' };
}

const ps = (id: string, name: string, o: Partial<PersonStats>): PersonStats => ({
  staffId: id, name, canNobet: true, nobetCount: 0, nobetHours: 0, mesaiCount: 0, mesaiHours: 0,
  weekendHours: 0, holidayHours: 0, totalHours: 0, baseTarget: 176, leaveDays: 0, leaveHours: 0,
  target: 176, net: 0, overtime: 0, deficit: 0, freeDays: 0, freeWeekendDays: 0, gunAsiriCount: 0, restThenMesaiCount: 0,
  weekendNobetCount: 0, holidayDutyCount: 0, maxGap: 0, longGapCount: 0, ...o,
});
const stats: ScheduleStats = {
  persons: [
    ps('a', 'Ayşe', { nobetCount: 2, nobetHours: 48, mesaiCount: 15, mesaiHours: 120, overtime: 8, net: 8, freeDays: 3, target: 160, totalHours: 168 }),
    ps('b', 'Bora', { nobetCount: 1, nobetHours: 24, mesaiCount: 10, mesaiHours: 80, deficit: 8, net: -8, leaveDays: 5, leaveHours: 40, freeDays: 2, target: 136, totalHours: 128 }),
    ps('c', 'Cem', { canNobet: false, mesaiCount: 19, mesaiHours: 152, freeDays: 4 }),
  ],
  overtimeMin: -8, overtimeMax: 8, overtimeRange: 16, overtimeMean: 0, overtimeStd: 6.5,
  nobetRange: 1, mesaiRange: 9, freeRange: 2, gunAsiriTotal: 0, restThenMesaiTotal: 0, longGapTotal: 0, totalNobet: 3, totalMesai: 44, totalOvertime: 8,
};
const args = { cal, staff, cells, stats, settings };

async function load() {
  const bytes = await buildScheduleWorkbook(args);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  return wb;
}
const argb = (c: ExcelJS.Cell) => (c.fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;
const dc = (d: number) => 1 + d;

describe('excel', () => {
  it('file name', () => {
    expect(excelFileName(2026, 11)).toBe('VARDIYAPRO_KASIM_2026.xlsx');
    expect(excelFileName(2027, 2)).toBe('VARDIYAPRO_SUBAT_2027.xlsx');
    expect(excelFileName(2027, 8)).toBe('VARDIYAPRO_AGUSTOS_2027.xlsx');
    expect(excelFileName(2027, 6)).toBe('VARDIYAPRO_HAZIRAN_2027.xlsx');
  });

  it('sheet 1: referans mesai listesi biçimi', async () => {
    const wb = await load();
    const ws = wb.getWorksheet('MESAİ LİSTESİ')!;
    expect(ws).toBeTruthy();
    expect(wb.getWorksheet('RAPOR')).toBeTruthy();
    expect(ws.getCell(1, 1).value).toBe('ANESTEZİ BİRİMİ KASIM 2026 MESAİ LİSTESİ');
    expect(ws.getCell(2, 1).value).toBe('ADI SOYADI');
    for (let d = 1; d <= 30; d++) expect(ws.getCell(2, dc(d)).value).toBe(d);
    const sc = 2 + 30;
    expect([0, 1, 2, 3].map((k) => ws.getCell(2, sc + k).value)).toEqual([
      'ÇALIŞMASI GEREKEN MESAİ', 'TOPLAM MESAİ', 'TOPLAM NÖBET', 'FAZLA MESAİ',
    ]);

    // adlar büyük harf, unvan parantez içinde alt satırda
    expect(ws.getCell(3, 1).value).toBe('AYŞE <YILMAZ> & CO\n(BİRİM SORUMLUSU)');
    expect(ws.getCell(4, 1).value).toBe('BORA DEMİR');

    // nöbet: başlangıç/başlangıç kalın; mesai: başlangıç/bitiş
    expect(ws.getCell(3, dc(10)).value).toBe('08:30\n08:30');
    expect(ws.getCell(3, dc(10)).font.bold).toBe(true);
    expect(ws.getCell(3, dc(9)).value).toBe('08:30\n16:30');
    expect(ws.getCell(3, dc(9)).font.bold).toBeFalsy();
    expect(ws.getCell(3, dc(14)).value ?? null).toBeNull(); // görevsiz gün boş hücre

    // yıllık izin: b satırı (4), 2–6 Kasım birleştirilmiş, beyaz zemin
    const merges: string[] = (ws.model as unknown as { merges: string[] }).merges;
    expect(merges).toContain('C4:G4');
    expect(ws.getCell(4, dc(2)).value).toBe('YILLIK İZİN');
    expect(argb(ws.getCell(4, dc(2)))).toBeUndefined();

    // sarı sütunlar: başlık + bütün personel satırları
    const yellowDays = cal.days.filter((d) => ['saturday', 'sunday', 'holiday'].includes(d.kind)).map((d) => d.day);
    expect(yellowDays).toContain(11);
    expect(yellowDays).toContain(1);
    for (const d of yellowDays) {
      expect(argb(ws.getCell(2, dc(d)))).toBe('FFFFFF00');
      staff.forEach((_, i) => expect(argb(ws.getCell(3 + i, dc(d)))).toBe('FFFFFF00'));
    }
    expect(argb(ws.getCell(3, dc(10)))).toBeUndefined(); // hafta içi nöbet beyaz

    // özet: gereken, toplam, nöbet sayısı, fazla mesai (eksik negatif)
    expect([0, 1, 2, 3].map((k) => ws.getCell(3, sc + k).value)).toEqual([160, 168, 2, 8]);
    expect([0, 1, 2, 3].map((k) => ws.getCell(4, sc + k).value)).toEqual([136, 128, 1, -8]);

    // imza blokları: personel satırlarının hemen altında 3 birleştirilmiş blok
    expect(ws.getCell(6, 1).value).toBe('BİRİM SORUMLUSU\nSABRİ ÇAYIR');
    expect(ws.getCell(6, dc(11)).value).toBe('SAĞLIK BAKIM HİZMETLERİ MÜDÜRÜ\nSERAP GÖK');
    expect(ws.getCell(6, dc(22)).value).toBe('BAŞHEKİM\nUzm.Dr.Tulu Emre EKEM');
    expect(merges).toContain('A6:K6');
    expect(merges).toContain('L6:V6');

    expect(ws.pageSetup.orientation).toBe('landscape');
    expect(ws.pageSetup.paperSize).toBe(9);
    expect(ws.pageSetup.fitToWidth).toBe(1);
  });

  it('tek günlük izin Y.İ. olarak yazılır', async () => {
    const c2: Cells = JSON.parse(JSON.stringify(cells));
    c2.c[30] = { t: 'IZIN' };
    const bytes = await buildScheduleWorkbook({ ...args, cells: c2 });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    expect(wb.getWorksheet('MESAİ LİSTESİ')!.getCell(5, dc(30)).value).toBe('Y.İ.');
  });

  it('report html', () => {
    const html = buildReportHtml(args);
    expect(html).toContain('ANESTEZİ BİRİMİ KASIM 2026 MESAİ LİSTESİ');
    expect(html).toContain('Ayşe &lt;Yılmaz&gt; &amp; Co');
    expect(html).not.toContain('<Yılmaz>');
    expect(html).toContain('Bora Demir');
    expect(html).toContain('Cem Kaya');
    expect(html).toContain('<svg');
    expect(html).toContain('colspan="5"');
    // imza blokları ilk sayfada (unvan + ad), HTML kaçışlı
    expect(html).toContain('<b>BAŞHEKİM</b><br>Uzm.Dr.Tulu Emre EKEM');
    expect(html.indexOf('class="signs"')).toBeLessThan(html.indexOf('class="pb"'));
  });
});
