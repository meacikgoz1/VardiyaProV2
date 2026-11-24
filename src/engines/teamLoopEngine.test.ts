import { describe, expect, it } from 'vitest';
import { buildMonthCalendar } from '../core/calendar';
import { getHolidays } from '../core/holidays';
import { DEFAULT_SETTINGS, type Cells, type Staff } from '../core/types';
import type { LeaveRequestRecord } from '../db/localDb';
import {
  findEligibleSwapCandidates,
  generateUnitInviteCode,
  injectApprovedLeaveRequests,
} from './teamLoopEngine';

function mkStaff(id: string, name: string, extra: Partial<Staff> = {}): Staff {
  return {
    id,
    name,
    active: true,
    canNobet: true,
    leaves: [],
    requestsEnabled: false,
    requests: [],
    createdAt: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

describe('teamLoopEngine', () => {
  it('generates 6-character unambiguous uppercase invite codes', () => {
    const code = generateUnitInviteCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('injects approved leave_requests (annual_leave, off_request, must_work) into OR-Tools solver inputs', () => {
    const staff = [mkStaff('p1', 'ALİ'), mkStaff('p2', 'AYŞE')];
    const reqs: LeaveRequestRecord[] = [
      {
        id: 'r1',
        unit_id: 'u1',
        member_id: 'p1',
        request_date: '2026-11-10',
        request_type: 'annual_leave',
        reason: 'Yıllık izin',
        status: 'approved',
        updated_at: '2026-10-20T00:00:00Z',
      },
      {
        id: 'r2',
        unit_id: 'u1',
        member_id: 'p1',
        request_date: '2026-11-15',
        request_type: 'off_request',
        reason: 'Düğün',
        status: 'approved',
        updated_at: '2026-10-20T00:00:00Z',
      },
      {
        id: 'r3',
        unit_id: 'u1',
        member_id: 'p2',
        request_date: '2026-11-12',
        request_type: 'must_work',
        reason: 'Tercih',
        status: 'approved',
        updated_at: '2026-10-20T00:00:00Z',
      },
      {
        id: 'r4',
        unit_id: 'u1',
        member_id: 'p2',
        request_date: '2026-11-18',
        request_type: 'off_request',
        reason: 'Bekleyen talep enjekte edilmemeli',
        status: 'pending',
        updated_at: '2026-10-20T00:00:00Z',
      },
    ];

    const res = injectApprovedLeaveRequests(staff, {}, reqs, 2026, 11);
    const p1 = res.staff.find((s) => s.id === 'p1')!;
    const p2 = res.staff.find((s) => s.id === 'p2')!;

    expect(p1.leaves).toEqual([{ start: '2026-11-10', end: '2026-11-10' }]);
    expect(p1.requestsEnabled).toBe(true);
    expect(p1.requests).toEqual([{ start: '2026-11-15', end: '2026-11-15' }]);
    expect(res.nobetOverrides.p2?.days).toEqual([12]);
    // Pending request must NOT be injected
    expect(p2.requests).toEqual([]);
  });

  it('filters Smart Shift Swap candidates by 24h rest and leave rules', () => {
    const holidays = getHolidays(2026, { added: [], removed: [] });
    const cal = buildMonthCalendar(2026, 11, holidays, { ...DEFAULT_SETTINGS, demandDefaults: { weekday: { nobet: 1, mesai: 0 }, halfHoliday: { nobet: 1, mesai: 0 }, saturday: { nobet: 1, mesai: 0 }, sunday: { nobet: 1, mesai: 0 }, holiday: { nobet: 1, mesai: 0 } } }, {});

    const staff = [
      mkStaff('p1', 'MEHMET'), // 10 Kasım'da NÖBET tutuyor, değişmek istiyor
      mkStaff('p2', 'AHMET'), // 9 Kasım'da NÖBET tutmuş -> 10 Kasım DİNLENME (UYGUN DEĞİL!)
      mkStaff('p3', 'ZEYNEP', { leaves: [{ start: '2026-11-10', end: '2026-11-12' }] }), // 10 Kasım İZİNLİ (UYGUN DEĞİL!)
      mkStaff('p4', 'CAN', { canNobet: false }), // Nöbet tutamaz (UYGUN DEĞİL!)
      mkStaff('p5', 'ELİF'), // 10 Kasım BOŞ, 9 ve 11 BOŞ -> UYGUN ADAY!
    ];

    const cells: Cells = {
      p1: { 10: { t: 'NOBET' }, 11: { t: 'DINLENME' } },
      p2: { 9: { t: 'NOBET' }, 10: { t: 'DINLENME' } },
      p3: { 10: { t: 'IZIN' }, 11: { t: 'IZIN' }, 12: { t: 'IZIN' } },
      p4: {},
      p5: {},
    };

    // Diğer günlere demand uyumu için gunAsiri soft ve demand kontrolü sadece değişen güne odaklanır
    const candidates = findEligibleSwapCandidates({
      calendar: cal,
      staff,
      cells,
      settings: { ...DEFAULT_SETTINGS, gunAsiriMode: 'hard' },
      prev: { nobetOnLastDay: [], nobetOnSecondLastDay: [] },
      requesterStaffId: 'p1',
      day: 10,
    });

    expect(candidates.map((c) => c.staffId)).toEqual(['p5']);
  });
});
