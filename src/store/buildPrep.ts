/**
 * Telefon motoru ile CP-SAT servisinin paylaştığı hazırlık ve son işlemler (saf fonksiyonlar):
 * elle verilen günler, izin çevresi istisnaları, kalıcı kilitler, boş iş günlerini doldurma.
 */
import { buildMonthCalendar, computeBlocks } from '../core/calendar';
import { addDays, inRange, isWeekend, iso } from '../core/dates';
import type {
  BuildNote,
  Cells,
  DayDemand,
  Holiday,
  Locks,
  MonthCalendar,
  NobetOverrides,
  PrevMonthInfo,
  Settings,
  Staff,
} from '../core/types';
import { addAutoMesaiLocks, buildLocks } from './planning';

const onLeave = (s: Staff, date: string) => s.leaves.some((r) => inRange(date, r));
const onRequest = (s: Staff, date: string) => s.requestsEnabled && s.requests.some((r) => inRange(date, r));

/**
 * Çözücüye giden kişi istekleri. Sonradan izin/istek girilen günde eski mesai günü geçersizdir (izin önce
 * gelir). "Sadece mesai" kişi TAM olarak elle verilen kadar nöbet tutar, fazlası yazılmaz.
 */
export function solveOverrides(raw: NobetOverrides, staff: Staff[], year: number, month: number): NobetOverrides {
  const out: NobetOverrides = {};
  for (const s of staff) {
    const o = raw[s.id];
    if (!o) continue;
    const next = { ...o };
    if (o.mesaiDays) {
      const keep = o.mesaiDays.filter((d) => !onLeave(s, iso(year, month, d)) && !onRequest(s, iso(year, month, d)));
      if (keep.length) next.mesaiDays = keep;
      else delete next.mesaiDays;
    }
    if (!s.canNobet && o.days?.length && typeof o.count !== 'number') next.count = o.days.length;
    out[s.id] = next;
  }
  return out;
}

/** Elle verilen günde izin çevresi kuralları (hafta sonu, cuma) uygulanmaz (nöbetin bittiği gün dahil). */
export function withPinnedWeekends(staff: Staff[], overrides: NobetOverrides, year: number, month: number): Staff[] {
  return staff.map((s) => {
    const o = overrides[s.id];
    const dates = new Set<string>();
    for (const d of [...(o?.days ?? []), ...(o?.mesaiDays ?? [])]) {
      const date = iso(year, month, d);
      if (!onLeave(s, date) && !onRequest(s, date)) dates.add(date);
    }
    for (const d of o?.days ?? []) {
      // Nöbet ertesi sabah biter: o gün zaten zorunlu dinlenme
      const next = addDays(iso(year, month, d), 1);
      if (isWeekend(next) && !onRequest(s, next)) dates.add(next);
    }
    if (!dates.size) return s.pinnedWeekend ? { ...s, pinnedWeekend: undefined } : s;
    return { ...s, pinnedWeekend: [...dates].sort() };
  });
}

/** Elle kilitlenmiş görev, o gün için haftalık kişisel kuralın önüne geçer. */
export function withLiftedWeekly(staff: Staff[], cells: Cells | null, year: number, month: number): Staff[] {
  return staff.map((s) => {
    if (!s.weeklyOff?.length && !s.weeklyNoNobet?.length) return s;
    const dates = Object.entries(cells?.[s.id] ?? {})
      .filter(([, c]) => c.locked && (c.t === 'NOBET' || c.t === 'MESAI'))
      .map(([d]) => iso(year, month, Number(d)));
    return { ...s, liftedWeekly: dates };
  });
}

/** Elle düzenlemeden kalan kilitlerden, sonradan girilen izin veya sabit günle çelişenler düşer. */
export function manualLocks(cells: Cells | null, staff: Staff[], overrides: NobetOverrides, cal: MonthCalendar, prev: PrevMonthInfo): Locks {
  const locks = buildLocks(cells, staff, {});
  for (const s of staff) {
    const row = locks[s.id];
    if (!row) continue;
    const by = computeBlocks(s, cal, prev).byDay;
    const pinN = new Set(overrides[s.id]?.days ?? []);
    for (const key of Object.keys(row)) {
      const d = Number(key);
      const v = row[d];
      const bad =
        (v !== 'BOS' && !!by[d]) ||
        (v === 'NOBET' && !s.canNobet && !pinN.has(d)) ||
        (v !== 'BOS' && pinN.has(d - 1)) ||
        (v === 'NOBET' && (pinN.has(d + 1) || pinN.has(d - 2) || pinN.has(d + 2)));
      if (bad) delete row[d];
    }
  }
  return locks;
}

