/**
 * Bulut senkron motoru (Faz 4). Yerel-öncelikli: uygulama girişsiz tam çalışır; giriş yapılırsa
 * yerel veri bu motorla Supabase'e eşitlenir.
 *
 * Kurallar:
 * - Yalnızca yönetici (birim sahibi / manager) yazar. Personel ve izleyici cihazı yalnızca çeker
 *   (üyeler + yayınlanmış çizelgeler).
 * - İlk bağlanma: sunucuda birim yoksa oluşturulur ve yerel veri gönderilir. Sunucuda veri varsa
 *   sunucu kazanır (yerel veri önce `preCloudBackup` olarak saklanır).
 * - Çizelgeler iyimser eşzamanlılıkla yazılır (`update … where id and version`). Sürüm tutmazsa
 *   başka cihaz yazmıştır: sunucudaki ay alınır, çakışma bildirilir.
 *
 * Ağ erişimi `Remote` arayüzünün arkasındadır (`remote.ts`: Supabase; testlerde bellek içi sahte).
 */
import type { BackupFile } from '../data/repository';
import { buildMonthCalendar } from '../core/calendar';
import { prevMonth } from '../core/dates';
import { getHolidays } from '../core/holidays';
import { recomputeDerivedCells } from '../core/hours';
import { DEFAULT_SETTINGS, type MonthPlan, type Settings, type Staff } from '../core/types';
import { normalizeRules, prevInfoFromPlan } from '../store/planning';
import {
  desiredLeaveRows,
  diffLeaveRows,
  ensureMemberIds,
  invert,
  memberRow,
  planFromSchedule,
  planMeta,
  rekeyCells,
  rulesJson,
  settingsFromRules,
  staffFromRemote,
  type LeaveRow,
  type MemberMap,
  type MemberRole,
  type MemberRow,
  type ScheduleRow,
  type ScheduleStatus,
} from './mapping';

export interface Membership {
  orgId: string | null;
  unitId: string;
  unitName: string;
  role: MemberRole;
  /** Kullanıcının kendi üye satırı (birim sahibi için olmayabilir) */
  memberId: string | null;
}

export interface Remote {
  findMembership(uid: string): Promise<Membership | null>;
  createUnit(uid: string, name: string): Promise<Membership>;
  getUnit(unitId: string): Promise<{ name: string; rules_json: unknown }>;
  updateUnit(unitId: string, patch: { name: string; rules_json: Record<string, unknown> }): Promise<void>;
  listMembers(unitId: string): Promise<MemberRow[]>;
  upsertMembers(rows: MemberRow[]): Promise<void>;
  deleteMembers(ids: string[]): Promise<void>;
  listLeaves(unitId: string): Promise<LeaveRow[]>;
  insertLeaves(rows: LeaveRow[]): Promise<void>;
  deleteLeaves(ids: string[]): Promise<void>;
  /** Yönetici tüm ayları, personel yalnızca yayınlanmışları görür (RLS). */
  listSchedules(unitId: string): Promise<ScheduleRow[]>;
  getSchedule(unitId: string, year: number, month: number): Promise<ScheduleRow | null>;
  /** Aynı ay zaten varsa 'exists' döner. */
  insertSchedule(row: Pick<ScheduleRow, 'unit_id' | 'year' | 'month' | 'settings' | 'cells'>): Promise<ScheduleRow | 'exists'>;
  /** Sürüm tutmazsa null (çakışma). */
  updateSchedule(id: string, version: number, patch: Partial<Pick<ScheduleRow, 'settings' | 'cells' | 'status'>>): Promise<ScheduleRow | null>;
}

export interface ScheduleLink {
  id: string;
  version: number;
  status: ScheduleStatus;
  /** Son gönderilen/alınan yerel planın özeti; değişmeyen ay yeniden gönderilmez */
  hash: string;
}

/** Cihazda saklanan bağlantı durumu */
export interface CloudLink {
  userId: string;
  unitId: string;
  orgId: string | null;
  role: MemberRole;
  memberId: string | null;
  members: MemberMap;
  schedules: Record<string, ScheduleLink>;
  settingsHash: string;
  staffHash: string;
  syncedAt: string | null;
  /** Hesabı bağlı üyeler (değişim talebine yalnızca onlar yanıt verebilir) */
  accounts?: string[];
}

export interface SyncOutcome {
  link: CloudLink;
  /** Yerel veriye uygulanacak yeni durum (değişiklik yoksa null) */
  local: BackupFile | null;
  /** Sunucudaki sürüm kazandığı için yerel değişikliği ezilen aylar */
  conflicts: string[];
  pushed: number;
  pulled: number;
}

export const isManager = (link: Pick<CloudLink, 'role'>): boolean => link.role === 'manager';

/** Anahtar sırası sabit JSON (Postgres jsonb nesne anahtarlarını yeniden sıralar). */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

