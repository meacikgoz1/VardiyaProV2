/**
 * Boşluk (ardışık görevsiz gün) hesabı — çözücü, doğrulayıcı, istatistik ve arayüz ortak kullanır.
 *
 * Tanım (kişi başına):
 * - Boşluk, kişinin ne NÖBET ne MESAİ tuttuğu ardışık günlerden oluşan en uzun dizidir.
 * - Nöbet sonrası dinlenme (DİNLENME, önceki aydan taşan dahil) boşluk günü SAYILIR.
 * - Yıllık izin, izne bitişik hafta sonu, onaylı boş gün isteği ve kullanıcının görevsiz olarak
 *   kilitlediği gün diziyi KESER (istenen/zorunlu boş günlerdir, sayılmaz).
 * - Kişiye hiçbir görev yazılamayacak gün (ör. yalnız-mesai personel için mesai ihtiyacı 0 olan ve
 *   ek mesai yazılamayan hafta sonu/tatil) tamamen ATLANIR: ne sayılır ne diziyi keser.
 * - Önceki ay: sondan bir önceki gün nöbet tutup son gün tutmayan kişinin önceki ayın son günü
 *   dinlenmedir → ayın 1'inden başlayan diziye +1 eklenir. Ay sonuna değen dizi ay içi uzunluğuyla sayılır.
 */
import { computeBlocks } from './calendar';
import type { Cells, GapDiagnostics, GapRuleMode, MonthCalendar, NobetOverrides, PrevMonthInfo, Settings, Staff, StaffBlocks } from './types';

export const G_FREE = 0; // görev yoksa boşluk günü
export const G_WORK = 1;
export const G_BREAK = 2;
export const G_SKIP = 3;

export interface GapRun {
  /** ay içindeki ilk boşluk günü */
  from: number;
  /** ay içindeki son boşluk günü */
  to: number;
  /** önceki aydan taşan gün dahil uzunluk */
  length: number;
}

export interface GapConfig {
  mode: GapRuleMode;
  /** 0 = kural kapalı veya no_extra_gap */
  maxGap: number;
  hard: boolean;
}

export function gapConfig(s: Settings): GapConfig {
  if (s.gapRule) {
    if (s.gapRule.mode === 'none' || s.gapRule.mode === 'full') {
      return { mode: 'none', maxGap: 0, hard: false };
    }
    if (s.gapRule.mode === 'no_extra_gap') {
      return { mode: 'no_extra_gap', maxGap: 0, hard: false };
    }
    const rawDays = typeof s.gapRule.maxDays === 'number' ? s.gapRule.maxDays : (s.maxGap ?? 4);
    const clamped = Math.max(1, Math.min(15, Math.floor(rawDays)));
    return { mode: 'max_days', maxGap: clamped, hard: (s.gapMode ?? 'hard') === 'hard' };
  }
  const raw = typeof s.maxGap === 'number' ? s.maxGap : 4;
  if (raw <= 0) return { mode: 'none', maxGap: 0, hard: false };
  return { mode: 'max_days', maxGap: Math.floor(raw), hard: (s.gapMode ?? 'hard') === 'hard' };
}

/**
 * Ekstra Boş Gün (ExtraGap[p, d]) sayısı:
 * Çalışmıyor (W=0), 24s zorunlu dinlenmesinde değil (R24=0) ve izin/istek değil (L=0).
 */
export function countExtraGapDays(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  prev: PrevMonthInfo,
): number {
  let total = 0;
  for (const st of staff) {
    if (st.active === false) continue;
    const b = computeBlocks(st, cal, prev);
    const row = cells[st.id] ?? {};
    for (let d = 1; d <= cal.daysInMonth; d++) {
      const t = row[d]?.t;
      const isWorking = t === 'NOBET' || t === 'MESAI';
      if (isWorking) continue;
      // 24s sonrası zorunlu dinlenme (R24): önceki gün NOBET veya önceki ay son günü NOBET
      const isR24 =
        t === 'DINLENME' ||
        (d === 1 && prev.nobetOnLastDay.includes(st.id)) ||
        (d > 1 && row[d - 1]?.t === 'NOBET');
      if (isR24) continue;
      // İzin / mazeret (L)
      const blk = b.byDay[d];
      if (blk === 'IZIN' || blk === 'IZIN_HS' || blk === 'ISTEK' || t === 'IZIN' || t === 'ISTEK') continue;
      total++;
    }
  }
  return total;
}

