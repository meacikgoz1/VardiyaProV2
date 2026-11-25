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
}

export async function runBuild(a: BuildArgs): Promise<SolveResult> {
  const solve = a.solve ?? coreSolve;
  const ov = solveOverrides(a.overrides, a.staff, a.year, a.month);
  const staff = withPinnedWeekends(a.staff, ov, a.year, a.month);
  let demand = { ...a.demand };
  const calOf = () => buildMonthCalendar(a.year, a.month, a.holidays, a.settings, demand);

  // Kişilere elle verilen mesai günü, o günün sayısından daha özel bir istektir: sayı en az o kadar olur
  const base = calOf();
  for (const di of base.days) {
    const pinned = Object.values(ov).filter((o) => o.mesaiDays?.includes(di.day)).length;
    if (pinned > di.demand.mesai) demand[di.day] = { ...di.demand, mesai: pinned };
  }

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
  const softGA = a.settings.gunAsiriMode === 'soft';
  const softGap = a.settings.gapMode === 'soft';
  const attempts: Settings[] = fridayRule === 'ifNeeded' ? [strict, friday] : [strict];
  if (softGap) attempts.push({ ...friday, gapMode: 'soft' });
  if (softGA) attempts.push({ ...friday, gunAsiriMode: 'soft' });
  if (softGA && softGap) attempts.push({ ...friday, gunAsiriMode: 'soft', gapMode: 'soft' });

  let result: SolveResult = { ok: false, diagnoses: [] };
  for (const settings of attempts) {
    for (let k = 0; k < 8; k++) {
      const cal = calOf();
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
        seed: a.seed,
        signal: a.signal,
        onProgress: (f) => a.onProgress?.(f),
      });
      if (a.signal?.aborted) return result;
      if (!result.ok) {
        const patch = a.settings.shortStaff === 'ask' ? null : clampMesai(cal, result.diagnoses);
        if (!patch) break;
        demand = { ...demand, ...patch };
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
      return { ...result, cells: keepManualLocks(result.cells, manual) };
    }
  }
  return result;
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
