/**
 * Geliştirici aracı (çalışma zamanında kullanılmaz): CP-SAT çapraz kontrolü için örnek
 * örnekleri çözer ve hem girdi modelini hem de TS çözücünün sonucunu JSON'a döker.
 *
 *   npx --yes tsx scripts/dump_instances.ts [çıktı.json] [solverTimeMs]
 *   python scripts/cpsat_check.py [çıktı.json]
 */
import { writeFileSync } from 'node:fs';
import { buildMonthCalendar, computeBlocks } from '../src/core/calendar';
import { getHolidays } from '../src/core/holidays';
import { hourModel, targetInfo } from '../src/core/hours';
import { solve } from '../src/core/solver';
import type { Locks, PrevMonthInfo, Settings, Staff } from '../src/core/types';
import { DEFAULT_SETTINGS as BASE } from '../src/core/types';

/** Karşılaştırma örnekleri günde 2 nöbet + hafta içi 3 mesai ihtiyacıyla kurulur. */
const DEFAULT_SETTINGS: Settings = {
  ...BASE,
  demandDefaults: {
    weekday: { nobet: 2, mesai: 3 },
    halfHoliday: { nobet: 2, mesai: 3 },
    saturday: { nobet: 2, mesai: 0 },
    sunday: { nobet: 2, mesai: 0 },
    holiday: { nobet: 2, mesai: 0 },
  },
};

const out = process.argv[2] ?? 'scripts/instances.json';
const timeMs = Number(process.argv[3] ?? 4000);
/** 'random' verilirse ~30 rastgele (çoğu sıkı) örnek üretilir: sert gün aşırı fizibilite karşılaştırması için */
const mode = process.argv[4] ?? 'fixed';

const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id, name: id.toUpperCase(), active: true, canNobet: true, leaves: [], requestsEnabled: false, requests: [], createdAt: '', ...extra,
});
const team = (n: number) => Array.from({ length: n }, (_, i) => mk(`s${i + 1}`));
const hols = (y: number) => [...getHolidays(y - 1), ...getHolidays(y), ...getHolidays(y + 1)];

interface Inst {
  name: string;
  year: number;
  month: number;
  staff: Staff[];
  settings: Settings;
  prev: PrevMonthInfo;
  locks: Locks;
}

function instances(): Inst[] {
  const noPrev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  const a = team(10);
  a[3].leaves = [{ start: '2026-09-14', end: '2026-09-18' }];
  const b = team(8);
  b[7].canNobet = false;
  b[2].requestsEnabled = true;
  b[2].requests = [{ start: '2026-10-12', end: '2026-10-13' }];
  const c = team(9);
  c[1].leaves = [{ start: '2026-05-04', end: '2026-05-08' }];
  c[5].leaves = [{ start: '2026-05-20', end: '2026-05-22' }];
  const d = team(7);
  d[0].requestsEnabled = true;
  d[0].requests = [{ start: '2027-02-10', end: '2027-02-10' }];
  const e = team(12);
  e[10].canNobet = false;
  e[11].canNobet = false;
  e[4].leaves = [{ start: '2026-03-23', end: '2026-03-27' }];
  const f = team(8);
  f[7].canNobet = false;
  return [
    { name: 'Eylül 2026, 10 kişi, 1 izin', year: 2026, month: 9, staff: a, settings: { ...DEFAULT_SETTINGS }, prev: noPrev, locks: {} },
    {
      name: 'Ekim 2026, 8 kişi (1 nöbetsiz), yarım+tam tatil, istek, önceki ay',
      year: 2026, month: 10, staff: b, settings: { ...DEFAULT_SETTINGS },
      prev: { nobetOnLastDay: ['s1', 's2'], nobetOnSecondLastDay: ['s3'] }, locks: { s4: { 5: 'NOBET' } },
    },
    {
      name: "Mayıs 2026, 9 kişi, Kurban Bayramı, 2 izin, 'split', 'exact'",
      year: 2026, month: 5, staff: c, settings: { ...DEFAULT_SETTINGS, nobetAttribution: 'split', mesaiDemandMode: 'exact' }, prev: noPrev, locks: {},
    },
    { name: 'Şubat 2027, 7 kişi (sıkı), istek', year: 2027, month: 2, staff: d, settings: { ...DEFAULT_SETTINGS }, prev: noPrev, locks: {} },
    { name: 'Kasım 2026, 8 kişi (1 nöbetsiz), varsayılan', year: 2026, month: 11, staff: f, settings: { ...DEFAULT_SETTINGS }, prev: noPrev, locks: {} },
    { name: 'Mart 2026, 12 kişi (2 nöbetsiz), Ramazan Bayramı, izin', year: 2026, month: 3, staff: e, settings: { ...DEFAULT_SETTINGS }, prev: noPrev, locks: {} },
  ];
}

const groupRange = (ps: { canNobet: boolean; net: number }[]) => {
  const g = ps.filter((p) => p.canNobet).map((p) => p.net);
  return g.length ? Math.max(...g) - Math.min(...g) : 0;
};

