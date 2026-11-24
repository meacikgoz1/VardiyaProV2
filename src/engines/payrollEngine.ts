/**
 * VardiyaPro Gelir & Mesai Hesaplama Motoru — saf TypeScript (UI / React / ağ bağımsız).
 * Türkiye (TR) ve Global (EN / USD-EUR) bordro profillerini, kümülatif gelir vergisi
 * dilimi simülasyonunu ve ay sonu bordro kontrol özetini hesaplar.
 */
import type { MonthCalendar } from '../core/types';
import type { ShiftRecord } from '../db/localDb';

export type PayrollProfile = 'TR' | 'GLOBAL';

export interface TaxBracket {
  /** Dilim üst sınırı (TL). Son dilim için Infinity. */
  upTo: number;
  /** Oran (örn. 0.15 = %15) */
  rate: number;
}

/** Varsayılan Türkiye Gelir Vergisi kümülatif dilimleri (simülasyon) */
export const DEFAULT_TR_TAX_BRACKETS: TaxBracket[] = [
  { upTo: 158_000, rate: 0.15 },
  { upTo: 330_000, rate: 0.2 },
  { upTo: 1_200_000, rate: 0.27 },
  { upTo: 4_300_000, rate: 0.35 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.4 },
];

export const DEFAULT_STAMP_TAX_RATE = 0.00759;

export interface PayrollConfig {
  profile: PayrollProfile;
  // Ortak
  annualLeaveEntitlement: number; // Yıllık izin hakkı (gün, varsayılan 20)
  usedLeaveDaysBeforeMonth: number; // Yıl içinde bu aydan önce kullanılan izin günü
  adminLeaveHours: number; // İdari izin (saat, zorunlu çalışma saatinden düşülür)

  // Türkiye (TR) Profili
  trHourlyRate: number; // Normal nöbet saatlik brüt ücret (TRY)
  trHazardMultiplier: number; // Özellikli birim çarpanı (varsayılan 1.5 = %50 artırımlı)
  trOnCallRate: number; // İcap nöbeti oranı (varsayılan 0.4 = %40)
  trHolidayBonusRate: number; // Bayram/resmi tatil ek artırım oranı (varsayılan 0.25 = +%25)
  trNightDiffPerHour: number; // Gece çalışma farkı (saatlik TRY)
  trMonthlySalaryBase: number; // Bu ayki normal maaş gelir vergisi matrahı (TRY)
  trPriorCumulativeBase: number; // Geçmiş aylardan devreden kümülatif vergi matrahı (TRY)
  trStampTaxRate: number; // Damga vergisi oranı (varsayılan 0.00759)
  trTaxBrackets?: TaxBracket[];

  // Global Profil (EN / USD-EUR)
  globalBaseHourlyRate: number; // Base hourly rate
  globalOvertimeMultiplier: 1.5 | 2; // 1.5x or 2.0x
  globalNightDiffPerHour: number; // Night shift differential per hour
  globalWeekendMultiplier: number; // Weekend rate multiplier (e.g. 1.25 or 1.5)
  globalHolidayMultiplier: number; // Public holiday multiplier (e.g. 2.0)
  globalEstimatedTaxRate: number; // Flat estimated tax rate (e.g. 0.20)
}

export const DEFAULT_PAYROLL_CONFIG: PayrollConfig = {
  profile: 'TR',
  annualLeaveEntitlement: 20,
  usedLeaveDaysBeforeMonth: 0,
  adminLeaveHours: 0,

  trHourlyRate: 185,
  trHazardMultiplier: 1.5,
  trOnCallRate: 0.4,
  trHolidayBonusRate: 0.25,
  trNightDiffPerHour: 25,
  trMonthlySalaryBase: 45_000,
  trPriorCumulativeBase: 140_000,
  trStampTaxRate: DEFAULT_STAMP_TAX_RATE,

  globalBaseHourlyRate: 38,
  globalOvertimeMultiplier: 1.5,
  globalNightDiffPerHour: 5,
  globalWeekendMultiplier: 1.25,
  globalHolidayMultiplier: 2,
  globalEstimatedTaxRate: 0.2,
};

export interface TaxSlice {
  rate: number;
  taxableAmount: number;
  taxAmount: number;
}

export interface TaxSimulationResult {
  startingCumulativeBase: number;
  endingCumulativeBase: number;
  startingRate: number;
  endingRate: number;
  bracketTransition: boolean;
  slices: TaxSlice[];
  incomeTax: number;
  stampTax: number;
  totalDeductions: number;
  netPay: number;
}

