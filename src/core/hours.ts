/**
 * Saat hesapları ve hücre türetme.
 *
 * Tüm iç hesaplar TAM SAYI DAKİKA ile yapılır (kayan nokta gürültüsü olmaz);
 * dışarıya saat olarak (en fazla 2 ondalık) verilir.
 *
 * Kurallar:
 * - Mesai saati = mesaiStart→mesaiEnd gerçek süresi; yarım tatil gününde min(süre, halfDayHours).
 * - Nöbet kredisi = nobetCreditHours. 'startMonth': tamamı başladığı aya yazılır (önceki ayın son
 *   gününde başlayan nöbet bu aya hiçbir şey katmaz). 'split': kredi, nöbet başlangıcından gece
 *   yarısına kadarki süre oranında d gününe, kalanı d+1'e bölünür; ayın son günündeki nöbetin d+1
 *   kısmı sonraki aya aittir, önceki ayın son günü nöbet tutanlara bu ayın 1'inde taşan kısım yazılır.
 * - Hafta sonu / tatil saatleri: sayılan her saat gerçekte düştüğü takvim gününe yazılır (nöbet
 *   saat kadranına göre d / d+1'e bölünür; kredi 24'ten farklıysa aynı oranla ölçeklenir). Ay dışı
 *   günler (0 ve N+1) için hafta sonu gerçek tarihten bulunur; ay dışı tatil bilgisi bilinmediğinden
 *   tatil saatine katılmaz. Yarım tatil gününde tatil saati = o takvim gününde çalışılan saat −
 *   halfDayHours (en az 0).
 * - Hedef = Σ günlerin targetHours'u − yıllık izin günlerinin targetHours'u. Nöbet sonrası dinlenme,
 *   istek günleri ve izne bitişik hafta sonları hedefi DÜŞÜRMEZ.
 */
import { computeBlocks, leaveTargetDays } from './calendar';
import { addDays, durationHours, isWeekend, parseHM } from './dates';
import { gapConfig, staffGapRuns } from './gaps';
import type {
  Cell,
  Cells,
  DayInfo,
  Locks,
  MonthCalendar,
  NobetOverrides,
  PersonStats,
  PrevMonthInfo,
  ScheduleStats,
  Settings,
  Staff,
  StaffBlocks,
} from './types';

/** Ham atama: yalnızca NÖBET / MESAİ günleri. assign[staffId][gün] */
export type Assignment = Record<string, Record<number, 'NOBET' | 'MESAI'>>;

const toMin = (h: number) => Math.round(h * 60);
/** dakika → saat, en fazla 2 ondalık */
export const minToHours = (m: number) => Math.round((m / 60) * 100) / 100;

/** Bir günün mesai süresi (dakika). Yarım tatilde halfDayHours ile sınırlanır. */
export function mesaiMinutes(di: DayInfo, s: Settings): number {
  const full = toMin(durationHours(s.mesaiStart, s.mesaiEnd));
  return di.kind === 'halfHoliday' ? Math.min(full, toMin(s.halfDayHours)) : full;
}

/**
 * Fazla mesai eşitlenirken nöbet tutanlar arasında aşılmaması istenen fark: bir mesai birimi (varsayılan
 * 8 saat). Eşitleme kapalıysa ya da eski öncelik sırasında (gunAsiriRule tanımsız) 0 = sınır yok.
 */
export function overtimeCapMinutes(s: Settings): number {
  return s.gunAsiriRule && s.equalizeOvertime !== false ? toMin(durationHours(s.mesaiStart, s.mesaiEnd)) : 0;
}

/** Haftalık düzen sınırları; kapalıysa (ya da eski sırada) weekNobet = 0. */
export function weekLimits(s: Settings): { weekMesai: number; weekNobet: number } {
  if (!s.gunAsiriRule || !s.weekPattern) return { weekMesai: 0, weekNobet: 0 };
  return { weekMesai: Math.max(0, Math.floor(s.weekMesai ?? 2)), weekNobet: Math.max(1, Math.floor(s.weekNobet ?? 1)) };
}

export function mesaiHours(di: DayInfo, s: Settings): number {
  return minToHours(mesaiMinutes(di, s));
}

