/**
 * Faz 6 — gerçekçi senaryo testleri. Çekirdeği (src/core) değiştirmez; gerçek tatil takvimi ve
 * ürünün kullandığı ayarlarla uçtan uca çözer, sonra bağımsız denetler:
 *   - kesin kural ihlali yok (validateSchedule), nöbet ihtiyacı her gün tam, mesai en az ihtiyaç kadar
 *   - izin ve istek günlerine görev yok, nöbet tutamayana nöbet yok
 *   - nöbet dağılımı adil (fark en çok 1; izinli kişi hariç)
 *   - süre sınırı (40 kişilik birim)
 * Not: Çekirdek yalnızca 24 saat nöbet + gündüz mesai modelini çözer; 3'lü fabrika vardiyası bu modelde
 * yoktur, bu yüzden "fabrika" senaryosu gündüz mesaisi olarak sınanır (iddia edilmez).
 */
import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '../core/calendar';
import { iso } from '../core/dates';
import { getHolidays } from '../core/holidays';
import { solve } from '../core/solver';
import type { Cells, DayDemand, MonthCalendar, Settings, SolveResult, Staff } from '../core/types';
import { DEFAULT_SETTINGS } from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';

const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id,
  active: true,
  canNobet: true,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt: '',
  ...extra,
});
const team = (n: number, prefix: string, extra: Partial<Staff> = {}) => Array.from({ length: n }, (_, i) => mk(`${prefix}${i + 1}`, extra));
const noPrev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
const all = (d: DayDemand): Settings['demandDefaults'] => ({ weekday: d, halfHoliday: d, saturday: d, sunday: d, holiday: d });

interface Scenario {
  y: number;
  m: number;
  staff: Staff[];
  settings: Settings;
}

async function runScenario({ y, m, staff, settings }: Scenario): Promise<{ cal: MonthCalendar; r: SolveResult; ms: number }> {
  const cal = buildMonthCalendar(y, m, getHolidays(y), settings, {});
  const t0 = Date.now();
  const r = await solve({ calendar: cal, staff, settings, prev: noPrev, locks: {}, seed: 7 });
  return { cal, r, ms: Date.now() - t0 };
}

/** Bağımsız denetim; hata listesi döner. */
function audit(cal: MonthCalendar, staff: Staff[], cells: Cells, settings: Settings): string[] {
  const errs: string[] = [];
  const v = validateSchedule(cal, staff, cells, settings, noPrev, {});
  if (hasHardViolations(v)) errs.push(`kesin ihlal: ${v.filter((x) => x.severity === 'hard').map((x) => x.code).join(',')}`);
  for (const di of cal.days) {
    let n = 0;
    let me = 0;
    for (const s of staff) {
      const t = cells[s.id]?.[di.day]?.t;
      if (t === 'NOBET') n++;
      if (t === 'MESAI') me++;
      const off = (rs: { start: string; end: string }[]) => rs.some((r) => di.date >= r.start && di.date <= r.end);
      if ((t === 'NOBET' || t === 'MESAI') && (off(s.leaves) || (s.requestsEnabled && off(s.requests)))) errs.push(`${s.id} ${di.day}: izin/istekte görev`);
      if (t === 'NOBET' && !s.canNobet) errs.push(`${s.id} ${di.day}: nöbet tutamaz`);
    }
    if (n !== di.demand.nobet) errs.push(`${di.day}: nöbet ${n}/${di.demand.nobet}`);
    if (me < di.demand.mesai) errs.push(`${di.day}: mesai ${me}/${di.demand.mesai}`);
  }
  return errs;
}

function nobetSpread(staff: Staff[], cells: Cells): number {
  const counts = staff.filter((s) => s.canNobet && !s.leaves.length).map((s) => Object.values(cells[s.id] ?? {}).filter((c) => c.t === 'NOBET').length);
  return Math.max(...counts) - Math.min(...counts);
}

