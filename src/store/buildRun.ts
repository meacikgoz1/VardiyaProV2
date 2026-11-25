/**
 * Çizelge oluşturma akışı (çözücünün üstünde, saf fonksiyonlar):
 * (Aşağıdakiler varsayılanlardır; hepsi Ayarlar › Çizelge kuralları'ndan değişir.)
 *  - Mesai sayısı kullanıcının girdiği sayıdır; eşitlik için fazladan mesai YAZILMAZ ('exact').
 *    İzin ve dinlenme yüzünden o sayıya ulaşmak imkânsızsa yalnız o gün, mümkün olan en yüksek sayıya iner.
 *  - Gün aşırı ve uzun boşluk için kullanıcı izin vermiş olsa bile ÖNCE izinsiz çözüm aranır;
 *    gevşetme yalnızca gerçekten gerekirse kullanılır.
 *  - Elle verilen günler (nobetOverrides) yalnızca o oluşturmaya kilittir; çizelgede kalıcı kilit bırakmaz.
 */
import { buildMonthCalendar, computeBlocks } from '../core/calendar';
import { addDays, inRange, isWeekend, iso } from '../core/dates';
import { solve as coreSolve } from '../core/solver';
import type {
  BuildNote,
  Cells,
  DayDemand,
  Diagnosis,
  Holiday,
  Locks,
  MonthCalendar,
  NobetOverrides,
  PrevMonthInfo,
  Settings,
  SolveInput,
  SolveResult,
  Staff,
} from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import { addAutoMesaiLocks, buildLocks } from './planning';

const onLeave = (s: Staff, date: string) => s.leaves.some((r) => inRange(date, r));
const onRequest = (s: Staff, date: string) => s.requestsEnabled && s.requests.some((r) => inRange(date, r));

/**
 * Çözücüye giden kişi istekleri. Sonradan izin/istek girilen günde eski mesai günü geçersizdir (izin önce
 * gelir). "Sadece mesai" kişi TAM olarak elle verilen kadar nöbet tutar, fazlası yazılmaz.
 */
export function solveOverrides(raw: NobetOverrides, staff: Staff[], year: number, month: number): NobetOverrides {
  const out: NobetOverrides = {};
  for (const s of staff) {
    const o = raw[s.id];
    if (!o) continue;
    const next = { ...o };
    if (o.mesaiDays) {
      const keep = o.mesaiDays.filter((d) => !onLeave(s, iso(year, month, d)) && !onRequest(s, iso(year, month, d)));
      if (keep.length) next.mesaiDays = keep;
      else delete next.mesaiDays;
    }
    if (!s.canNobet && o.days?.length && typeof o.count !== 'number') next.count = o.days.length;
    out[s.id] = next;
  }
  return out;
}

/** Elle verilen gün izne bitişik hafta sonuna denk geliyorsa engel o gün için kalkar (nöbetin bittiği gün dahil). */
export function withPinnedWeekends(staff: Staff[], overrides: NobetOverrides, year: number, month: number): Staff[] {
  return staff.map((s) => {
    const o = overrides[s.id];
    const dates = new Set<string>();
    for (const d of [...(o?.days ?? []), ...(o?.mesaiDays ?? [])]) {
      const date = iso(year, month, d);
      if (isWeekend(date) && !onLeave(s, date) && !onRequest(s, date)) dates.add(date);
    }
    for (const d of o?.days ?? []) {
      // Nöbet ertesi sabah biter: o gün zaten zorunlu dinlenme
      const next = addDays(iso(year, month, d), 1);
      if (isWeekend(next) && !onRequest(s, next)) dates.add(next);
    }
    if (!dates.size) return s.pinnedWeekend ? { ...s, pinnedWeekend: undefined } : s;
    return { ...s, pinnedWeekend: [...dates].sort() };
  });
}