export interface NobetParts {
  /** toplam kredi (dakika) */
  total: number;
  /** başladığı takvim gününe düşen kısım (dakika) */
  first: number;
  /** ertesi takvim gününe düşen kısım (dakika) */
  second: number;
}

/** Nöbet kredisinin saat kadranına göre d / d+1 bölünmesi (dakika). first + second === total. */
export function nobetParts(s: Settings): NobetParts {
  const total = toMin(s.nobetCreditHours);
  const startMin = toMin(parseHM(s.nobetStart)) % 1440;
  const first = Math.round((total * (1440 - startMin)) / 1440);
  return { total, first, second: total - first };
}

export interface HourModel {
  /** nobet[d]: d gününde başlayan bir nöbetin BU AYA katkısı (dakika), d = 1..N */
  nobet: number[];
  /** mesai[d]: d günündeki mesainin katkısı (dakika) */
  mesai: number[];
  /** 'split' modunda önceki ayın son günü nöbet tutanlara bu aya taşan kısım (dakika) */
  prevSpill: number;
  parts: NobetParts;
}

export function hourModel(cal: MonthCalendar, s: Settings): HourModel {
  const n = cal.daysInMonth;
  const parts = nobetParts(s);
  const split = s.nobetAttribution === 'split';
  const nobet = [0];
  const mesai = [0];
  for (let d = 1; d <= n; d++) {
    nobet.push(split ? parts.first + (d < n ? parts.second : 0) : parts.total);
    mesai.push(mesaiMinutes(cal.days[d - 1], s));
  }
  return { nobet, mesai, prevSpill: split ? parts.second : 0, parts };
}

export interface TargetInfo {
  baseTargetMin: number;
  leaveDays: number;
  leaveMin: number;
  targetMin: number;
}

export function targetInfo(staff: Staff, cal: MonthCalendar): TargetInfo {
  let base = 0;
  for (const di of cal.days) base += toMin(di.targetHours);
  const ld = leaveTargetDays(staff, cal);
  let leave = 0;
  for (const d of ld) leave += toMin(cal.days[d - 1].targetHours);
  return { baseTargetMin: base, leaveDays: ld.length, leaveMin: leave, targetMin: base - leave };
}

function rangeOf(xs: number[]): number {
  if (!xs.length) return 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of xs) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return hi - lo;
}

