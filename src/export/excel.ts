import ExcelJS from 'exceljs';
import { MONTHS_TR } from '../core/types';
import type { Cells, MonthCalendar, ScheduleStats, Settings, Staff } from '../core/types';
import { COLORS, TR_ASCII, netOvertime, round1, statOf } from './shared';

export interface ExportArgs {
  cal: MonthCalendar;
  staff: Staff[];
  cells: Cells;
  stats: ScheduleStats;
  settings: Settings;
}

export function excelFileName(year: number, month: number): string {
  const name = MONTHS_TR[month - 1].replace(/[İŞĞÜÖÇ]/g, (c) => TR_ASCII[c] ?? c);
  return `VARDIYAPRO_${name}_${year}.xlsx`;
}

const THIN: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};
const FONT = 'Calibri';

function solid(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function setupPage(ws: ExcelJS.Worksheet, titleRows: string): void {
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    printTitlesRow: titleRows,
  };
}

const SUMMARY_HEADERS = ['ÇALIŞMASI GEREKEN MESAİ', 'TOPLAM MESAİ', 'TOPLAM NÖBET', 'FAZLA MESAİ'];
const LIST_FONT = 'Times New Roman';
const MEDIUM: Partial<ExcelJS.Border> = { style: 'medium' };

/**
 * Sayfa 1 — kurumun kullandığı mesai listesi biçimi (referans çıktıyla birebir):
 * başlık, ADI SOYADI + günler + 4 özet sütunu, personel satırları, altta imza blokları.
 * Nöbet: "başlangıç / başlangıç" (kalın), mesai: "başlangıç / bitiş"; hafta sonu ve resmî tatil sütunları sarı.
 */