export function mergeLocks(manual: Locks, overrides: NobetOverrides, staff: Staff[]): Locks {
  const out: Locks = {};
  for (const [id, row] of Object.entries(manual)) out[id] = { ...row };
  for (const [id, row] of Object.entries(buildLocks(null, staff, overrides))) out[id] = { ...(out[id] ?? {}), ...row };
  return out;
}

export interface PrepArgs {
  year: number;
  month: number;
  /** Aktif personel */
  staff: Staff[];
  /** Bu ay için gevşetmeler uygulanmış ayarlar (`effectiveSettings`) */
  settings: Settings;
  holidays: Holiday[];
  demand: Record<number, DayDemand>;
  cells: Cells | null;
  overrides: NobetOverrides;
  prev: PrevMonthInfo;
}

/**
 * Oluşturmaya hazırlık: sonradan izin girilen sabit günler düşer, elle verilen/kilitlenen mesai o günün
 * sayısını gerekirse yükseltir.
 */
export function prepare(a: PrepArgs) {
  const ov = solveOverrides(a.overrides, a.staff, a.year, a.month);
  const staff = withLiftedWeekly(withPinnedWeekends(a.staff, ov, a.year, a.month), a.cells, a.year, a.month);
  const demand = { ...a.demand };
  const calOf = (patch: Record<number, DayDemand> = {}) => buildMonthCalendar(a.year, a.month, a.holidays, a.settings, { ...demand, ...patch });
  const notes: BuildNote[] = [];

  for (const s of a.staff) {
    const lost = (a.overrides[s.id]?.mesaiDays ?? []).filter((d) => !ov[s.id]?.mesaiDays?.includes(d));
    if (lost.length) notes.push({ kind: 'pinDropped', staffId: s.id, days: lost });
  }
  // Elle verilen ya da elle kilitlenen mesai, o günün sayısından daha özel bir istektir: sayı en az o kadar olur
  const base = calOf();
  const given = mergeLocks(manualLocks(a.cells, staff, ov, base, a.prev), ov, staff);
  for (const di of base.days) {
    const n = Object.values(given).filter((row) => row[di.day] === 'MESAI').length;
    if (n > di.demand.mesai) {
      notes.push({ kind: 'raised', day: di.day, from: di.demand.mesai, to: n });
      demand[di.day] = { ...di.demand, mesai: n };
    }
  }
  /** Verilen takvim için kalıcı (elle) kilitler ve motora gidecek tüm kilitler */
  const locksFor = (cal: MonthCalendar) => {
    const manual = manualLocks(a.cells, staff, ov, cal, a.prev);
    const merged = mergeLocks(manual, ov, staff);
    const locks = a.settings.autoMesai === false ? merged : addAutoMesaiLocks(merged, cal, staff, ov, a.prev);
    return { manual, locks };
  };
  return { ov, staff, calOf, notes, locksFor };
}

/** "Hiç boşluk olmasın": dinlenme, izin, istek ve elle boş bırakılan günler dışındaki iş günleri mesaiyle dolar. */
export function fillWorkdays(cells: Cells, staff: Staff[], cal: MonthCalendar, prev: PrevMonthInfo): Cells {
  const out: Cells = { ...cells };
  for (const s of staff) {
    const { byDay, noMesai } = computeBlocks(s, cal, prev);
    const row = { ...cells[s.id] };
    for (const di of cal.days) {
      const c = row[di.day];
      if (c?.t === 'BOS' && !c.locked && di.targetHours > 0 && !byDay[di.day] && !noMesai?.[di.day]) row[di.day] = { t: 'MESAI' };
    }
    out[s.id] = row;
  }
  return out;
}

/** Çizelgede gerçekten kullanılan gün aşırı nöbetler */
export function usedGunAsiri(cells: Cells, staff: Staff[]): BuildNote[] {
  return staff.flatMap((s) =>
    Object.keys(cells[s.id] ?? {})
      .map(Number)
      .filter((d) => cells[s.id][d].t === 'NOBET' && cells[s.id][d + 2]?.t === 'NOBET')
      .map((day): BuildNote => ({ kind: 'gunAsiri', day, staffId: s.id })),
  );
}

/** Çözücü her kilidi hücreye işler; yalnız kullanıcının elle koyduğu kilitler kalıcıdır. */
export function keepManualLocks(cells: Cells, manual: Locks): Cells {
  const out: Cells = {};
  for (const [id, row] of Object.entries(cells)) {
    out[id] = {};
    for (const [key, c] of Object.entries(row)) {
      const d = Number(key);
      if (!c.locked || manual[id]?.[d] !== undefined) out[id][d] = c;
      else {
        const { locked: _locked, ...rest } = c;
        out[id][d] = rest;
      }
    }
  }
  return out;
}
