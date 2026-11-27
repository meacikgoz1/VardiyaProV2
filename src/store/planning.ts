/**
 * Faz 3 planlama yardımcıları — saf TypeScript (React / AsyncStorage yok), vitest ile test edilir.
 * Çekirdek (src/core) mantığına dokunmaz; yalnızca onu UI için sarar.
 */
import { addDays, daysInMonth, inRange, iso, monthId } from '../core/dates';
import { computeBlocks } from '../core/calendar';
import { recomputeDerivedCells } from '../core/hours';
import type {
  Cells,
  DateRange,
  DayDemand,
  Diagnosis,
  ISODate,
  Locks,
  LockValue,
  MonthCalendar,
  MonthPlan,
  NobetOverrides,
  PrevMonthInfo,
  Settings,
  Staff,
  Violation,
} from '../core/types';
import { validateSchedule } from '../core/validate';

export function emptyPlan(year: number, month: number): MonthPlan {
  return {
    id: monthId(year, month),
    year,
    month,
    demandOverrides: {},
    demandConfirmed: false,
    cells: null,
    status: 'empty',
    staffSnapshot: [],
    warnings: [],
    diagnoses: [],
  };
}

export function prevInfoFromPlan(p: MonthPlan | null | undefined): PrevMonthInfo {
  const info: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  if (!p || !p.cells) return info;
  const n = daysInMonth(p.year, p.month);
  for (const [sid, row] of Object.entries(p.cells)) {
    if (row[n]?.t === 'NOBET') info.nobetOnLastDay.push(sid);
    if (row[n - 1]?.t === 'NOBET') info.nobetOnSecondLastDay.push(sid);
  }
  return info;
}

/**
 * Uygulamanın izin kuralı: yalnızca izin hafta sonuna değiyorsa o hafta sonu ilgilenir; cuma nöbetinin
 * cumartesiye taşması engel değildir (cuma için ayrı soru var). Eski kayıtlardaki ara seçenekler çevrilir.
 */
export function normalizeRules(settings: Settings): Settings {
  const { fridayBeforeLeave, ...s } = settings as Settings & { fridayBeforeLeave?: string };
  const gunAsiriRule = s.gunAsiriRule ?? 'minimize';
  return {
    ...s,
    gunAsiriRule,
    // 'olmasın' çözücüde kesin yasaktır (gerekirse sorulur); diğerleri en aza indirir ya da serbest bırakır
    gunAsiriMode: gunAsiriRule === 'forbid' ? 'hard' : 'soft',
    equalizeNobet: s.equalizeNobet ?? true,
    equalizeOvertime: s.equalizeOvertime ?? true,
    equalizeGaps: s.equalizeGaps ?? true,
    spreadMesai: s.spreadMesai ?? true,
    weekPattern: s.weekPattern ?? true,
    weekMesai: s.weekMesai ?? 2,
    weekNobet: s.weekNobet ?? 1,
    leaveWeekendTouch: 'adjacent',
    nobetBeforeLeaveWeekend: true,
    ...(fridayBeforeLeave === 'never' && s.fridayNobet === undefined ? { fridayNobet: false } : {}),
  };
}

/**
 * Bu ay için onaylanan gevşetmeler (gün aşırı / uzun boşluk) uygulanmış ayarlar.
 */
export function effectiveSettings(settings: Settings, plan: Pick<MonthPlan, 'allowGunAsiri' | 'allowLongGap' | 'priority'>): Settings {
  let s: Settings = normalizeRules(settings);
  if (plan.allowGunAsiri) s = { ...s, gunAsiriMode: 'soft' };
  if (plan.allowLongGap) s = { ...s, gapMode: 'soft' };
  if (plan.priority) s = { ...s, priority: plan.priority };
  return s;
}

