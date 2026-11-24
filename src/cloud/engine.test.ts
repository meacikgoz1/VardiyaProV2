import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type MonthPlan, type Staff } from '../core/types';
import type { BackupFile } from '../data/repository';
import { connect, push, reconcileMidSync, setPublished, sync, type CloudLink, type Membership, type Remote, type SyncOutcome } from './engine';
import type { LeaveRow, MemberRow, ScheduleRow } from './mapping';

/** Postgres jsonb anahtar sırası: önce uzunluk, sonra bayt sırası. */
function jsonbOrder<T>(v: T): T {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(keys.map((k) => [k, jsonbOrder(o[k])])) as T;
}

/** Bellek içi sahte sunucu: RLS yok, sürüm ve benzersizlik kuralları 003_v3_core.sql ile aynı. */
class FakeRemote implements Remote {
  unit: { id: string; name: string; rules_json: unknown } | null = null;
  members = new Map<string, MemberRow>();
  leaves = new Map<string, LeaveRow>();
  schedules = new Map<string, ScheduleRow>();
  role: Membership['role'] = 'manager';
  private n = 0;
  id = () => `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`;

  async findMembership(): Promise<Membership | null> {
    return this.unit ? { orgId: 'org', unitId: this.unit.id, unitName: this.unit.name, role: this.role, memberId: null } : null;
  }
  async createUnit(_uid: string, name: string) {
    this.unit = { id: 'unit', name, rules_json: {} };
    return { orgId: 'org', unitId: 'unit', unitName: name, role: 'manager' as const, memberId: null };
  }
  async getUnit() {
    return { name: this.unit!.name, rules_json: this.unit!.rules_json };
  }
  async updateUnit(_id: string, patch: { name: string; rules_json: Record<string, unknown> }) {
    Object.assign(this.unit!, patch);
  }
  async listMembers() {
    return [...this.members.values()];
  }
  async upsertMembers(rows: MemberRow[]) {
    for (const r of rows) this.members.set(r.id, { ...this.members.get(r.id), ...r });
  }
  async deleteMembers(ids: string[]) {
    for (const id of ids) this.members.delete(id);
  }
  async listLeaves() {
    return [...this.leaves.values()];
  }
  async insertLeaves(rows: LeaveRow[]) {
    for (const r of rows) {
      const id = this.id();
      this.leaves.set(id, { ...r, id });
    }
  }
  async deleteLeaves(ids: string[]) {
    for (const id of ids) this.leaves.delete(id);
  }
  async listSchedules() {
    return [...this.schedules.values()].filter((s) => this.role === 'manager' || s.status === 'published');
  }
  async getSchedule(_u: string, year: number, month: number) {
    return [...this.schedules.values()].find((s) => s.year === year && s.month === month) ?? null;
  }
  async insertSchedule(row: Pick<ScheduleRow, 'unit_id' | 'year' | 'month' | 'settings' | 'cells'>) {
    if (await this.getSchedule('', row.year, row.month)) return 'exists' as const;
    const r: ScheduleRow = { ...jsonbOrder(row), id: this.id(), version: 1, status: 'draft' };
    this.schedules.set(r.id, r);
    return r;
  }
  async updateSchedule(id: string, version: number, patch: Partial<ScheduleRow>) {
    const r = this.schedules.get(id);
    if (!r || r.version !== version) return null;
    // jsonb gibi: nesne anahtarları yeniden sıralanır
    const next = { ...r, ...jsonbOrder(patch), version: r.version + 1 };
    this.schedules.set(id, next);
    return next;
  }
}

/** Boş hücreler çıkarılır (sunucudan gelen ay türetilmiş hücrelerle tamamlanır). */
const strip = (cells: MonthPlan['cells'] | undefined) =>
  cells ? Object.fromEntries(Object.entries(cells).map(([k, row]) => [k, Object.fromEntries(Object.entries(row).filter(([, c]) => c.t !== 'BOS'))])) : cells;

const A = '0a0a0a0a-0000-4000-8000-000000000001';
const B = '0b0b0b0b-0000-4000-8000-000000000002';
const st = (id: string, name: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name,
  active: true,
  canNobet: true,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt: '2026-01-01',
  ...extra,
});
const plan = (cells: MonthPlan['cells']): MonthPlan => ({
  id: '2026-12',
  year: 2026,
  month: 12,
  demandOverrides: {},
  demandConfirmed: true,
  cells,
  status: 'edited',
  staffSnapshot: [],
  warnings: [],
  diagnoses: [],
});
const backup = (staff: Staff[], plans: MonthPlan[]): BackupFile => ({
  app: 'VardiyaPro',
  version: 1,
  exportedAt: '',
  staff,
  settings: { ...DEFAULT_SETTINGS, unitName: 'Acil' },
  holidayEdits: null,
  monthPlans: plans,
});

