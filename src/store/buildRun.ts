/**
 * Çizelge oluşturma akışı (çözücünün üstünde, saf fonksiyonlar):
 * (Aşağıdakiler varsayılanlardır; hepsi Ayarlar › Çizelge kuralları'ndan değişir.)
 *  - Mesai sayısı kullanıcının girdiği sayıdır; eşitlik için fazladan mesai YAZILMAZ ('exact').
 *    İzin ve dinlenme yüzünden o sayıya ulaşmak imkânsızsa yalnız o gün, mümkün olan en yüksek sayıya iner.
 *  - Gün aşırı ve uzun boşluk için kullanıcı izin vermiş olsa bile ÖNCE izinsiz çözüm aranır;
 *    gevşetme yalnızca gerçekten gerekirse kullanılır.
 *  - Elle verilen günler (nobetOverrides) yalnızca o oluşturmaya kilittir; çizelgede kalıcı kilit bırakmaz.
 */
import { computeStats, overtimeCapMinutes } from '../core/hours';
import { solve as coreSolve } from '../core/solver';
import type {
  BuildNote,
  DayDemand,
  Diagnosis,
  EngineReport,
  MonthCalendar,
  NobetOverrides,
  ScheduleStats,
  Settings,
  SolveInput,
  SolveResult,
  Staff,
} from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import { SolverUnavailable, type SolverService } from '../engines/cpsat/client';
import { fillWorkdays, keepManualLocks, prepare, usedGunAsiri, type PrepArgs } from './buildPrep';
import { capApplies, runServiceBuild } from './serviceBuild';

export { manualLocks, solveOverrides, withPinnedWeekends } from './buildPrep';

/**
 * İzin/dinlenme nedeniyle karşılanamayan günlerde yalnız mesai sayısını açık kadar indirir. Yanında gün aşırı
 * kapasite sorunu da varsa önce bu açıklar giderilir; kalan sorun (izin sorusu) ardından tek başına görünür.
 */
function clampMesai(cal: MonthCalendar, diagnoses: Diagnosis[]): Record<number, DayDemand> | null {
  const out: Record<number, DayDemand> = {};
  for (const x of diagnoses) {
    if (x.code === 'CAP_GUN_ASIRI') continue;
    if ((x.code !== 'CAP_WORK' && x.code !== 'CAP_AFTER_REST') || typeof x.day !== 'number') return null;
    const cur = cal.days[x.day - 1].demand;
    const gap = Math.max(1, (x.need ?? 0) - (x.available ?? 0));
    if (cur.mesai < gap) return null;
    out[x.day] = { nobet: cur.nobet, mesai: cur.mesai - gap };
  }
  return Object.keys(out).length ? out : null;
}

export interface BuildArgs extends PrepArgs {
  /** CP-SAT servisi; yoksa telefon motoru çalışır */
  service?: SolverService;
  seed?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  solve?: (input: SolveInput) => Promise<SolveResult>;
  /** Kullanıcı, kişi yetmeyen günlerin mümkün olan sayıyla kurulmasına izin verdi */
  acceptClamp?: boolean;
}

export type BuildResult = SolveResult & { notes: BuildNote[]; engine?: EngineReport };

type Step = { settings: Settings; step: 'rules' | 'gap' | 'gunAsiri' };
/** Arama sezgiseldir: bulunamadıysa vazgeçmeden farklı başlangıçlarla yeniden denenir */
const RETRY_CODES = new Set(['SEARCH_FAILED', 'GUN_ASIRI_INFEASIBLE', 'LONG_GAP']);
const SEEDS = 3;

/**
 * Servis verildiyse her oluşturma doğrudan CP-SAT'a gider (önce sezgisel arama yapılmaz). Servise
 * ulaşılamazsa telefon motoru yedek olarak çalışır ve sonuç "çevrimdışı" diye işaretlenir.
 */
export async function runBuild(a: BuildArgs): Promise<BuildResult> {
  let offlineReason: EngineReport['offlineReason'] = 'notConfigured';
  if (a.service) {
    try {
      return await runServiceBuild(a, a.service);
    } catch (e) {
      if (a.signal?.aborted) return { ok: false, reason: 'cancelled', diagnoses: [], notes: [] };
      if (!(e instanceof SolverUnavailable)) throw e;
      offlineReason = e.reason;
    }
  }
  const started = Date.now();
  const r = await runPhoneBuild(a);
  return { ...r, engine: { source: 'offline', offlineReason, ms: Date.now() - started } };
}