describe('senaryo: hastane anestezi birimi (Aralık 2026)', () => {
  const staff = [
    ...team(10, 'hem'),
    ...team(2, 'tek', { canNobet: false }),
  ];
  staff[0] = { ...staff[0], leaves: [{ start: iso(2026, 12, 14), end: iso(2026, 12, 18) }] };
  staff[1] = { ...staff[1], leaves: [{ start: iso(2026, 12, 28), end: iso(2027, 1, 3) }] };
  staff[2] = { ...staff[2], requestsEnabled: true, requests: [{ start: iso(2026, 12, 24), end: iso(2026, 12, 25) }] };
  // Pazartesileri 4 mesai (güne göre ihtiyaç)
  const settings: Settings = { ...DEFAULT_SETTINGS, solverTimeMs: 1500, dowDemand: { 1: { nobet: 1, mesai: 4 } } };

  it('kesin kurallar, ihtiyaç ve izinler tutar; nöbet adil dağılır', async () => {
    const { cal, r } = await runScenario({ y: 2026, m: 12, staff, settings });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(audit(cal, staff, r.cells, settings)).toEqual([]);
    expect(nobetSpread(staff, r.cells)).toBeLessThanOrEqual(1);
    // Pazartesi ihtiyacı gerçekten 4 mesai
    const monday = cal.days.find((d) => d.dow === 1 && d.kind === 'weekday')!;
    expect(monday.demand.mesai).toBe(4);
  });
});

describe('senaryo: 112 acil (Ocak 2027, günde 2 nöbet, yılbaşı tatili)', () => {
  const staff = team(10, 'acil');
  const settings: Settings = { ...DEFAULT_SETTINGS, solverTimeMs: 1500, demandDefaults: all({ nobet: 2, mesai: 0 }) };
  it('her gün 2 nöbetçi, 24 saat dinlenme, adil dağılım', async () => {
    const { cal, r } = await runScenario({ y: 2027, m: 1, staff, settings });
    expect(cal.days[0].kind).toBe('holiday');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(audit(cal, staff, r.cells, settings)).toEqual([]);
    expect(nobetSpread(staff, r.cells)).toBeLessThanOrEqual(1);
  });
});

describe('senaryo: güvenlik (6 kişi, günde 1 nöbet, gün aşırı esnek)', () => {
  const staff = team(6, 'guv');
  const settings: Settings = { ...DEFAULT_SETTINGS, solverTimeMs: 1500, gunAsiriMode: 'soft', demandDefaults: all({ nobet: 1, mesai: 0 }) };
  it('çözülür ve kesin kurallar tutar', async () => {
    const { cal, r } = await runScenario({ y: 2026, m: 11, staff, settings });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(audit(cal, staff, r.cells, settings)).toEqual([]);
  });
});

describe('senaryo: fabrika gündüz mesaisi (nöbetsiz, hafta sonu kapalı)', () => {
  const staff = team(8, 'fab', { canNobet: false });
  const off = { nobet: 0, mesai: 0 };
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    solverTimeMs: 1000,
    mesaiDemandMode: 'exact',
    gapRule: { mode: 'none' },
    maxGap: 0,
    demandDefaults: { weekday: { nobet: 0, mesai: 6 }, halfHoliday: { nobet: 0, mesai: 6 }, saturday: off, sunday: off, holiday: off },
  };
  it('hafta içi tam 6 kişi, hafta sonu kimse yok', async () => {
    const { cal, r } = await runScenario({ y: 2026, m: 12, staff, settings });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(audit(cal, staff, r.cells, settings)).toEqual([]);
    for (const di of cal.days) {
      const me = staff.filter((s) => r.cells[s.id]?.[di.day]?.t === 'MESAI').length;
      expect(me).toBe(di.demand.mesai);
    }
  });
});

describe('senaryo: imkânsız ihtiyaç', () => {
  it('3 kişiyle günde 2 nöbet çözülmez; yapılandırılmış neden döner, donmaz', async () => {
    const staff = team(3, 'az');
    const settings: Settings = { ...DEFAULT_SETTINGS, solverTimeMs: 800, demandDefaults: all({ nobet: 2, mesai: 0 }) };
    const { r, ms } = await runScenario({ y: 2026, m: 12, staff, settings });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.diagnoses.length).toBeGreaterThan(0);
    expect(r.diagnoses.every((d) => typeof d.code === 'string')).toBe(true);
    expect(ms).toBeLessThan(15000);
  });
});

describe('performans: 40 kişilik birim', () => {
  it('günde 3 nöbet + 10 mesai, makul sürede ve kurallara uygun', async () => {
    const staff = [...team(34, 'b'), ...team(6, 'm', { canNobet: false })];
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      solverTimeMs: 2000,
      demandDefaults: {
        weekday: { nobet: 3, mesai: 10 },
        halfHoliday: { nobet: 3, mesai: 10 },
        saturday: { nobet: 3, mesai: 0 },
        sunday: { nobet: 3, mesai: 0 },
        holiday: { nobet: 3, mesai: 0 },
      },
    };
    const { cal, r, ms } = await runScenario({ y: 2026, m: 12, staff, settings });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(audit(cal, staff, r.cells, settings)).toEqual([]);
    expect(ms).toBeLessThan(20000);
  });
});