export interface PayrollDayRow {
  date: string;
  day: number;
  dow: number;
  isWeekend: boolean;
  isHoliday: boolean;
  holidayName?: string;
  shiftType: ShiftRecord['shift_type'];
  startTime: string;
  endTime: string;
  hours: number;
  nightHours: number;
  onCallHours: number;
  isHazardUnit: boolean;
  note: string;
}

export interface PayrollSummary {
  profile: PayrollProfile;
  year: number;
  month: number;

  // Saat dökümü
  baseMandatoryHours: number;
  leaveDeductedHours: number;
  adminLeaveHours: number;
  mandatoryHours: number;
  totalWorkedHours: number;
  overtimeHours: number;
  normalOvertimeHours: number;
  hazardOvertimeHours: number;
  holidayHours: number;
  weekendHours: number;
  nightHours: number;
  onCallHours: number;

  // İzin durumu
  leaveDaysThisMonth: number;
  remainingLeaveDays: number;

  // Ücret kırılımı (Brüt)
  normalOvertimePay: number;
  hazardOvertimePay: number;
  onCallPay: number;
  holidayBonusPay: number;
  nightDiffPay: number;
  weekendDiffPay: number;
  grossExtraPay: number;

  // Vergi ve Net
  taxSimulation: TaxSimulationResult;
  netExtraPay: number;