/** Kısa, kararlı özet (değişiklik tespiti için; güvenlik amaçlı değil). Anahtar sırasından bağımsız. */
export function hashOf(v: unknown): string {
  const s = canonical(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

const planHash = (p: MonthPlan, map: MemberMap) => hashOf([planMeta(p, map), rekeyCells(p.cells, map)]);
const staffHash = (staff: Staff[]) => hashOf(staff.map((s) => [s.id, s.name, s.active, s.canNobet, s.leaves, s.requestsEnabled, s.requests]));
const hasContent = (p: MonthPlan) => !!p.cells || Object.keys(p.demandOverrides ?? {}).length > 0;

/**
 * İlk bağlanma. Kullanıcının birimi varsa sunucudaki veri çekilir (yönetici ve sunucu boşsa yerel gönderilir).
 * Birimi yoksa: `create` ise yeni birim kurulur ve yerel veri gönderilir; değilse 'no_unit'
 * (personel davet koduyla katılacak; yanlışlıkla boş birim açılmaz).
 */
export async function connect(remote: Remote, uid: string, local: BackupFile, newId: () => string, create: boolean): Promise<SyncOutcome | 'no_unit'> {
  let m = await remote.findMembership(uid);
  const created = !m;
  if (!m && !create) return 'no_unit';
  if (!m) m = await remote.createUnit(uid, local.settings?.unitName?.trim() || 'Birim');
  const base: CloudLink = {
    userId: uid,
    unitId: m.unitId,
    orgId: m.orgId,
    role: m.role,
    memberId: m.memberId,
    members: {},
    schedules: {},
    settingsHash: '',
    staffHash: '',
    syncedAt: null,
  };
  if (created) return push(remote, base, local, newId);
  const remoteMembers = await remote.listMembers(m.unitId);
  // Yönetici ilk kez bağlanıyor ve sunucuda henüz kimse yok: yerel veri gönderilir
  if (isManager(base) && remoteMembers.length === 0) return push(remote, base, local, newId);
  return pull(remote, base, local);
}

/** Yerel durumu sunucuya yazar (yalnızca yönetici). Çakışan aylar sunucudan alınır. */
export async function push(remote: Remote, link: CloudLink, local: BackupFile, newId: () => string): Promise<SyncOutcome> {
  if (!isManager(link)) return pull(remote, link, local);
  let pushed = 0;
  const next: CloudLink = { ...link, schedules: { ...link.schedules } };
  next.members = ensureMemberIds(local.staff, link.members, newId);

  // Ayarlar ve birim adı
  if (local.settings) {
    const h = hashOf(local.settings);
    if (h !== link.settingsHash) {
      await remote.updateUnit(link.unitId, { name: local.settings.unitName.trim() || 'Birim', rules_json: rulesJson(local.settings) });
      next.settingsHash = h;
      pushed++;
    }
  }

  // Personel ve izin/istek günleri
  const sh = staffHash(local.staff);
  if (sh !== link.staffHash) {
    const remoteMembers = await remote.listMembers(link.unitId);
    const keep = new Set(local.staff.map((s) => next.members[s.id]));
    await remote.upsertMembers(local.staff.map((s) => memberRow(s, link.unitId, next.members[s.id])));
    // Silinen personel: hesabı bağlı değilse satır silinir, bağlıysa pasifleşir (geçmiş korunur).
    // Yalnızca bu cihazın daha önce gördüğü üyeler: yeni onaylanan katılım (henüz çekilmemiş) korunur.
    const known = new Set(Object.values(link.members));
    const gone = remoteMembers.filter((r) => known.has(r.id) && !keep.has(r.id) && r.role !== 'manager');
    const del = gone.filter((r) => !r.user_id).map((r) => r.id);
    const deactivate = gone.filter((r) => r.user_id && r.active).map((r) => ({ ...r, active: false }));
    if (del.length) await remote.deleteMembers(del);
    if (deactivate.length) await remote.upsertMembers(deactivate);
    const d = diffLeaveRows(desiredLeaveRows(local.staff, link.unitId, next.members), await remote.listLeaves(link.unitId));
    if (d.deleteIds.length) await remote.deleteLeaves(d.deleteIds);
    if (d.insert.length) await remote.insertLeaves(d.insert);
    // Silinen personelin eşlemesi tutulur: geçmiş aylardaki hücreleri gönderimde düşmesin
    next.staffHash = sh;
    pushed++;
  }

  // Aylık çizelgeler
  const conflicts: string[] = [];
  let plans = local.monthPlans;
  for (const p of local.monthPlans) {
    if (!hasContent(p)) continue;
    const h = planHash(p, next.members);
    const known = next.schedules[p.id];
    if (known && known.hash === h) continue;
    const body = { settings: planMeta(p, next.members) as unknown as Record<string, unknown>, cells: rekeyCells(p.cells, next.members) };
    let row: ScheduleRow | null | 'exists';
    if (known) row = await remote.updateSchedule(known.id, known.version, body);
    else row = await remote.insertSchedule({ unit_id: link.unitId, year: p.year, month: p.month, ...body });
    if (row && row !== 'exists') {
      next.schedules[p.id] = { id: row.id, version: row.version, status: row.status, hash: h };
      pushed++;
      continue;
    }
    // Çakışma: sunucudaki sürüm kazanır
    const theirs = await remote.getSchedule(link.unitId, p.year, p.month);
    if (!theirs) continue;
    const plan = planFromSchedule(theirs, invert(next.members), local.staff);
    plans = plans.map((x) => (x.id === p.id ? plan : x));
    next.schedules[p.id] = { id: theirs.id, version: theirs.version, status: theirs.status, hash: planHash(plan, next.members) };
    conflicts.push(p.id);
  }

  next.syncedAt = new Date().toISOString();
  return { link: next, local: conflicts.length ? { ...local, monthPlans: plans } : null, conflicts, pushed, pulled: conflicts.length };
}

/**
 * Düzenli eşitleme. Yönetici: önce yerel değişiklikler gönderilir; sonra başka cihazın yazdıkları
 * (daha yeni sürümlü aylar, bu cihazda değişmemiş personel/ayarlar) alınır. Personel: yalnızca çekme.
 */
export async function sync(remote: Remote, link: CloudLink, local: BackupFile, newId: () => string): Promise<SyncOutcome> {
  if (!isManager(link)) return pull(remote, link, local);
  const pushedOut = await push(remote, link, local, newId);
  const cur = pushedOut.local ?? local;
  const theirs = await pull(remote, pushedOut.link, cur);
  if (!theirs.local) return pushedOut;
  // Yalnızca bu cihazdakinden daha yeni olan aylar alınır
  const fresh = new Set(
    Object.entries(theirs.link.schedules)
      .filter(([id, s]) => !pushedOut.link.schedules[id] || s.version > pushedOut.link.schedules[id].version)
      .map(([id]) => id),
  );
  const monthPlans = cur.monthPlans.filter((p) => !fresh.has(p.id));
  for (const p of theirs.local.monthPlans) if (fresh.has(p.id)) monthPlans.push(p);
  monthPlans.sort((a, b) => a.id.localeCompare(b.id));
  const changed = fresh.size > 0 || pushedOut.local !== null || theirs.link.staffHash !== pushedOut.link.staffHash || theirs.link.settingsHash !== pushedOut.link.settingsHash;
  return {
    link: theirs.link,
    local: changed ? { ...theirs.local, monthPlans } : null,
    conflicts: pushedOut.conflicts,
    pushed: pushedOut.pushed,
    pulled: fresh.size,
  };
}

/**
 * Sunucudaki durumu yerele alır. Yönetici için: personel, ayarlar ve tüm aylar; personel için:
 * üyeler ve yayınlanmış aylar. Yerel `note` gibi yalnızca cihazda tutulan alanlar korunur.
 */
export async function pull(remote: Remote, link: CloudLink, local: BackupFile): Promise<SyncOutcome> {
  const next: CloudLink = { ...link, schedules: { ...link.schedules }, members: { ...link.members } };
  const members = await remote.listMembers(link.unitId);
  next.accounts = members.filter((m) => m.user_id && m.active && m.role !== 'viewer').map((m) => m.id);
  for (const m of members) if (!Object.values(next.members).includes(m.id)) next.members[m.id] = m.id;
  const reverse = invert(next.members);
  const leaves = isManager(link) ? await remote.listLeaves(link.unitId) : [];
  const staff = staffFromRemote(members, leaves, reverse, local.staff);
  const unit = await remote.getUnit(link.unitId);
  const remoteSettings = settingsFromRules(unit.rules_json);
  const settings: Settings | null = remoteSettings ? { ...remoteSettings, unitName: unit.name } : local.settings;

  const rows = await remote.listSchedules(link.unitId);
  const byId = new Map(local.monthPlans.map((p) => [p.id, p]));
  for (const r of rows) {
    const plan = planFromSchedule(r, reverse, staff);
    byId.set(plan.id, plan);
    next.schedules[plan.id] = { id: r.id, version: r.version, status: r.status, hash: planHash(plan, next.members) };
  }
  // Personel cihazında yayından kaldırılan aylar silinir
  if (!isManager(link)) for (const id of [...byId.keys()]) if (!rows.some((r) => `${r.year}-${String(r.month).padStart(2, '0')}` === id)) byId.delete(id);

  next.staffHash = staffHash(staff);
  next.settingsHash = settings ? hashOf(settings) : '';
  next.syncedAt = new Date().toISOString();
  const sorted = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const pulled = new Set(rows.map((r) => `${r.year}-${String(r.month).padStart(2, '0')}`));
  // Yalnızca yönetici: personel cihazı izinleri göremez (RLS), yeniden hesaplama İzin hücrelerini silerdi
  const monthPlans = isManager(link) ? withDerivedCells(sorted, pulled, staff, settings ?? DEFAULT_SETTINGS, local.holidayEdits) : sorted;
  return {
    link: next,
    local: { ...local, staff, settings, monthPlans, exportedAt: new Date().toISOString() },
    conflicts: [],
    pushed: 0,
    pulled: rows.length + members.length,
  };
}

/** Ayı yayınlar / taslağa çeker. Önce güncel hâli gönderilmiş olmalı. */
export async function setPublished(remote: Remote, link: CloudLink, monthId: string, published: boolean): Promise<CloudLink | 'conflict' | 'missing'> {
  const s = link.schedules[monthId];
  if (!s) return 'missing';
  const row = await remote.updateSchedule(s.id, s.version, { status: published ? 'published' : 'draft' });
  if (!row) return 'conflict';
  return { ...link, schedules: { ...link.schedules, [monthId]: { ...s, version: row.version, status: row.status } } };
}

const snapHash = (b: BackupFile) => hashOf([b.staff, b.settings, b.holidayEdits, b.monthPlans]);
const monthHash = (p: MonthPlan | undefined) => (p ? hashOf(p) : '');

/**
 * Eşitleme sürerken kullanıcı yerelde kaydettiyse (`current` ≠ `snapshot`), sunucudan gelen durum
 * bu yeni değişikliği ezmemeli. Kural:
 * - Personel / ayarlar: yerel kazanır; özet sıfırlanır, bir sonraki turda gönderilir.
 * - Aylar: yalnızca sunucuda değişip yerelde dokunulmamış aylar alınır. İkisinde de değişen ay
 *   yerelde kalır, bağlantıdaki sürümü eşitleme öncesine döner: bir sonraki gönderim sürüm
 *   çakışmasına düşer ve (sunucu kazanır kuralıyla) çakışma olarak bildirilir.
 */
export function reconcileMidSync(
  snapshot: BackupFile,
  current: BackupFile,
  out: SyncOutcome,
  before: CloudLink | null,
): { local: BackupFile | null; link: CloudLink; rerun: boolean } {
  if (!out.local || snapHash(current) === snapHash(snapshot)) return { local: out.local, link: out.link, rerun: false };
  const link: CloudLink = { ...out.link, schedules: { ...out.link.schedules } };
  if (hashOf(current.staff) !== hashOf(snapshot.staff)) link.staffHash = '';
  if (hashOf(current.settings) !== hashOf(snapshot.settings)) link.settingsHash = '';
  const snap = new Map(snapshot.monthPlans.map((p) => [p.id, p]));
  const cur = new Map(current.monthPlans.map((p) => [p.id, p]));
  const monthPlans = new Map(cur);
  for (const p of out.local.monthPlans) {
    const serverChanged = monthHash(p) !== monthHash(snap.get(p.id));
    const userChanged = monthHash(cur.get(p.id)) !== monthHash(snap.get(p.id));
    if (!serverChanged) continue;
    if (!userChanged) monthPlans.set(p.id, p);
    else if (before?.schedules[p.id]) link.schedules[p.id] = before.schedules[p.id];
    else delete link.schedules[p.id];
  }
  const local: BackupFile = { ...current, monthPlans: [...monthPlans.values()].sort((a, b) => a.id.localeCompare(b.id)) };
  return { local, link, rerun: true };
}

/**
 * Sunucudan gelen aylarda türetilmiş hücreler (nöbet sonrası dinlenme, izin, istek) yeniden hesaplanır.
 * approve_swap yalnızca takas edilen günleri değiştirir; ertesi günün dinlenmesi istemcide düzelir
 * ve yöneticinin bir sonraki gönderimiyle sunucuya da yazılır.
 */
function withDerivedCells(plans: MonthPlan[], ids: Set<string>, staff: Staff[], settings: Settings, holidayEdits: BackupFile['holidayEdits']): MonthPlan[] {
  const byId = new Map(plans.map((p) => [p.id, p]));
  return plans.map((p) => {
    if (!ids.has(p.id) || !p.cells) return p;
    const pm = prevMonth(p.year, p.month);
    const prev = prevInfoFromPlan(byId.get(`${pm.year}-${String(pm.month).padStart(2, '0')}`));
    const cal = buildMonthCalendar(p.year, p.month, getHolidays(p.year, holidayEdits), normalizeRules(settings), p.demandOverrides);
    const known = staff.filter((s) => p.cells![s.id]);
    return { ...p, cells: { ...p.cells, ...recomputeDerivedCells(cal, known, p.cells, prev) } };
  });
}
