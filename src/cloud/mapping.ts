/**
 * Yerel model ↔ Supabase satırları (003_v3_core.sql) arasında saf dönüşümler.
 * React / ağ yok; vitest ile test edilir. Senkron akışı `src/cloud/sync.ts` içinde.
 *
 * Eşleme kararları:
 * - Personel → `unit_members` (ad, nöbet tutabilir, aktif). Yerel kimlik UUID ise üye kimliği aynıdır;
 *   eski (UUID olmayan) kimlikler için yerelde saklanan bir eşleme tablosu kullanılır.
 * - Yıllık izin ve boş gün isteği → `leave_requests` (gün başına bir satır; yönetici girdiği için `approved`).
 *   Personelin cihazından gelen `pending` satırlar Talepler'de onaya düşer; onaylananlar aralıklara katılır.
 * - Birim ayarları → `units.rules_json.settings`.
 * - Aylık plan → `schedules` (hücreler üye kimlikleriyle anahtarlanır; plan meta verisi `schedules.settings`).
 */
import { addDays, iso } from '../core/dates';
import type { Cells, DateRange, ISODate, MonthPlan, Settings, Staff } from '../core/types';

export type MemberRole = 'manager' | 'staff' | 'viewer';
export type ScheduleStatus = 'draft' | 'published';
export type LeaveType = 'annual_leave' | 'off_request';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export interface MemberRow {
  id: string;
  unit_id: string;
  user_id?: string | null;
  display_name: string;
  role?: MemberRole;
  active: boolean;
  can_nobet: boolean;
  short_code?: string | null;
}

export interface LeaveRow {
  id?: string;
  unit_id: string;
  member_id: string;
  request_date: ISODate;
  request_type: LeaveType | 'must_work';
  reason?: string;
  status: LeaveStatus;
}

export interface ScheduleRow {
  id: string;
  unit_id: string;
  year: number;
  month: number;
  status: ScheduleStatus;
  settings: Record<string, unknown>;
  cells: Cells;
  version: number;
  published_at?: string | null;
}

/** Yerel personel kimliği → sunucu üye kimliği */
export type MemberMap = Record<string, string>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID_RE.test(s);

/** Eşlemede olmayan personel için üye kimliği belirler (UUID ise aynısı). Yeni eşleme döner. */
export function ensureMemberIds(staff: Staff[], map: MemberMap, newId: () => string): MemberMap {
  const out: MemberMap = { ...map };
  for (const s of staff) if (!out[s.id]) out[s.id] = isUuid(s.id) ? s.id.toLowerCase() : newId();
  return out;
}

export function invert(map: MemberMap): MemberMap {
  const out: MemberMap = {};
  for (const [k, v] of Object.entries(map)) out[v] = k;
  return out;
}

export function memberRow(s: Staff, unitId: string, memberId: string): MemberRow {
  return {
    id: memberId,
    unit_id: unitId,
    display_name: s.name.trim().slice(0, 120) || '—',
    active: s.active,
    can_nobet: s.canNobet,
  };
}

