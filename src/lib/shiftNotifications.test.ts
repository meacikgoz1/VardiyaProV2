import { describe, expect, it } from 'vitest';
import type { ShiftRecord } from '../db/localDb';
import { buildSmartShiftAlarms } from './shiftNotifications';

function mkShift(date: string, shift_type: ShiftRecord['shift_type']): ShiftRecord {
  return {
    id: `s-${date}`,
    user_id: 'u1',
    unit_id: null,
    shift_date: date,
    shift_type,
    start_time: '08:30',
    end_time: '08:30',
    hours: shift_type === '24h' ? 24 : 8,
    is_hazard_unit: false,
    is_holiday: false,
    note: '',
    sync_status: 'synced',
    updated_at: '2026-11-23T00:00:00Z',
  };
}

describe('buildSmartShiftAlarms', () => {
  it('schedules alarms ONLY on working shift days and skips leave/off days', () => {
    const now = new Date(2026, 10, 23, 6, 0, 0); // 23 Nov 2026 06:00
    const shifts: Record<string, ShiftRecord> = {
      '2026-11-24': mkShift('2026-11-24', '24h'),
      '2026-11-25': mkShift('2026-11-25', 'off'),
      '2026-11-26': mkShift('2026-11-26', 'leave'),
      '2026-11-27': mkShift('2026-11-27', 'night'),
      '2026-11-28': mkShift('2026-11-28', 'day'),
    };

    const alarms = buildSmartShiftAlarms(shifts, { enabled: true, alarmTime: '07:15' }, 'tr', now);
    expect(alarms.map((a) => a.date)).toEqual(['2026-11-24', '2026-11-27', '2026-11-28']);
    expect(alarms[0].triggerAt.getHours()).toBe(7);
    expect(alarms[0].triggerAt.getMinutes()).toBe(15);
  });

  it('returns empty list when alarms are disabled', () => {
    const now = new Date(2026, 10, 23, 6, 0, 0);
    const alarms = buildSmartShiftAlarms(
      { '2026-11-24': mkShift('2026-11-24', '24h') },
      { enabled: false, alarmTime: '07:00' },
      'en',
      now,
    );
    expect(alarms).toEqual([]);
  });
});
