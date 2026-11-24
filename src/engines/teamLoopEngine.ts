/**
 * VardiyaPro B2B2C Ekip Döngüsü Motoru — saf TypeScript (React / UI / ağ bağımsız).
 *  1) 6 haneli benzersiz davet kodu üretimi
 *  2) Yayınlanan yönetici çizelgesinden personel bireysel vardiyalarını ve "Bugün Kiminle Nöbetçiyim?" listesini çıkarma
 *  3) Onaylanan mazeret/izin taleplerini (leave_requests) doğrudan OR-Tools/çözücü kısıtlarına dönüştürme
 *  4) Kural Kontrollü Nöbet Değişimi (Smart Shift Swap): 24 saat dinlenme ve izin kurallarını bozmayan uygun aday filtresi
 */
import { recomputeDerivedCells } from '../core/hours';
import type {
  Cells,
  MonthCalendar,
  MonthPlan,
  NobetOverrides,
  PrevMonthInfo,
  Settings,
  Staff,
} from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import type { LeaveRequestRecord, ShiftRecord } from '../db/localDb';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0/O ve 1/I hariç

export function generateUnitInviteCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
  }
  return code;
}

export interface PublishedColleague {
  staffId: string;
  name: string;
  cellType: 'NOBET' | 'MESAI';
}

/**
 * Seçili günde aynı birimde nöbet veya mesai tutan diğer ekip arkadaşlarını döndürür ("Bugün Kiminle Nöbetçiyim?").
 */
export function getColleaguesOnDay(
  plan: MonthPlan | null,
  staffList: Staff[],
  dateIso: string,
  excludeStaffId?: string,
): PublishedColleague[] {
  if (!plan?.cells) return [];
  const prefix = `${plan.year}-${String(plan.month).padStart(2, '0')}-`;
  if (!dateIso.startsWith(prefix)) return [];
  const day = Number(dateIso.slice(8, 10));
  if (!Number.isInteger(day) || day < 1) return [];

  const roster = plan.staffSnapshot.length ? plan.staffSnapshot : staffList;
  const out: PublishedColleague[] = [];
  for (const s of roster) {
    if (s.id === excludeStaffId) continue;
    const t = plan.cells[s.id]?.[day]?.t;
    if (t === 'NOBET' || t === 'MESAI') {
      out.push({ staffId: s.id, name: s.name, cellType: t });
    }
  }
  return out.sort((a, b) => (a.cellType === b.cellType ? a.name.localeCompare(b.name, 'tr') : a.cellType === 'NOBET' ? -1 : 1));
}

/**
 * Yayınlanan yönetici çizelgesindeki (MonthPlan.cells) belirli bir personelin tüm görevlerini
 * bireysel takvim `ShiftRecord` listesine dönüştürür.
 */
export function extractPublishedShiftsForStaff(
  plan: MonthPlan,
  calendar: MonthCalendar,
  settings: Settings,
  staffId: string,
  userId: string,
  unitId: string | null,
  isHazardUnit: boolean,
): ShiftRecord[] {
  if (!plan.cells) return [];
  const row = plan.cells[staffId];
  if (!row) return [];

  const now = new Date().toISOString();
  const out: ShiftRecord[] = [];
  for (const dayInfo of calendar.days) {
    const cell = row[dayInfo.day];
    if (!cell) continue;
    if (cell.t !== 'NOBET' && cell.t !== 'MESAI' && cell.t !== 'IZIN') continue;

    const shiftType = cell.t === 'NOBET' ? '24h' : cell.t === 'MESAI' ? 'day' : 'leave';
    const startTime = cell.t === 'NOBET' ? settings.nobetStart : cell.t === 'MESAI' ? settings.mesaiStart : '00:00';
    const endTime = cell.t === 'NOBET' ? settings.nobetStart : cell.t === 'MESAI' ? settings.mesaiEnd : '00:00';
    const hours =
      cell.t === 'NOBET'
        ? settings.nobetCreditHours
        : cell.t === 'MESAI'
          ? dayInfo.kind === 'halfHoliday'
            ? settings.halfDayHours
            : settings.dailyNormalHours
          : 0;

    out.push({
      id: `pub-${plan.id}-${staffId}-${dayInfo.day}`,
      user_id: userId,
      unit_id: unitId,
      shift_date: dayInfo.date,
      shift_type: shiftType,
      start_time: startTime,
      end_time: endTime,
      hours,
      is_hazard_unit: isHazardUnit,
      is_holiday: dayInfo.kind === 'holiday' || dayInfo.kind === 'halfHoliday',
      note: '',
      sync_status: 'pending',
      created_at: now,
      updated_at: now,
    });
  }
  return out;
}

/**
 * Onaylanan `leave_requests` kayıtlarını doğrudan OR-Tools/çözücü girdisine (`staff` + `nobetOverrides`) enjekte eder.
 *  - `annual_leave` -> `staff.leaves` (kesin izin kısıtı)
 *  - `off_request`  -> `staff.requestsEnabled = true` + `staff.requests` (kesin boş gün kısıtı)
 *  - `must_work`    -> `nobetOverrides[member_id].days` (o gün için NOBET kilidi)
 */