describe('cloud engine', () => {
  it('never creates a unit for an account that should join by invite', async () => {
    const r = new FakeRemote();
    expect(await connect(r, 'uid', backup([], []), r.id, false)).toBe('no_unit');
    expect(r.unit).toBeNull();
  });

  it('creates the unit on first connect and pushes local data', async () => {
    const r = new FakeRemote();
    const local = backup([st(A, 'Ayşe', { leaves: [{ start: '2026-12-01', end: '2026-12-02' }] }), st('p_old', 'Mehmet')], [plan({ [A]: { 3: { t: 'NOBET' } }, p_old: { 4: { t: 'MESAI' } } })]);
    const out = (await connect(r, 'uid', local, r.id, true)) as SyncOutcome;
    expect(r.unit?.name).toBe('Acil');
    expect(r.members.size).toBe(2);
    expect(r.leaves.size).toBe(2);
    const s = [...r.schedules.values()][0];
    const mehmet = out.link.members.p_old;
    expect(s.cells).toEqual({ [A]: { 3: { t: 'NOBET' } }, [mehmet]: { 4: { t: 'MESAI' } } });
    expect(out.link.schedules['2026-12'].version).toBe(1);
    expect(out.local).toBeNull();
  });

  it('does not resend unchanged data and bumps the version on change', async () => {
    const r = new FakeRemote();
    const local = backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } } })]);
    let { link } = (await connect(r, 'uid', local, r.id, true)) as SyncOutcome;
    const again = await push(r, link, local, r.id);
    expect(again.pushed).toBe(0);
    const edited = backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'MESAI' } } })]);
    link = (await push(r, link, edited, r.id)).link;
    expect(link.schedules['2026-12'].version).toBe(2);
  });

  it('lets the server win on a version conflict and reports it', async () => {
    const r = new FakeRemote();
    const local = backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } } })]);
    const { link } = (await connect(r, 'uid', local, r.id, true)) as SyncOutcome;
    const row = [...r.schedules.values()][0];
    await r.updateSchedule(row.id, 1, { cells: { [A]: { 9: { t: 'NOBET' } } } }); // başka cihaz
    const out = await push(r, link, backup([st(A, 'Ayşe')], [plan({ [A]: { 5: { t: 'MESAI' } } })]), r.id);
    expect(out.conflicts).toEqual(['2026-12']);
    expect(out.local?.monthPlans[0].cells).toEqual({ [A]: { 9: { t: 'NOBET' } } });
    expect(out.link.schedules['2026-12'].version).toBe(2);
  });

  it('pulls on a second device instead of overwriting the server', async () => {
    const r = new FakeRemote();
    await connect(r, 'uid', backup([st(A, 'Ayşe'), st(B, 'Can')], [plan({ [A]: { 3: { t: 'NOBET' } } })]), r.id, true);
    const out = (await connect(r, 'uid', backup([], []), r.id, false)) as SyncOutcome;
    expect(out.local?.staff.map((s) => s.name).sort()).toEqual(['Ayşe', 'Can']);
    // Nöbetin ertesi günü dinlenme olarak yeniden hesaplanır (approve_swap yalnızca takas günlerini değiştirir)
    expect(strip(out.local?.monthPlans[0].cells)).toEqual({ [A]: { 3: { t: 'NOBET' }, 4: { t: 'DINLENME' } } });
    expect(out.local?.settings?.unitName).toBe('Acil');
  });

  it('removes deleted staff and their leave days', async () => {
    const r = new FakeRemote();
    const { link } = (await connect(r, 'uid', backup([st(A, 'Ayşe', { leaves: [{ start: '2026-12-01', end: '2026-12-01' }] }), st(B, 'Can')], []), r.id, true)) as SyncOutcome;
    await push(r, link, backup([st(B, 'Can')], []), r.id);
    expect([...r.members.keys()]).toEqual([B]);
    expect(r.leaves.size).toBe(0);
  });

  it('never touches members this device has not seen (a join approved elsewhere)', async () => {
    const r = new FakeRemote();
    const { link } = (await connect(r, 'uid', backup([st(A, 'Ayşe')], []), r.id, true)) as SyncOutcome;
    r.members.set(B, { id: B, unit_id: 'unit', user_id: 'uid-b', display_name: 'Can', active: true, can_nobet: true, role: 'staff' });
    await push(r, link, backup([st(A, 'Ayşe K')], []), r.id);
    expect(r.members.get(B)?.active).toBe(true);
  });

  it('keeps past cells of deleted staff', async () => {
    const r = new FakeRemote();
    const { link } = (await connect(r, 'uid', backup([st(A, 'Ayşe'), st('p_old', 'Mehmet')], []), r.id, true)) as SyncOutcome;
    const out = await push(r, link, backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } }, p_old: { 4: { t: 'MESAI' } } })]), r.id);
    const row = [...r.schedules.values()][0];
    expect(Object.keys(row.cells)).toContain(out.link.members.p_old);
  });

  it('staff devices only see published months and never write', async () => {
    const r = new FakeRemote();
    const { link } = (await connect(r, 'uid', backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } } })]), r.id, true)) as SyncOutcome;
    r.role = 'staff';
    const staffLink: CloudLink = { ...link, role: 'staff', schedules: {} };
    let out = await sync(r, staffLink, backup([], []), r.id);
    expect(out.local?.monthPlans).toEqual([]);
    r.role = 'manager';
    const published = await setPublished(r, link, '2026-12', true);
    expect(typeof published).toBe('object');
    r.role = 'staff';
    out = await sync(r, staffLink, backup([], []), r.id);
    // Personel cihazı sunucu hücrelerine güvenir (izinleri göremez; yeniden hesaplamaz)
    expect(out.local?.monthPlans[0].cells).toEqual({ [A]: { 3: { t: 'NOBET' } } });
    expect(out.pushed).toBe(0);
    const row = [...r.schedules.values()][0];
    row.cells = { [A]: { 3: { t: 'NOBET' }, 4: { t: 'DINLENME' }, 9: { t: 'IZIN' } } };
    row.version++;
    const again = await sync(r, { ...staffLink, schedules: {} }, backup([], []), r.id);
    expect(again.local?.monthPlans[0].cells?.[A][9]).toEqual({ t: 'IZIN' });
    expect(out.link.accounts).toEqual([]);
    r.members.set(A, { ...r.members.get(A)!, user_id: 'uid-a' });
    out = await sync(r, staffLink, backup([], []), r.id);
    expect(out.link.accounts).toEqual([A]);
  });

  it('settles: repeated syncs push nothing once the server has the month (jsonb key order)', async () => {
    const r = new FakeRemote();
    const local = backup([st(B, 'Can'), st(A, 'Ayşe')], [{ ...plan({ [B]: { 5: { t: 'MESAI' } }, [A]: { 3: { t: 'NOBET' } } }), demandOverrides: { 3: { nobet: 1, mesai: 2 } } }]);
    let { link } = (await connect(r, 'uid', local, r.id, true)) as SyncOutcome;
    let cur = local;
    for (let i = 0; i < 3; i++) {
      const out = await sync(r, link, cur, r.id);
      link = out.link;
      if (out.local) cur = out.local;
    }
    const version = [...r.schedules.values()][0].version;
    const last = await sync(r, link, cur, r.id);
    expect(last.pushed).toBe(0);
    expect([...r.schedules.values()][0].version).toBe(version);
  });

  it('a manager sync picks up a newer month written by another device', async () => {
    const r = new FakeRemote();
    const local = backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } } })]);
    const { link } = (await connect(r, 'uid', local, r.id, true)) as SyncOutcome;
    const row = [...r.schedules.values()][0];
    await r.updateSchedule(row.id, 1, { cells: { [A]: { 7: { t: 'MESAI' } } } });
    const out = await sync(r, link, local, r.id);
    expect(out.conflicts).toEqual([]);
    expect(strip(out.local?.monthPlans[0].cells)).toEqual({ [A]: { 7: { t: 'MESAI' } } });
  });
});

