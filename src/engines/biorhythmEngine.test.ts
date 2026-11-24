import { describe, expect, it } from 'vitest';
import type { ShiftRecord } from '../db/localDb';
import { buildSevenDayBiorhythmPlan } from './biorhythmEngine';

function shift(date: string, shift_type: ShiftRecord['shift_type']): ShiftRecord {
  return {
    id: `s-${date}`,
    user_id: 'u1',
    unit_id: null,
    shift_date: date,
    shift_type,
    start_time: '08:30',
    end_time: '08:30',
    hours: shift_type === '24h' ? 24 : shift_type === 'night' ? 12 : 8,
    is_hazard_unit: false,
    is_holiday: false,
    note: '',
    sync_status: 'synced',
    updated_at: '2026-11-01T00:00:00Z',
  };
}

describe('buildSevenDayBiorhythmPlan', () => {
  it('returns 7 days with 3 actionable cards (caffeine, sleep, hydration) per day', () => {
    const shifts: Record<string, ShiftRecord> = {
      '2026-11-11': shift('2026-11-11', '24h'),
      '2026-11-15': shift('2026-11-15', 'night'),
    };
    const plan = buildSevenDayBiorhythmPlan('2026-11-10', shifts, 'tr');
    expect(plan).toHaveLength(7);

    for (const day of plan) {
      expect(day.cards).toHaveLength(3);
      expect(day.cards.map((c) => c.kind)).toEqual(['caffeine', 'sleep', 'hydration']);
    }

    // 10 Nov = pre-24h prep
    expect(plan[0].cards[0].badge).toBe('14:00');
    // 11 Nov = 24h duty day
    expect(plan[1].shiftType).toBe('24h');
    expect(plan[1].cards[0].badge).toBe('02:00');
    // 12 Nov = post-24h recovery (90-min nap + 11:00 caffeine cutoff)
    expect(plan[2].cards[0].badge).toBe('11:00');
    expect(plan[2].cards[1].badge).toContain('90 dk');
    // 15 Nov = night shift
    expect(plan[5].shiftType).toBe('night');
    expect(plan[5].cards[0].badge).toBe('02:30');
  });

  it('supports English locale cleanly', () => {
    const plan = buildSevenDayBiorhythmPlan('2026-11-10', { '2026-11-10': shift('2026-11-10', '24h') }, 'en');
    expect(plan[0].statusTag).toBe('24h Duty Day');
    expect(plan[1].statusTag).toBe('Post-Duty Recovery');
  });
});