/** Elle düzenlemeden kalan kilitlerden, sonradan girilen izin veya sabit günle çelişenler düşer. */
export function manualLocks(cells: Cells | null, staff: Staff[], overrides: NobetOverrides, cal: MonthCalendar, prev: PrevMonthInfo): Locks {
  const locks = buildLocks(cells, staff, {});
  for (const s of staff) {
    const row = locks[s.id];
    if (!row) continue;
    const by = computeBlocks(s, cal, prev).byDay;
    const pinN = new Set(overrides[s.id]?.days ?? []);
    for (const key of Object.keys(row)) {
      const d = Number(key);
      const v = row[d];
      const bad =
        (v !== 'BOS' && !!by[d]) ||
        (v === 'NOBET' && !s.canNobet && !pinN.has(d)) ||
        (v !== 'BOS' && pinN.has(d - 1)) ||
        (v === 'NOBET' && (pinN.has(d + 1) || pinN.has(d - 2) || pinN.has(d + 2)));
      if (bad) delete row[d];
    }
  }
  return locks;
}

function mergeLocks(manual: Locks, overrides: NobetOverrides, staff: Staff[]): Locks {
  const out: Locks = {};
  for (const [id, row] of Object.entries(manual)) out[id] = { ...row };
  for (const [id, row] of Object.entries(buildLocks(null, staff, overrides))) out[id] = { ...(out[id] ?? {}), ...row };
  return out;
}

/** İzin/dinlenme nedeniyle karşılanamayan günlerde yalnız mesai sayısını açık kadar indirir. */
function clampMesai(cal: MonthCalendar, diagnoses: Diagnosis[]): Record<number, DayDemand> | null {
  const out: Record<number, DayDemand> = {};
  for (const x of diagnoses) {
    if ((x.code !== 'CAP_WORK' && x.code !== 'CAP_AFTER_REST') || typeof x.day !== 'number') return null;
    const cur = cal.days[x.day - 1].demand;
    const gap = Math.max(1, (x.need ?? 0) - (x.available ?? 0));
    if (cur.mesai < gap) return null;
    out[x.day] = { nobet: cur.nobet, mesai: cur.mesai - gap };
  }
  return Object.keys(out).length ? out : null;
}

export interface BuildArgs {
  year: number;
  month: number;
  /** Aktif personel */
  staff: Staff[];
  /** Bu ay için gevşetmeler uygulanmış ayarlar (`effectiveSettings`) */
  settings: Settings;
  holidays: Holiday[];
  demand: Record<number, DayDemand>;
  cells: Cells | null;
  overrides: NobetOverrides;
  prev: PrevMonthInfo;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  solve?: (input: SolveInput) => Promise<SolveResult>;
  /** Kullanıcı, kişi yetmeyen günlerin mümkün olan sayıyla kurulmasına izin verdi */
  acceptClamp?: boolean;
}

export type BuildResult = SolveResult & { notes: BuildNote[] };

type Step = { settings: Settings; step: 'rules' | 'friday' | 'midweek' | 'gap' | 'gunAsiri' };
/** Arama sezgiseldir: bulunamadıysa vazgeçmeden farklı başlangıçlarla yeniden denenir */
const RETRY_CODES = new Set(['SEARCH_FAILED', 'GUN_ASIRI_INFEASIBLE', 'LONG_GAP']);
const SEEDS = 3;