/** Aralığı günlere açar (yalnızca geçerli ISO tarihler; ters aralık boş). En fazla 400 gün. */
export function expandRange(r: DateRange): ISODate[] {
  const out: ISODate[] = [];
  let d = r.start;
  for (let i = 0; d <= r.end && i < 400; i++) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

/** Günleri ardışık aralıklara sıkıştırır. */
export function compressDates(dates: ISODate[]): DateRange[] {
  const sorted = [...new Set(dates)].sort();
  const out: DateRange[] = [];
  for (const d of sorted) {
    const last = out[out.length - 1];
    if (last && addDays(last.end, 1) === d) last.end = d;
    else out.push({ start: d, end: d });
  }
  return out;
}

/** Yöneticinin yerel verisinden olması gereken onaylı izin/istek satırları. */
export function desiredLeaveRows(staff: Staff[], unitId: string, map: MemberMap): LeaveRow[] {
  const out: LeaveRow[] = [];
  for (const s of staff) {
    const member_id = map[s.id];
    if (!member_id) continue;
    for (const r of s.leaves) for (const d of expandRange(r)) out.push({ unit_id: unitId, member_id, request_date: d, request_type: 'annual_leave', status: 'approved' });
    if (s.requestsEnabled)
      for (const r of s.requests) for (const d of expandRange(r)) out.push({ unit_id: unitId, member_id, request_date: d, request_type: 'off_request', status: 'approved' });
  }
  return out;
}

const leaveKey = (r: Pick<LeaveRow, 'member_id' | 'request_date' | 'request_type'>) => `${r.member_id}|${r.request_date}|${r.request_type}`;

/**
 * Onaylı satırları yerel duruma eşitlemek için eklenecek / silinecek satırlar.
 * Bekleyen ve reddedilen satırlara dokunulmaz (personelin talepleri).
 */
export function diffLeaveRows(desired: LeaveRow[], remote: LeaveRow[]): { insert: LeaveRow[]; deleteIds: string[] } {
  const want = new Map(desired.map((r) => [leaveKey(r), r]));
  const have = new Map<string, LeaveRow>();
  const deleteIds: string[] = [];
  for (const r of remote) {
    if (r.status !== 'approved' || r.request_type === 'must_work') continue;
    const k = leaveKey(r);
    if (want.has(k) && !have.has(k)) have.set(k, r);
    else if (r.id) deleteIds.push(r.id);
  }
  const insert = [...want.entries()].filter(([k]) => !have.has(k)).map(([, r]) => r);
  return { insert, deleteIds };
}

/** Sunucudaki üyeler ve onaylı satırlardan personel listesi (başka cihaz / personel görünümü). */
export function staffFromRemote(members: MemberRow[], leaves: LeaveRow[], reverse: MemberMap, existing: Staff[] = []): Staff[] {
  const byId = new Map(existing.map((s) => [s.id, s]));
  return members.map((m) => {
    const localId = reverse[m.id] ?? m.id;
    const mine = leaves.filter((l) => l.member_id === m.id && l.status === 'approved');
    const requests = compressDates(mine.filter((l) => l.request_type === 'off_request').map((l) => l.request_date));
    const prev = byId.get(localId);
    return {
      id: localId,
      name: m.display_name,
      active: m.active,
      canNobet: m.can_nobet,
      leaves: compressDates(mine.filter((l) => l.request_type === 'annual_leave').map((l) => l.request_date)),
      requestsEnabled: requests.length > 0 || (prev?.requestsEnabled ?? false),
      requests,
      createdAt: prev?.createdAt ?? new Date(0).toISOString(),
      ...(prev?.note ? { note: prev.note } : {}),
      // Haftalık kurallar bulut şemasında yok: bu cihazdaki değer korunur
      ...(prev?.weeklyOff ? { weeklyOff: prev.weeklyOff } : {}),
      ...(prev?.weeklyNoNobet ? { weeklyNoNobet: prev.weeklyNoNobet } : {}),
    };
  });
}

/** Hücre anahtarlarını yeniden adlandırır; eşlemede olmayan satırlar atılır. */
export function rekeyCells(cells: Cells | null, map: MemberMap): Cells {
  const out: Cells = {};
  if (!cells) return out;
  for (const [k, row] of Object.entries(cells)) if (map[k]) out[map[k]] = row;
  return out;
}

/** `schedules.settings` içine giden plan meta verisi (hücreler hariç). */
export interface PlanMeta {
  demandOverrides: MonthPlan['demandOverrides'];
  demandConfirmed: boolean;
  allowGunAsiri?: boolean;
  allowLongGap?: boolean;
  nobetOverrides?: MonthPlan['nobetOverrides'];
  status: MonthPlan['status'];
  generatedAt?: string;
}

export function planMeta(p: MonthPlan, map: MemberMap): PlanMeta {
  const nobetOverrides = p.nobetOverrides
    ? Object.fromEntries(Object.entries(p.nobetOverrides).filter(([k]) => map[k]).map(([k, v]) => [map[k], v]))
    : undefined;
  return {
    demandOverrides: p.demandOverrides,
    demandConfirmed: p.demandConfirmed,
    ...(p.allowGunAsiri ? { allowGunAsiri: true } : {}),
    ...(p.allowLongGap ? { allowLongGap: true } : {}),
    ...(nobetOverrides && Object.keys(nobetOverrides).length ? { nobetOverrides } : {}),
    status: p.status,
    ...(p.generatedAt ? { generatedAt: p.generatedAt } : {}),
  };
}

/** Sunucu satırından yerel plan (personel listesi anlık görüntüsü verilen personelden). */
export function planFromSchedule(row: ScheduleRow, reverse: MemberMap, staff: Staff[]): MonthPlan {
  const meta = row.settings as Partial<PlanMeta>;
  const nobetOverrides = meta.nobetOverrides
    ? Object.fromEntries(Object.entries(meta.nobetOverrides).map(([k, v]) => [reverse[k] ?? k, v]))
    : undefined;
  const cells = Object.keys(row.cells ?? {}).length ? rekeyCells(row.cells, { ...identity(Object.keys(row.cells)), ...reverse }) : null;
  return {
    id: `${row.year}-${String(row.month).padStart(2, '0')}`,
    year: row.year,
    month: row.month,
    demandOverrides: meta.demandOverrides ?? {},
    demandConfirmed: meta.demandConfirmed ?? false,
    ...(meta.allowGunAsiri ? { allowGunAsiri: true } : {}),
    ...(meta.allowLongGap ? { allowLongGap: true } : {}),
    ...(nobetOverrides ? { nobetOverrides } : {}),
    cells,
    status: cells ? (meta.status && meta.status !== 'empty' ? meta.status : 'edited') : 'empty',
    ...(meta.generatedAt ? { generatedAt: meta.generatedAt } : {}),
    staffSnapshot: staff,
    warnings: [],
    diagnoses: [],
  };
}

function identity(keys: string[]): MemberMap {
  return Object.fromEntries(keys.map((k) => [k, k]));
}

/** Birim ayarları `units.rules_json` içinde saklanır. */
export function rulesJson(settings: Settings): Record<string, unknown> {
  return { v: 3, settings };
}

export function settingsFromRules(rules: unknown): Settings | null {
  if (!rules || typeof rules !== 'object') return null;
  const s = (rules as { settings?: unknown }).settings;
  return s && typeof s === 'object' ? (s as Settings) : null;
}

export const monthDate = (year: number, month: number, day: number): ISODate => iso(year, month, day);
