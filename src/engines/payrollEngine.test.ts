import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '../core/calendar';
import { getHolidays } from '../core/holidays';
import { DEFAULT_SETTINGS } from '../core/types';
import type { ShiftRecord } from '../db/localDb';
import {
  calculateMonthlyPayroll,
  computeNightHours,
  DEFAULT_PAYROLL_CONFIG,
  DEFAULT_TR_TAX_BRACKETS,
  simulateTrIncomeTax,
  type PayrollConfig,
} from './payrollEngine';

function makeShift(
  date: string,
  overrides: Partial<ShiftRecord> = {},
): ShiftRecord {
  return {
    id: `s-${date}`,
    user_id: 'u-1',
    unit_id: null,
    shift_date: date,
    shift_type: '24h',
    start_time: '08:30',
    end_time: '08:30',
    hours: 24,
    is_hazard_unit: false,
    is_holiday: false,
    note: '',
    sync_status: 'synced',
    updated_at: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

describe('computeNightHours', () => {
  it('returns 10 night hours for a 24h shift', () => {
    expect(computeNightHours('08:30', '08:30', 24)).toBe(10);
  });

  it('returns 0 night hours for a daytime 08:30-16:30 shift', () => {
    expect(computeNightHours('08:30', '16:30', 8)).toBe(0);
  });

  it('returns 10 night hours for a 16:00-08:00 (16h) night shift', () => {
    expect(computeNightHours('16:00', '08:00', 16)).toBe(10);
  });

  it('returns 4 night hours for an evening 16:00-00:00 (8h) shift', () => {
    expect(computeNightHours('16:00', '00:00', 8)).toBe(4);
  });

  it('returns 6 night hours for a 00:00-08:00 (8h) shift', () => {
    expect(computeNightHours('00:00', '08:00', 8)).toBe(6);
  });
});

describe('simulateTrIncomeTax', () => {
  it('stays inside the 15% bracket when cumulative base is low', () => {
    const res = simulateTrIncomeTax(50_000, 30_000, 10_000, 0.00759, DEFAULT_TR_TAX_BRACKETS);
    expect(res.startingRate).toBe(0.15);
    expect(res.endingRate).toBe(0.15);
    expect(res.bracketTransition).toBe(false);
    expect(res.incomeTax).toBe(1500);
    expect(res.stampTax).toBe(75.9);
    expect(res.netPay).toBe(8424.1);
  });

  it('splits extra pay accurately across 15% -> 20% bracket transition', () => {
    // baseStart = 120_000 + 35_000 = 155_000; 15% cap is 158_000 -> 3_000 @ 15% + 7_000 @ 20%
    const res = simulateTrIncomeTax(120_000, 35_000, 10_000, 0, DEFAULT_TR_TAX_BRACKETS);
    expect(res.startingRate).toBe(0.15);
    expect(res.endingRate).toBe(0.2);
    expect(res.bracketTransition).toBe(true);
    expect(res.slices).toHaveLength(2);
    expect(res.slices[0]).toEqual({ rate: 0.15, taxableAmount: 3000, taxAmount: 450 });
    expect(res.slices[1]).toEqual({ rate: 0.2, taxableAmount: 7000, taxAmount: 1400 });
    expect(res.incomeTax).toBe(1850);
    expect(res.netPay).toBe(8150);
  });

  it('applies 27% and 35% brackets for high cumulative bases', () => {
    // baseStart = 1_195_000 -> 5_000 @ 27% + 5_000 @ 35%
    const res = simulateTrIncomeTax(1_150_000, 45_000, 10_000, 0, DEFAULT_TR_TAX_BRACKETS);
    expect(res.startingRate).toBe(0.27);
    expect(res.endingRate).toBe(0.35);
    expect(res.bracketTransition).toBe(true);
    expect(res.incomeTax).toBe(3100);
    expect(res.netPay).toBe(6900);
  });
});

describe('calculateMonthlyPayroll — TR Profile', () => {
  it('deducts official holidays (28 Oct half + 29 Oct full), annual leave, and admin leave from mandatory hours', () => {
    // Ekim 2026: 22 hafta içi günü; 28 Ekim arife (4sa), 29 Ekim Cumhuriyet Bayramı (0sa)
    // baseMandatory = 20 * 8 + 4 + 0 = 164 saat
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const cal = buildMonthCalendar(2026, 10, holidays, DEFAULT_SETTINGS, {});
    const shifts: Record<string, ShiftRecord> = {
      '2026-10-05': makeShift('2026-10-05', { shift_type: 'leave', hours: 0 }), // Pazartesi -> -8 saat
    };
    const cfg: PayrollConfig = {
      ...DEFAULT_PAYROLL_CONFIG,
      profile: 'TR',
      adminLeaveHours: 8,
      annualLeaveEntitlement: 20,
      usedLeaveDaysBeforeMonth: 4,
    };

    const res = calculateMonthlyPayroll(cal, shifts, cfg);
    expect(res.baseMandatoryHours).toBe(164);
    expect(res.leaveDeductedHours).toBe(8);
    expect(res.adminLeaveHours).toBe(8);
    expect(res.mandatoryHours).toBe(148);
    expect(res.leaveDaysThisMonth).toBe(1);
    expect(res.remainingLeaveDays).toBe(15);
  });

  it('computes hazard (+50%), on-call (40%), holiday bonus, night diff, and net pay in TR mode', () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const cal = buildMonthCalendar(2026, 10, holidays, DEFAULT_SETTINGS, {});
    // 8 adet 24 saatlik özellikli birim nöbeti = 192 saat (zorunlu 164 -> 28 saat fazla mesai)
    // + 1 adet 29 Ekim (Resmî tatil) nöbeti dahil
    // + 1 adet 16 saatlik icap nöbeti
    const dutyDates = [
      '2026-10-01',
      '2026-10-05',
      '2026-10-09',
      '2026-10-13',
      '2026-10-17',
      '2026-10-21',
      '2026-10-25',
      '2026-10-29', // Cumhuriyet Bayramı
    ];
    const shifts: Record<string, ShiftRecord> = {};
    for (const d of dutyDates) {
      shifts[d] = makeShift(d, { is_hazard_unit: true, is_holiday: d === '2026-10-29' });
    }
    shifts['2026-10-03'] = makeShift('2026-10-03', {
      shift_type: 'on_call',
      start_time: '16:30',
      end_time: '08:30',
      hours: 16,
      is_hazard_unit: true,
    });

    const cfg: PayrollConfig = {
      ...DEFAULT_PAYROLL_CONFIG,
      profile: 'TR',
      trHourlyRate: 200,
      trHazardMultiplier: 1.5,
      trOnCallRate: 0.4,
      trHolidayBonusRate: 0.25,
      trNightDiffPerHour: 20,
      trMonthlySalaryBase: 30_000,
      trPriorCumulativeBase: 50_000,
      trStampTaxRate: 0,
    };

    const res = calculateMonthlyPayroll(cal, shifts, cfg);
    expect(res.totalWorkedHours).toBe(192);
    expect(res.mandatoryHours).toBe(164);
    expect(res.overtimeHours).toBe(28);
    expect(res.hazardOvertimeHours).toBe(28);
    expect(res.normalOvertimeHours).toBe(0);
    // Hazard OT: 28 * 200 * 1.5 = 8400
    expect(res.hazardOvertimePay).toBe(8400);
    // On-call: 16 * 200 * 0.4 = 1280
    expect(res.onCallPay).toBe(1280);
    // Holiday bonus: 24 * 200 * 0.25 = 1200
    expect(res.holidayBonusPay).toBe(1200);
    // Night diff: 8 * 10 * 20 = 1600
    expect(res.nightHours).toBe(80);
    expect(res.nightDiffPay).toBe(1600);
    // Gross = 8400 + 1280 + 1200 + 1600 = 12480
    expect(res.grossExtraPay).toBe(12480);
    // 15% tax = 1872 -> Net = 10608
    expect(res.taxSimulation.incomeTax).toBe(1872);
    expect(res.netExtraPay).toBe(10608);
  });
});

describe('calculateMonthlyPayroll — GLOBAL Profile', () => {
  it('computes 1.5x overtime, night differential, and weekend multiplier', () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    // Kasım 2026: resmî tatil yok, 21 hafta içi -> 168 saat zorunlu
    const cal = buildMonthCalendar(2026, 11, holidays, DEFAULT_SETTINGS, {});
    const shifts: Record<string, ShiftRecord> = {};
    // 15 adet 12 saatlik gece vardiyası (20:00-08:00 -> 10 saat gece) = 180 saat (12 saat OT)
    // Bunlardan 2'si hafta sonu (7 Kasım Cmt, 8 Kasım Paz -> 24 saat weekend)
    const dates = [
      '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
      '2026-11-07', '2026-11-08',
      '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
      '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19',
    ];
    for (const d of dates) {
      shifts[d] = makeShift(d, {
        shift_type: 'night',
        start_time: '20:00',
        end_time: '08:00',
        hours: 12,
      });
    }

    const cfg: PayrollConfig = {
      ...DEFAULT_PAYROLL_CONFIG,
      profile: 'GLOBAL',
      globalBaseHourlyRate: 40,
      globalOvertimeMultiplier: 1.5,
      globalNightDiffPerHour: 5,
      globalWeekendMultiplier: 1.25,
      globalHolidayMultiplier: 2,
      globalEstimatedTaxRate: 0.2,
    };

    const res = calculateMonthlyPayroll(cal, shifts, cfg);
    expect(res.mandatoryHours).toBe(168);
    expect(res.totalWorkedHours).toBe(180);
    expect(res.overtimeHours).toBe(12);
    // OT pay: 12 * 40 * 1.5 = 720
    expect(res.normalOvertimePay).toBe(720);
    // Night diff: 15 * 10 * 5 = 750
    expect(res.nightDiffPay).toBe(750);
    // Weekend diff: 24 * 40 * 0.25 = 240
    expect(res.weekendDiffPay).toBe(240);
    // Gross = 720 + 750 + 240 = 1710; Net (20% tax) = 1368
    expect(res.grossExtraPay).toBe(1710);
    expect(res.netExtraPay).toBe(1368);
  });
});