export function injectApprovedLeaveRequests(
  staffList: Staff[],
  baseOverrides: NobetOverrides,
  leaveRequests: LeaveRequestRecord[],
  year: number,
  month: number,
): { staff: Staff[]; nobetOverrides: NobetOverrides } {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
  const approved = leaveRequests.filter((r) => r.status === 'approved');
  if (!approved.length) {
    return { staff: staffList, nobetOverrides: baseOverrides };
  }

  const nextOverrides: NobetOverrides = { ...baseOverrides };
  const nextStaff = staffList.map((s) => {
    const mine = approved.filter((r) => r.member_id === s.id);
    if (!mine.length) return s;

    const leaves = [...s.leaves];
    const requests = [...s.requests];
    let requestsEnabled = s.requestsEnabled;

    for (const req of mine) {
      if (req.request_type === 'annual_leave') {
        if (!leaves.some((l) => l.start <= req.request_date && l.end >= req.request_date)) {
          leaves.push({ start: req.request_date, end: req.request_date });
        }
      } else if (req.request_type === 'off_request') {
        requestsEnabled = true;
        if (!requests.some((r) => r.start <= req.request_date && r.end >= req.request_date)) {
          requests.push({ start: req.request_date, end: req.request_date });
        }
      } else if (req.request_type === 'must_work' && req.request_date.startsWith(monthPrefix)) {
        const day = Number(req.request_date.slice(8, 10));
        if (Number.isInteger(day) && day >= 1) {
          const cur = nextOverrides[s.id] ?? {};
          const days = new Set(cur.days ?? []);
          days.add(day);
          nextOverrides[s.id] = { ...cur, days: [...days].sort((a, b) => a - b) };
        }
      }
    }

    return { ...s, leaves, requestsEnabled, requests };
  });

  return { staff: nextStaff, nobetOverrides: nextOverrides };
}

export interface SwapCandidate {
  staffId: string;
  name: string;
  currentCell: string;
  nobetCount: number;
}

/**
 * Kural Kontrollü Nöbet Değişimi (Smart Shift Swap):
 * Belirli bir günde `requesterStaffId` ile görev değişimi yapıldığında 24 saat dinlenme,
 * yıllık izin, boş gün talebi, nöbetin engelli güne taşması ve sert gün aşırı kurallarından
 * HİÇBİRİNİ bozmayan uygun adayları filtreler.
 */
export function findEligibleSwapCandidates(params: {
  calendar: MonthCalendar;
  staff: Staff[];
  cells: Cells;
  settings: Settings;
  prev: PrevMonthInfo;
  nobetOverrides?: NobetOverrides;
  requesterStaffId: string;
  day: number;
}): SwapCandidate[] {
  const { calendar, staff, cells, settings, prev, nobetOverrides = {}, requesterStaffId, day } = params;
  const reqCell = cells[requesterStaffId]?.[day]?.t;
  if (reqCell !== 'NOBET' && reqCell !== 'MESAI') return [];

  const active = staff.filter((s) => s.active !== false);
  const candidates: SwapCandidate[] = [];

  for (const cand of active) {
    if (cand.id === requesterStaffId) continue;
    const candCell = cells[cand.id]?.[day]?.t ?? 'BOS';
    if (candCell === reqCell) continue; // Aynı görevdeyse değişim anlamsız
    if (reqCell === 'NOBET' && !cand.canNobet) continue;

    // Simülasyon: requester ile cand'ın bu gündeki hücrelerini değiştir
    const norm = (t?: string) => (t === 'NOBET' ? 'NOBET' : t === 'MESAI' ? 'MESAI' : 'BOS') as 'NOBET' | 'MESAI' | 'BOS';
    const simulated: Cells = {
      ...cells,
      [requesterStaffId]: { ...(cells[requesterStaffId] ?? {}), [day]: { t: norm(candCell) } },
      [cand.id]: { ...(cells[cand.id] ?? {}), [day]: { t: norm(reqCell) } },
    };

    const derived = recomputeDerivedCells(calendar, active, simulated, prev);
    const violations = validateSchedule(calendar, active, derived, settings, prev, nobetOverrides);
    const hardBlocking = violations.filter(
      (v) =>
        v.severity === 'hard' &&
        v.code !== 'LONG_GAP' &&
        (v.staffId === requesterStaffId ||
          v.staffId === cand.id ||
          ((v.code === 'DEMAND_NOBET' || v.code === 'DEMAND_MESAI') && v.day === day)),
    );

    if (!hasHardViolations(hardBlocking)) {
      let nobetCount = 0;
      for (let d = 1; d <= calendar.daysInMonth; d++) {
        if (cells[cand.id]?.[d]?.t === 'NOBET') nobetCount++;
      }
      candidates.push({
        staffId: cand.id,
        name: cand.name,
        currentCell: candCell,
        nobetCount,
      });
    }
  }

  return candidates.sort((a, b) => a.nobetCount - b.nobetCount || a.name.localeCompare(b.name, 'tr'));
}
