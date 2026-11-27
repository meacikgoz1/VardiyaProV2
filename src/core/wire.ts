/**
 * CP-SAT servisine giden "tel modeli" ve servisten dönen çözümün çizelgeye çevrilmesi. Saf TypeScript.
 *
 * Takvim, izin çevresi kuralları, boşluk sınıfları ve saat hesabı yalnızca burada (telefon motoruyla
 * aynı `buildModel` üzerinden) türetilir; sunucu bunları kısıt olarak uygular. Modelde ad, birim adı
 * ya da personel kimliği YOKTUR: kişiler yalnızca sıra numarasıyla gider.
 */
import { computeGapDiagnostics, findLongGaps, G_BREAK, G_SKIP, gapConfig } from './gaps';
import { buildCells, computeStats, overtimeCapMinutes, type Assignment } from './hours';
import { buildModel, L_B, L_M, L_N, precheck } from './solver';
import type { Diagnosis, DiagnosisCode, SolveInput, SolveResult, Staff } from './types';

export interface WirePerson {
  /** sabit net dakika: önceki aydan taşan − hedef */
  base: number;
  canNobet: boolean;
  /** eşitlik grubu (bkz. fairness.ts) */
  eq: boolean;
  /** hafta sonu eşitliğine giren kişi: o ay nöbet tutabilen herkes */
  weq: boolean;
  /** gün başına '1' yıllık izin (mesai sayacı burada sıfırlanır) */
  leave: string;
  /** istenen tam nöbet sayısı, yoksa -1 */
  fixed: number;
  prevLast: boolean;
  prevSecond: boolean;
  gapCarry: number;
  /** gün başına '1' / '0' */
  nOK: string;
  mOK: string;
  /** '.' kilitsiz, 'N' nöbet, 'M' mesai, 'B' boş */
  lock: string;
  /** 'F' görev yoksa boşluk, 'B' diziyi keser, 'S' atlanır */
  gap: string;
}

export interface WireRules {
  gunAsiri: 'forbid' | 'minimize' | 'free';
  maxGap: number;
  gapHard: boolean;
  equalizeNobet: boolean;
  equalizeOvertime: boolean;
  equalizeWeekend: boolean;
  equalizeHoliday: boolean;
  equalizeGaps: boolean;
  spreadMesai: boolean;
  /** "uzun boş blok" kaç gün */
  blockLen: number;
  /** nöbet tutanlar arasında aşılmaması istenen fazla mesai farkı (dakika; 0 = sınır yok) */
  otCap: number;
  /** nöbet tutan kişide iki nöbet arasında en fazla mesai (0 = sınır yok) */
  maxMesai: number;
}

export interface WireModel {
  v: 3;
  D: number;
  nDem: number[];
  mDem: number[];
  extraOK: number[];
  /** dakika */
  cN: number[];
  cM: number[];
  weekend: number[];
  holiday: number[];
  /** ayın kaçıncı takvim haftası (Pazartesi başlar) */
  week: number[];
  persons: WirePerson[];
  rules: WireRules;
}

export function wireRules(input: SolveInput): WireRules {
  const s = input.settings;
  const gc = gapConfig(s);
  return {
    gunAsiri: s.gunAsiriRule === 'free' ? 'free' : s.gunAsiriMode === 'hard' ? 'forbid' : 'minimize',
    maxGap: gc.maxGap,
    gapHard: gc.hard,
    equalizeNobet: s.equalizeNobet !== false,
    equalizeOvertime: s.equalizeOvertime !== false,
    equalizeWeekend: !!s.equalizeWeekend,
    equalizeHoliday: !!s.equalizeHoliday,
    equalizeGaps: !!s.equalizeGaps,
    spreadMesai: !!s.spreadMesai,
    blockLen: gc.maxGap > 0 ? gc.maxGap : 4,
    otCap: overtimeCapMinutes(s),
    maxMesai: s.gunAsiriRule ? Math.max(0, Math.floor(s.maxMesaiBetween ?? 0)) : 0,
  };
}