function buildSchedule(wb: ExcelJS.Workbook, a: ExportArgs): void {
  const { cal, staff, cells, stats, settings } = a;
  const N = cal.daysInMonth;
  const ws = wb.addWorksheet('MESAİ LİSTESİ');
  const dayCol = (d: number) => 1 + d; // gün 1 → B sütunu
  const sumStart = 2 + N;
  const lastCol = sumStart + SUMMARY_HEADERS.length - 1;
  const first = 3;
  const lastRow = first + staff.length - 1;
  const signRow = lastRow + 1;
  const isYellow = (d: number) => {
    const k = cal.days[d - 1].kind;
    return k === 'saturday' || k === 'sunday' || k === 'holiday';
  };

  ws.getColumn(1).width = 24;
  for (let d = 1; d <= N; d++) ws.getColumn(dayCol(d)).width = 5.6;
  for (let i = 0; i < SUMMARY_HEADERS.length; i++) ws.getColumn(sumStart + i).width = i === 0 ? 10 : 8;

  // Başlık
  ws.mergeCells(1, 1, 1, lastCol);
  const title = ws.getCell(1, 1);
  title.value = `${settings.unitName || 'ANESTEZİ BİRİMİ'} ${MONTHS_TR[cal.month - 1]} ${cal.year} MESAİ LİSTESİ`;
  title.font = { name: LIST_FONT, bold: true, size: 14 };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 34;

  // Başlık satırı
  const head = (c: number, v: ExcelJS.CellValue, size: number, fill?: string) => {
    const cell = ws.getCell(2, c);
    cell.value = v;
    cell.font = { name: LIST_FONT, bold: true, size };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (fill) cell.fill = solid(fill);
  };
  head(1, 'ADI SOYADI', 10);
  for (let d = 1; d <= N; d++) head(dayCol(d), d, 10, isYellow(d) ? COLORS.yellow : undefined);
  SUMMARY_HEADERS.forEach((h, i) => head(sumStart + i, h, 7));
  ws.getRow(2).height = 44;

  const nobetText = `${settings.nobetStart}
${settings.nobetStart}`;
  const mesaiText = `${settings.mesaiStart}
${settings.mesaiEnd}`;

  staff.forEach((s, i) => {
    const r = first + i;
    ws.getRow(r).height = 40;
    const name = ws.getCell(r, 1);
    name.value = s.note && s.note.trim() ? `${s.name.toLocaleUpperCase('tr')}
(${s.note.trim().toLocaleUpperCase('tr')})` : s.name.toLocaleUpperCase('tr');
    name.font = { name: LIST_FONT, bold: true, size: 9 };
    name.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

    for (let d = 1; d <= N; d++) {
      const cell = ws.getCell(r, dayCol(d));
      const t = cells[s.id]?.[d]?.t;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.font = { name: LIST_FONT, size: 8, bold: t === 'NOBET' };
      if (t === 'NOBET') cell.value = nobetText;
      else if (t === 'MESAI') cell.value = mesaiText;
      if (isYellow(d)) cell.fill = solid(COLORS.yellow);
    }
    // Yıllık izin: hafta içi ardışık izin günleri birleştirilir; sarı sütunlar sarı kalır
    let d = 1;
    while (d <= N) {
      const izin = (x: number) => x <= N && cells[s.id]?.[x]?.t === 'IZIN' && !isYellow(x);
      if (!izin(d)) {
        d++;
        continue;
      }
      let e = d;
      while (izin(e + 1)) e++;
      if (e > d) ws.mergeCells(r, dayCol(d), r, dayCol(e));
      const cell = ws.getCell(r, dayCol(d));
      cell.value = e > d ? 'YILLIK İZİN' : 'Y.İ.';
      cell.font = { name: LIST_FONT, bold: true, size: e > d ? 10 : 8 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
      d = e + 1;
    }

    const p = statOf(stats, s.id);
    const sum = (k: number, v: number, font: Partial<ExcelJS.Font>) => {
      const cell = ws.getCell(r, sumStart + k);
      cell.value = round1(v);
      cell.font = { name: LIST_FONT, size: 9, ...font };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    };
    sum(0, p?.target ?? 0, {});
    sum(1, p?.totalHours ?? 0, { bold: true });
    sum(2, p?.nobetCount ?? 0, { italic: true, underline: true });
    sum(3, netOvertime(p), { bold: true, italic: true });
  });

  // İmza blokları
  const signs = (settings.signatures ?? []).filter((x) => x && (x.title || x.name)).slice(0, 3);
  ws.getRow(signRow).height = 40;
  if (signs.length) {
    const cuts = signs.length === 3 ? [dayCol(Math.floor(N / 3)), dayCol(Math.floor(N * 0.7)), lastCol]
      : signs.length === 2 ? [dayCol(Math.floor(N / 2)), lastCol] : [lastCol];
    let from = 1;
    signs.forEach((sg, i) => {
      ws.mergeCells(signRow, from, signRow, cuts[i]);
      const cell = ws.getCell(signRow, from);
      cell.value = `${sg.title}
${sg.name}`;
      cell.font = { name: LIST_FONT, bold: true, size: 9 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      from = cuts[i] + 1;
    });
  }

  // Kenarlıklar: içeride ince, dış çerçeve kalın
  for (let r = 1; r <= signRow; r++) {
    for (let c = 1; c <= lastCol; c++) {
      ws.getCell(r, c).border = {
        top: r === 1 ? MEDIUM : { style: 'thin' },
        bottom: r === signRow ? MEDIUM : { style: 'thin' },
        left: c === 1 ? MEDIUM : { style: 'thin' },
        right: c === lastCol ? MEDIUM : { style: 'thin' },
      };
    }
  }

  setupPage(ws, '1:2');
}

function buildReport(wb: ExcelJS.Workbook, a: ExportArgs): void {
  const { staff, stats } = a;
  const ws = wb.addWorksheet('RAPOR');
  const heads = [
    'Personel', 'Nöbet Sayısı', 'Nöbet Saati', 'Mesai Sayısı', 'Mesai Saati',
    'Hafta Sonu Çalışma (saat)', 'Resmî Tatil Çalışma (saat)', 'Toplam Fiilî Çalışma',
    'Normal Hedef', 'İzin Günü', 'Düzeltilmiş Hedef', 'Fazla Mesai', 'Çalışma Eksiği',
    'Boş Gün', 'Gün Aşırı Nöbet',
  ];
  const nameLen = staff.reduce((m, s) => Math.max(m, s.name.length), 0);
  ws.getColumn(1).width = Math.max(22, Math.ceil(nameLen * 1.15) + 2);
  for (let c = 2; c <= heads.length; c++) ws.getColumn(c).width = 12;

  ws.mergeCells(1, 1, 1, heads.length);
  const t = ws.getCell(1, 1);
  t.value = `${a.settings.unitName || 'ANESTEZİ BİRİMİ'} ${MONTHS_TR[a.cal.month - 1]} ${a.cal.year} RAPOR`;
  t.font = { name: FONT, bold: true, size: 14 };
  t.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 26;

  heads.forEach((h, i) => {
    const c = ws.getCell(2, i + 1);
    c.value = h;
    c.font = { name: FONT, bold: true, size: 10 };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = THIN;
    c.fill = solid(COLORS.header);
  });
  ws.getRow(2).height = 45;

  staff.forEach((s, i) => {
    const p = statOf(stats, s.id);
    const row: ExcelJS.CellValue[] = [
      s.name, p?.nobetCount ?? 0, p?.nobetHours ?? 0, p?.mesaiCount ?? 0, p?.mesaiHours ?? 0,
      p?.weekendHours ?? 0, p?.holidayHours ?? 0, p?.totalHours ?? 0, p?.baseTarget ?? 0,
      p?.leaveDays ?? 0, p?.target ?? 0, p?.overtime ?? 0, p?.deficit ?? 0, p?.freeDays ?? 0,
      p?.gunAsiriCount ?? 0,
    ].map((v) => (typeof v === 'number' ? round1(v) : v));
    row.forEach((v, k) => {
      const c = ws.getCell(3 + i, k + 1);
      c.value = v;
      c.font = { name: FONT, size: 10 };
      c.alignment = { horizontal: k === 0 ? 'left' : 'center', vertical: 'middle' };
      c.border = THIN;
    });
  });

  let r = 3 + staff.length + 1;
  const sum: [string, number][] = [
    ['Fazla mesai min', stats.overtimeMin],
    ['Fazla mesai max', stats.overtimeMax],
    ['Fazla mesai fark', stats.overtimeRange],
    ['Fazla mesai ortalama', stats.overtimeMean],
    ['Fazla mesai standart sapma', stats.overtimeStd],
    ['Toplam nöbet', stats.totalNobet],
    ['Toplam mesai', stats.totalMesai],
  ];
  for (const [label, v] of sum) {
    const l = ws.getCell(r, 1);
    l.value = label;
    l.font = { name: FONT, bold: true, size: 10 };
    l.border = THIN;
    l.fill = solid(COLORS.header);
    const c = ws.getCell(r, 2);
    c.value = Math.round(v * 100) / 100;
    c.font = { name: FONT, size: 10 };
    c.alignment = { horizontal: 'center' };
    c.border = THIN;
    r++;
  }
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 2 }];
  setupPage(ws, '1:2');
}

export async function buildScheduleWorkbook(args: ExportArgs): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'VardiyaPro';
  wb.created = new Date();
  buildSchedule(wb, args);
  buildReport(wb, args);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