/** Mevcut çizelgedeki kilitli hücreler + kişiye özel nöbet günleri → çözücü kilitleri. */
export function buildLocks(cells: Cells | null, staff: Staff[], overrides: NobetOverrides = {}): Locks {
  const locks: Locks = {};
  const ids = new Set(staff.map((s) => s.id));
  if (cells) {
    for (const s of staff) {
      const row = cells[s.id];
      if (!row) continue;
      for (const [d, c] of Object.entries(row)) {
        if (!c.locked) continue;
        const v: LockValue = c.t === 'NOBET' ? 'NOBET' : c.t === 'MESAI' ? 'MESAI' : 'BOS';
        (locks[s.id] ??= {})[Number(d)] = v;
      }
    }
  }
  for (const [sid, ov] of Object.entries(overrides)) {
    if (!ids.has(sid)) continue;
    for (const d of ov.mesaiDays ?? []) (locks[sid] ??= {})[d] = 'MESAI';
    for (const d of ov.days ?? []) (locks[sid] ??= {})[d] = 'NOBET';
  }
  return locks;
}

/**
 * "Sadece mesai" kişiye elle nöbet günü verilince, kalan çalışma günleri (yasal dinlenme, izin/istek ve
 * nöbet günleri hariç) otomatik MESAI kilidi alır. O gün istenen mesai sayısı hiçbir zaman aşılmaz ve
 * kişinin kendi kilitleri korunur.
 */
export function addAutoMesaiLocks(locks: Locks, cal: MonthCalendar, staff: Staff[], overrides: NobetOverrides, prev: PrevMonthInfo): Locks {
  const locked = (d: number) => Object.values(locks).filter((row) => row[d] === 'MESAI').length;
  for (const st of staff) {
    const days = overrides[st.id]?.days;
    if (st.canNobet || !days?.length) continue;
    const N = new Set(days);
    const { byDay: by, noMesai } = computeBlocks(st, cal, prev);
    for (const di of cal.days) {
      const d = di.day;
      if (di.targetHours <= 0 || by[d] || noMesai?.[d] || N.has(d) || N.has(d - 1) || locked(d) >= di.demand.mesai) continue;
      const row = (locks[st.id] ??= {});
      if (row[d] === undefined) row[d] = 'MESAI';
    }
  }
  return locks;
}

// ---------------------------------------------------------------------------
// Elle düzenleme: canlı doğrulama
// ---------------------------------------------------------------------------

/**
 * Yasal (kırmızı, kaydedilmez): dinlenme, izin, nöbet tutamayan kişiye nöbet, pasif personel.
 * Tercih (sarı, kaydedilir ve kilitlenir): gün aşırı, boş gün isteği, uzun boşluk.
 * Günlük ihtiyaç ihlalleri düzenleme sırasında engel değildir (birkaç adımda düzeltilir).
 * Not: sınıflandırma `severity`'ye değil koda göre yapılır; GUN_ASIRI varsayılan modda 'hard' olsa da tercihtir.
 */
export const LEGAL_CODES: ReadonlySet<Violation['code']> = new Set<Violation['code']>([
  'REST_AFTER_NOBET',
  'NOBET_NOT_ALLOWED',
  'WORK_ON_LEAVE',
  'WORK_ON_LEAVE_WEEKEND',
  'NOBET_INTO_BLOCKED',
  'INACTIVE_STAFF',
]);
export const PREFERENCE_CODES: ReadonlySet<Violation['code']> = new Set<Violation['code']>([
  'GUN_ASIRI',
  'WORK_ON_REQUEST',
  'WORK_ON_WEEKLY',
  'LONG_GAP',
]);

export type EditLevel = 'ok' | 'preference' | 'legal';

export interface EditPreview {
  level: EditLevel;
  /** Bu düzenlemeyle YENİ ortaya çıkan, engelleyici veya uyarı niteliğindeki ihlaller */
  violations: Violation[];
  /** Kaydedilecek hücreler (türetilmiş hücreler yeniden hesaplanmış, düzenlenen hücre kilitli) */
  cells: Cells;
}

export interface PlanContext {
  calendar: MonthCalendar;
  staff: Staff[];
  settings: Settings;
  prev: PrevMonthInfo;
  overrides: NobetOverrides;
}

