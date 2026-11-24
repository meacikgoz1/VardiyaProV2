import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from './calendar';
import { computeFeasibleGapBounds, computeGapDiagnostics, findLongGaps, isForbiddenNightToMorningTransition } from './gaps';
import { getHolidays } from './holidays';
import { solve } from './solver';
import { DEFAULT_SETTINGS, type Settings, type Staff } from './types';
import { hasHardViolations, validateSchedule } from './validate';

function makeStaff(count: number, nobetCapable = count): Staff[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Personel ${i + 1}`,
    active: true,
    canNobet: i < nobetCapable,
    leaves: [],
    requestsEnabled: false,
    requests: [],
    createdAt: `2026-01-0${(i % 9) + 1}T00:00:00Z`,
  }));
}

const PREV_EMPTY = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };

describe('3-Mode Flexible Gap Rule & Legal Rest Protection', () => {
  it('1) no_extra_gap: 24h duty ALWAYS keeps next day as mandatory rest (DINLENME), never violated', async () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      solverTimeMs: 800,
      gapRule: { mode: 'no_extra_gap' },
    };
    const cal = buildMonthCalendar(2026, 11, holidays, settings, {});
    const staff = makeStaff(7, 5);

    const res = await solve({
      calendar: cal,
      staff,
      settings,
      prev: PREV_EMPTY,
      locks: {},
      seed: 1,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 24 saat nöbet ertesi gün KESİNLİKLE boş/dinlenme olmalı
    const violations = validateSchedule(cal, staff, res.cells, settings, PREV_EMPTY);
    expect(hasHardViolations(violations)).toBe(false);
    expect(violations.filter((v) => v.code === 'REST_AFTER_NOBET')).toHaveLength(0);

    for (const s of staff) {
      for (let d = 1; d < cal.daysInMonth; d++) {
        if (res.cells[s.id]?.[d]?.t === 'NOBET') {
          expect(res.cells[s.id]?.[d + 1]?.t).toBe('DINLENME');
        }
      }
    }

    // Diagnostics dolu gelmeli
    const diag = res.diagnostics ?? computeGapDiagnostics(cal, staff, res.cells, settings, PREV_EMPTY);
    expect(diag.totalExtraGapDays).toBeGreaterThanOrEqual(0);
    if (diag.totalExtraGapDays > 0) {
      expect(diag.reasonIfNonZero).toContain('24 saat yasal dinlenmeler korundu');
    }
  });

  it('2) max_days = 2 and max_days = 6 enforce consecutive gap ceiling cleanly', async () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const staff = makeStaff(6, 6);

    for (const maxDays of [2, 6]) {
      const settings: Settings = {
        ...DEFAULT_SETTINGS,
        solverTimeMs: 1200,
        demandDefaults: {
          weekday: { nobet: 1, mesai: 2 },
          halfHoliday: { nobet: 1, mesai: 2 },
          saturday: { nobet: 1, mesai: 0 },
          sunday: { nobet: 1, mesai: 0 },
          holiday: { nobet: 1, mesai: 0 },
        },
        gapMode: 'hard',
        gapRule: { mode: 'max_days', maxDays },
      };
      const cal = buildMonthCalendar(2026, 11, holidays, settings, {});
      const res = await solve({
        calendar: cal,
        staff,
        settings,
        prev: PREV_EMPTY,
        locks: {},
        seed: 1,
      });

      expect(res.ok).toBe(true);
      if (!res.ok) continue;

      const longGaps = findLongGaps(cal, staff, res.cells, settings, PREV_EMPTY);
      expect(longGaps).toHaveLength(0);
    }
  });

  it('3) none mode solves freely with zero gap ceiling violations', async () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      solverTimeMs: 600,
      gapRule: { mode: 'none' },
    };
    const cal = buildMonthCalendar(2026, 11, holidays, settings, {});
    const staff = makeStaff(8, 6);

    const res = await solve({
      calendar: cal,
      staff,
      settings,
      prev: PREV_EMPTY,
      locks: {},
      seed: 1,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const longGaps = findLongGaps(cal, staff, res.cells, settings, PREV_EMPTY);
    expect(longGaps).toHaveLength(0);
    const violations = validateSchedule(cal, staff, res.cells, settings, PREV_EMPTY);
    expect(violations.filter((v) => v.code === 'LONG_GAP')).toHaveLength(0);
  });

  it('4) rotating shift safety forbids Night -> Morning transitions (min 11h rest)', () => {
    const night = { isNightShift: true, category: 'night' };
    const night12 = { isNightShift: true, category: 'shift_12h_night' };
    const morning = { isNightShift: false, category: 'morning' };
    const day12 = { isNightShift: false, category: 'shift_12h_day' };
    const evening = { isNightShift: false, category: 'evening' };

    expect(isForbiddenNightToMorningTransition(night, morning)).toBe(true);
    expect(isForbiddenNightToMorningTransition(night12, day12)).toBe(true);
    expect(isForbiddenNightToMorningTransition(night, evening)).toBe(false);
    expect(isForbiddenNightToMorningTransition(morning, morning)).toBe(false);
  });

  it('5) computeFeasibleGapBounds blocks mathematically impossible values (e.g. 24 days off with 9 duties)', () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    // 30 günde 3 kişi, günde 1 nöbet -> kişi başı 10 nöbet (en az 19 gün dolu -> max 11 gün boşluk mümkün, 24 imkânsız!)
    const cal = buildMonthCalendar(
      2026,
      11,
      holidays,
      {
        ...DEFAULT_SETTINGS,
        demandDefaults: {
          weekday: { nobet: 1, mesai: 0 },
          halfHoliday: { nobet: 1, mesai: 0 },
          saturday: { nobet: 1, mesai: 0 },
          sunday: { nobet: 1, mesai: 0 },
          holiday: { nobet: 1, mesai: 0 },
        },
      },
      {},
    );
    const bounds = computeFeasibleGapBounds(cal, makeStaff(3, 3));
    expect(bounds.maxFeasibleDays).toBeLessThanOrEqual(11);
    expect(bounds.maxFeasibleDays).toBeLessThan(24);
    expect(bounds.recommendedDays).toBeGreaterThanOrEqual(1);
    expect(bounds.recommendedDays).toBeLessThanOrEqual(bounds.maxFeasibleDays);
  });
});