export async function runBuild(a: BuildArgs): Promise<BuildResult> {
  const solve = a.solve ?? coreSolve;
  const ov = solveOverrides(a.overrides, a.staff, a.year, a.month);
  const staff = withPinnedWeekends(a.staff, ov, a.year, a.month);
  let demand = { ...a.demand };
  const calOf = (s: Settings = a.settings) => buildMonthCalendar(a.year, a.month, a.holidays, s, demand);
  const notes: BuildNote[] = [];

  for (const s of a.staff) {
    const lost = (a.overrides[s.id]?.mesaiDays ?? []).filter((d) => !ov[s.id]?.mesaiDays?.includes(d));
    if (lost.length) notes.push({ kind: 'pinDropped', staffId: s.id, days: lost });
  }
  // Kişilere elle verilen mesai günü, o günün sayısından daha özel bir istektir: sayı en az o kadar olur
  for (const di of calOf().days) {
    const pinned = Object.values(ov).filter((o) => o.mesaiDays?.includes(di.day)).length;
    if (pinned > di.demand.mesai) {
      notes.push({ kind: 'raised', day: di.day, from: di.demand.mesai, to: pinned });
      demand[di.day] = { ...di.demand, mesai: pinned };
    }
  }
  const asked = calOf();

  // Sıra: kuralların tümüyle → izin öncesi cuma nöbetiyle → kullanıcının onayladığı gevşetmelerle
  const fridayRule = a.settings.fridayBeforeLeave ?? 'ifNeeded';
  const strict: Settings = {
    ...a.settings,
    mesaiDemandMode: a.settings.extraMesai ? 'min' : 'exact',
    gunAsiriMode: 'hard',
    gapMode: 'hard',
    nobetBeforeLeaveWeekend: fridayRule === 'free',
  };
  const friday: Settings = { ...strict, nobetBeforeLeaveWeekend: fridayRule !== 'never' };
  // Hafta ortası izne en yakın hafta sonu: yalnız başka liste bulunamazsa
  const midweek = (a.settings.leaveWeekendTouch ?? 'ifNeeded') === 'ifNeeded' && a.settings.leaveWeekend !== 'none';
  const last: Settings = midweek ? { ...friday, leaveWeekendTouch: 'adjacent' } : friday;
  const softGA = a.settings.gunAsiriMode === 'soft';
  const softGap = a.settings.gapMode === 'soft';
  const attempts: Step[] = [{ settings: strict, step: 'rules' }];
  if (fridayRule === 'ifNeeded') attempts.push({ settings: friday, step: 'friday' });
  if (midweek) attempts.push({ settings: last, step: 'midweek' });
  if (softGap) attempts.push({ settings: { ...last, gapMode: 'soft' }, step: 'gap' });
  if (softGA) attempts.push({ settings: { ...last, gunAsiriMode: 'soft' }, step: 'gunAsiri' });
  if (softGA && softGap) attempts.push({ settings: { ...last, gunAsiriMode: 'soft', gapMode: 'soft' }, step: 'gunAsiri' });

  const clampMode = a.acceptClamp ? 'reduce' : (a.settings.shortStaff ?? 'small');
  /** Kişi yetmeyen günün son tanısı (izin ekranında nedeni göstermek için) */
  const lastCap = new Map<number, Diagnosis>();
  const tried: Step['step'][] = [];
  let result: SolveResult = { ok: false, diagnoses: [] };
  for (const { settings, step } of attempts) {
    let searched = false;
    for (let k = 0, seedNo = 0; k < 8 + SEEDS && seedNo < SEEDS; k++) {
      const cal = calOf(settings);
      const manual = manualLocks(a.cells, staff, ov, cal, a.prev);
      const merged = mergeLocks(manual, ov, staff);
      const locks = a.settings.autoMesai === false ? merged : addAutoMesaiLocks(merged, cal, staff, ov, a.prev);
      result = await solve({
        calendar: cal,
        staff,
        settings,
        prev: a.prev,
        locks,
        nobetOverrides: ov,
        seed: seedNo === 0 ? a.seed : (a.seed ?? 20240601) + seedNo * 7919,
        signal: a.signal,
        onProgress: (f) => a.onProgress?.(f),
      });
      if (a.signal?.aborted) return { ...result, notes: [] };
      if (!result.ok) {
        const patch = clampMesai(cal, result.diagnoses);
        if (patch) {
          for (const x of result.diagnoses) lastCap.set(x.day!, x);
          demand = { ...demand, ...patch };
          continue;
        }
        if (!result.diagnoses.some((x) => x.code && RETRY_CODES.has(x.code))) break;
        searched = true;
        seedNo++;
        continue;
      }
      // Bağımsız doğrulayıcı: kesin kural ihlali varsa çizelge başarılı sayılmaz
      const hard = validateSchedule(cal, staff, result.cells, settings, a.prev, ov).filter((x) => x.severity === 'hard');
      if (hasHardViolations(hard)) {
        result = {
          ok: false,
          diagnoses: hard.slice(0, 12).map((x): Diagnosis => ({ day: x.day, staffId: x.staffId, message: x.message, suggestion: '', code: 'INTERNAL' })),
        };
        break;
      }
      const clamps = asked.days.flatMap((di) => {
        const got = cal.days[di.day - 1].demand.mesai;
        return got < di.demand.mesai ? [{ kind: 'clamp' as const, day: di.day, want: di.demand.mesai, got }] : [];
      });
      // İzin, KESİN sonuç bulunduktan sonra istenir: kullanıcıya söylenen sayı yazılacak sayının aynısıdır
      const needOk =
        clampMode === 'ask' ? clamps : clampMode === 'small' ? clamps.filter((c) => c.want - c.got > 1 || c.got === 0) : [];
      if (needOk.length)
        return {
          ok: false,
          notes: [],
          diagnoses: needOk.map((c): Diagnosis => {
            const n = asked.days[c.day - 1].demand.nobet;
            const base: Diagnosis = lastCap.get(c.day) ?? { day: c.day, message: '', suggestion: '', code: 'CAP_WORK' };
            return { ...base, need: n + c.want, available: n + c.got };
          }),
        };
      notes.push(...clamps);
      notes.push(...usedExceptions(result.cells, staff, calOf({ ...a.settings, leaveWeekendTouch: 'nearest' }), cal, a.prev, fridayRule));
      if (settings.gapMode === 'soft' && result.warnings.length) notes.push({ kind: 'longGap' });
      return { ...result, cells: keepManualLocks(result.cells, manual), notes };
    }
    if (searched) tried.push(step);
  }
  return { ...result, notes: tried.length ? [{ kind: 'tried', steps: tried }] : [] };
}