function randomInstances(count: number): Inst[] {
  let s = 12345;
  const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  const ri = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  const out: Inst[] = [];
  for (let k = 0; k < count; k++) {
    const year = 2026 + ri(0, 1);
    const month = ri(1, 12);
    const nN = ri(4, 8);
    const nM = ri(0, 2);
    const staff = team(nN + nM);
    for (let i = nN; i < nN + nM; i++) staff[i].canNobet = false;
    const two = nN >= 7 && r() < 0.4;
    const dn = two ? 2 : 1;
    const wm = ri(2, 3);
    const leaves = ri(0, 2);
    for (let j = 0; j < leaves; j++) {
      const p = staff[ri(0, staff.length - 1)];
      const st = ri(1, 22);
      p.leaves.push({ start: `-${pad(month)}-${pad(st)}`, end: `-${pad(month)}-${pad(Math.min(28, st + ri(0, 6)))}` });
    }
    const reqs = ri(0, 4);
    for (let j = 0; j < reqs; j++) {
      const p = staff[ri(0, staff.length - 1)];
      p.requestsEnabled = true;
      const d = ri(1, 28);
      p.requests.push({ start: `-${pad(month)}-${pad(d)}`, end: `-${pad(month)}-${pad(d)}` });
    }
    const prev = { nobetOnLastDay: [staff[ri(0, nN - 1)].id], nobetOnSecondLastDay: [staff[ri(0, nN - 1)].id] };
    if (prev.nobetOnLastDay[0] === prev.nobetOnSecondLastDay[0]) prev.nobetOnSecondLastDay = [];
    const dd = { nobet: dn, mesai: 0 };
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      gunAsiriMode: 'hard',
      demandDefaults: { weekday: { nobet: dn, mesai: wm }, halfHoliday: { nobet: dn, mesai: wm }, saturday: dd, sunday: dd, holiday: dd },
    };
    out.push({ name: `R${k + 1}: ${year}-${month}, ${nN} nöbetçi + ${nM} mesai, ${dn} nöbet/gün, ${leaves} izin, ${reqs} istek`, year, month, staff, settings, prev, locks: {} });
  }
  return out;
}

async function main() {
  const dump = [];
  for (const inst of mode === 'random' ? randomInstances(30) : instances()) {
    const settings = { ...inst.settings, solverTimeMs: timeMs };
    const cal = buildMonthCalendar(inst.year, inst.month, hols(inst.year), settings);
    const t = Date.now();
    const r = await solve({ calendar: cal, staff: inst.staff, settings, prev: inst.prev, locks: inst.locks, seed: 1 });
    const ms = Date.now() - t;
    const hm = hourModel(cal, settings);
    const D = cal.daysInMonth;
    const persons = inst.staff.map((s) => {
      const b = computeBlocks(s, cal, inst.prev);
      const ti = targetInfo(s, cal);
      const blocked: number[] = [];
      const nextBlocked: number[] = [];
      for (let d = 1; d <= D; d++) {
        blocked.push(b.byDay[d] ? 1 : 0);
        const nb = d < D ? b.byDay[d + 1] : undefined;
        nextBlocked.push(d < D ? (nb === 'IZIN' || nb === 'IZIN_HS' || nb === 'ISTEK' ? 1 : 0) : b.nextMonthFirstDayBlocked ? 1 : 0);
      }
      return {
        id: s.id,
        canNobet: s.canNobet,
        blocked,
        nextBlocked,
        prevLast: inst.prev.nobetOnLastDay.includes(s.id),
        prevSecond: inst.prev.nobetOnSecondLastDay.includes(s.id),
        constMin: (inst.prev.nobetOnLastDay.includes(s.id) ? hm.prevSpill : 0) - ti.targetMin,
        locks: inst.locks[s.id] ?? {},
      };
    });
    dump.push({
      name: inst.name,
      D,
      mode: settings.mesaiDemandMode,
      nDem: cal.days.map((x) => x.demand.nobet),
      mDem: cal.days.map((x) => x.demand.mesai),
      targetHours: cal.days.map((x) => x.targetHours),
      cN: hm.nobet.slice(1),
      cM: hm.mesai.slice(1),
      persons,
      ts: r.ok
        ? {
            ok: true,
            ms,
            hardGA: r.gunAsiriHardApplied,
            rangeMin: Math.round(r.stats.overtimeRange * 60),
            groupRangeMin: Math.round(groupRange(r.stats.persons) * 60),
            nets: r.stats.persons.map((p) => p.net),
            nobetRange: r.stats.nobetRange,
          }
        : { ok: false, diagnoses: r.diagnoses },
    });
    console.log(inst.name, r.ok ? `T1 aralığı ${r.stats.overtimeRange} sa, grup ${groupRange(r.stats.persons)} sa (${ms} ms)` : 'ok:false');
  }
  writeFileSync(out, JSON.stringify(dump, null, 1));
}
main();
