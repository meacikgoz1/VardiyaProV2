import { Platform } from 'react-native';
import type { BackupFile } from './repository';

const isWeb = Platform.OS === 'web';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function todayStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Yedek dosyası metnini doğrular; geçersizse Türkçe hata fırlatır. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Seçilen dosya geçerli bir JSON dosyası değil.');
  }
  if (typeof data !== 'object' || data === null) {
    throw new Error('Seçilen dosya bir VardiyaPro yedeği değil.');
  }
  const o = data as Record<string, unknown>;
  if (o.app !== 'VardiyaPro') throw new Error('Seçilen dosya bir VardiyaPro yedeği değil.');
  if (o.version !== 1) throw new Error('Desteklenmeyen yedek sürümü.');
  if (!Array.isArray(o.staff) || !Array.isArray(o.monthPlans)) {
    throw new Error('Yedek dosyası eksik veya bozuk (personel/çizelge listesi bulunamadı).');
  }
  const obj = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v);
  return {
    app: 'VardiyaPro',
    version: 1,
    exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : new Date().toISOString(),
    staff: o.staff as BackupFile['staff'],
    settings: obj(o.settings) ? (o.settings as BackupFile['settings']) : null,
    holidayEdits: obj(o.holidayEdits) ? (o.holidayEdits as BackupFile['holidayEdits']) : null,
    monthPlans: o.monthPlans as BackupFile['monthPlans'],
  };
}

function webDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function nativeShare(filename: string, data: string | Uint8Array | ArrayBuffer, mime: string): Promise<void> {
  const FS = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const file = new FS.File(FS.Paths.cache, filename);
  file.create({ overwrite: true });
  await file.write(data);
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Bu cihazda dosya paylaşımı desteklenmiyor.');
  }
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: filename });
}

export async function downloadBackup(b: BackupFile): Promise<void> {
  const filename = `VardiyaPro_yedek_${todayStamp()}.json`;
  const json = JSON.stringify(b, null, 2);
  if (isWeb) {
    webDownload(new Blob([json], { type: 'application/json' }), filename);
    return;
  }
  await nativeShare(filename, json, 'application/json');
}

export async function saveBinaryFile(
  filename: string,
  data: Uint8Array | ArrayBuffer,
  mime: string,
): Promise<void> {
  if (isWeb) {
    webDownload(new Blob([data as BlobPart], { type: mime }), filename);
    return;
  }
  await nativeShare(filename, data, mime);
}

function pickWebFileText(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    const cleanup = (): void => {
      if (input.parentNode) input.parentNode.removeChild(input);
    };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      cleanup();
      if (!f) {
        resolve(null);
        return;
      }
      f.text().then(resolve, () => reject(new Error('Dosya okunamadı.')));
    });
    input.addEventListener('cancel', () => {
      cleanup();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

export async function pickBackupFile(): Promise<BackupFile | null> {
  let text: string | null;
  if (isWeb) {
    text = await pickWebFileText();
  } else {
    const DocumentPicker = await import('expo-document-picker');
    const res = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (res.canceled || res.assets.length === 0) return null;
    const FS = await import('expo-file-system');
    try {
      text = await new FS.File(res.assets[0].uri).text();
    } catch {
      throw new Error('Dosya okunamadı.');
    }
  }
  if (text === null) return null;
  return parseBackup(text);
}
