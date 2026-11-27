/**
 * "Gün aşırı kaçınılmaz" olduğunda çözüm önerisi ve çatışan kuralların bedeli. Her aday CP-SAT'a ayrıca
 * ölçtürülür; yalnız KANITLI iyileşmeler gösterilir. Yıllık izin aday değildir (yasal hak).
 */
import type { Cells, NobetOverrides, StageKey, Staff } from '../../core/types';
import { buildWireModel } from '../../core/wire';
import { gunAsiriProven, type SolverService, type WireMetrics } from '../../engines/cpsat/client';
import type { PrepArgs } from '../../store/buildPrep';
import { daysInMonth, dow, iso } from '../../core/dates';
import { overtimeCapMinutes } from '../../core/hours';
import { fewerGunAsiriOrder, serviceInput } from '../../store/serviceBuild';
import { monthDaysIn, replaceMonthDays } from '../../store/planning';

export const MAX_CANDIDATES = 12;

export type Change =
  | { kind: 'request'; staffId: string; days: number[] }
  | { kind: 'lock'; staffId: string; days: number[] }
  | { kind: 'pin'; staffId: string; days: number[]; duty: 'nobet' | 'mesai' }
  | { kind: 'weekly'; staffId: string; days: number[]; weekday: number; rule: 'weeklyOff' | 'weeklyNoNobet' };

export const changeId = (c: Change) =>
  `${c.kind}:${c.kind === 'pin' ? `${c.duty}:` : c.kind === 'weekly' ? `${c.rule}:${c.weekday}:` : ''}${c.staffId}:${c.days.join('.')}`;

/** Haftalık kuraldan bir gün çıkarılmış kişi */
export function withoutWeekly(s: Staff, c: Extract<Change, { kind: 'weekly' }>): Staff {
  return { ...s, [c.rule]: (s[c.rule] ?? []).filter((d) => d !== c.weekday) };
}

/** Ardışık günleri öbekle: [3,4,5,9] → [[3,4,5],[9]] */
function groups(days: number[]): number[][] {
  const out: number[][] = [];
  for (const d of [...days].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && d === last[last.length - 1] + 1) last.push(d);
    else out.push([d]);
  }
  return out;
}

/** Kaldırılabilecek istekler, elle kilitler ve sabit günler; gün aşırıya yakın olanlar önce. */
export function candidates(a: PrepArgs, near: number[] = []): Change[] {
  const out: Change[] = [];
  for (const s of a.staff) {
    if (s.requestsEnabled) {
      for (const days of groups(monthDaysIn(s.requests, a.year, a.month))) out.push({ kind: 'request', staffId: s.id, days });
    }
    const locked = Object.entries(a.cells?.[s.id] ?? {}).filter(([, c]) => c.locked).map(([d]) => Number(d));
    for (const days of groups(locked)) out.push({ kind: 'lock', staffId: s.id, days });
    for (const rule of ['weeklyOff', 'weeklyNoNobet'] as const) {
      for (const weekday of s[rule] ?? []) {
        const days = Array.from({ length: daysInMonth(a.year, a.month) }, (_, i) => i + 1).filter((d) => dow(iso(a.year, a.month, d)) === weekday);
        out.push({ kind: 'weekly', staffId: s.id, days, weekday, rule });
      }
    }
    const o = a.overrides[s.id];
    for (const d of o?.days ?? []) out.push({ kind: 'pin', staffId: s.id, days: [d], duty: 'nobet' });
    for (const days of groups(o?.mesaiDays ?? [])) out.push({ kind: 'pin', staffId: s.id, days, duty: 'mesai' });
  }
  const distance = (c: Change) => (near.length ? Math.min(...c.days.flatMap((d) => near.map((n) => Math.abs(n - d)))) : 0);
  return out.sort((x, y) => distance(x) - distance(y)).slice(0, MAX_CANDIDATES);
}

export function withoutRequestDays(s: Staff, year: number, month: number, days: number[]): Staff {
  const left = replaceMonthDays(s.requests, year, month, monthDaysIn(s.requests, year, month).filter((d) => !days.includes(d)));
  return { ...s, requests: left, requestsEnabled: left.length > 0 };
}

export function unlockDays(cells: Cells, staffId: string, days: number[]): Cells {
  const row = { ...cells[staffId] };
  for (const d of days) if (row[d]) row[d] = { ...row[d], locked: false };
  return { ...cells, [staffId]: row };
}

export function withoutPins(overrides: NobetOverrides, c: Extract<Change, { kind: 'pin' }>): number[] {
  const o = overrides[c.staffId];
  return ((c.duty === 'nobet' ? o?.days : o?.mesaiDays) ?? []).filter((d) => !c.days.includes(d));
}

