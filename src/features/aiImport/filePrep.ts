import { Platform } from 'react-native';
import { AiImportError, type AiImportPayload } from './types';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMAGE_WIDTH = 1600;
const JPEG_QUALITY = 0.82;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Tarayıcıda görüntüyü max 1600px genişliğe ölçekleyip JPEG olarak sıkıştırır.
 */
async function compressImageWeb(file: File): Promise<{ base64: string; mimeType: string }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Görüntü okunamadı.'));
      el.src = bitmapUrl;
    });

    const scale = img.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.width : 1;
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas bağlamı oluşturulamadı.');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const base64 = dataUrl.split(',')[1] ?? '';
    const approxBytes = Math.floor((base64.length * 3) / 4);
    if (approxBytes > MAX_BYTES) {
      throw new AiImportError('FILE_TOO_LARGE', 'Sıkıştırılmış görüntü 5MB sınırını aşıyor.');
    }
    return { base64, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/**
 * XLSX dosyasını ExcelJS ile istemci tarafında temiz satır/sütun metnine dönüştürür.
 */
async function extractExcelText(buffer: ArrayBuffer): Promise<string> {
  const ExcelJS = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const lines: string[] = [];
  wb.eachSheet((sheet) => {
    lines.push(`=== SHEET: ${sheet.name} ===`);
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNum) => {
        while (cells.length < colNum - 1) cells.push('');
        const text = typeof cell.text === 'string' ? cell.text.trim() : String(cell.value ?? '').trim();
        cells.push(text.replace(/\s+/g, ' '));
      });
      if (cells.some((c) => c.length > 0)) {
        lines.push(cells.join('\t'));
      }
    });
  });

  const out = lines.join('\n').trim();
  if (!out) {
    throw new AiImportError('UNSUPPORTED_FILE', 'Excel dosyasında okunabilir tablo bulunamadı.');
  }
  return out;
}

function pickWebFile(useCamera: boolean): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = useCamera ? 'image/*' : 'image/jpeg,image/png,image/webp,application/pdf,.xlsx';
    if (useCamera) input.setAttribute('capture', 'environment');
    input.style.display = 'none';

    const cleanup = () => {
      if (input.parentNode) input.parentNode.removeChild(input);
    };
    input.addEventListener('change', () => {
      const f = input.files?.[0] ?? null;
      cleanup();
      resolve(f);
    });
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

export async function pickAndPrepareScheduleFile(options: {
  useCamera?: boolean;
  hintMonth: number;
  hintYear: number;
}): Promise<AiImportPayload | null> {
  const { useCamera = false, hintMonth, hintYear } = options;

  if (Platform.OS === 'web') {
    const file = await pickWebFile(useCamera);
    if (!file) return null;

    const lower = file.name.toLowerCase();
    const isExcel =
      lower.endsWith('.xlsx') ||
      file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(lower);
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');

    if (isExcel) {
      if (file.size > MAX_BYTES) {
        throw new AiImportError('FILE_TOO_LARGE', 'Excel dosyası 5MB sınırını aşıyor.');
      }
      const buf = await file.arrayBuffer();
      const excelText = await extractExcelText(buf);
      return {
        kind: 'excel_text',
        fileName: file.name,
        excelText,
        hintMonth,
        hintYear,
      };
    }

    if (isImage) {
      const { base64, mimeType } = await compressImageWeb(file);
      return {
        kind: 'file',
        fileName: file.name,
        mimeType,
        base64Data: base64,
        hintMonth,
        hintYear,
      };
    }

    if (isPdf) {
      if (file.size > MAX_BYTES) {
        throw new AiImportError('FILE_TOO_LARGE', 'PDF dosyası 5MB sınırını aşıyor.');
      }
      const buf = await file.arrayBuffer();
      return {
        kind: 'file',
        fileName: file.name,
        mimeType: 'application/pdf',
        base64Data: uint8ToBase64(new Uint8Array(buf)),
        hintMonth,
        hintYear,
      };
    }

    throw new AiImportError('UNSUPPORTED_FILE', 'Desteklenen dosya türleri: JPG, PNG, PDF, XLSX.');
  }

  // Native (iOS / Android)
  const DocumentPicker = await import('expo-document-picker');
  const res = await DocumentPicker.getDocumentAsync({
    type: ['image/*', 'application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || res.assets.length === 0) return null;

  const asset = res.assets[0];
  if (typeof asset.size === 'number' && asset.size > MAX_BYTES) {
    throw new AiImportError('FILE_TOO_LARGE', 'Dosya 5MB sınırını aşıyor.');
  }

  const FS = await import('expo-file-system');
  const bytes = await new FS.File(asset.uri).bytes();
  if (bytes.byteLength > MAX_BYTES) {
    throw new AiImportError('FILE_TOO_LARGE', 'Dosya 5MB sınırını aşıyor.');
  }

  const name = asset.name ?? 'schedule';
  const lower = name.toLowerCase();
  const mime = asset.mimeType ?? (lower.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

  if (lower.endsWith('.xlsx') || mime.includes('spreadsheetml')) {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const excelText = await extractExcelText(ab as ArrayBuffer);
    return {
      kind: 'excel_text',
      fileName: name,
      excelText,
      hintMonth,
      hintYear,
    };
  }

  return {
    kind: 'file',
    fileName: name,
    mimeType: mime,
    base64Data: uint8ToBase64(bytes),
    hintMonth,
    hintYear,
  };
}
