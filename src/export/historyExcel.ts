import ExcelJS from 'exceljs';
import type { HistoryRow, MonthHistory } from '../core/history';
import { aggregateAll, aggregateYear, historyYears } from '../core/history';
import { MONTHS_TR } from '../core/types';
import { saveBinaryFile } from '../data/backupIO';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const COLS: { header: string; width: number; get: (r: HistoryRow) => number | string }[] = [
  { header: 'PERSONEL', width: 28, get: (r) => r.name },
  { header: 'AY SAYISI', width: 9, get: (r) => r.months },
  { header: 'NÖBET SAYISI', width: 11, get: (r) => r.nobetCount },
  { header: 'NÖBET SAATİ', width: 11, get: (r) => r.nobetHours },
  { header: 'MESAİ SAYISI', width: 11, get: (r) => r.mesaiCount },
  { header: 'MESAİ SAATİ', width: 11, get: (r) => r.mesaiHours },
  { header: 'TOPLAM FİİLÎ SAAT', width: 13, get: (r) => r.totalHours },
  { header: 'HEDEF (SAAT)', width: 11, get: (r) => r.target },
  { header: 'FAZLA MESAİ / EKSİK (NET)', width: 15, get: (r) => r.net },
  { header: 'YILLIK İZİN (GÜN)', width: 11, get: (r) => r.leaveDays },
  { header: 'HAFTA SONU NÖBET', width: 11, get: (r) => r.weekendNobetCount },
  { header: 'RESMÎ/ÖZEL GÜN NÖBET-MESAİ', width: 14, get: (r) => r.holidayDutyCount },
  { header: 'HAFTA SONU SAAT', width: 11, get: (r) => r.weekendHours },
  { header: 'RESMÎ TATİL SAAT', width: 11, get: (r) => r.holidayHours },
  { header: 'GÜN AŞIRI NÖBET', width: 11, get: (r) => r.gunAsiriCount },
];

function addSheet(wb: ExcelJS.Workbook, name: string, title: string, rows: HistoryRow[]): void {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow([title]).font = { bold: true, size: 13 };
  const head = ws.addRow(COLS.map((c) => c.header));
  head.font = { bold: true };
  head.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
  head.height = 42;
  COLS.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  for (const r of rows) ws.addRow(COLS.map((c) => c.get(r)));
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 2 }];
}

export function historyFileName(scope: string): string {
  return `VARDIYAPRO_KAYITLAR_${scope.replace(/[^A-Za-z0-9_-]/g, '_')}.xlsx`;
}

/** Tüm zamanlar + yıl sayfaları + aylık sayfalar. */
export async function buildHistoryWorkbook(history: MonthHistory[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VardiyaPro';
  addSheet(wb, 'TÜM ZAMANLAR', 'Tüm zamanlar', aggregateAll(history));
  for (const y of historyYears(history)) addSheet(wb, `${y} YILI`, `${y} yılı toplamı`, aggregateYear(history, y));
  for (const m of history) {
    const label = `${MONTHS_TR[m.month - 1]} ${m.year}`;
    addSheet(wb, label, label, m.rows);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export async function exportHistoryExcel(history: MonthHistory[], scope = 'TUM_ZAMANLAR'): Promise<string> {
  const bytes = await buildHistoryWorkbook(history);
  const name = historyFileName(scope);
  await saveBinaryFile(name, bytes, XLSX_MIME);
  return name;
}
