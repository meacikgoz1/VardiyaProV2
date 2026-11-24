import type { ShiftRecord, ShiftType } from '../../db/localDb';

export interface SharedCalendarSnapshot {
  v: 1;
  label: string;
  year: number;
  month: number;
  templateId: string;
  showNotes: boolean;
  /** Gün numarası ("1".."31") -> [shiftType, optionalNote] */
  days: Record<string, [ShiftType, string?]>;
}

const TOKEN_PREFIX = 'vp1_';

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/**
 * Seçili ayın vardiya haritasını giriş gerektirmeyen salt-okunur paylaşım token'ına dönüştürür.
 * Notlar varsayılan olarak gizlenir (`showNotes = false`).
 */
export function encodeShareSnapshot(params: {
  label: string;
  year: number;
  month: number;
  templateId: string;
  showNotes?: boolean;
  shiftsByDate: Record<string, ShiftRecord>;
}): string {
  const prefix = `${params.year}-${String(params.month).padStart(2, '0')}-`;
  const days: Record<string, [ShiftType, string?]> = {};
  const showNotes = Boolean(params.showNotes);

  for (const [date, rec] of Object.entries(params.shiftsByDate)) {
    if (!date.startsWith(prefix) || rec.shift_type === 'off') continue;
    const dayNum = String(Number(date.slice(8, 10)));
    days[dayNum] = showNotes && rec.note.trim() ? [rec.shift_type, rec.note.trim()] : [rec.shift_type];
  }

  const snapshot: SharedCalendarSnapshot = {
    v: 1,
    label: params.label.trim() || 'VardiyaPro',
    year: params.year,
    month: params.month,
    templateId: params.templateId,
    showNotes,
    days,
  };
  return TOKEN_PREFIX + toBase64Url(JSON.stringify(snapshot));
}

/**
 * Tam URL (`/share/vp1_...`) veya ham paylaşım kodundan (`vp1_...`) salt-okunur takvim verisini çözer.
 */
export function decodeShareToken(input: string): SharedCalendarSnapshot | null {
  try {
    let raw = input.trim();
    const marker = '/share/';
    const idx = raw.lastIndexOf(marker);
    if (idx >= 0) raw = raw.slice(idx + marker.length);
    raw = raw.split(/[?#]/)[0].trim();
    if (!raw.startsWith(TOKEN_PREFIX)) return null;

    const json = fromBase64Url(raw.slice(TOKEN_PREFIX.length));
    const parsed = JSON.parse(json) as Partial<SharedCalendarSnapshot>;
    if (parsed.v !== 1 || typeof parsed.year !== 'number' || typeof parsed.month !== 'number' || !parsed.days) {
      return null;
    }
    return {
      v: 1,
      label: typeof parsed.label === 'string' ? parsed.label : 'VardiyaPro',
      year: parsed.year,
      month: parsed.month,
      templateId: typeof parsed.templateId === 'string' ? parsed.templateId : 'health_anesthesia',
      showNotes: Boolean(parsed.showNotes),
      days: parsed.days,
    };
  } catch {
    return null;
  }
}

/**
 * İki takvimi üst üste bindirip ikisinin de boş (görevsiz) olduğu gün numaralarını döner.
 */
export function findMutualFreeDays(
  year: number,
  month: number,
  daysInMonth: number,
  myShiftsByDate: Record<string, ShiftRecord>,
  partnerSnapshot: SharedCalendarSnapshot,
): number[] {
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const mutual: number[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${prefix}${String(d).padStart(2, '0')}`;
    const mine = myShiftsByDate[iso];
    const myBusy = Boolean(mine && mine.shift_type !== 'off' && mine.shift_type !== 'leave');

    const partnerEntry =
      partnerSnapshot.year === year && partnerSnapshot.month === month
        ? partnerSnapshot.days[String(d)]
        : undefined;
    const partnerBusy = Boolean(partnerEntry && partnerEntry[0] !== 'off' && partnerEntry[0] !== 'leave');

    if (!myBusy && !partnerBusy) {
      mutual.push(d);
    }
  }

  return mutual;
}