export function buildWireModel(input: SolveInput): { model: WireModel; staff: Staff[] } {
  const staff = input.staff.filter((s) => s.active);
  const m = buildModel(input, staff);
  const D = m.D;
  const days = Array.from({ length: D }, (_, i) => i + 1);
  const eq = new Set(m.eqIdx);
  const offset = (input.calendar.days[0].dow + 6) % 7;
  const persons = staff.map((_, p): WirePerson => {
    const at = (d: number) => p * m.S + d + 1;
    return {
      base: Math.round(m.baseNet[p]),
      canNobet: m.canNobet[p] === 1,
      eq: eq.has(p),
      weq: m.canNobet[p] === 1,
      leave: days.map((d) => (m.izin[at(d)] ? '1' : '0')).join(''),
      fixed: m.fixedCount[p],
      prevLast: m.prevLast[p] === 1,
      prevSecond: m.prevSecond[p] === 1,
      gapCarry: m.gCarry[p],
      nOK: days.map((d) => (m.nAllowed[at(d)] ? '1' : '0')).join(''),
      mOK: days.map((d) => (m.avail[at(d)] && !m.mBan[at(d)] ? '1' : '0')).join(''),
      lock: days.map((d) => (m.lock[at(d)] === L_N ? 'N' : m.lock[at(d)] === L_M ? 'M' : m.lock[at(d)] === L_B ? 'B' : '.')).join(''),
      gap: days.map((d) => (m.gcls[at(d)] === G_BREAK ? 'B' : m.gcls[at(d)] === G_SKIP ? 'S' : 'F')).join(''),
    };
  });
  const col = (a: ArrayLike<number>) => days.map((d) => a[d]);
  return {
    staff,
    model: {
      v: 3,
      D,
      nDem: col(m.nDem),
      mDem: col(m.mDem),
      extraOK: col(m.extraOK),
      cN: col(m.cN),
      cM: col(m.cM),
      weekend: col(m.weekend),
      holiday: col(m.holidayKind),
      week: days.map((d) => Math.floor((d - 1 + offset) / 7)),
      persons,
      rules: wireRules(input),
    },
  };
}

/** Mesai açığı CP-SAT'ta ayrı adım olarak çözülür; kapasite uyarıları burada engel sayılmaz. */
const SOLVED_BY_SERVICE: ReadonlySet<DiagnosisCode> = new Set(['CAP_WORK', 'CAP_AFTER_REST']);

/** Aramadan önce söylenebilecek çelişkiler (kilit, kişi sayısı, nöbetçi yetersizliği). */
export function wirePrecheck(input: SolveInput): Diagnosis[] {
  const staff = input.staff.filter((s) => s.active);
  if (!staff.length) {
    return [{ message: 'Aktif personel yok.', suggestion: 'Personel ekleyin veya mevcut personeli aktif hâle getirin.', code: 'NO_STAFF', relax: ['addStaff'] }];
  }
  const m = buildModel(input, staff);
  return precheck(m, input.settings.mesaiDemandMode, false).fatal.filter((x) => !x.code || !SOLVED_BY_SERVICE.has(x.code));
}

/** Kişi yetmeyen günlerin nedeni (kim neden uygun değil): izin isteme ekranında gösterilir. */
export function capacityDiagnoses(input: SolveInput): Diagnosis[] {
  const m = buildModel(input, input.staff.filter((s) => s.active));
  return precheck(m, input.settings.mesaiDemandMode, false).fatal.filter((x) => !!x.code && SOLVED_BY_SERVICE.has(x.code));
}

/** Servisin satırlarından ("N", "M", ".") çizelge sonucu. */
export function resultFromRows(input: SolveInput, rows: string[]): Extract<SolveResult, { ok: true }> {
  const { calendar: cal, settings, prev } = input;
  const staff = input.staff.filter((s) => s.active);
  const m = buildModel(input, staff);
  const assign: Assignment = {};
  staff.forEach((s, p) => {
    const row: Record<number, 'NOBET' | 'MESAI'> = {};
    for (let d = 1; d <= m.D; d++) {
      const c = rows[p]?.[d - 1];
      if (c === 'N') row[d] = 'NOBET';
      else if (c === 'M') row[d] = 'MESAI';
    }
    assign[s.id] = row;
  });
  const cells = buildCells(cal, staff, assign, m.blocks, input.locks);
  const ov = input.nobetOverrides ?? {};
  const warnings = findLongGaps(cal, staff, cells, settings, prev, ov).map((g) => `${g.name}: ${g.from}–${g.to} — ${g.length} gün üst üste boşluk.`);
  return {
    ok: true,
    cells,
    stats: computeStats(cal, staff, cells, settings, prev, ov),
    warnings,
    gunAsiriHardApplied: settings.gunAsiriMode === 'hard',
    diagnostics: computeGapDiagnostics(cal, staff, cells, settings, prev, ov),
  };
}