async function runPhoneBuild(a: BuildArgs): Promise<BuildResult> {
  const solve = a.solve ?? coreSolve;
  const { ov, staff, calOf: calWith, notes, locksFor } = prepare(a);
  const prepNotes = notes.length;
  let demand: Record<number, DayDemand> = {};
  const calOf = () => calWith(demand);
  const asked = calOf();

  // Sıra: kuralların tümüyle → yalnız kullanıcının onayladığı gevşetmelerle
  const full = a.settings.gapRule?.mode === 'full';
  const strict: Settings = {
    ...a.settings,
    mesaiDemandMode: a.settings.extraMesai || full ? 'min' : 'exact',
    // Tamamen gün aşırı düzende yasaklayan ilk deneme anlamsız
    gunAsiriMode: a.settings.gunAsiriRule === 'free' ? 'soft' : 'hard',
    gapMode: 'hard',
  };
  const softGA = a.settings.gunAsiriMode === 'soft' && a.settings.gunAsiriRule !== 'free';
  const softGap = a.settings.gapMode === 'soft';
  const attempts: Step[] = [{ settings: strict, step: 'rules' }];
  if (softGap) attempts.push({ settings: { ...strict, gapMode: 'soft' }, step: 'gap' });
  if (softGA) attempts.push({ settings: { ...strict, gunAsiriMode: 'soft' }, step: 'gunAsiri' });
  if (softGA && softGap) attempts.push({ settings: { ...strict, gunAsiriMode: 'soft', gapMode: 'soft' }, step: 'gunAsiri' });

  // Mesai farkı sınırı ("bir birim") gün aşırıdan önce gelir: gün aşırısız liste sınırı aşıyorsa gün aşırılı
  // deneme de yapılır ve ikisinin iyisi alınır
  const capHours = capApplies(a.settings.priority) ? overtimeCapMinutes(a.settings) / 60 : 0;
  let kept: { result: BuildResult; over: number; ga: number } | null = null;

  const clampMode = a.acceptClamp ? 'reduce' : (a.settings.shortStaff ?? 'small');
  /** Kişi yetmeyen günün son tanısı (izin ekranında nedeni göstermek için) */
  const lastCap = new Map<number, Diagnosis>();
  const tried: Step['step'][] = [];
  let result: SolveResult = { ok: false, diagnoses: [] };
  for (const { settings, step } of attempts) {
    let searched = false;
    for (let k = 0, seedNo = 0; k < 8 + SEEDS && seedNo < SEEDS; k++) {
      const cal = calOf();
      const { manual, locks } = locksFor(cal);
      result = await solve({
        calendar: cal,
        staff,
        // Elde bir liste varken yapılan ek deneme daha kısa tutulur
        settings: kept ? { ...settings, solverTimeMs: Math.round(settings.solverTimeMs * 0.6) } : settings,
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
          for (const x of result.diagnoses) if (patch[x.day!]) lastCap.set(x.day!, x);
          demand = { ...demand, ...patch };
          continue;
        }
        if (!result.diagnoses.some((x) => x.code && RETRY_CODES.has(x.code))) break;
        searched = true;
        seedNo++;
        continue;
      }
      if (full) result = { ...result, cells: fillWorkdays(result.cells, staff, cal, a.prev) };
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
      notes.push(...usedGunAsiri(result.cells, staff));
      if (settings.gapMode === 'soft' && result.warnings.length) notes.push({ kind: 'longGap' });
      const done: BuildResult = { ...result, cells: keepManualLocks(result.cells, manual), notes: [...notes] };
      notes.length = prepNotes;
      if (!capHours) return done;
      const over = Math.max(0, groupRange(computeStats(cal, staff, done.ok ? done.cells : {}, settings, a.prev, ov), staff, ov) - capHours);
      const ga = usedGunAsiri(done.ok ? done.cells : {}, staff).length;
      if (!kept || over < kept.over || (over === kept.over && ga < kept.ga)) kept = { result: done, over, ga };
      // Sınır tutuyorsa ya da gün aşırıyla denenecek bir şey kalmadıysa biter
      if (kept.over === 0 || !softGA || step === 'gunAsiri') return kept.result;
      break;
    }
    if (searched) tried.push(step);
  }
  if (kept) return kept.result;
  return { ...result, notes: tried.length ? [{ kind: 'tried', steps: tried }] : [] };
}

/** Nöbet tutanlar (özel nöbet sayısı verilmemiş) arasındaki fazla mesai farkı, saat */
function groupRange(stats: ScheduleStats, staff: Staff[], ov: NobetOverrides): number {
  const group = new Set(staff.filter((s) => s.canNobet && typeof ov[s.id]?.count !== 'number').map((s) => s.id));
  const nets = stats.persons.filter((p) => group.has(p.staffId)).map((p) => p.net);
  return nets.length > 1 ? Math.max(...nets) - Math.min(...nets) : 0;
}
