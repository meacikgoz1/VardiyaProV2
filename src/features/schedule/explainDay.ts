/** İstenen sayının altında kalan günün nedeni: çizelgedeki gerçek durumdan, kişi kişi. Saf fonksiyon. */
import { computeBlocks } from '../../core/calendar';
import type { Cells, DayDemand } from '../../core/types';
import { dayShortfall, previewCellEdit, type PlanContext } from '../../store/planning';

/** 'free': o gün boşta ve kurallara göre yazılabilir; 'rule': boşta ama başka bir kural izin vermiyor */
export type AbsentReason = 'duty' | 'mesai' | 'rest' | 'leave' | 'leaveWeekend' | 'request' | 'lockedOff' | 'rule' | 'free';

export interface DayExplanation {
  day: number;
  want: DayDemand;
  got: DayDemand;
  /** Eksik olan görev (nöbetçi eksikse önce o) */
  missing: 'NOBET' | 'MESAI';
  byReason: Partial<Record<AbsentReason, string[]>>;
}

export function explainDay(ctx: PlanContext, cells: Cells, day: number): DayExplanation | null {
  const short = dayShortfall(ctx, cells, day);
  if (short.nobet + short.mesai === 0) return null;
  const want = ctx.calendar.days[day - 1].demand;
  const missing = short.nobet > 0 ? 'NOBET' : 'MESAI';
  const byReason: DayExplanation['byReason'] = {};
  const add = (r: AbsentReason, id: string) => (byReason[r] ??= []).push(id);
  const got = { nobet: 0, mesai: 0 };
  for (const s of ctx.staff) {
    const c = cells[s.id]?.[day];
    if (!c || !s.active) continue;
    if (c.t === 'NOBET') {
      got.nobet++;
      add('duty', s.id);
      continue;
    }
    if (c.t === 'MESAI') {
      got.mesai++;
      if (missing === 'NOBET') add('mesai', s.id);
      continue;
    }
    const block = computeBlocks(s, ctx.calendar, ctx.prev).byDay[day];
    if (c.t === 'IZIN' || block === 'IZIN') add('leave', s.id);
    else if (block === 'ISTEK') add('request', s.id);
    else if (c.t === 'DINLENME' || block === 'DINLENME_PREV') add('rest', s.id);
    else if (block === 'IZIN_HS') add('leaveWeekend', s.id);
    else if (c.locked) add('lockedOff', s.id);
    else add(previewCellEdit(ctx, cells, s.id, day, missing).level === 'ok' ? 'free' : 'rule', s.id);
  }
  return { day, want, got, missing, byReason };
}

/** Eksik günlerin tümü (gün sırasıyla) */
export function explainShortDays(ctx: PlanContext, cells: Cells): DayExplanation[] {
  return ctx.calendar.days.flatMap((d) => explainDay(ctx, cells, d.day) ?? []);
}