/** Kişi başı ve toplu istatistikler. */
export function computeStats(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  settings: Settings,
  prev: PrevMonthInfo,
  nobetOverrides: NobetOverrides = {},
): ScheduleStats {
  const n = cal.daysInMonth;
  const hm = hourModel(cal, settings);
  const { parts } = hm;
  const split = settings.nobetAttribution === 'split';
  const halfMin = toMin(settings.halfDayHours);
  const mesaiStartMin = toMin(parseHM(settings.mesaiStart)) % 1440;
  const firstDate = cal.days[0].date;
  const lastDate = cal.days[n - 1].date;
  const weekendDay: boolean[] = [];
  for (let c = 0; c <= n + 1; c++) {
    const date = c === 0 ? addDays(firstDate, -1) : c === n + 1 ? addDays(lastDate, 1) : cal.days[c - 1].date;
    weekendDay.push(isWeekend(date));
  }

  const gc = gapConfig(settings);
  const persons: PersonStats[] = [];
  const netsMin: number[] = [];
  for (const st of staff) {
    const row = cells[st.id] ?? {};
    const t = (d: number) => row[d]?.t;
    let nobetCount = 0;
    let nobetMin = 0;
    let mesaiCount = 0;
    let mesaiMin = 0;
    let freeDays = 0;
    let freeWeekendDays = 0;
    let gunAsiri = 0;
    let restThenMesai = 0;
    let weekendNobet = 0;
    let holidayDuty = 0;
    // dayWork[c]: takvim günü c'ye (0..n+1) düşen ve bu ayın toplamında sayılan dakika
    const dayWork = new Array<number>(n + 2).fill(0);
    if (split && prev.nobetOnLastDay.includes(st.id)) {
      nobetMin += hm.prevSpill;
      dayWork[1] += parts.second;
    }
    const isN = (d: number): boolean => {
      if (d >= 1 && d <= n) return t(d) === 'NOBET';
      if (d === 0) return prev.nobetOnLastDay.includes(st.id);
      if (d === -1) return prev.nobetOnSecondLastDay.includes(st.id);
      return false;
    };
    for (let d = 1; d <= n; d++) {
      const di = cal.days[d - 1];
      const ct = t(d);
      if (ct === 'NOBET') {
        nobetCount++;
        nobetMin += hm.nobet[d];
        dayWork[d] += parts.first;
        if (!split || d < n) dayWork[d + 1] += parts.second;
        if (di.dow === 0 || di.dow === 6) weekendNobet++;
        if (isN(d - 2)) gunAsiri++;
      } else if (ct === 'MESAI') {
        mesaiCount++;
        if (isN(d - 2)) restThenMesai++;
        const mm = hm.mesai[d];
        mesaiMin += mm;
        const onD = Math.min(mm, 1440 - mesaiStartMin);
        dayWork[d] += onD;
        dayWork[d + 1] += mm - onD;
      }
      if (ct === 'NOBET' || ct === 'MESAI') {
        if (di.kind === 'holiday') holidayDuty++;
      } else if (ct !== 'IZIN') {
        freeDays++;
        if (di.dow === 0 || di.dow === 6) freeWeekendDays++;
      }
    }
    let weekendMin = 0;
    for (let c = 0; c <= n + 1; c++) if (weekendDay[c]) weekendMin += dayWork[c];
    let holidayMin = 0;
    for (let c = 1; c <= n; c++) {
      const k = cal.days[c - 1].kind;
      if (k === 'holiday') holidayMin += dayWork[c];
      else if (k === 'halfHoliday') holidayMin += Math.max(0, dayWork[c] - halfMin);
    }
    const runs = staffGapRuns(cal, st, cells, settings, prev, nobetOverrides);
    let maxGap = 0;
    let longGapCount = 0;
    for (const r of runs) {
      if (r.length > maxGap) maxGap = r.length;
      if (gc.maxGap > 0 && r.length > gc.maxGap) longGapCount++;
    }
    const ti = targetInfo(st, cal);
    const totalMin = nobetMin + mesaiMin;
    const netMin = totalMin - ti.targetMin;
    netsMin.push(netMin);
    persons.push({
      staffId: st.id,
      name: st.name,
      canNobet: st.canNobet,
      nobetCount,
      nobetHours: minToHours(nobetMin),
      mesaiCount,
      mesaiHours: minToHours(mesaiMin),
      weekendHours: minToHours(weekendMin),
      holidayHours: minToHours(holidayMin),
      totalHours: minToHours(totalMin),
      baseTarget: minToHours(ti.baseTargetMin),
      leaveDays: ti.leaveDays,
      leaveHours: minToHours(ti.leaveMin),
      target: minToHours(ti.targetMin),
      net: minToHours(netMin),
      overtime: minToHours(Math.max(netMin, 0)),
      deficit: minToHours(Math.max(-netMin, 0)),
      freeDays,
      freeWeekendDays,
      gunAsiriCount: gunAsiri,
      restThenMesaiCount: restThenMesai,
      weekendNobetCount: weekendNobet,
      holidayDutyCount: holidayDuty,
      maxGap,
      longGapCount,
    });
  }

  const P = netsMin.length;
  let sum = 0;
  for (const x of netsMin) sum += x;
  const mean = P ? sum / P : 0;
  let sq = 0;
  for (const x of netsMin) sq += (x - mean) * (x - mean);
  const std = P ? Math.sqrt(sq / P) : 0;
  return {
    persons,
    overtimeMin: P ? minToHours(Math.min(...netsMin)) : 0,
    overtimeMax: P ? minToHours(Math.max(...netsMin)) : 0,
    overtimeRange: minToHours(rangeOf(netsMin)),
    overtimeMean: minToHours(mean),
    overtimeStd: minToHours(std),
    // nöbet eşitliği: nöbet tutabilen ve bu ay için nöbet sayısı istenmemiş (override) personel
    nobetRange: rangeOf(
      persons.filter((p) => p.canNobet && typeof nobetOverrides[p.staffId]?.count !== 'number').map((p) => p.nobetCount),
    ),
    mesaiRange: rangeOf(persons.map((p) => p.mesaiCount)),
    freeRange: rangeOf(persons.map((p) => p.freeDays)),
    gunAsiriTotal: persons.reduce((a, p) => a + p.gunAsiriCount, 0),
    restThenMesaiTotal: persons.reduce((a, p) => a + p.restThenMesaiCount, 0),
    longGapTotal: persons.reduce((a, p) => a + p.longGapCount, 0),
    totalNobet: persons.reduce((a, p) => a + p.nobetCount, 0),
    totalMesai: persons.reduce((a, p) => a + p.mesaiCount, 0),
    totalOvertime: minToHours(netsMin.reduce((a, x) => a + Math.max(x, 0), 0)),
  };
}

