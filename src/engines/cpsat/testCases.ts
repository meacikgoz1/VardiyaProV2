/** Aralık 2026 anestezi birimi vakası (anonim kimliklerle) — yalnızca testlerde kullanılır. */
import { buildMonthCalendar } from '../../core/calendar';
import { getHolidays } from '../../core/holidays';
import { DEFAULT_SETTINGS, type DayDemand, type NobetOverrides, type Settings, type SolveInput, type Staff } from '../../core/types';
import { solveOverrides, withPinnedWeekends } from '../../store/buildRun';
import { buildLocks, normalizeRules } from '../../store/planning';

const range = (a: number, b: number) => ({ start: `2026-12-${String(a).padStart(2, '0')}`, end: `2026-12-${String(b).padStart(2, '0')}` });
const mk = (id: string, canNobet = true, leaves: [number, number][] = []): Staff => ({
  id, name: id, active: true, canNobet, leaves: leaves.map(([a, b]) => range(a, b)), requestsEnabled: false, requests: [], createdAt: '',
});

export type Requests = Record<string, [number, number][]>;

export function decemberTeam(requests: Requests = {}): Staff[] {
  const team = [mk('p1', true, [[1, 4]]), mk('p2', true, [[28, 31]]), mk('p3'), mk('p4', true, [[21, 25], [28, 31]]), mk('p5'), mk('p6', false, [[1, 4]]), mk('p7', false)];
  return team.map((s) => (requests[s.id] ? { ...s, requestsEnabled: true, requests: requests[s.id].map(([a, b]) => range(a, b)) } : s));
}

const dow: Record<number, DayDemand> = Object.fromEntries([3, 4, 4, 4, 3].map((m, i) => [i + 1, { nobet: 1, mesai: m }]));
export const decemberDemand: Record<number, DayDemand> = Object.fromEntries(
  ([[1, 2], [2, 3], [3, 3], [4, 2], [29, 3], [30, 3], [31, 3]] as const).map(([d, m]) => [d, { nobet: 1, mesai: m }]),
);
export const decemberSettings: Settings = { ...DEFAULT_SETTINGS, dowDemand: dow, solverTimeMs: 4000 };
/** Yalnız mesai tutan p7'ye 2 ve 5 Aralık nöbeti elle verilir */
export const decemberOverrides: NobetOverrides = { p7: { days: [2, 5] } };

export function decemberInput(requests: Requests = {}, extra: Partial<Settings> = {}): SolveInput {
  const settings = normalizeRules({ ...decemberSettings, ...extra });
  const raw = decemberTeam(requests);
  const ov = solveOverrides(decemberOverrides, raw, 2026, 12);
  const staff = withPinnedWeekends(raw, ov, 2026, 12);
  const calendar = buildMonthCalendar(2026, 12, getHolidays(2026), settings, decemberDemand);
  return { calendar, staff, settings, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] }, locks: buildLocks(null, staff, ov), nobetOverrides: ov };
}

/** Boş gün istekleri yüzünden gün aşırının gerçekten kaçınılmaz olduğu örnekler (CP-SAT ile kanıtlı en az: ikinci alan) */
export const FORCED: [string, number, Requests][] = [
  ['istek-A', 2, { p1: [[8, 9]], p5: [[28, 30]], p3: [[16, 17], [20, 20]] }],
  ['istek-B', 3, { p4: [[15, 16], [12, 14]], p3: [[28, 30], [21, 23], [26, 26]], p5: [[7, 9]] }],
];

export function decemberCases(): { name: string; input: SolveInput }[] {
  const on: Partial<Settings> = { equalizeGaps: true, spreadMesai: true, gunAsiriMode: 'soft', gunAsiriRule: 'minimize' };
  return [
    { name: 'kullanici', input: decemberInput({}, on) },
    { name: 'kullanici-yalin', input: decemberInput({}, { gunAsiriMode: 'soft', gunAsiriRule: 'minimize', equalizeGaps: false, spreadMesai: false }) },
    ...FORCED.map(([name, , req]) => ({ name, input: decemberInput(req, on) })),
  ];
}