/** NOBET_INTO_BLOCKED: ertesi gün izin ise yasal, yalnızca boş gün isteği ise tercih. */
function isLegal(ctx: PlanContext, v: Violation): boolean {
  if (!LEGAL_CODES.has(v.code)) return false;
  if (v.code !== 'NOBET_INTO_BLOCKED' || !v.staffId || typeof v.day !== 'number') return true;
  const st = ctx.staff.find((s) => s.id === v.staffId);
  if (!st || v.day >= ctx.calendar.daysInMonth) return true;
  return computeBlocks(st, ctx.calendar, ctx.prev).byDay[v.day + 1] !== 'ISTEK';
}

/**
 * İhlal kimliği. LONG_GAP'te gün, boşluğun başladığı gündür; bir boşluğu bölen düzenleme (ör. izin)
 * aynı boşluğun başlangıcını kaydırır. Bu yüzden kişi başına tek anahtar: o kişide zaten uzun boşluk
 * varsa yeni bir ihlal sayılmaz.
 */
const vKey = (v: Violation) => (v.code === 'LONG_GAP' ? `LONG_GAP|${v.staffId ?? ''}` : `${v.code}|${v.staffId ?? ''}|${v.day ?? ''}`);

export function previewCellEdit(ctx: PlanContext, cells: Cells, staffId: string, day: number, value: LockValue): EditPreview {
  const next: Cells = { ...cells, [staffId]: { ...(cells[staffId] ?? {}) } };
  next[staffId][day] = { t: value, locked: true };
  const derived = recomputeDerivedCells(ctx.calendar, ctx.staff, next, ctx.prev);
  return diffViolations(ctx, cells, derived);
}

/**
 * Değişim talebi: a ve b, aDay ve bDay günlerindeki görevlerini karşılıklı değiştirir
 * (aDay === bDay ise aynı gün yer değiştirme). Değişen hücreler kilitlenir.
 */
export function previewExchange(ctx: PlanContext, cells: Cells, a: string, aDay: number, b: string, bDay: number): EditPreview {
  const norm = (t?: string): LockValue => (t === 'NOBET' ? 'NOBET' : t === 'MESAI' ? 'MESAI' : 'BOS');
  const next: Cells = { ...cells, [a]: { ...(cells[a] ?? {}) }, [b]: { ...(cells[b] ?? {}) } };
  for (const day of aDay === bDay ? [aDay] : [aDay, bDay]) {
    const ta = norm(cells[a]?.[day]?.t);
    const tb = norm(cells[b]?.[day]?.t);
    next[a][day] = { t: tb, locked: true };
    next[b][day] = { t: ta, locked: true };
  }
  const derived = recomputeDerivedCells(ctx.calendar, ctx.staff, next, ctx.prev);
  return diffViolations(ctx, cells, derived);
}

export interface LeavePreview extends EditPreview {
  /** İzin günü eklenmiş personel listesi (kaydedilecek) */
  staff: Staff[];
}

/**
 * Hücreden tek günlük yıllık izin: personelin izin aralıklarına o gün eklenir (komşu aralıkla
 * birleştirilir), o günkü görev silinir ve türetilmiş hücreler yeniden hesaplanır.
 * Örn. önceki gün nöbet varsa izne nöbet sarkar: yasal ihlal, kaydedilmez.
 */
export function previewLeave(ctx: PlanContext, cells: Cells, staffId: string, day: number): LeavePreview {
  const date = iso(ctx.calendar.year, ctx.calendar.month, day);
  const staff = ctx.staff.map((s) => (s.id === staffId ? { ...s, leaves: addLeaveDay(s.leaves, date) } : s));
  const next: Cells = { ...cells, [staffId]: { ...(cells[staffId] ?? {}) } };
  next[staffId][day] = { t: 'BOS' };
  const after = { ...ctx, staff };
  const derived = recomputeDerivedCells(ctx.calendar, staff, next, ctx.prev);
  return { ...diffViolations(after, cells, derived, ctx), staff };
}

/** Tek günü izin aralıklarına ekler; bitişik/örtüşen aralıklarla birleştirir. */
export function addLeaveDay(leaves: DateRange[], date: ISODate): DateRange[] {
  if (leaves.some((r) => inRange(date, r))) return leaves;
  const sorted = [...leaves, { start: date, end: date }].sort((x, y) => x.start.localeCompare(y.start));
  const out: DateRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= addDays(last.end, 1)) {
      if (r.end > last.end) last.end = r.end;
    } else out.push({ ...r });
  }
  return out;
}