function buildCellsCore(
  cal: MonthCalendar,
  staff: Staff[],
  assign: Assignment,
  blocksByStaff: Record<string, StaffBlocks>,
  isLocked: (staffId: string, day: number) => boolean,
): Cells {
  const out: Cells = {};
  for (const st of staff) {
    const row: Record<number, Cell> = {};
    const as = assign[st.id] ?? {};
    const byDay = blocksByStaff[st.id]?.byDay ?? {};
    for (const di of cal.days) {
      const d = di.day;
      const a = as[d];
      let cell: Cell;
      if (a) cell = { t: a };
      else {
        const b = byDay[d];
        if (b === 'IZIN') cell = { t: 'IZIN' };
        else if (b === 'ISTEK') cell = { t: 'ISTEK' };
        // Cuma nöbeti cumartesi sabahı biter: izne bitişik hafta sonu da olsa o gün dinlenmedir
        else if (b === 'IZIN_HS') cell = { t: as[d - 1] === 'NOBET' ? 'DINLENME' : 'BOS', leaveWeekend: true };
        else if (b === 'DINLENME_PREV' || as[d - 1] === 'NOBET') cell = { t: 'DINLENME' };
        else if (di.kind === 'holiday') cell = { t: 'TATIL' };
        else cell = { t: 'BOS' };
      }
      if (isLocked(st.id, d)) cell.locked = true;
      row[d] = cell;
    }
    out[st.id] = row;
  }
  return out;
}

/**
 * Ham NÖBET/MESAİ atamasından tam hücre tablosu üretir:
 * izin → IZIN, izne bitişik hafta sonu → BOS + leaveWeekend, istek → ISTEK,
 * nöbet ertesi (ve önceki aydan taşan dinlenme) → DINLENME, görevsiz tam tatil → TATIL, aksi → BOS.
 * Kilitli günler `locked: true` taşır.
 */
export function buildCells(
  cal: MonthCalendar,
  staff: Staff[],
  assign: Assignment,
  blocksByStaff: Record<string, StaffBlocks>,
  locks: Locks = {},
): Cells {
  return buildCellsCore(cal, staff, assign, blocksByStaff, (id, d) => locks[id]?.[d] !== undefined);
}

/**
 * Elle düzenleme sonrası türetilmiş hücreleri (DINLENME/TATIL/BOS/IZIN/ISTEK) yeniden hesaplar;
 * NÖBET/MESAİ hücreleri ve `locked` bayrakları korunur.
 */
export function recomputeDerivedCells(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  prev: PrevMonthInfo,
): Cells {
  const assign: Assignment = {};
  const blocks: Record<string, StaffBlocks> = {};
  for (const st of staff) {
    const row = cells[st.id] ?? {};
    const as: Record<number, 'NOBET' | 'MESAI'> = {};
    for (const di of cal.days) {
      const t = row[di.day]?.t;
      if (t === 'NOBET' || t === 'MESAI') as[di.day] = t;
    }
    assign[st.id] = as;
    blocks[st.id] = computeBlocks(st, cal, prev);
  }
  return buildCellsCore(cal, staff, assign, blocks, (id, d) => !!cells[id]?.[d]?.locked);
}
