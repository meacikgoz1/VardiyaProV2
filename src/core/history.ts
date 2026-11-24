/**
 * Kayıtlar (geçmiş): kayıtlı ay planlarından aylık → yıllık → tüm zamanlar personel toplamları.
 * Saf TypeScript; React / Firebase import etmez.
 */
import { buildMonthCalendar } from './calendar';
import { daysInMonth, monthId, prevMonth } from './dates';
import { getHolidays } from './holidays';
import { computeStats } from './hours';
import type { HolidayEdits, MonthPlan, PrevMonthInfo, Settings, Staff } from './types';

export interface HistoryRow {
  staffId: string;
  name: string;
  canNobet: boolean;
  /** Bu satırın kapsadığı (çizelgesi olan) ay sayısı */
  months: number;
  nobetCount: number;
  nobetHours: number;
  mesaiCount: number;
  mesaiHours: number;
  totalHours: number;
  /** Düzeltilmiş hedef (izin düşülmüş) toplamı */
  target: number;
  /** totalHours - target toplamı (fazla mesai pozitif, eksik negatif) */
  net: number;
  overtime: number;
  deficit: number;
  leaveDays: number;
  weekendNobetCount: number;
  holidayDutyCount: number;
  weekendHours: number;
  holidayHours: number;
  gunAsiriCount: number;
}

export interface MonthHistory {
  id: string; // 'YYYY-MM'
  year: number;
  month: number;
  rows: HistoryRow[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const SUM_KEYS = [
  'nobetCount',
  'nobetHours',
  'mesaiCount',
  'mesaiHours',
  'totalHours',
  'target',
  'net',
  'overtime',
  'deficit',
  'leaveDays',
  'weekendNobetCount',
  'holidayDutyCount',
  'weekendHours',
  'holidayHours',
  'gunAsiriCount',
] as const;

export function prevInfoOf(p: MonthPlan | null | undefined): PrevMonthInfo {
  const info: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  if (!p || !p.cells) return info;
  const n = daysInMonth(p.year, p.month);
  for (const [sid, row] of Object.entries(p.cells)) {
    if (row[n]?.t === 'NOBET') info.nobetOnLastDay.push(sid);
    if (row[n - 1]?.t === 'NOBET') info.nobetOnSecondLastDay.push(sid);
  }
  return info;
}

/** Çizelgenin personeli: anlık görüntü + (görüntüde olmayan) hücre anahtarları. Pasif/silinmiş personel dahil. */
function planStaffOf(plan: MonthPlan): Staff[] {
  const cells = plan.cells ?? {};
  const seen = new Set<string>();
  const out: Staff[] = [];
  for (const s of plan.staffSnapshot ?? []) {
    if (!cells[s.id] || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  for (const id of Object.keys(cells)) {
    if (seen.has(id)) continue;
    out.push({ id, name: id, active: false, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '' });
  }
  return out;
}

/** Tek ayın personel satırları; çizelgesi olmayan ay için null. */
export function computeMonthHistory(
  plan: MonthPlan,
  prevPlan: MonthPlan | null | undefined,
  settings: Settings,
  holidayEdits?: HolidayEdits | null,
): MonthHistory | null {
  if (!plan.cells) return null;
  const staff = planStaffOf(plan);
  if (!staff.length) return null;
  let eff: Settings = plan.allowGunAsiri ? { ...settings, gunAsiriMode: 'soft' } : settings;
  if (plan.allowLongGap) eff = { ...eff, gapMode: 'soft' };
  const cal = buildMonthCalendar(plan.year, plan.month, getHolidays(plan.year, holidayEdits), eff, plan.demandOverrides);
  const stats = computeStats(cal, staff, plan.cells, eff, prevInfoOf(prevPlan), plan.nobetOverrides ?? {});
  const canMap = new Map(staff.map((s) => [s.id, s]));
  const rows: HistoryRow[] = stats.persons.map((p) => ({
    staffId: p.staffId,
    name: canMap.get(p.staffId)?.name ?? p.name,
    canNobet: p.canNobet,
    months: 1,
    nobetCount: p.nobetCount,
    nobetHours: p.nobetHours,
    mesaiCount: p.mesaiCount,
    mesaiHours: p.mesaiHours,
    totalHours: p.totalHours,
    target: p.target,
    net: p.net,
    overtime: p.overtime,
    deficit: p.deficit,
    leaveDays: p.leaveDays,
    weekendNobetCount: p.weekendNobetCount,
    holidayDutyCount: p.holidayDutyCount,
    weekendHours: p.weekendHours,
    holidayHours: p.holidayHours,
    gunAsiriCount: p.gunAsiriCount,
  }));
  return { id: plan.id || monthId(plan.year, plan.month), year: plan.year, month: plan.month, rows };
}

/** Kayıtlı tüm planlardan (sırasız) aylık geçmiş; ardışık ay varsa önceki ay etkisi dikkate alınır. */
export function buildHistory(
  plans: MonthPlan[],
  settings: Settings,
  holidayEdits?: HolidayEdits | null,
): MonthHistory[] {
  const byId = new Map<string, MonthPlan>();
  for (const p of plans) byId.set(monthId(p.year, p.month), p);
  const out: MonthHistory[] = [];
  for (const p of byId.values()) {
    const pm = prevMonth(p.year, p.month);
    const h = computeMonthHistory(p, byId.get(monthId(pm.year, pm.month)), settings, holidayEdits);
    if (h) out.push(h);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Aylık satır kümelerini personel ID'sine göre toplar. Ad: en son aydaki ad. Girdi kronolojik olmalı. */
export function aggregateRows(monthsList: MonthHistory[]): HistoryRow[] {
  const acc = new Map<string, HistoryRow>();
  for (const m of monthsList) {
    for (const r of m.rows) {
      const cur = acc.get(r.staffId);
      if (!cur) {
        acc.set(r.staffId, { ...r });
        continue;
      }
      cur.name = r.name;
      cur.canNobet = r.canNobet;
      cur.months += r.months;
      for (const k of SUM_KEYS) cur[k] += r[k];
    }
  }
  const rows = [...acc.values()];
  for (const r of rows) for (const k of SUM_KEYS) r[k] = r2(r[k]);
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Belirli yılın toplamı. */
export function aggregateYear(history: MonthHistory[], year: number): HistoryRow[] {
  return aggregateRows(history.filter((m) => m.year === year));
}

/** Tüm zamanlar toplamı. */
export function aggregateAll(history: MonthHistory[]): HistoryRow[] {
  return aggregateRows(history);
}

/** Geçmişte bulunan yıllar (artan). */
export function historyYears(history: MonthHistory[]): number[] {
  return [...new Set(history.map((m) => m.year))].sort((a, b) => a - b);
}

/** Tüm kayıtlı ayların girdisiyle tek adımda yıllık + tüm zamanlar. */
export function aggregateHistory(
  plans: MonthPlan[],
  settings: Settings,
  holidayEdits?: HolidayEdits | null,
): { months: MonthHistory[]; years: number[]; byYear: Record<number, HistoryRow[]>; all: HistoryRow[] } {
  const months = buildHistory(plans, settings, holidayEdits);
  const years = historyYears(months);
  const byYear: Record<number, HistoryRow[]> = {};
  for (const y of years) byYear[y] = aggregateYear(months, y);
  return { months, years, byYear, all: aggregateAll(months) };
}
