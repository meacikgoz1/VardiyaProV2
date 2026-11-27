/**
 * Çekirdek Türkçe mesajları yerine i18n: ihlal ve tanı kodları → çeviri anahtarı.
 * Kayıtlar `Record<…>` olduğu için yeni bir kod eklendiğinde tsc eksik çeviriyi yakalar.
 */
import type { DiagnosisCode, RelaxOption, UnavailableReason, Violation } from '../core/types';

export const VIOLATION_KEY: Record<Violation['code'], string> = {
  REST_AFTER_NOBET: 'v3.violation.REST_AFTER_NOBET',
  NOBET_NOT_ALLOWED: 'v3.violation.NOBET_NOT_ALLOWED',
  WORK_ON_LEAVE: 'v3.violation.WORK_ON_LEAVE',
  WORK_ON_LEAVE_WEEKEND: 'v3.violation.WORK_ON_LEAVE_WEEKEND',
  WORK_ON_REQUEST: 'v3.violation.WORK_ON_REQUEST',
  WORK_ON_WEEKLY: 'v3.violation.WORK_ON_WEEKLY',
  NOBET_INTO_BLOCKED: 'v3.violation.NOBET_INTO_BLOCKED',
  DEMAND_NOBET: 'v3.violation.DEMAND_NOBET',
  DEMAND_MESAI: 'v3.violation.DEMAND_MESAI',
  GUN_ASIRI: 'v3.violation.GUN_ASIRI',
  LONG_GAP: 'v3.violation.LONG_GAP',
  INACTIVE_STAFF: 'v3.violation.INACTIVE_STAFF',
};

export const DIAGNOSIS_KEY: Record<DiagnosisCode, string> = {
  NO_STAFF: 'v3.issues.code.NO_STAFF',
  NO_NOBET_STAFF: 'v3.issues.code.NO_NOBET_STAFF',
  OVERRIDE_LOCKS_EXCEED: 'v3.issues.code.OVERRIDE_LOCKS_EXCEED',
  OVERRIDE_TOO_MANY: 'v3.issues.code.OVERRIDE_TOO_MANY',
  LOCK_CANNOT_NOBET: 'v3.issues.code.LOCK_CANNOT_NOBET',
  LOCK_ON_BLOCKED: 'v3.issues.code.LOCK_ON_BLOCKED',
  LOCK_NOBET_BEFORE_BLOCKED: 'v3.issues.code.LOCK_NOBET_BEFORE_BLOCKED',
  LOCK_AFTER_NOBET: 'v3.issues.code.LOCK_AFTER_NOBET',
  LOCK_GUN_ASIRI: 'v3.issues.code.LOCK_GUN_ASIRI',
  LOCK_NOBET_EXCESS: 'v3.issues.code.LOCK_NOBET_EXCESS',
  LOCK_MESAI_EXCESS: 'v3.issues.code.LOCK_MESAI_EXCESS',
  CAP_NOBET: 'v3.issues.code.CAP_NOBET',
  CAP_WORK: 'v3.issues.code.CAP_WORK',
  CAP_TWO_DAYS: 'v3.issues.code.CAP_TWO_DAYS',
  CAP_AFTER_REST: 'v3.issues.code.CAP_AFTER_REST',
  CAP_GUN_ASIRI: 'v3.issues.code.CAP_GUN_ASIRI',
  GUN_ASIRI_INFEASIBLE: 'v3.issues.code.GUN_ASIRI_INFEASIBLE',
  SEARCH_FAILED: 'v3.issues.code.SEARCH_FAILED',
  LONG_GAP: 'v3.issues.code.LONG_GAP',
  CANCELLED: 'v3.issues.code.CANCELLED',
  INTERNAL: 'v3.issues.code.INTERNAL',
};

export const REASON_KEY: Record<UnavailableReason, string> = {
  IZIN: 'v3.issues.reason.IZIN',
  IZIN_HS: 'v3.issues.reason.IZIN_HS',
  ISTEK: 'v3.issues.reason.ISTEK',
  HAFTALIK: 'v3.issues.reason.HAFTALIK',
  DINLENME_PREV: 'v3.issues.reason.DINLENME_PREV',
  NEXT_DAY_BLOCKED: 'v3.issues.reason.NEXT_DAY_BLOCKED',
  CANNOT_NOBET: 'v3.issues.reason.CANNOT_NOBET',
  LOCKED_OFF: 'v3.issues.reason.LOCKED_OFF',
};

/** Gevşetme seçenekleri: 'run' = ayarı değiştirip yeniden oluşturur; 'team' = Ekip ekranına gider. */
export const RELAX_KIND: Record<RelaxOption, 'run' | 'team'> = {
  gunAsiriSoft: 'run',
  overtimeLoose: 'run',
  gapSoft: 'run',
  gapIncrease: 'run',
  reduceDemand: 'run',
  increaseDemand: 'run',
  removeLock: 'run',
  editRequest: 'team',
  enableNobet: 'team',
  addStaff: 'team',
  editOverride: 'team',
};
