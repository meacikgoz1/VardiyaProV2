/**
 * CP-SAT ile oluşturma: tek çağrı (deneme–yanılma yok). Telefon motoruyla aynı hazırlık, aynı "sana
 * sorayım" kuralları ve aynı bağımsız doğrulayıcı kullanılır.
 */
import { findLongGaps } from '../core/gaps';
import { computeStats } from '../core/hours';
import type { BuildNote, Cells, DayDemand, Diagnosis, EngineReport, SolveInput } from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import { buildWireModel, capacityDiagnoses, resultFromRows, wirePrecheck } from '../core/wire';
import { gunAsiriProven, SolverUnavailable, type SolverService } from '../engines/cpsat/client';
import { fillWorkdays, keepManualLocks, prepare, usedGunAsiri, type PrepArgs } from './buildPrep';
import type { BuildArgs, BuildResult } from './buildRun';

export const serviceTimeMs = (solverTimeMs: number) => Math.min(5000, Math.max(1000, solverTimeMs || 4000));

/** Servise gidecek girdi (öneri hesabı ve "girdiler değişti mi" denetimi de bunu kullanır). */
export function serviceInput(a: PrepArgs) {
  const prep = prepare(a);
  const full = a.settings.gapRule?.mode === 'full';
  const settings = { ...a.settings, mesaiDemandMode: a.settings.extraMesai || full ? ('min' as const) : ('exact' as const) };
  const calendar = prep.calOf();
  const { manual, locks } = prep.locksFor(calendar);
  const input: SolveInput = { calendar, staff: prep.staff, settings, prev: a.prev, locks, nobetOverrides: prep.ov };
  return { input, manual, prep, full };
}

/** Girdiler ve çizelge aynı mı? Değiştiyse "kaçınılmaz" gibi kanıtlar artık gösterilmez. */
export function scheduleSignature(a: PrepArgs, cells: Cells): string {
  const { input } = serviceInput({ ...a, cells });
  const rows = input.staff.map((s) => input.calendar.days.map((d) => (cells[s.id]?.[d.day]?.t ?? '').slice(0, 1)).join(','));
  const text = JSON.stringify([buildWireModel(input).model, input.staff.map((s) => s.id), rows, a.settings.priority ?? null]);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${text.length}.${(h >>> 0).toString(36)}`;
}

export async function runServiceBuild(a: BuildArgs, service: SolverService): Promise<BuildResult> {
  const started = Date.now();
  const { input, manual, prep, full } = serviceInput(a);
  const { settings, calendar, staff, prev } = input;
  const ov = prep.ov;
  const report = (extra: Partial<EngineReport> = {}): EngineReport => ({ source: 'cpsat', ms: Date.now() - started, ...extra });

  const fatal = wirePrecheck(input);
  if (fatal.length) return { ok: false, diagnoses: fatal, notes: [], engine: report() };

  const timeMs = serviceTimeMs(settings.solverTimeMs);
  a.onProgress?.(0.05);
  // Sunucu ilerleme bildirmez: beklenen süreye göre yumuşak ilerler, sonuç gelmeden dolmaz
  const tick = setInterval(() => a.onProgress?.(Math.min(0.92, (Date.now() - started) / (timeMs + 1500))), 150);
  let res;
  try {
    res = await service.solve({ model: buildWireModel(input).model, timeMs, order: settings.priority }, a.signal);
  } finally {
    clearInterval(tick);
  }
  if (a.signal?.aborted) return { ok: false, reason: 'cancelled', diagnoses: [], notes: [] };

  if (!res.ok) {
    if (res.reason === 'timeout') throw new SolverUnavailable('timeout');
    const days = res.nobetShortDays ?? [];
    const diagnoses: Diagnosis[] = days.length
      ? days.map((x) => ({ day: x.day, need: x.need, available: x.available, message: '', suggestion: '', code: 'CAP_NOBET', relax: ['reduceDemand', 'enableNobet', 'addStaff'] }))
      : [{ message: '', suggestion: '', code: 'SEARCH_FAILED' }];
    return { ok: false, diagnoses, notes: [], engine: report() };
  }

  const stages = res.stages.map(({ key, value, proven }) => ({ key, value, proven }));
  let result = resultFromRows(input, res.rows);
  const engine = report({ stages });

  if (settings.gapMode === 'hard' && res.metrics.gapExcess > 0) {
    const gaps = findLongGaps(calendar, staff, result.cells, settings, prev, ov);
    return {
      ok: false,
      reason: 'gap',
      notes: [],
      engine,
      diagnoses: gaps.slice(0, 12).map((g) => ({ day: g.from, staffId: g.staffId, message: '', suggestion: '', code: 'LONG_GAP', relax: ['gapIncrease', 'gapSoft'] })),
    };
  }
  // "Gün aşırı olmasın": gerekiyorsa yazmadan önce sorulur
  if (settings.gunAsiriMode === 'hard' && settings.gunAsiriRule !== 'free' && res.metrics.gunAsiri > 0) {
    return {
      ok: false,
      notes: [],
      engine,
      diagnoses: [{ message: '', suggestion: '', code: 'GUN_ASIRI_INFEASIBLE', relax: ['gunAsiriSoft'], min: res.metrics.gunAsiri, proven: gunAsiriProven(stages) }],
    };
  }

  const clamps = res.metrics.shortDays.map((x) => ({ kind: 'clamp' as const, ...x }));
  const clampMode = a.acceptClamp ? 'reduce' : (a.settings.shortStaff ?? 'small');
  const needOk = clampMode === 'ask' ? clamps : clampMode === 'small' ? clamps.filter((c) => c.want - c.got > 1 || c.got === 0) : [];
  if (needOk.length) {
    const cap = new Map(capacityDiagnoses(input).map((d) => [d.day, d]));
    return {
      ok: false,
      notes: [],
      engine,
      diagnoses: needOk.map((c): Diagnosis => {
        const n = calendar.days[c.day - 1].demand.nobet;
        const base: Diagnosis = cap.get(c.day) ?? { day: c.day, message: '', suggestion: '', code: 'CAP_WORK' };
        return { ...base, need: n + c.want, available: n + c.got };
      }),
    };
  }

  if (full) result = { ...result, cells: fillWorkdays(result.cells, staff, calendar, prev) };
  // Bağımsız doğrulayıcı: sunucudan gelen liste kesin kuralları bozuyorsa kullanılmaz
  const patch: Record<number, DayDemand> = Object.fromEntries(clamps.map((c) => [c.day, { ...calendar.days[c.day - 1].demand, mesai: c.got }]));
  const checked = prep.calOf(patch);
  if (hasHardViolations(validateSchedule(checked, staff, result.cells, settings, prev, ov).filter((x) => x.severity === 'hard'))) {
    throw new SolverUnavailable('error');
  }
  const notes: BuildNote[] = [...prep.notes, ...clamps, ...usedGunAsiri(result.cells, staff)];
  if (settings.gapMode === 'soft' && result.warnings.length) notes.push({ kind: 'longGap' });
  return {
    ...result,
    stats: computeStats(calendar, staff, result.cells, settings, prev, ov),
    cells: keepManualLocks(result.cells, manual),
    notes,
    engine,
  };
}
