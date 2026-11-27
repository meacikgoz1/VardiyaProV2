/** Aralık 2026 anestezi birimi vakası (anonim kimliklerle) — yalnızca testlerde kullanılır. */
import { getHolidays } from '../../core/holidays';
import { DEFAULT_SETTINGS, type DayDemand, type NobetOverrides, type Settings, type SolveInput, type Staff } from '../../core/types';
import type { BuildArgs } from '../../store/buildRun';
import { normalizeRules } from '../../store/planning';
import { serviceInput } from '../../store/serviceBuild';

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
/** Uygulamadaki gibi: mesai sayısı girilen kadar (fazlası yazılmaz) */
export const decemberSettings: Settings = { ...DEFAULT_SETTINGS, dowDemand: dow, solverTimeMs: 4000, mesaiDemandMode: 'exact' };
/** Yalnız mesai tutan p7'ye 2 ve 5 Aralık nöbeti elle verilir */
export const decemberOverrides: NobetOverrides = { p7: { days: [2, 5] } };

/** Uygulamanın servise gönderdiği girdinin aynısı (otomatik mesai kilitleri dahil) */
export function decemberInput(requests: Requests = {}, extra: Partial<Settings> = {}): SolveInput {
  return serviceInput(decemberArgs(requests, extra)).input;
}

/** Boş gün istekleri yüzünden gün aşırının gerçekten kaçınılmaz olduğu örnekler (CP-SAT ile kanıtlı en az: ikinci alan) */
export const FORCED: [string, number, Requests][] = [
  ['istek-A', 2, { p1: [[8, 9]], p5: [[28, 30]], p3: [[16, 17], [20, 20]] }],
  ['istek-B', 3, { p4: [[15, 16], [12, 14]], p3: [[28, 30], [21, 23], [26, 26]], p5: [[7, 9]] }],
];

/** İki kuralın çatıştığı örnek: gün aşırı 2'de kalırsa fazla mesai farkı 16 saat, 3 olursa 8 saat */
export const CONFLICT: Requests = { p1: [[27, 29], [24, 26], [23, 25], [5, 7]], p2: [[16, 18]], p5: [[26, 26]] };
/** Gün aşırısız liste var (fark 8 saati aşar); fark 8 saatte kalsın diye 1 gün aşırı gerekir */
export const CAP_NEEDS_ONE: Requests = { p2: [[18, 18]], p5: [[17, 17], [25, 25]], p4: [[15, 16], [18, 20]] };
/** Fark 8 saate inemez (kanıtlı en az 16) */
export const CAP_IMPOSSIBLE: Requests = { p4: [[18, 19], [14, 15], [15, 15], [7, 8]], p2: [[24, 24], [8, 9]] };

export function decemberCases(): { name: string; input: SolveInput; args: BuildArgs }[] {
  const on: Partial<Settings> = { equalizeGaps: true, spreadMesai: true, gunAsiriMode: 'soft', gunAsiriRule: 'minimize' };
  const one = (name: string, requests: Requests, extra: Partial<Settings>) => ({ name, input: decemberInput(requests, extra), args: decemberArgs(requests, extra) });
  return [
    one('kullanici', {}, on),
    one('kullanici-yalin', {}, { gunAsiriMode: 'soft', gunAsiriRule: 'minimize', equalizeGaps: false, spreadMesai: false }),
    ...FORCED.map(([name, , req]) => one(name, req, on)),
    one('catisma', CONFLICT, on),
    one('sinir-bir', CAP_NEEDS_ONE, on),
    one('sinir-inemez', CAP_IMPOSSIBLE, on),
  ];
}

export function decemberArgs(requests: Requests = {}, extra: Partial<Settings> = {}): BuildArgs {
  return {
    year: 2026, month: 12, staff: decemberTeam(requests), settings: normalizeRules({ ...decemberSettings, ...extra }), holidays: getHolidays(2026),
    demand: decemberDemand, cells: null, overrides: decemberOverrides, prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] },
  };
}
