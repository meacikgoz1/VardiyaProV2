import { Platform } from 'react-native';
import { addDays } from '../core/dates';
import type { ShiftRecord } from '../db/localDb';
import type { Locale } from '../i18n';

function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function toIcsDateTime(isoDate: string, hhmm: string): string {
  const [y, m, d] = isoDate.split('-');
  const [hh, mm] = hhmm.split(':');
  return `${y}${m}${d}T${(hh ?? '08').padStart(2, '0')}${(mm ?? '00').padStart(2, '0')}00`;
}

function shiftTitle(type: ShiftRecord['shift_type'], locale: Locale): string {
  const trMap: Record<ShiftRecord['shift_type'], string> = {
    '24h': 'VardiyaPro: 24 Saat Nöbet',
    day: 'VardiyaPro: Gündüz Vardiyası',
    evening: 'VardiyaPro: Akşam Vardiyası',
    night: 'VardiyaPro: Gece Vardiyası',
    on_call: 'VardiyaPro: İcap Nöbeti',
    leave: 'VardiyaPro: Yıllık İzin',
    off: 'VardiyaPro: Boş',
  };
  const enMap: Record<ShiftRecord['shift_type'], string> = {
    '24h': 'VardiyaPro: 24h Duty',
    day: 'VardiyaPro: Day Shift',
    evening: 'VardiyaPro: Evening Shift',
    night: 'VardiyaPro: Night Shift',
    on_call: 'VardiyaPro: On-Call Duty',
    leave: 'VardiyaPro: Annual Leave',
    off: 'VardiyaPro: Off',
  };
  return locale === 'en' ? enMap[type] : trMap[type];
}

/**
 * Standart RFC 5545 (.ics / iCalendar) içeriği üretir (Apple Calendar & Google Calendar uyumlu).
 */
export function buildShiftsIcs(
  shifts: ShiftRecord[],
  options: { locale: Locale; includeNotes?: boolean; calendarName?: string },
): string {
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VardiyaPro//Shift Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(options.calendarName ?? 'VardiyaPro')}`,
  ];

  const sorted = [...shifts]
    .filter((s) => s.shift_type !== 'off')
    .sort((a, b) => (a.shift_date < b.shift_date ? -1 : 1));

  for (const s of sorted) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${s.id}@vardiyapro.app`);
    lines.push(`DTSTAMP:${nowStamp}`);

    if (s.shift_type === 'leave') {
      const startDay = s.shift_date.replace(/-/g, '');
      const endDay = addDays(s.shift_date, 1).replace(/-/g, '');
      lines.push(`DTSTART;VALUE=DATE:${startDay}`);
      lines.push(`DTEND;VALUE=DATE:${endDay}`);
    } else {
      const startStr = toIcsDateTime(s.shift_date, s.start_time || '08:30');
      const [sh, sm] = (s.start_time || '08:30').split(':').map(Number);
      const totalMin = (sh || 0) * 60 + (sm || 0) + Math.round((s.hours || 8) * 60);
      const dayOffset = Math.floor(totalMin / 1440);
      const endMin = totalMin % 1440;
      const eh = String(Math.floor(endMin / 60)).padStart(2, '0');
      const em = String(endMin % 60).padStart(2, '0');
      const endDateIso = dayOffset > 0 ? addDays(s.shift_date, dayOffset) : s.shift_date;
      const endStr = toIcsDateTime(endDateIso, `${eh}:${em}`);
      lines.push(`DTSTART:${startStr}`);
      lines.push(`DTEND:${endStr}`);
    }

    lines.push(`SUMMARY:${icsEscape(shiftTitle(s.shift_type, options.locale))}`);
    if (options.includeNotes && s.note.trim()) {
      lines.push(`DESCRIPTION:${icsEscape(s.note.trim())}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export async function downloadShiftsIcs(
  shifts: ShiftRecord[],
  filename: string,
  options: { locale: Locale; includeNotes?: boolean; calendarName?: string },
): Promise<void> {
  const ics = buildShiftsIcs(shifts, options);

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return;
  }

  const FS = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const file = new FS.File(FS.Paths.cache, filename);
  file.create({ overwrite: true });
  await file.write(ics);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'text/calendar', dialogTitle: filename });
  }
}