export function computeGapDiagnostics(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  settings: Settings,
  prev: PrevMonthInfo,
  nobetOverrides: NobetOverrides = {},
): GapDiagnostics {
  const gc = gapConfig(settings);
  const totalExtraGapDays = countExtraGapDays(cal, staff, cells, prev);
  const longItems = gc.mode === 'max_days' ? findLongGaps(cal, staff, cells, settings, prev, nobetOverrides) : [];
  let reasonIfNonZero: string | undefined;

  if (gc.mode === 'no_extra_gap' && totalExtraGapDays > 0) {
    reasonIfNonZero = `24 saat yasal dinlenmeler korundu; mevcut personel sayısı günlük kadrodan fazla olduğu için minimum ${totalExtraGapDays} ekstra boş gün oluştu.`;
  } else if (gc.mode === 'max_days' && longItems.length > 0) {
    reasonIfNonZero = `En fazla ${gc.maxGap} gün boşluk sınırı ${longItems.length} aralıkta aşıldı.`;
  }

  return {
    totalExtraGapDays,
    maxExtraGapExceeded: longItems.length,
    ...(reasonIfNonZero ? { reasonIfNonZero } : {}),
  };
}

/**
 * Vardiya dönüş güvenliği (Vardiyalı / Hibrit sistem):
 * Gece vardiyasından (`isNightShift`) ertesi gün Sabah vardiyasına (`morning` / `shift_12h_day`)
 * geçişi yasaklar (minimum 11 saat dinlenme kuralı).
 */
export function isForbiddenNightToMorningTransition(
  prevShift: { isNightShift: boolean; category: string } | null | undefined,
  nextShift: { isNightShift: boolean; category: string } | null | undefined,
): boolean {
  if (!prevShift || !nextShift) return false;
  if (!prevShift.isNightShift) return false;
  return nextShift.category === 'morning' || nextShift.category === 'shift_12h_day';
}

export interface FeasibleGapBounds {
  minDays: number;
  /** Mevcut kadro ve nöbet/mesai ihtiyacıyla matematiksel olarak mümkün en yüksek ardışık boş gün */
  maxFeasibleDays: number;
  /** Mevcut kadro için önerilen dengeli boşluk sınırı */
  recommendedDays: number;
  avgDutiesPerPerson: number;
}

/**
 * Mevcut ay, aktif kadro ve günlük nöbet/mesai ihtiyacına göre matematiksel olarak mümkün
 * peşpeşe boş gün üst sınırını hesaplar. (Örn. 30 günde 9 nöbet tutacak kadroda 24 gün boşluk girilmesini engeller.)
 */
export function computeFeasibleGapBounds(
  cal: MonthCalendar,
  activeStaff: Staff[],
): FeasibleGapBounds {
  const D = cal.daysInMonth;
  const P = activeStaff.filter((s) => s.active !== false).length;
  const nobetP = activeStaff.filter((s) => s.active !== false && s.canNobet).length;

  let totalNobet = 0;
  let totalMesai = 0;
  for (const d of cal.days) {
    totalNobet += Math.max(0, d.demand.nobet);
    totalMesai += Math.max(0, d.demand.mesai);
  }

  if (P === 0) {
    return { minDays: 1, maxFeasibleDays: 15, recommendedDays: 4, avgDutiesPerPerson: 0 };
  }

  const avgDuties = (totalNobet + totalMesai) / P;
  const minDuties = Math.floor(avgDuties);
  const minNobet = nobetP > 0 ? Math.floor(totalNobet / nobetP) : 0;

  // Her 24s nöbet + zorunlu dinlenme en az 2 gün kaplar (son gün hariç: 2*minNobet - 1)
  const occupiedByNobet = minNobet > 0 ? 2 * minNobet - 1 : 0;
  const minOccupied = Math.max(minDuties, occupiedByNobet);

  // Matematiksel olarak mümkün maksimum peşpeşe boşluk (1..15 arasında sınırlı)
  const rawMax = Math.max(1, D - minOccupied);
  const maxFeasibleDays = Math.max(1, Math.min(15, rawMax));

  // Önerilen dengeli sınır
  const spread = minDuties > 0 ? Math.ceil((D - minDuties) / minDuties) : 4;
  const recommendedDays = Math.max(1, Math.min(maxFeasibleDays, Math.max(2, spread)));

  return {
    minDays: 1,
    maxFeasibleDays,
    recommendedDays,
    avgDutiesPerPerson: Math.round(avgDuties * 10) / 10,
  };
}