/** Değişiklik uygulanmış oluşturma girdisi (kaydetmez) */
export function applyChange(a: PrepArgs, c: Change): PrepArgs {
  if (c.kind === 'request') {
    return { ...a, staff: a.staff.map((s) => (s.id === c.staffId ? withoutRequestDays(s, a.year, a.month, c.days) : s)) };
  }
  if (c.kind === 'weekly') return { ...a, staff: a.staff.map((s) => (s.id === c.staffId ? withoutWeekly(s, c) : s)) };
  if (c.kind === 'lock') return a.cells ? { ...a, cells: unlockDays(a.cells, c.staffId, c.days) } : a;
  const o = { ...a.overrides[c.staffId] };
  const left = withoutPins(a.overrides, c);
  if (c.duty === 'nobet') o.days = left;
  else o.mesaiDays = left;
  // Sabit günü kaldırınca o güne ait elle kilit de kalkar
  const cells = a.cells ? unlockDays(a.cells, c.staffId, c.days) : a.cells;
  return { ...a, cells, overrides: { ...a.overrides, [c.staffId]: o } };
}

export interface Suggestion {
  change: Change;
  /** yeni gün aşırı sayısı ya da yeni mesai farkı (dakika) */
  value: number;
}

/** Neyi düşürmeye çalışıyoruz: gün aşırı sayısı ya da sınırı aşan mesai farkı */
export type Goal = 'gunAsiri' | 'overtimeCap';

/** Her adayı ayrı ayrı çözdürür; hedefi kanıtlı biçimde düşürenleri en iyiden başlayarak verir. */
export async function suggestChanges(
  service: SolverService,
  a: PrepArgs,
  current: { value: number; shortTotal: number },
  near: number[],
  signal?: AbortSignal,
  goal: Goal = 'gunAsiri',
): Promise<Suggestion[]> {
  const list = candidates(a, near);
  if (!list.length) return [];
  const model = buildWireModel(serviceInput(a).input).model;
  const variants = list.map((c) => ({ id: changeId(c), model: buildWireModel(serviceInput(applyChange(a, c)).input).model, stopAfter: goal as StageKey }));
  const results = await service.batch({ model, variants, timeMs: 1200 }, signal);
  return list
    .flatMap((change) => {
      const r = results.find((x) => x.id === changeId(change));
      const proven = goal === 'gunAsiri' ? gunAsiriProven(r?.stages) : !!r?.stages?.find((x) => x.key === 'overtimeCap')?.proven;
      if (!r?.ok || !r.metrics || !proven) return [];
      const value = goal === 'gunAsiri' ? r.metrics.gunAsiri : r.metrics.overtimeGroupRangeMin;
      // İhtiyacı daha az karşılayan bir "iyileşme" öneri değildir
      if (value >= current.value || r.metrics.shortTotal > current.shortTotal) return [];
      return [{ change, value }];
    })
    .sort((x, y) => x.value - y.value)
    .slice(0, 3);
}

export { capApplies } from '../../store/serviceBuild';

export type PriorityId = 'default' | 'fewerGA' | 'noGunAsiri' | 'nobet' | 'overtime';

/** Seçilebilir öncelikler: ilk sıraya alınan kural, gerekirse alttakilerden ödün vererek sağlanır. */
export function priorityOrders(a: PrepArgs): { id: PriorityId; order?: StageKey[] }[] {
  const s = a.settings;
  const gap: StageKey[] = s.gapRule?.mode !== 'none' && s.gapMode === 'hard' ? ['gap'] : [];
  const need: StageKey[] = ['short', 'shortAsk', ...gap];
  const out: { id: PriorityId; order?: StageKey[] }[] = [{ id: 'default' }];
  const countsGA = s.gunAsiriRule !== 'free';
  if (countsGA && overtimeCapMinutes(s) > 0) out.push({ id: 'fewerGA', order: fewerGunAsiriOrder(s) });
  if (countsGA) out.push({ id: 'noGunAsiri', order: [...gap, 'gunAsiri', 'gunAsiriPeak', 'short', 'shortAsk'] });
  if (s.equalizeNobet !== false) out.push({ id: 'nobet', order: [...need, 'nobetRange'] });
  if (s.equalizeOvertime !== false) out.push({ id: 'overtime', order: [...need, 'overtime', 'overtimeGroup'] });
  return out;
}

export interface Alternative {
  id: PriorityId;
  order?: StageKey[];
  metrics: WireMetrics;
}

/** Her önceliğin bedeli; aynı sonucu verenler tek satırda kalır (ilk satır varsayılan). */
export async function compareAlternatives(service: SolverService, a: PrepArgs, signal?: AbortSignal): Promise<Alternative[]> {
  const base: PrepArgs = { ...a, settings: { ...a.settings, priority: undefined } };
  const list = priorityOrders(base);
  const model = buildWireModel(serviceInput(base).input).model;
  const results = await service.batch({ model, variants: list.map((x) => ({ id: x.id, order: x.order })), timeMs: 2500 }, signal);
  const out: Alternative[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    const r = results.find((y) => y.id === x.id);
    if (!r?.ok || !r.metrics) continue;
    const m = r.metrics;
    const key = [m.gunAsiri, m.nobetRange, m.overtimeGroupRangeMin, m.shortTotal].join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: x.id, order: x.order, metrics: m });
  }
  return out;
}