describe('saves made while a sync is running', () => {
  it('keeps the new local staff and months, takes only untouched server months', async () => {
    const r = new FakeRemote();
    const snapshot = backup([st(A, 'Ayşe')], [plan({ [A]: { 3: { t: 'NOBET' } } }), { ...plan({ [A]: { 1: { t: 'MESAI' } } }), id: '2027-01', year: 2027, month: 1 }]);
    const { link } = (await connect(r, 'uid', snapshot, r.id, true)) as SyncOutcome;
    // Başka cihaz iki ayı da değiştirdi
    for (const row of r.schedules.values()) await r.updateSchedule(row.id, row.version, { cells: { [A]: { 9: { t: 'NOBET' } } } });
    const out = await sync(r, link, snapshot, r.id);
    // Eşitleme sürerken kullanıcı yeni personel ekledi ve Aralık'ı düzenledi
    const current = { ...snapshot, staff: [...snapshot.staff, st(B, 'Can')], monthPlans: [plan({ [A]: { 4: { t: 'MESAI' } } }), snapshot.monthPlans[1]] };
    const rec = reconcileMidSync(snapshot, current, out, link);
    expect(rec.rerun).toBe(true);
    expect(rec.local?.staff.map((s) => s.name)).toEqual(['Ayşe', 'Can']);
    expect(rec.link.staffHash).toBe('');
    expect(rec.local?.monthPlans.find((p) => p.id === '2026-12')?.cells).toEqual({ [A]: { 4: { t: 'MESAI' } } });
    expect(strip(rec.local?.monthPlans.find((p) => p.id === '2027-01')?.cells)).toEqual({ [A]: { 1: { t: 'TATIL' }, 9: { t: 'NOBET' }, 10: { t: 'DINLENME' } } });
    expect(rec.link.schedules['2026-12'].version).toBe(link.schedules['2026-12'].version);
    // Sonraki tur: Aralık sürüm çakışmasına düşer, bildirilir
    const next = await push(r, rec.link, rec.local!, r.id);
    expect(next.conflicts).toEqual(['2026-12']);
  });

  it('applies the server state as is when nothing changed locally', () => {
    const b = backup([st(A, 'Ayşe')], []);
    const out = { link: {} as CloudLink, local: backup([st(B, 'Can')], []), conflicts: [], pushed: 0, pulled: 1 };
    expect(reconcileMidSync(b, b, out, null)).toEqual({ local: out.local, link: out.link, rerun: false });
  });
});