/** cls[d] (d = 1..D) sınıflarından boşluk dizileri. carry: ayın 1'inden önce süregelen boşluk günü. */
export function gapRunsFromClasses(cls: ArrayLike<number>, D: number, carry: number, offset = 0): GapRun[] {
  const out: GapRun[] = [];
  let len = carry;
  let inMonth = 0;
  let from = 0;
  let to = 0;
  const close = () => {
    if (inMonth > 0) out.push({ from, to, length: len });
    len = 0;
    inMonth = 0;
  };
  for (let d = 1; d <= D; d++) {
    const c = cls[offset + d];
    if (c === G_SKIP) continue;
    if (c === G_FREE) {
      if (inMonth === 0) from = d;
      to = d;
      inMonth++;
      len++;
    } else close();
  }
  close();
  return out;
}

/** Önceki aydan taşan boşluk günü (bilinen kadarıyla). */
export function gapCarry(staffId: string, prev: PrevMonthInfo): number {
  return prev.nobetOnSecondLastDay.includes(staffId) && !prev.nobetOnLastDay.includes(staffId) ? 1 : 0;
}

/** Kişinin o ay nöbet tutabilir sayılıp sayılmadığı (çözücüyle aynı kural). */
export function canNobetThisMonth(st: Staff, ov: NobetOverrides[string] | undefined): boolean {
  return st.canNobet || (!!ov && ((typeof ov.count === 'number' && ov.count > 0) || !!ov.days?.length));
}

/**
 * Hücrelerden bağımsız (statik) gün sınıfı: G_BREAK / G_SKIP / G_FREE.
 * lockedOff(d): kullanıcı o günü görevsiz kilitlemiş mi.
 */
export function staticGapClass(
  cal: MonthCalendar,
  settings: Settings,
  blocks: StaffBlocks,
  canNobet: boolean,
  d: number,
  lockedOff: boolean,
): number {
  const r = blocks.byDay[d];
  if (r === 'IZIN' || r === 'IZIN_HS' || r === 'ISTEK' || r === 'HAFTALIK') return G_BREAK;
  if (lockedOff) return G_BREAK;
  const di = cal.days[d - 1];
  const nOK = canNobet && di.demand.nobet > 0;
  const mOK = di.demand.mesai > 0 || (settings.mesaiDemandMode === 'min' && di.targetHours > 0);
  return nOK || mOK ? G_FREE : G_SKIP;
}

/** Hücre tablosundan bir kişinin boşluk dizileri. */
export function staffGapRuns(
  cal: MonthCalendar,
  st: Staff,
  cells: Cells,
  settings: Settings,
  prev: PrevMonthInfo,
  nobetOverrides: NobetOverrides = {},
  blocks?: StaffBlocks,
): GapRun[] {
  const D = cal.daysInMonth;
  const b = blocks ?? computeBlocks(st, cal, prev);
  const can = canNobetThisMonth(st, nobetOverrides[st.id]);
  const row = cells[st.id] ?? {};
  const cls = new Uint8Array(D + 1);
  for (let d = 1; d <= D; d++) {
    const c = row[d];
    if (c?.t === 'NOBET' || c?.t === 'MESAI') cls[d] = G_WORK;
    else cls[d] = staticGapClass(cal, settings, b, can, d, !!c?.locked);
  }
  return gapRunsFromClasses(cls, D, gapCarry(st.id, prev));
}

export interface LongGapItem {
  staffId: string;
  name: string;
  from: number;
  to: number;
  length: number;
}

/** maxGap'ten uzun tüm boşluklar (maxGap = 0 ise boş liste). */
export function findLongGaps(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  settings: Settings,
  prev: PrevMonthInfo,
  nobetOverrides: NobetOverrides = {},
): LongGapItem[] {
  const { maxGap } = gapConfig(settings);
  if (maxGap <= 0) return [];
  const out: LongGapItem[] = [];
  for (const st of staff) {
    if (st.active === false) continue;
    for (const r of staffGapRuns(cal, st, cells, settings, prev, nobetOverrides)) {
      if (r.length > maxGap) out.push({ staffId: st.id, name: st.name, from: r.from, to: r.to, length: r.length });
    }
  }
  return out;
}