/** Aralıkların bu aya (y, m) düşen günleri, sıralı (1..N). */
export function monthDaysIn(ranges: DateRange[], y: number, m: number): number[] {
  const out: number[] = [];
  const n = daysInMonth(y, m);
  for (let d = 1; d <= n; d++) if (ranges.some((r) => inRange(iso(y, m, d), r))) out.push(d);
  return out;
}

/**
 * Aralıkların bu aya düşen kısmını `days` ile değiştirir; ay dışındaki günler korunur
 * (ör. 28 Kasım – 3 Aralık izni Aralık düzenlenirken Kasım kısmını kaybetmez).
 */
export function replaceMonthDays(ranges: DateRange[], y: number, m: number, days: number[]): DateRange[] {
  const first = iso(y, m, 1);
  const last = iso(y, m, daysInMonth(y, m));
  let out: DateRange[] = [];
  for (const r of ranges) {
    if (r.end < first || r.start > last) out.push({ ...r });
    else {
      if (r.start < first) out.push({ start: r.start, end: addDays(first, -1) });
      if (r.end > last) out.push({ start: addDays(last, 1), end: r.end });
    }
  }
  for (const d of days) out = addLeaveDay(out, iso(y, m, d));
  return out.sort((x, z) => x.start.localeCompare(z.start));
}

/** `before` verilirse eski ihlaller o bağlamla (ör. izin eklenmeden önceki personel) hesaplanır. */
function diffViolations(ctx: PlanContext, before: Cells, after: Cells, beforeCtx: PlanContext = ctx): EditPreview {
  const old = new Set(
    validateSchedule(beforeCtx.calendar, beforeCtx.staff, before, beforeCtx.settings, beforeCtx.prev, beforeCtx.overrides).map(vKey),
  );
  const fresh = validateSchedule(ctx.calendar, ctx.staff, after, ctx.settings, ctx.prev, ctx.overrides).filter(
    (v) => !old.has(vKey(v)) && (LEGAL_CODES.has(v.code) || PREFERENCE_CODES.has(v.code)),
  );
  const legal = fresh.filter((v) => isLegal(ctx, v));
  if (legal.length) return { level: 'legal', violations: legal, cells: after };
  if (fresh.length) return { level: 'preference', violations: fresh, cells: after };
  return { level: 'ok', violations: [], cells: after };
}

// ---------------------------------------------------------------------------
// Sorunlar ekranı
// ---------------------------------------------------------------------------

/** Kullanıcıya gösterilecek sorunlar: iptal kaydı sorun değildir. */
export function visibleDiagnoses(list: Diagnosis[]): Diagnosis[] {
  return list.filter((d) => d.code !== 'CANCELLED');
}

/** Sorunlu gün sayısı (gün bilgisi olmayan sorunlar 1 sayılır). */
export function problemDayCount(list: Diagnosis[]): number {
  const days = new Set<number>();
  let undated = 0;
  for (const d of visibleDiagnoses(list)) {
    if (typeof d.day === 'number') days.add(d.day);
    else undated++;
  }
  return days.size + (days.size === 0 && undated > 0 ? 1 : 0);
}

/**
 * "Bu günün ihtiyacını azalt" önerisi: açık kadar azaltılmış ihtiyaç.
 * CAP_NOBET → nöbet azaltılır; diğerlerinde önce mesai, sonra nöbet.
 * Açık bilinmiyorsa (SEARCH_FAILED) 1 kişi azaltılır.
 */
export function reducedDemand(current: DayDemand, d: Diagnosis): DayDemand | null {
  const gap = Math.max(1, (d.need ?? 0) - (d.available ?? 0));
  if (d.code === 'CAP_NOBET' || d.code === 'CAP_TWO_DAYS' || d.code === 'CAP_GUN_ASIRI') {
    if (current.nobet <= 0) return null;
    return { nobet: Math.max(0, current.nobet - gap), mesai: current.mesai };
  }
  let left = gap;
  const mesai = Math.max(0, current.mesai - left);
  left -= current.mesai - mesai;
  const nobet = Math.max(0, current.nobet - left);
  if (mesai === current.mesai && nobet === current.nobet) return null;
  return { nobet, mesai };
}

