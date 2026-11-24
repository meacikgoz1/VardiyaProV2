/**
 * Vardiyaya Duyarlı Akıllı Bildirim / Alarm Servisi.
 * Kural: Yalnızca çalışma günü olan günlerde (24h, day, evening, night, on_call) kullanıcının
 * seçtiği saatte yerel bildirim kurar; izin ('leave') ve boş ('off') günlerde ASLA çalmaz.
 */
import type { ShiftRecord, ShiftType } from '../db/localDb';

export interface SmartAlarmPrefs {
  enabled: boolean;
  /** 'HH:MM' — çalışma günlerinde alarmın çalacağı saat (örn. '07:00') */
  alarmTime: string;
}

export interface PlannedShiftAlarm {
  id: number;
  date: string;
  shiftType: ShiftType;
  triggerAt: Date;
  title: string;
  body: string;
}

const WORK_TYPES = new Set<ShiftType>(['24h', 'day', 'evening', 'night', 'on_call']);

function parseHHMM(hhmm: string): { h: number; m: number } {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return { h: 7, m: 0 };
  return { h: Number(match[1]), m: Number(match[2]) };
}

function stableAlarmId(isoDate: string): number {
  const digits = Number(isoDate.replace(/-/g, ''));
  return Number.isFinite(digits) ? digits % 2147483000 : Math.floor(Math.random() * 1000000);
}

/**
 * Gelecek çalışma günleri için kurulacak yerel bildirim planını saf olarak üretir.
 * İzin (`leave`) ve boş (`off`) günleri kesinlikle dışarıda bırakılır.
 */
export function buildSmartShiftAlarms(
  shiftsByDate: Record<string, ShiftRecord>,
  prefs: SmartAlarmPrefs,
  locale: 'tr' | 'en' = 'tr',
  now: Date = new Date(),
): PlannedShiftAlarm[] {
  if (!prefs.enabled) return [];

  const { h, m } = parseHHMM(prefs.alarmTime);
  const isEn = locale === 'en';
  const planned: PlannedShiftAlarm[] = [];

  for (const rec of Object.values(shiftsByDate)) {
    if (!WORK_TYPES.has(rec.shift_type)) continue; // 'off' ve 'leave' günlerinde çalmaz

    const [y, mo, d] = rec.shift_date.split('-').map(Number);
    if (!y || !mo || !d) continue;

    const triggerAt = new Date(y, mo - 1, d, h, m, 0, 0);
    if (triggerAt.getTime() <= now.getTime()) continue;

    const labelMapTr: Record<ShiftType, string> = {
      '24h': '24 Saat Nöbet',
      day: 'Gündüz Vardiyası',
      evening: 'Akşam Vardiyası',
      night: 'Gece Vardiyası',
      on_call: 'İcap Nöbeti',
      leave: 'İzin',
      off: 'Boş',
    };
    const labelMapEn: Record<ShiftType, string> = {
      '24h': '24h Duty',
      day: 'Day Shift',
      evening: 'Evening Shift',
      night: 'Night Shift',
      on_call: 'On-Call Duty',
      leave: 'Leave',
      off: 'Off',
    };

    const label = isEn ? labelMapEn[rec.shift_type] : labelMapTr[rec.shift_type];
    planned.push({
      id: stableAlarmId(rec.shift_date),
      date: rec.shift_date,
      shiftType: rec.shift_type,
      triggerAt,
      title: isEn ? `VardiyaPro · ${label}` : `VardiyaPro · ${label}`,
      body: isEn
        ? `Shift starts at ${rec.start_time}. Have a safe shift!`
        : `Görev başlangıcı ${rec.start_time}. Kolay gelsin!`,
    });
  }

  return planned.sort((a, b) => a.triggerAt.getTime() - b.triggerAt.getTime());
}

/**
 * Capacitor `@capacitor/local-notifications` üzerinden akıllı vardiya alarmlarını cihazda senkronize eder.
 * Web ortamında güvenli fallback olarak planlanan alarm sayısını döner.
 */
export async function syncShiftNotifications(
  shiftsByDate: Record<string, ShiftRecord>,
  prefs: SmartAlarmPrefs,
  locale: 'tr' | 'en' = 'tr',
): Promise<{ scheduled: number; native: boolean }> {
  const alarms = buildSmartShiftAlarms(shiftsByDate, prefs, locale);

  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) {
      return { scheduled: alarms.length, native: false };
    }

    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') {
      return { scheduled: 0, native: true };
    }

    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel({
        notifications: pending.notifications.map((n) => ({ id: n.id })),
      });
    }

    if (alarms.length > 0) {
      await LocalNotifications.schedule({
        notifications: alarms.slice(0, 60).map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          schedule: { at: a.triggerAt, allowWhileIdle: true },
        })),
      });
    }

    return { scheduled: Math.min(alarms.length, 60), native: true };
  } catch {
    return { scheduled: alarms.length, native: false };
  }
}