/** Çizelgede gerçekten kullanılan istisnalar: izin öncesi cuma, hafta ortası izne yakın hafta sonu, gün aşırı */
function usedExceptions(cells: Cells, staff: Staff[], nearest: MonthCalendar, used: MonthCalendar, prev: PrevMonthInfo, fridayRule: string): BuildNote[] {
  const out: BuildNote[] = [];
  for (const s of staff) {
    const near = computeBlocks(s, nearest, prev).byDay;
    const by = computeBlocks(s, used, prev).byDay;
    for (const di of nearest.days) {
      const t = cells[s.id]?.[di.day]?.t;
      if (t !== 'NOBET' && t !== 'MESAI') continue;
      const next = di.day + 1;
      // Nöbetin bittiği günü de kapsar (ör. cuma nöbeti, kapalı cumartesiye taşar)
      if (near[di.day] === 'IZIN_HS' || (t === 'NOBET' && near[next] === 'IZIN_HS' && !by[next])) out.push({ kind: 'midweek', day: di.day, staffId: s.id });
      else if (t === 'NOBET' && fridayRule === 'ifNeeded' && by[next] === 'IZIN_HS') out.push({ kind: 'friday', day: di.day, staffId: s.id });
      if (t === 'NOBET' && cells[s.id]?.[di.day + 2]?.t === 'NOBET') out.push({ kind: 'gunAsiri', day: di.day, staffId: s.id });
    }
  }
  return out;
}

/** Çözücü her kilidi hücreye işler; yalnız kullanıcının elle koyduğu kilitler kalıcıdır. */
function keepManualLocks(cells: Cells, manual: Locks): Cells {
  const out: Cells = {};
  for (const [id, row] of Object.entries(cells)) {
    out[id] = {};
    for (const [key, c] of Object.entries(row)) {
      const d = Number(key);
      if (!c.locked || manual[id]?.[d] !== undefined) out[id][d] = c;
      else {
        const { locked: _locked, ...rest } = c;
        out[id][d] = rest;
      }
    }
  }
  return out;
}
