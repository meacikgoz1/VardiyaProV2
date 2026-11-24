import { describe, expect, it } from 'vitest';
import type { MonthPlan, Staff } from '../core/types';
import {
  compressDates,
  desiredLeaveRows,
  diffLeaveRows,
  ensureMemberIds,
  invert,
  planFromSchedule,
  planMeta,
  rekeyCells,
  staffFromRemote,
  type LeaveRow,
  type MemberRow,
} from './mapping';

const U1 = '11111111-1111-4111-8111-111111111111';
const UNIT = '99999999-9999-4999-8999-999999999999';
const mk = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: 'Ayşe K',
  active: true,
  canNobet: true,
  leaves: [],
  requestsEnabled: false,
  requests: [],
  createdAt: '2026-01-01',
  ...extra,
});

describe('member ids', () => {
  it('keeps uuid ids and maps legacy ids once', () => {
    let n = 0;
    const map = ensureMemberIds([mk(U1), mk('p_old')], {}, () => `22222222-2222-4222-8222-00000000000${++n}`);
    expect(map[U1]).toBe(U1);
    expect(map.p_old).toBe('22222222-2222-4222-8222-000000000001');
    expect(ensureMemberIds([mk('p_old')], map, () => 'x').p_old).toBe(map.p_old);
  });
});

describe('leave rows', () => {
  const staff = [
    mk(U1, {
      leaves: [{ start: '2026-12-30', end: '2027-01-01' }],
      requestsEnabled: true,
      requests: [{ start: '2026-12-10', end: '2026-12-10' }],
    }),
  ];
  const map = { [U1]: U1 };
  it('expands ranges into one approved row per day', () => {
    const rows = desiredLeaveRows(staff, UNIT, map);
    expect(rows.map((r) => `${r.request_type}:${r.request_date}`)).toEqual([
      'annual_leave:2026-12-30',
      'annual_leave:2026-12-31',
      'annual_leave:2027-01-01',
      'off_request:2026-12-10',
    ]);
  });
  it('diffs only approved rows and leaves pending requests alone', () => {
    const remote: LeaveRow[] = [
      { id: 'r1', unit_id: UNIT, member_id: U1, request_date: '2026-12-30', request_type: 'annual_leave', status: 'approved' },
      { id: 'r2', unit_id: UNIT, member_id: U1, request_date: '2026-12-05', request_type: 'annual_leave', status: 'approved' },
      { id: 'r3', unit_id: UNIT, member_id: U1, request_date: '2026-12-06', request_type: 'off_request', status: 'pending' },
      { id: 'r4', unit_id: UNIT, member_id: U1, request_date: '2026-12-30', request_type: 'annual_leave', status: 'approved' },
    ];
    const d = diffLeaveRows(desiredLeaveRows(staff, UNIT, map), remote);
    expect(d.deleteIds.sort()).toEqual(['r2', 'r4']);
    expect(d.insert.map((r) => r.request_date)).toEqual(['2026-12-31', '2027-01-01', '2026-12-10']);
  });
  it('rebuilds staff from members and approved rows', () => {
    const members: MemberRow[] = [{ id: U1, unit_id: UNIT, display_name: 'Ayşe K', active: true, can_nobet: false }];
    const leaves = desiredLeaveRows(staff, UNIT, map);
    leaves.push({ unit_id: UNIT, member_id: U1, request_date: '2026-12-20', request_type: 'annual_leave', status: 'pending' });
    const [s] = staffFromRemote(members, leaves, invert(map));
    expect(s.canNobet).toBe(false);
    expect(s.leaves).toEqual([{ start: '2026-12-30', end: '2027-01-01' }]);
    expect(s.requests).toEqual([{ start: '2026-12-10', end: '2026-12-10' }]);
    expect(s.requestsEnabled).toBe(true);
  });
  it('compresses dates across month ends', () => {
    expect(compressDates(['2026-12-31', '2027-01-01', '2026-12-29'])).toEqual([
      { start: '2026-12-29', end: '2026-12-29' },
      { start: '2026-12-31', end: '2027-01-01' },
    ]);
  });
});

describe('schedules', () => {
  const plan: MonthPlan = {
    id: '2026-12',
    year: 2026,
    month: 12,
    demandOverrides: { 3: { nobet: 1, mesai: 2 } },
    demandConfirmed: true,
    nobetOverrides: { p_old: { days: [4] } },
    cells: { p_old: { 4: { t: 'NOBET', locked: true } }, gone: { 1: { t: 'MESAI' } } },
    status: 'edited',
    staffSnapshot: [],
    warnings: [],
    diagnoses: [],
  };
  const map = { p_old: U1 };
  it('round-trips cells and meta through member ids', () => {
    const cells = rekeyCells(plan.cells, map);
    expect(Object.keys(cells)).toEqual([U1]);
    const back = planFromSchedule(
      { id: 's', unit_id: UNIT, year: 2026, month: 12, status: 'draft', settings: planMeta(plan, map) as unknown as Record<string, unknown>, cells, version: 3 },
      invert(map),
      [],
    );
    expect(back.cells).toEqual({ p_old: { 4: { t: 'NOBET', locked: true } } });
    expect(back.nobetOverrides).toEqual({ p_old: { days: [4] } });
    expect(back.demandOverrides).toEqual(plan.demandOverrides);
    expect(back.status).toBe('edited');
  });
  it('treats an empty remote schedule as an empty plan', () => {
    const p = planFromSchedule({ id: 's', unit_id: UNIT, year: 2026, month: 12, status: 'draft', settings: {}, cells: {}, version: 1 }, {}, []);
    expect(p.cells).toBeNull();
    expect(p.status).toBe('empty');
  });
});
