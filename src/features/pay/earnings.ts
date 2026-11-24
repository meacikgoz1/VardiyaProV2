/**
 * Saat, fazla mesai ve tahmini ek kazanç — saf TypeScript (React / depolama yok), vitest ile test edilir.
 *
 * GİZLİLİK: Saatlik ücret yalnızca bu cihazda (payStore) tutulur; `Settings`'e, yedeğe, buluta ve
 * paylaşılan çizelgeye girmez. Personel cihazında yalnızca kişinin kendi kazancı gösterilir
 * (`visibleEarnings`). Bkz. pay.test.ts.
 */
import { buildMonthCalendar } from '../../core/calendar';
import { addDays, daysInMonth, iso } from '../../core/dates';
import { getHolidays } from '../../core/holidays';
import { computeStats } from '../../core/hours';
import type { Cells, DateRange, HolidayEdits, MonthPlan, PersonStats, Settings, Staff } from '../../core/types';
import { effectiveSettings, prevInfoFromPlan } from '../../store/planning';

/** Kullanıcının girdiği saatlik ücretler (TL). Boş = hesaplanmaz. */
export interface PayRates {
  /** Nöbet saatleri için saat ücreti */
  nobetHourly: number | null;
  /** Hedefin üstündeki (fazla mesai) saatler için saat ücreti */
  overtimeHourly: number | null;
}

export const EMPTY_RATES: PayRates = { nobetHourly: null, overtimeHourly: null };

export const hasRates = (r: PayRates): boolean => (r.nobetHourly ?? 0) > 0 || (r.overtimeHourly ?? 0) > 0;

export interface PersonHours {
  staffId: string;
  name: string;
  /** Ayın tamamında planlanan fiilî çalışma */
  plannedHours: number;
  /** Bugüne kadar (bugün hariç) tamamlanan günlerdeki çalışma */
  workedHours: number;
  nobetHours: number;
  /** Aylık hedef (izin düşülmüş) */
  targetHours: number;
  /** max(planlanan − hedef, 0) */
  overtimeHours: number;
}

/**
 * Tahmini ek kazanç = nöbet saati × nöbet ücreti + fazla mesai saati × fazla mesai ücreti.
 * Vergi ve kesinti içermez; maaş dahil değildir. Ücret girilmemişse null.
 */
export function estimatePay(h: Pick<PersonHours, 'nobetHours' | 'overtimeHours'>, r: PayRates): number | null {
  if (!hasRates(r)) return null;
  const v = h.nobetHours * (r.nobetHourly ?? 0) + h.overtimeHours * (r.overtimeHourly ?? 0);
  return Math.round(v);
}

/** Personel cihazında izin kayıtları gelmez; kişinin İzin hücrelerinden aralık çıkarılır (hedef doğru düşsün). */
function leavesFromCells(cells: Cells, staffId: string, y: number, m: number): DateRange[] {
  const row = cells[staffId] ?? {};
  const out: DateRange[] = [];
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    if (row[d]?.t !== 'IZIN') continue;
    const date = iso(y, m, d);
    const last = out[out.length - 1];
    if (last && addDays(last.end, 1) === date) last.end = date;
    else out.push({ start: date, end: date });
  }
  return out;
}

/** Ayın tamamlanmış gün sayısı: geçmiş ay → tümü, gelecek ay → 0, bu ay → bugünden önceki günler. */
export function completedDays(y: number, m: number, now: Date): number {
  const cy = now.getFullYear();
  const cm = now.getMonth() + 1;
  if (y < cy || (y === cy && m < cm)) return daysInMonth(y, m);
  if (y > cy || (y === cy && m > cm)) return 0;
  return now.getDate() - 1;
}

export interface MonthHoursInput {
  plan: MonthPlan;
  prevPlan: MonthPlan | null | undefined;
  staff: Staff[];
  settings: Settings;
  holidayEdits: HolidayEdits | null;
  now: Date;
}

/** Bir ayın kişi başı saatleri. Plan yoksa boş liste. */
export function monthHours(input: MonthHoursInput): PersonHours[] {
  const { plan, prevPlan, settings, holidayEdits, now } = input;
  const cells = plan.cells;
  if (!cells) return [];
  const { year: y, month: m } = plan;
  const cal = buildMonthCalendar(y, m, getHolidays(y, holidayEdits ?? undefined), settings, plan.demandOverrides);
  const eff = effectiveSettings(settings, plan);
  const prev = prevInfoFromPlan(prevPlan);
  // Çizelgedeki kadro (silinen kişi satırı kaybolmasın) + izinsiz kayıtlara hücreden izin
  const byId = new Map(input.staff.map((s) => [s.id, s]));
  const roster = (plan.staffSnapshot.length ? plan.staffSnapshot.map((s) => byId.get(s.id) ?? s) : input.staff.filter((s) => s.active))
    .filter((s) => cells[s.id])
    .map((s) => (s.leaves.length ? s : { ...s, leaves: leavesFromCells(cells, s.id, y, m) }));

  const full = computeStats(cal, roster, cells, eff, prev, plan.nobetOverrides ?? {});
  const done = completedDays(y, m, now);
  const partial: Cells = {};
  for (const [id, row] of Object.entries(cells)) {
    partial[id] = {};
    for (const [d, c] of Object.entries(row)) if (Number(d) <= done) partial[id][Number(d)] = c;
  }
  const worked = new Map<string, PersonStats>(
    computeStats(cal, roster, partial, eff, prev, plan.nobetOverrides ?? {}).persons.map((p) => [p.staffId, p]),
  );
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return full.persons.map((p) => ({
    staffId: p.staffId,
    name: p.name,
    plannedHours: r1(p.totalHours),
    workedHours: done === 0 ? 0 : r1(worked.get(p.staffId)?.totalHours ?? 0),
    nobetHours: r1(p.nobetHours),
    targetHours: r1(p.target),
    overtimeHours: r1(p.overtime),
  }));
}

/** Kim neyi görür: yönetici herkesi; personel yalnızca kendini (kimliği bilinmiyorsa hiç kimseyi). */
export type Viewer = { role: 'manager' } | { role: 'staff'; staffId: string | null };

export function visibleEarnings<T extends { staffId: string }>(rows: T[], viewer: Viewer): T[] {
  if (viewer.role === 'manager') return rows;
  return viewer.staffId ? rows.filter((r) => r.staffId === viewer.staffId) : [];
}

export interface TeamHours {
  plannedHours: number;
  workedHours: number;
  overtimeHours: number;
  perPersonHours: number;
}

export function teamHours(rows: PersonHours[]): TeamHours {
  const sum = (k: keyof Omit<PersonHours, 'staffId' | 'name'>) => rows.reduce((a, r) => a + r[k], 0);
  const planned = sum('plannedHours');
  return {
    plannedHours: Math.round(planned),
    workedHours: Math.round(sum('workedHours')),
    overtimeHours: Math.round(sum('overtimeHours')),
    perPersonHours: rows.length ? Math.round(planned / rows.length) : 0,
  };
}
