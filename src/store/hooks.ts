/**
 * Türetilmiş veriler: Zustand seçicileri yeni nesne döndürmez (v5 sonsuz döngü riski);
 * takvim, istatistik ve ihlaller burada useMemo ile hesaplanır.
 */
import { useEffect, useMemo, useState } from 'react';
import { buildMonthCalendar } from '../core/calendar';
import { getHolidays } from '../core/holidays';
import { computeStats } from '../core/hours';
import { monthId } from '../core/dates';
import type { MonthPlan, ScheduleStats } from '../core/types';
import { repository } from '../data';
import { useApp } from './appStore';
import { withPinnedWeekends } from './buildRun';
import { effectiveSettings, prevInfoFromPlan, type PlanContext } from './planning';

export function usePlanContext(): PlanContext {
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const holidayEdits = useApp((s) => s.holidayEdits);
  const plan = useApp((s) => s.plan);
  const prevPlan = useApp((s) => s.prevPlan);

  const active = useMemo(() => staff.filter((s) => s.active), [staff]);
  const calendar = useMemo(
    () => buildMonthCalendar(plan.year, plan.month, getHolidays(plan.year, holidayEdits), settings, plan.demandOverrides),
    [plan.year, plan.month, holidayEdits, settings, plan.demandOverrides],
  );
  const prev = useMemo(() => prevInfoFromPlan(prevPlan), [prevPlan]);
  const eff = useMemo(
    () => effectiveSettings(settings, plan),
    [settings, plan.allowGunAsiri, plan.allowLongGap, plan.priority], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Çizelge varsa onun kadrosu (silinen personel satırı kaybolmasın), yoksa aktif personel
  const planStaff = useMemo(() => {
    if (!plan.cells || !plan.staffSnapshot.length) return active;
    const byId = new Map(active.map((s) => [s.id, s]));
    const snap = plan.staffSnapshot.map((s) => byId.get(s.id) ?? s);
    const extra = active.filter((s) => !plan.staffSnapshot.some((x) => x.id === s.id));
    return [...snap, ...extra];
  }, [plan.cells, plan.staffSnapshot, active]);
  const overrides = useMemo(() => plan.nobetOverrides ?? {}, [plan.nobetOverrides]);

  return useMemo(
    () => ({ calendar, staff: withPinnedWeekends(planStaff, overrides, plan.year, plan.month), settings: eff, prev, overrides }),
    [calendar, planStaff, eff, prev, overrides, plan.year, plan.month],
  );
}

export function useStats(ctx: PlanContext): ScheduleStats | null {
  const cells = useApp((s) => s.plan.cells);
  return useMemo(
    () => (cells ? computeStats(ctx.calendar, ctx.staff, cells, ctx.settings, ctx.prev, ctx.overrides) : null),
    [cells, ctx],
  );
}

/** Seçili aydan bağımsız bir ayın planı (Bugün ekranı: bu ay + gelecek ay durumu). */
export function useMonthPlan(year: number, month: number): MonthPlan | null | undefined {
  const [plan, setPlan] = useState<MonthPlan | null | undefined>(undefined);
  useEffect(() => {
    setPlan(undefined);
    return repository.subscribeMonthPlan(monthId(year, month), setPlan);
  }, [year, month]);
  return plan;
}
