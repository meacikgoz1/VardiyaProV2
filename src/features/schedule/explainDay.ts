/** İstenen sayının altında kalan gün: kim çalışıyor, kim neden çalışamıyor, kim önerilebilir. Saf fonksiyonlar. */
import { computeBlocks, weeklyBlocks } from '../../core/calendar';
import { fairGroups } from '../../core/fairness';
import { inRange } from '../../core/dates';
import { computeStats } from '../../core/hours';
import type { Cells, DateRange, DayDemand, Staff } from '../../core/types';
import { dayShortfall, previewCellEdit, replaceMonthDays, monthDaysIn, type PlanContext } from '../../store/planning';

export type OffReason = 'rest' | 'leave' | 'leaveWeekend' | 'weekly' | 'request' | 'lockedOff' | 'rule' | 'free';
/** Öneri neden kendiliğinden yazılmadı: boştaydı / elle boş bırakılmış / tercih kuralı / boş gün isteği var */
export type SuggestWhy = 'free' | 'lockedOff' | 'preference' | 'request';

export interface DayExplanation {
  day: number;
  want: DayDemand;
  got: DayDemand;
  /** Eksik olan görev (nöbetçi eksikse önce o) */
  missing: 'NOBET' | 'MESAI';
  working: { id: string; t: 'NOBET' | 'MESAI' }[];
  off: { id: string; reason: OffReason }[];
  /** En uygun önce; hiçbiri kendiliğinden yazılmaz */
  suggestions: { id: string; why: SuggestWhy }[];
}

const SUGGEST_ORDER: SuggestWhy[] = ['free', 'lockedOff', 'preference', 'request'];

/** Kişinin o günkü boş gün isteği kaldırılmış hali (isteği kabul etmeyip yazmak için) */
export function withoutRequest(s: Staff, year: number, month: number, day: number): Staff {
  const left: DateRange[] = replaceMonthDays(
    s.requests,
    year,
    month,
    monthDaysIn(s.requests, year, month).filter((d) => d !== day),
  );
  return { ...s, requests: left, requestsEnabled: left.length > 0 };
}

/** Öneriyi uygulamak için bağlam: istek varsa o gün için kaldırılmış kişiyle */
export function suggestContext(ctx: PlanContext, id: string, day: number, why: SuggestWhy): PlanContext {
  if (why !== 'request') return ctx;
  const { year, month } = ctx.calendar;
  return { ...ctx, staff: ctx.staff.map((s) => (s.id === id ? withoutRequest(s, year, month, day) : s)) };
}

export function explainDay(ctx: PlanContext, cells: Cells, day: number): DayExplanation | null {
  const short = dayShortfall(ctx, cells, day);
  if (short.nobet + short.mesai === 0) return null;
  const want = ctx.calendar.days[day - 1].demand;
  const date = ctx.calendar.days[day - 1].date;
  const missing = short.nobet > 0 ? 'NOBET' : 'MESAI';
  const got = { nobet: 0, mesai: 0 };
  const working: DayExplanation['working'] = [];
  const off: DayExplanation['off'] = [];
  const suggestions: DayExplanation['suggestions'] = [];
  for (const s of ctx.staff) {
    const c = cells[s.id]?.[day];
    if (!c || !s.active) continue;
    if (c.t === 'NOBET' || c.t === 'MESAI') {
      if (c.t === 'NOBET') got.nobet++;
      else got.mesai++;
      working.push({ id: s.id, t: c.t });
      continue;
    }
    const block = computeBlocks(s, ctx.calendar, ctx.prev).byDay[day];
    if (c.t === 'IZIN' || block === 'IZIN') {
      off.push({ id: s.id, reason: 'leave' });
      continue;
    }
    if (c.t === 'DINLENME' || block === 'DINLENME_PREV') {
      off.push({ id: s.id, reason: 'rest' });
      continue;
    }
    // Kişinin haftalık kuralı: önerilmez
    if (block === 'HAFTALIK' || (missing === 'NOBET' && weeklyBlocks(s, date, 'weeklyNoNobet'))) {
      off.push({ id: s.id, reason: 'weekly' });
      continue;
    }
    const asked = block === 'ISTEK' || (s.requestsEnabled && s.requests.some((r) => inRange(date, r)));
    const why: SuggestWhy = asked ? 'request' : c.locked ? 'lockedOff' : 'free';
    const level = previewCellEdit(suggestContext(ctx, s.id, day, why), cells, s.id, day, missing).level;
    if (level !== 'legal') suggestions.push({ id: s.id, why: why === 'free' && level === 'preference' ? 'preference' : why });
    off.push({ id: s.id, reason: asked ? 'request' : block === 'IZIN_HS' ? 'leaveWeekend' : c.locked ? 'lockedOff' : level === 'ok' ? 'free' : 'rule' });
  }
  working.sort((a, b) => (a.t === b.t ? 0 : a.t === 'NOBET' ? -1 : 1));
  suggestions.sort((a, b) => SUGGEST_ORDER.indexOf(a.why) - SUGGEST_ORDER.indexOf(b.why));
  return { day, want, got, missing, working, off, suggestions };
}

/** Eksik günlerin tümü (gün sırasıyla) */
export function explainShortDays(ctx: PlanContext, cells: Cells): DayExplanation[] {
  return ctx.calendar.days.flatMap((d) => explainDay(ctx, cells, d.day) ?? []);
}

export interface FairState {
  /** Nöbet tutan kişilerin fazla mesaisi (saat), yüksekten düşüğe */
  people: { id: string; net: number }[];
  /** En yüksek – en düşük */
  range: number;
}

/** Eşitlenmesi beklenen kişiler: nöbet tutan, o ay için özel nöbet sayısı verilmemiş, aktif personel. */
export function fairState(ctx: PlanContext, cells: Cells): FairState {
  const group = fairGroups(ctx.calendar, ctx.staff, ctx.settings, ctx.prev, ctx.overrides).eq;
  const people = computeStats(ctx.calendar, ctx.staff, cells, ctx.settings, ctx.prev, ctx.overrides)
    .persons.filter((p) => group.has(p.staffId))
    .map((p) => ({ id: p.staffId, net: p.net }))
    .sort((a, b) => b.net - a.net);
  return { people, range: people.length ? people[0].net - people[people.length - 1].net : 0 };
}
