import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { saveBinaryFile } from '../data/backupIO';
import { buildScheduleWorkbook, excelFileName, ExportArgs } from './excel';
import { buildReportHtml } from './reportHtml';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** VARDIYAPRO_[AY]_[YIL].xlsx dosyasını üretir ve indirir/paylaşır. */
export async function exportExcel(args: ExportArgs): Promise<string> {
  const bytes = await buildScheduleWorkbook(args);
  const name = excelFileName(args.cal.year, args.cal.month);
  await saveBinaryFile(name, bytes, XLSX_MIME);
  return name;
}

/** Raporu PDF olarak dışa aktarır (web: yazdır → PDF olarak kaydet; mobil: PDF dosyası paylaş). */
export async function exportPdf(args: ExportArgs): Promise<void> {
  const html = buildReportHtml(args);
  if (Platform.OS === 'web') {
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);
    const doc = frame.contentWindow?.document;
    if (!doc) throw new Error('Yazdırma penceresi açılamadı.');
    doc.open();
    doc.write(html);
    doc.close();
    await new Promise((r) => setTimeout(r, 350));
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60000);
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'VardiyaPro Raporu' });
  } else {
    await Print.printAsync({ html });
  }
}