/** Kilit sayısı ihtiyacı aşıyorsa: ihtiyacı kilitlere eşitle. */
export function increasedDemand(current: DayDemand, d: Diagnosis, cells: Cells | null): DayDemand | null {
  if (typeof d.day !== 'number' || !cells) return null;
  let n = 0;
  let m = 0;
  for (const row of Object.values(cells)) {
    const c = row[d.day];
    if (!c?.locked) continue;
    if (c.t === 'NOBET') n++;
    if (c.t === 'MESAI') m++;
  }
  const next = { nobet: Math.max(current.nobet, n), mesai: Math.max(current.mesai, m) };
  return next.nobet === current.nobet && next.mesai === current.mesai ? null : next;
}

/** "Elle düzenle" sonrası odaklanılacak hücre: o gün BOŞ olup `value` yazılabilecek ilk kişi. */
export function suggestFocusStaff(ctx: PlanContext, cells: Cells, day: number, value: LockValue = 'MESAI'): string | null {
  let fallback: string | null = null;
  for (const s of ctx.staff) {
    const t = cells[s.id]?.[day]?.t;
    // Boş gün veya yalnızca tercihle (istek) boş bırakılmış gün aday olabilir
    if (t !== 'BOS' && t !== 'ISTEK') continue;
    const p = previewCellEdit(ctx, cells, s.id, day, value);
    if (p.level === 'ok') return s.id;
    if (p.level === 'preference' && !fallback) fallback = s.id;
  }
  return fallback;
}

/** Bir günde ihtiyaca göre eksik nöbet/mesai sayısı. */
export function dayShortfall(ctx: PlanContext, cells: Cells, day: number): { nobet: number; mesai: number } {
  const dem = ctx.calendar.days[day - 1]?.demand ?? { nobet: 0, mesai: 0 };
  let n = 0;
  let m = 0;
  for (const s of ctx.staff) {
    const t = cells[s.id]?.[day]?.t;
    if (t === 'NOBET') n++;
    else if (t === 'MESAI') m++;
  }
  return { nobet: Math.max(0, dem.nobet - n), mesai: Math.max(0, dem.mesai - m) };
}

// ---------------------------------------------------------------------------
// Bugün ekranı
// ---------------------------------------------------------------------------

export interface TodayInfo {
  nobet: Staff[];
  mesai: Staff[];
}

export function todayAssignments(plan: MonthPlan | null | undefined, staff: Staff[], day: number): TodayInfo {
  const out: TodayInfo = { nobet: [], mesai: [] };
  if (!plan?.cells) return out;
  for (const s of staff) {
    const t = plan.cells[s.id]?.[day]?.t;
    if (t === 'NOBET') out.nobet.push(s);
    else if (t === 'MESAI') out.mesai.push(s);
  }
  return out;
}

/** Kişinin bugünden (dahil) itibaren ilk nöbeti: önce bu ay, sonra gelecek ay. */
export function nextDuty(
  cur: MonthPlan | null | undefined,
  next: MonthPlan | null | undefined,
  staffId: string,
  fromDay: number,
): { year: number; month: number; day: number } | null {
  for (const [p, start] of [
    [cur, fromDay],
    [next, 1],
  ] as const) {
    if (!p?.cells) continue;
    const row = p.cells[staffId] ?? {};
    for (let d = start; d <= daysInMonth(p.year, p.month); d++) if (row[d]?.t === 'NOBET') return { year: p.year, month: p.month, day: d };
  }
  return null;
}

/** "Ayşe Kaya" → "AK" */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const a = parts[0][0] ?? '';
  const b = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (a + b).toLocaleUpperCase('tr');
}

/** "Ayşe Kaya" → "Ayşe K." (çizelge satırı için) */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}