  // Gün gün döküm (bordro kontrol özeti & PDF için)
  rows: PayrollDayRow[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Bir vardiyanın 20:00–06:00 gece penceresiyle kesişen saat miktarını hesaplar.
 * Örn: 24 saatlik nöbet = 10 saat gece; 08:30–16:30 = 0 saat; 16:00–08:00 = 10 saat.
 */
export function computeNightHours(startTime: string, endTime: string, totalHours: number): number {
  if (totalHours <= 0) return 0;
  if (totalHours >= 24) return 10;

  const startMin = parseMinutes(startTime);
  const durationMin = Math.round(totalHours * 60);
  const endMin = startMin + durationMin;

  // Gece pencereleri (iki takvim gününü kapsayacak şekilde): [0, 360], [1200, 1800], [2640, 3240]
  const windows: [number, number][] = [
    [0, 6 * 60],
    [20 * 60, 30 * 60],
    [44 * 60, 54 * 60],
  ];

  let overlapMin = 0;
  for (const [wStart, wEnd] of windows) {
    const lo = Math.max(startMin, wStart);
    const hi = Math.min(endMin, wEnd);
    if (hi > lo) overlapMin += hi - lo;
  }
  return round2(overlapMin / 60);
}

/**
 * Türkiye kümülatif gelir vergisi dilimi simülasyonu.
 * Önceki kümülatif matrah + bu ayki normal maaş matrahının üzerine eklenen brüt nöbet ücretinin
 * hangi dilimlere denk geldiğini parça parça (dilim geçişli) hesaplar.
 */
export function simulateTrIncomeTax(
  priorCumulativeBase: number,
  monthlySalaryBase: number,
  grossExtraPay: number,
  stampTaxRate = DEFAULT_STAMP_TAX_RATE,
  brackets: TaxBracket[] = DEFAULT_TR_TAX_BRACKETS,
): TaxSimulationResult {
  const baseStart = Math.max(0, priorCumulativeBase) + Math.max(0, monthlySalaryBase);
  const gross = Math.max(0, grossExtraPay);
  const baseEnd = baseStart + gross;

  const rateAt = (amount: number): number => {
    for (const b of brackets) {
      if (amount <= b.upTo) return b.rate;
    }
    return brackets[brackets.length - 1]?.rate ?? 0.35;
  };

  const startingRate = rateAt(baseStart);
  const endingRate = gross > 0 ? rateAt(baseEnd) : startingRate;

  const slices: TaxSlice[] = [];
  let cursor = baseStart;
  let remaining = gross;
  let incomeTax = 0;

  for (const bracket of brackets) {
    if (remaining <= 0) break;
    if (cursor >= bracket.upTo) continue;

    const capacity = bracket.upTo === Number.POSITIVE_INFINITY ? remaining : bracket.upTo - cursor;
    const portion = Math.min(remaining, capacity);
    if (portion > 0) {
      const tax = portion * bracket.rate;
      slices.push({
        rate: bracket.rate,
        taxableAmount: round2(portion),
        taxAmount: round2(tax),
      });
      incomeTax += tax;
      cursor += portion;
      remaining -= portion;
    }
  }

  const stampTax = gross * Math.max(0, stampTaxRate);
  const totalDeductions = incomeTax + stampTax;
  const netPay = Math.max(0, gross - totalDeductions);

  return {
    startingCumulativeBase: round2(baseStart),
    endingCumulativeBase: round2(baseEnd),
    startingRate,
    endingRate,
    bracketTransition: endingRate > startingRate,
    slices,
    incomeTax: round2(incomeTax),
    stampTax: round2(stampTax),
    totalDeductions: round2(totalDeductions),
    netPay: round2(netPay),
  };
}

/**
 * Seçili ayın takvimi, bireysel vardiya kayıtları ve ücret yapılandırmasına göre
 * tüm gelir, fazla mesai, gece/bayram/özellikli birim farkları ve vergi simülasyonunu üretir.
 */
export function calculateMonthlyPayroll(
  calendar: MonthCalendar,
  shiftsByDate: Record<string, ShiftRecord>,
  config: PayrollConfig,
): PayrollSummary {
  const baseMandatoryHours = calendar.days.reduce((sum, d) => sum + d.targetHours, 0);

  let leaveDeductedHours = 0;
  let leaveDaysThisMonth = 0;
  let totalWorkedHours = 0;
  let hazardWorkedHours = 0;
  let holidayHours = 0;
  let weekendHours = 0;
  let nightHours = 0;
  let onCallHours = 0;

  const rows: PayrollDayRow[] = [];

  for (const dayInfo of calendar.days) {
    const rec = shiftsByDate[dayInfo.date];
    if (!rec || rec.shift_type === 'off') continue;

    const isWeekend = dayInfo.dow === 0 || dayInfo.dow === 6;
    const isHoliday = rec.is_holiday || dayInfo.kind === 'holiday' || dayInfo.kind === 'halfHoliday';

    if (rec.shift_type === 'leave') {
      leaveDaysThisMonth += 1;
      leaveDeductedHours += dayInfo.targetHours;
      rows.push({
        date: dayInfo.date,
        day: dayInfo.day,
        dow: dayInfo.dow,
        isWeekend,
        isHoliday,
        holidayName: dayInfo.holiday?.name,
        shiftType: rec.shift_type,
        startTime: rec.start_time,
        endTime: rec.end_time,
        hours: 0,
        nightHours: 0,
        onCallHours: 0,
        isHazardUnit: false,
        note: rec.note,
      });
      continue;
    }

    if (rec.shift_type === 'on_call') {
      const h = Math.max(0, rec.hours);
      onCallHours += h;
      rows.push({
        date: dayInfo.date,
        day: dayInfo.day,
        dow: dayInfo.dow,
        isWeekend,
        isHoliday,
        holidayName: dayInfo.holiday?.name,
        shiftType: rec.shift_type,
        startTime: rec.start_time,
        endTime: rec.end_time,
        hours: 0,
        nightHours: 0,
        onCallHours: h,
        isHazardUnit: rec.is_hazard_unit,
        note: rec.note,
      });
      continue;
    }

    const h = Math.max(0, rec.hours);
    const nh = computeNightHours(rec.start_time, rec.end_time, h);
    totalWorkedHours += h;
    nightHours += nh;
    if (rec.is_hazard_unit) hazardWorkedHours += h;
    if (isHoliday) holidayHours += h;
    if (isWeekend) weekendHours += h;

    rows.push({
      date: dayInfo.date,
      day: dayInfo.day,
      dow: dayInfo.dow,
      isWeekend,
      isHoliday,
      holidayName: dayInfo.holiday?.name,
      shiftType: rec.shift_type,
      startTime: rec.start_time,
      endTime: rec.end_time,
      hours: h,
      nightHours: nh,
      onCallHours: 0,
      isHazardUnit: rec.is_hazard_unit,
      note: rec.note,
    });
  }

  const adminLeaveHours = Math.max(0, config.adminLeaveHours);
  const mandatoryHours = Math.max(0, baseMandatoryHours - leaveDeductedHours - adminLeaveHours);
  const overtimeHours = Math.max(0, totalWorkedHours - mandatoryHours);

  // Fazla mesainin özellikli birim oranı (orantılı dağılım)
  const hazardRatio = totalWorkedHours > 0 ? Math.min(1, hazardWorkedHours / totalWorkedHours) : 0;
  const hazardOvertimeHours = round2(overtimeHours * hazardRatio);
  const normalOvertimeHours = round2(overtimeHours - hazardOvertimeHours);

  const remainingLeaveDays = Math.max(
    0,
    config.annualLeaveEntitlement - Math.max(0, config.usedLeaveDaysBeforeMonth) - leaveDaysThisMonth,
  );

  if (config.profile === 'TR') {
    const rate = Math.max(0, config.trHourlyRate);
    const hazardMult = Math.max(1, config.trHazardMultiplier);
    const onCallMult = Math.max(0, config.trOnCallRate);
    const holidayBonus = Math.max(0, config.trHolidayBonusRate);
    const nightDiffRate = Math.max(0, config.trNightDiffPerHour);

    const normalOvertimePay = round2(normalOvertimeHours * rate);
    const hazardOvertimePay = round2(hazardOvertimeHours * rate * hazardMult);
    const onCallPay = round2(onCallHours * rate * onCallMult);
    // Bayram/Resmî tatil artırımı: tatil saatleri üzerinden ek artırım (fazla mesai ile sınırlı değil, tatilde fiili çalışmaya uygulanır)
    const holidayBonusPay = round2(holidayHours * rate * holidayBonus);
    const nightDiffPay = round2(nightHours * nightDiffRate);

    const grossExtraPay = round2(
      normalOvertimePay + hazardOvertimePay + onCallPay + holidayBonusPay + nightDiffPay,
    );

    const taxSimulation = simulateTrIncomeTax(
      config.trPriorCumulativeBase,
      config.trMonthlySalaryBase,
      grossExtraPay,
      config.trStampTaxRate,
      config.trTaxBrackets ?? DEFAULT_TR_TAX_BRACKETS,
    );

    return {
      profile: 'TR',
      year: calendar.year,
      month: calendar.month,
      baseMandatoryHours: round2(baseMandatoryHours),
      leaveDeductedHours: round2(leaveDeductedHours),
      adminLeaveHours: round2(adminLeaveHours),
      mandatoryHours: round2(mandatoryHours),
      totalWorkedHours: round2(totalWorkedHours),
      overtimeHours: round2(overtimeHours),
      normalOvertimeHours,
      hazardOvertimeHours,
      holidayHours: round2(holidayHours),
      weekendHours: round2(weekendHours),
      nightHours: round2(nightHours),
      onCallHours: round2(onCallHours),
      leaveDaysThisMonth,
      remainingLeaveDays,
      normalOvertimePay,
      hazardOvertimePay,
      onCallPay,
      holidayBonusPay,
      nightDiffPay,
      weekendDiffPay: 0,
      grossExtraPay,
      taxSimulation,
      netExtraPay: taxSimulation.netPay,
      rows,
    };
  }

  // GLOBAL PROFİL (EN / USD-EUR)
  const baseRate = Math.max(0, config.globalBaseHourlyRate);
  const otMult = config.globalOvertimeMultiplier;
  const nightDiff = Math.max(0, config.globalNightDiffPerHour);
  const wkndBonus = Math.max(0, config.globalWeekendMultiplier - 1);
  const holBonus = Math.max(0, config.globalHolidayMultiplier - 1);
  const estTax = Math.min(0.6, Math.max(0, config.globalEstimatedTaxRate));

  const normalOvertimePay = round2(overtimeHours * baseRate * otMult);
  const onCallPay = round2(onCallHours * baseRate * 0.25);
  const nightDiffPay = round2(nightHours * nightDiff);
  const weekendDiffPay = round2(weekendHours * baseRate * wkndBonus);
  const holidayBonusPay = round2(holidayHours * baseRate * holBonus);
  const grossExtraPay = round2(
    normalOvertimePay + onCallPay + nightDiffPay + weekendDiffPay + holidayBonusPay,
  );
  const incomeTax = round2(grossExtraPay * estTax);
  const netPay = round2(Math.max(0, grossExtraPay - incomeTax));

  const taxSimulation: TaxSimulationResult = {
    startingCumulativeBase: 0,
    endingCumulativeBase: grossExtraPay,
    startingRate: estTax,
    endingRate: estTax,
    bracketTransition: false,
    slices: grossExtraPay > 0 ? [{ rate: estTax, taxableAmount: grossExtraPay, taxAmount: incomeTax }] : [],
    incomeTax,
    stampTax: 0,
    totalDeductions: incomeTax,
    netPay,
  };

  return {
    profile: 'GLOBAL',
    year: calendar.year,
    month: calendar.month,
    baseMandatoryHours: round2(baseMandatoryHours),
    leaveDeductedHours: round2(leaveDeductedHours),
    adminLeaveHours: round2(adminLeaveHours),
    mandatoryHours: round2(mandatoryHours),
    totalWorkedHours: round2(totalWorkedHours),
    overtimeHours: round2(overtimeHours),
    normalOvertimeHours: round2(overtimeHours),
    hazardOvertimeHours: 0,
    holidayHours: round2(holidayHours),
    weekendHours: round2(weekendHours),
    nightHours: round2(nightHours),
    onCallHours: round2(onCallHours),
    leaveDaysThisMonth,
    remainingLeaveDays,
    normalOvertimePay,
    hazardOvertimePay: 0,
    onCallPay,
    holidayBonusPay,
    nightDiffPay,
    weekendDiffPay,
    grossExtraPay,
    taxSimulation,
    netExtraPay: netPay,
    rows,
  };
}
