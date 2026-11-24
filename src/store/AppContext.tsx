import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { buildMonthCalendar } from '../core/calendar';
import { addDays, daysInMonth, monthId, prevMonth } from '../core/dates';
import {
  DEFAULT_TEMPLATE_ID,
  findShiftPreset,
  getSectorTemplate,
  type SectorTemplate,
  type ShiftPreset,
} from '../config/sectorTemplates';
import { DEFAULT_WORK_PROFILE, type WorkProfile } from '../types/shiftConfig';
import { findLongGaps, gapConfig, type LongGapItem } from '../core/gaps';
import { getHolidays } from '../core/holidays';
import { computeStats, recomputeDerivedCells } from '../core/hours';
import { solve } from '../core/solver';
import {
  Cells,
  DayDemand,
  DEFAULT_SETTINGS,
  Diagnosis,
  Holiday,
  HolidayEdits,
  Locks,
  LockValue,
  MonthCalendar,
  MonthPlan,
  PrevMonthInfo,
  ScheduleStats,
  Settings,
  SolveResult,
  Staff,
  Violation,
} from '../core/types';
import { hasHardViolations, validateSchedule } from '../core/validate';
import { repository } from '../data';
import type { AppUser } from '../data/repository';
import {
  countPendingSyncRecords,
  getLastSyncTimestamp,
  getLocalDb,
  migrateLegacyLocalData,
  type LeaveRequestRecord,
  type LeaveRequestType,
  type RoleMode,
  type ShareLinkRecord,
  type ShiftExchangeRecord,
  type ShiftRecord,
  type ShiftType,
  type UnitMemberRecord,
  type UnitRecord,
} from '../db/localDb';
import {
  extractPublishedShiftsForStaff,
  generateUnitInviteCode,
  injectApprovedLeaveRequests,
} from '../engines/teamLoopEngine';
import { encodeShareSnapshot } from '../features/social/shareCodec';
import { syncNow as runCloudSync, type SyncResult } from '../db/sync';
import {
  getSupabaseClient,
  isSupabaseConfigured,
  signInWithGoogleOAuth,
  signOutSupabase,
} from '../lib/supabase';

export interface GenerationState {
  running: boolean;
  fraction: number;
  stage: string;
  /** Son çalıştırmanın sonucu */
  lastResult?: 'ok' | 'infeasible';
}

/** OTOMATİK ÇİZELGE OLUŞTUR adımları (ilerleme ekranında gösterilir) */
export const GENERATION_STEPS = [
  'Ay ve yıl kontrol ediliyor',
  'Personeller kontrol ediliyor',
  'Nöbet tercihleri kontrol ediliyor',
  'Resmî tatiller kontrol ediliyor',
  'Günlük personel ihtiyaçları kontrol ediliyor',
  'Yıllık izinler kontrol ediliyor',
  'Boş gün talepleri kontrol ediliyor',
  'Nöbet sonrası dinlenme kısıtları uygulanıyor',
  'Çalışma hedefleri hesaplanıyor',
  'Optimizasyon motoru çalışıyor',
  'Çizelge oluşturuluyor',
  'Bütün kurallar tekrar doğrulanıyor',
  'İstatistikler hesaplanıyor',
];

export interface PublishedUnitInfo {
  id: string;
  name: string;
  inviteCode: string;
  publishedMonthId: string;
  publishedAt: string;
}

export interface JoinedUnitInfo {
  unitId: string;
  inviteCode: string;
  unitName: string;
  myStaffId: string;
  myStaffName: string;
}

export interface TeamSwapRequest {
  id: string;
  unitId: string;
  day: number;
  shiftDate: string;
  requesterStaffId: string;
  requesterName: string;
  targetStaffId: string;
  targetName: string;
  note: string;
  counterpartyAccepted: boolean;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface GapPrompt {
  keepLocks: boolean;
  /** onaylanırsa yeniden çalıştırmada gün aşırı izni korunur */
  allowGunAsiri: boolean;
  year: number;
  month: number;
  maxGap: number;
  /** 'soft' çözümde maxGap'ten uzun kalan her boşluk */
  items: LongGapItem[];
}

interface AppState {
  ready: boolean;
  user: AppUser | null;
  authChecked: boolean;
  canEdit: boolean;
  repoKind: 'firebase' | 'local';
  /** Tüm personel (pasifler dahil) */
  staff: Staff[];
  activeStaff: Staff[];
  settings: Settings;
  holidayEdits: HolidayEdits;
  year: number;
  month: number;
  setMonth: (year: number, month: number) => void;
  holidays: Holiday[]; // seçili yılın tatilleri
  monthHolidays: Holiday[];
  calendar: MonthCalendar;
  plan: MonthPlan;
  /** Çizelgede gösterilecek personel: çizelge varsa o andaki anlık görüntü */
  planStaff: Staff[];
  /** Çizelge oluşturulduktan sonra personel/izin verisi değişti mi */
  staffChangedSincePlan: boolean;
  prev: PrevMonthInfo;
  stats: ScheduleStats | null;
  violations: Violation[];
  generation: GenerationState;

  saveStaff: (s: Staff) => Promise<void>;
  deleteStaff: (id: string) => Promise<void>;
  saveSettings: (s: Settings) => Promise<void>;
  saveHolidayEdits: (e: HolidayEdits) => Promise<void>;
  setDemandOverride: (day: number, d: DayDemand | null) => Promise<void>;
  confirmDemand: () => Promise<void>;
  /** Bu aya özel kişi nöbet isteği (sayı ve/veya günler); null → kaldır. */
  setNobetOverride: (staffId: string, v: { count?: number; days?: number[] } | null) => Promise<void>;
  /** keepLocks=true → YENİDEN OPTİMİZE ET (kilitli görevler korunur) */
  generate: (keepLocks: boolean, allowGunAsiri?: boolean, allowLongGap?: boolean) => Promise<void>;
  /** Kesin kuralla çizelge çıkmadı ama gün aşırıya izin verilirse çıkıyor: kullanıcı onayı bekler. */
  gunAsiriPrompt: { keepLocks: boolean; count: number; allowLongGap: boolean } | null;
  confirmGunAsiri: () => Promise<void>;
  dismissGunAsiriPrompt: () => void;
  /** En uzun boşluk kuralıyla çizelge çıkmadı; uzun boşluklara izin verilirse çıkıyor: yerleri gösterilir, onay beklenir. */
  gapPrompt: GapPrompt | null;
  confirmGap: () => Promise<void>;
  dismissGapPrompt: () => void;
  /** Manuel düzenleme. Kesin kural ihlali doğarsa reddedilir ve Türkçe hata mesajı döner. */
  editCell: (staffId: string, day: number, value: LockValue) => Promise<string | null>;
  toggleLock: (staffId: string, day: number) => Promise<void>;
  /** İki personelin aynı gündeki görevlerini değiştirir. */
  swapCells: (day: number, staffA: string, staffB: string) => Promise<string | null>;
  clearSchedule: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Offline-first Supabase bulut senkronizasyonu (giriş zorunlu değil). */
  cloudConfigured: boolean;
  cloudUser: { id: string; email: string } | null;
  cloudSyncing: boolean;
  lastSyncedAt: string | null;
  pendingSyncCount: number;
  signInWithGoogle: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  syncNow: () => Promise<SyncResult>;
  /** B2C (Bireysel Takip) / B2B (Birim Yöneticisi) mod ve sektör şablonu durumu. */
  roleMode: RoleMode;
  setRoleMode: (m: RoleMode) => void;
  sectorTemplateId: string;
  sectorTemplate: SectorTemplate;
  setSectorTemplateId: (id: string) => void;
  onboardingDone: boolean;
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  completeOnboarding: (mode: RoleMode, templateId: string) => Promise<void>;
  /** Aktif çalışma sistemi ve özel vardiya tanımları */
  workProfile: WorkProfile;
  saveWorkProfile: (profile: WorkProfile, starterCyclePattern?: (ShiftType | null)[] | null) => Promise<void>;
  /** Bireysel vardiya kayıtları (anahtar: 'YYYY-MM-DD') */
  individualShifts: Record<string, ShiftRecord>;
  paintIndividualShift: (date: string, preset: ShiftPreset | null) => Promise<void>;
  updateShiftNote: (date: string, note: string) => Promise<void>;
  applyIndividualCycle: (startDate: string, endDate: string, pattern: (ShiftType | null)[]) => Promise<number>;
  importIndividualShifts: (entries: { date: string; shiftType: ShiftType; hours?: number; note?: string }[]) => Promise<number>;
  clearIndividualMonth: (year: number, month: number) => Promise<void>;
  /** Nöbet Alacak-Verecek kayıtları */
  shiftExchanges: ShiftExchangeRecord[];
  addShiftExchange: (input: { partnerName: string; shiftDate: string; balanceHours: number; note: string }) => Promise<void>;
  settleShiftExchange: (id: string) => Promise<void>;
  deleteShiftExchange: (id: string) => Promise<void>;
  /** Salt-okunur Eş/Aile paylaşım linki oluşturucu */
  createFamilyShareLink: (label: string, showNotes?: boolean) => Promise<{ token: string; url: string }>;
  /** B2B2C Ekibe Yayınla, Birime Katıl, Mazeret Talepleri ve Akıllı Nöbet Değişimi */
  publishedUnit: PublishedUnitInfo | null;
  publishPlanToTeam: () => Promise<PublishedUnitInfo>;
  joinedUnit: JoinedUnitInfo | null;
  joinUnitByCode: (inviteCode: string, staffId: string) => Promise<{ importedCount: number }>;
  leaveUnit: () => Promise<void>;
  teamLeaveRequests: LeaveRequestRecord[];
  submitLeaveRequest: (input: { memberId: string; date: string; type: LeaveRequestType; reason: string }) => Promise<void>;
  reviewLeaveRequest: (id: string, status: 'approved' | 'rejected') => Promise<void>;
  teamSwapRequests: TeamSwapRequest[];
  requestSmartSwap: (input: { day: number; date: string; requesterStaffId: string; targetStaffId: string; note: string }) => Promise<void>;
  acceptSmartSwap: (id: string) => Promise<void>;
  approveSmartSwap: (id: string) => Promise<string | null>;
  rejectSmartSwap: (id: string) => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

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

function prevInfoFromPlan(p: MonthPlan | null): PrevMonthInfo {
  const info: PrevMonthInfo = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  if (!p || !p.cells) return info;
  const n = daysInMonth(p.year, p.month);
  for (const [sid, row] of Object.entries(p.cells)) {
    if (row[n]?.t === 'NOBET') info.nobetOnLastDay.push(sid);
    if (row[n - 1]?.t === 'NOBET') info.nobetOnSecondLastDay.push(sid);
  }
  return info;
}

const staffSig = (list: Staff[]) =>
  JSON.stringify(
    list.map((s) => [s.id, s.name, s.canNobet, s.leaves, s.requestsEnabled ? s.requests : []]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  );

/** Varsayılan kadro (ilk açılışta eklenir; Personel ekranından değiştirilebilir) */
const DEFAULT_STAFF: { name: string; canNobet: boolean; note?: string }[] = [
  { name: 'SABRİ ÇAYIR', canNobet: true, note: 'BİRİM SORUMLUSU' },
  { name: 'MEHMET EMİN AÇIKGÖZ', canNobet: true },
  { name: 'ABDULLAH TOKAT', canNobet: true },
  { name: 'FATMANUR İLDEN YILDIRAN', canNobet: true },
  { name: 'GİZEM NUR YAMAN', canNobet: true },
  { name: 'ŞADİYE ARMUT', canNobet: false },
  { name: 'SAMED VARLIK', canNobet: false },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const K_ROLE_MODE = 'vardiyapro:roleMode';
const K_TEMPLATE_ID = 'vardiyapro:sectorTemplateId';
const K_ONBOARDING_DONE = 'vardiyapro:onboardingDone';
const K_INDIVIDUAL_SHIFTS = 'vardiyapro:individualShifts';
const K_SHIFT_EXCHANGES = 'vardiyapro:shiftExchanges';
const K_PUBLISHED_UNIT = 'vardiyapro:publishedUnit';
const K_JOINED_UNIT = 'vardiyapro:joinedUnit';
const K_TEAM_LEAVES = 'vardiyapro:teamLeaveRequests';
const K_TEAM_SWAPS = 'vardiyapro:teamSwapRequests';
const K_WORK_PROFILE = 'vardiyapro:workProfile';

function makeUuid(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const now = new Date();
  const [user, setUser] = useState<AppUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [holidayEdits, setHolidayEdits] = useState<HolidayEdits>({ added: [], removed: [] });
  const [ym, setYm] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [plan, setPlan] = useState<MonthPlan>(() => emptyPlan(now.getFullYear(), now.getMonth() + 1));
  const [prevPlan, setPrevPlan] = useState<MonthPlan | null>(null);
  const [loaded, setLoaded] = useState({ staff: false, settings: false, plan: false });
  const [generation, setGeneration] = useState<GenerationState>({ running: false, fraction: 0, stage: '' });
  const [cloudUser, setCloudUser] = useState<{ id: string; email: string } | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [roleMode, setRoleModeState] = useState<RoleMode>('manager');
  const [sectorTemplateId, setSectorTemplateIdState] = useState<string>(DEFAULT_TEMPLATE_ID);
  const [onboardingDone, setOnboardingDone] = useState(true);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [workProfile, setWorkProfileState] = useState<WorkProfile>(DEFAULT_WORK_PROFILE);
  const [individualShifts, setIndividualShifts] = useState<Record<string, ShiftRecord>>({});
  const individualShiftsRef = useRef(individualShifts);
  individualShiftsRef.current = individualShifts;
  const [shiftExchanges, setShiftExchanges] = useState<ShiftExchangeRecord[]>([]);
  const shiftExchangesRef = useRef(shiftExchanges);
  shiftExchangesRef.current = shiftExchanges;
  const [publishedUnit, setPublishedUnit] = useState<PublishedUnitInfo | null>(null);
  const publishedUnitRef = useRef(publishedUnit);
  publishedUnitRef.current = publishedUnit;
  const [joinedUnit, setJoinedUnit] = useState<JoinedUnitInfo | null>(null);
  const joinedUnitRef = useRef(joinedUnit);
  joinedUnitRef.current = joinedUnit;
  const [teamLeaveRequests, setTeamLeaveRequests] = useState<LeaveRequestRecord[]>([]);
  const teamLeaveRequestsRef = useRef(teamLeaveRequests);
  teamLeaveRequestsRef.current = teamLeaveRequests;
  const [teamSwapRequests, setTeamSwapRequests] = useState<TeamSwapRequest[]>([]);
  const teamSwapRequestsRef = useRef(teamSwapRequests);
  teamSwapRequestsRef.current = teamSwapRequests;
  const planRef = useRef(plan);
  planRef.current = plan;

  const sectorTemplate = useMemo(() => getSectorTemplate(sectorTemplateId), [sectorTemplateId]);

  // Mod, şablon, onboarding ve bireysel vardiyaları yerelden (Dexie + AsyncStorage) yükle
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [savedMode, savedTpl, savedDone, savedShiftsRaw, savedExchangesRaw, savedPubRaw, savedJoinRaw, savedLeavesRaw, savedSwapsRaw, savedWorkRaw] = await Promise.all([
          AsyncStorage.getItem(K_ROLE_MODE),
          AsyncStorage.getItem(K_TEMPLATE_ID),
          AsyncStorage.getItem(K_ONBOARDING_DONE),
          AsyncStorage.getItem(K_INDIVIDUAL_SHIFTS),
          AsyncStorage.getItem(K_SHIFT_EXCHANGES),
          AsyncStorage.getItem(K_PUBLISHED_UNIT),
          AsyncStorage.getItem(K_JOINED_UNIT),
          AsyncStorage.getItem(K_TEAM_LEAVES),
          AsyncStorage.getItem(K_TEAM_SWAPS),
          AsyncStorage.getItem(K_WORK_PROFILE),
        ]);
        if (!active) return;
        if (savedMode === 'individual' || savedMode === 'manager') setRoleModeState(savedMode);
        if (savedTpl) setSectorTemplateIdState(savedTpl);
        const done = savedDone === '1';
        setOnboardingDone(done);
        if (!done) setOnboardingOpen(true);
        if (savedPubRaw) setPublishedUnit(JSON.parse(savedPubRaw) as PublishedUnitInfo);
        if (savedJoinRaw) setJoinedUnit(JSON.parse(savedJoinRaw) as JoinedUnitInfo);
        if (savedLeavesRaw) setTeamLeaveRequests(JSON.parse(savedLeavesRaw) as LeaveRequestRecord[]);
        if (savedSwapsRaw) setTeamSwapRequests(JSON.parse(savedSwapsRaw) as TeamSwapRequest[]);
        if (savedWorkRaw) setWorkProfileState(JSON.parse(savedWorkRaw) as WorkProfile);

        const db = getLocalDb();
        if (db) {
          const [rows, exRows] = await Promise.all([db.shifts.toArray(), db.shift_exchanges.toArray()]);
          if (!active) return;
          if (exRows.length > 0) {
            setShiftExchanges(exRows.sort((a, b) => (a.shift_date > b.shift_date ? -1 : 1)));
          } else if (savedExchangesRaw) {
            const parsedEx = JSON.parse(savedExchangesRaw) as ShiftExchangeRecord[];
            if (Array.isArray(parsedEx)) setShiftExchanges(parsedEx);
          }
          if (rows.length > 0) {
            const byDate: Record<string, ShiftRecord> = {};
            for (const r of rows) byDate[r.shift_date] = r;
            setIndividualShifts(byDate);
            return;
          }
        } else if (savedExchangesRaw) {
          const parsedEx = JSON.parse(savedExchangesRaw) as ShiftExchangeRecord[];
          if (Array.isArray(parsedEx)) setShiftExchanges(parsedEx);
        }
        if (savedShiftsRaw) {
          const parsed = JSON.parse(savedShiftsRaw) as Record<string, ShiftRecord>;
          if (parsed && typeof parsed === 'object') setIndividualShifts(parsed);
        }
      } catch {
        // Varsayılanlarla devam
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setRoleMode = useCallback((m: RoleMode) => {
    setRoleModeState(m);
    AsyncStorage.setItem(K_ROLE_MODE, m).catch(() => {});
  }, []);

  const setSectorTemplateId = useCallback((id: string) => {
    setSectorTemplateIdState(id);
    AsyncStorage.setItem(K_TEMPLATE_ID, id).catch(() => {});
  }, []);

  const completeOnboarding = useCallback(async (mode: RoleMode, templateId: string) => {
    setRoleModeState(mode);
    setSectorTemplateIdState(templateId);
    setOnboardingDone(true);
    setOnboardingOpen(false);
    await Promise.all([
      AsyncStorage.setItem(K_ROLE_MODE, mode),
      AsyncStorage.setItem(K_TEMPLATE_ID, templateId),
      AsyncStorage.setItem(K_ONBOARDING_DONE, '1'),
    ]).catch(() => {});
  }, []);

  const refreshSyncMeta = useCallback(async () => {
    const [last, pending] = await Promise.all([getLastSyncTimestamp(), countPendingSyncRecords()]);
    setLastSyncedAt(last);
    setPendingSyncCount(pending);
  }, []);

  const syncNow = useCallback(async (): Promise<SyncResult> => {
    setCloudSyncing(true);
    try {
      const result = await runCloudSync();
      await refreshSyncMeta();
      return result;
    } finally {
      setCloudSyncing(false);
    }
  }, [refreshSyncMeta]);

  // Tek seferlik legacy localStorage → Dexie göçü + Supabase oturum dinleyicisi (giriş duvarı YOK)
  useEffect(() => {
    void migrateLegacyLocalData().then(() => refreshSyncMeta()).catch(() => {});

    const client = getSupabaseClient();
    if (!client) return;

    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (!active) return;
      const u = data.session?.user;
      if (u) {
        setCloudUser({ id: u.id, email: u.email ?? '' });
        void syncNow();
      } else {
        setCloudUser(null);
      }
    });

    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const u = session?.user;
      if (u) {
        setCloudUser({ id: u.id, email: u.email ?? '' });
        void syncNow();
      } else {
        setCloudUser(null);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [refreshSyncMeta, syncNow]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithGoogleOAuth();
  }, []);

  const signOutCloud = useCallback(async () => {
    await signOutSupabase();
    setCloudUser(null);
  }, []);

  const persistIndividualMap = useCallback(async (next: Record<string, ShiftRecord>) => {
    setIndividualShifts(next);
    await AsyncStorage.setItem(K_INDIVIDUAL_SHIFTS, JSON.stringify(next)).catch(() => {});
  }, []);

  const paintIndividualShift = useCallback(
    async (date: string, preset: ShiftPreset | null) => {
      const cur = individualShiftsRef.current;
      const existing = cur[date];
      const db = getLocalDb();

      if (!preset || preset.type === 'off') {
        if (!existing) return;
        const next = { ...cur };
        delete next[date];
        await persistIndividualMap(next);
        if (db) await db.shifts.delete(existing.id).catch(() => {});
        await refreshSyncMeta();
        return;
      }

      const now = new Date().toISOString();
      const holidaySet = new Set(getHolidays(Number(date.slice(0, 4)), holidayEdits).map((h) => h.date));
      const record: ShiftRecord = {
        id: existing?.id ?? makeUuid(),
        user_id: cloudUser?.id ?? 'local',
        unit_id: null,
        shift_date: date,
        shift_type: preset.type,
        start_time: preset.startTime,
        end_time: preset.endTime,
        hours: preset.hours,
        is_hazard_unit: sectorTemplate.isHazardDefault,
        is_holiday: holidaySet.has(date),
        note: existing?.note ?? '',
        sync_status: 'pending',
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      const next = { ...cur, [date]: record };
      await persistIndividualMap(next);
      if (db) await db.shifts.put(record).catch(() => {});
      await refreshSyncMeta();
    },
    [cloudUser?.id, holidayEdits, persistIndividualMap, refreshSyncMeta, sectorTemplate.isHazardDefault],
  );

  const applyIndividualCycle = useCallback(
    async (startDate: string, endDate: string, pattern: (ShiftType | null)[]): Promise<number> => {
      if (!pattern.length || startDate > endDate) return 0;
      const cur = individualShiftsRef.current;
      const next: Record<string, ShiftRecord> = { ...cur };
      const toPut: ShiftRecord[] = [];
      const toDelete: string[] = [];
      const now = new Date().toISOString();
      const holidayCache = new Map<number, Set<string>>();
      const isHolidayDate = (iso: string) => {
        const y = Number(iso.slice(0, 4));
        let set = holidayCache.get(y);
        if (!set) {
          set = new Set(getHolidays(y, holidayEdits).map((h) => h.date));
          holidayCache.set(y, set);
        }
        return set.has(iso);
      };

      let cursor = startDate;
      let idx = 0;
      let count = 0;
      // Güvenlik sınırı: en fazla 370 gün
      while (cursor <= endDate && count < 370) {
        const step = pattern[idx % pattern.length];
        const existing = next[cursor];
        if (!step || step === 'off') {
          if (existing) {
            toDelete.push(existing.id);
            delete next[cursor];
          }
        } else {
          const preset = findShiftPreset(sectorTemplate, step);
          const record: ShiftRecord = {
            id: existing?.id ?? makeUuid(),
            user_id: cloudUser?.id ?? 'local',
            unit_id: null,
            shift_date: cursor,
            shift_type: preset.type,
            start_time: preset.startTime,
            end_time: preset.endTime,
            hours: preset.hours,
            is_hazard_unit: sectorTemplate.isHazardDefault,
            is_holiday: isHolidayDate(cursor),
            note: existing?.note ?? '',
            sync_status: 'pending',
            created_at: existing?.created_at ?? now,
            updated_at: now,
          };
          next[cursor] = record;
          toPut.push(record);
        }
        cursor = addDays(cursor, 1);
        idx++;
        count++;
      }

      await persistIndividualMap(next);
      const db = getLocalDb();
      if (db) {
        await db.transaction('rw', db.shifts, async () => {
          if (toDelete.length > 0) await db.shifts.bulkDelete(toDelete);
          if (toPut.length > 0) await db.shifts.bulkPut(toPut);
        }).catch(() => {});
      }
      await refreshSyncMeta();
      return count;
    },
    [cloudUser?.id, holidayEdits, persistIndividualMap, refreshSyncMeta, sectorTemplate],
  );

  const importIndividualShifts = useCallback(
    async (entries: { date: string; shiftType: ShiftType; hours?: number; note?: string }[]): Promise<number> => {
      if (!entries.length) return 0;
      const cur = individualShiftsRef.current;
      const next: Record<string, ShiftRecord> = { ...cur };
      const toPut: ShiftRecord[] = [];
      const now = new Date().toISOString();
      const holidayCache = new Map<number, Set<string>>();
      const isHolidayDate = (iso: string) => {
        const y = Number(iso.slice(0, 4));
        let set = holidayCache.get(y);
        if (!set) {
          set = new Set(getHolidays(y, holidayEdits).map((h) => h.date));
          holidayCache.set(y, set);
        }
        return set.has(iso);
      };

      for (const entry of entries) {
        const preset = findShiftPreset(sectorTemplate, entry.shiftType);
        const existing = next[entry.date];
        const record: ShiftRecord = {
          id: existing?.id ?? makeUuid(),
          user_id: cloudUser?.id ?? 'local',
          unit_id: null,
          shift_date: entry.date,
          shift_type: entry.shiftType,
          start_time: preset.startTime,
          end_time: preset.endTime,
          hours: typeof entry.hours === 'number' && entry.hours >= 0 ? entry.hours : preset.hours,
          is_hazard_unit: sectorTemplate.isHazardDefault,
          is_holiday: isHolidayDate(entry.date),
          note: entry.note ?? existing?.note ?? '',
          sync_status: 'pending',
          created_at: existing?.created_at ?? now,
          updated_at: now,
        };
        next[entry.date] = record;
        toPut.push(record);
      }

      await persistIndividualMap(next);
      const db = getLocalDb();
      if (db && toPut.length > 0) {
        await db.shifts.bulkPut(toPut).catch(() => {});
      }
      await refreshSyncMeta();
      if (cloudUser) {
        void syncNow();
      }
      return toPut.length;
    },
    [cloudUser, holidayEdits, persistIndividualMap, refreshSyncMeta, sectorTemplate, syncNow],
  );

  const clearIndividualMonth = useCallback(
    async (y: number, m: number) => {
      const prefix = monthId(y, m) + '-';
      const cur = individualShiftsRef.current;
      const next: Record<string, ShiftRecord> = {};
      const toDelete: string[] = [];
      for (const [date, rec] of Object.entries(cur)) {
        if (date.startsWith(prefix)) toDelete.push(rec.id);
        else next[date] = rec;
      }
      if (!toDelete.length) return;
      await persistIndividualMap(next);
      const db = getLocalDb();
      if (db) await db.shifts.bulkDelete(toDelete).catch(() => {});
      await refreshSyncMeta();
    },
    [persistIndividualMap, refreshSyncMeta],
  );

  const updateShiftNote = useCallback(
    async (date: string, note: string) => {
      const cur = individualShiftsRef.current;
      const existing = cur[date];
      const now = new Date().toISOString();
      const record: ShiftRecord = existing
        ? { ...existing, note: note.trim(), sync_status: 'pending', updated_at: now }
        : {
            id: makeUuid(),
            user_id: cloudUser?.id ?? 'local',
            unit_id: null,
            shift_date: date,
            shift_type: 'off',
            start_time: '00:00',
            end_time: '00:00',
            hours: 0,
            is_hazard_unit: false,
            is_holiday: false,
            note: note.trim(),
            sync_status: 'pending',
            created_at: now,
            updated_at: now,
          };
      const next = { ...cur, [date]: record };
      await persistIndividualMap(next);
      const db = getLocalDb();
      if (db) await db.shifts.put(record).catch(() => {});
      await refreshSyncMeta();
    },
    [cloudUser?.id, persistIndividualMap, refreshSyncMeta],
  );

  const persistExchanges = useCallback(async (next: ShiftExchangeRecord[]) => {
    setShiftExchanges(next);
    await AsyncStorage.setItem(K_SHIFT_EXCHANGES, JSON.stringify(next)).catch(() => {});
  }, []);

  const addShiftExchange = useCallback(
    async (input: { partnerName: string; shiftDate: string; balanceHours: number; note: string }) => {
      const now = new Date().toISOString();
      const record: ShiftExchangeRecord = {
        id: makeUuid(),
        unit_id: null,
        requester_id: cloudUser?.id ?? 'local',
        target_member_id: null,
        shift_date: input.shiftDate,
        partner_name: input.partnerName.trim(),
        balance_hours: input.balanceHours,
        status: 'pending',
        note: input.note.trim(),
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
      };
      const next = [record, ...shiftExchangesRef.current];
      await persistExchanges(next);
      const db = getLocalDb();
      if (db) await db.shift_exchanges.put(record).catch(() => {});
      await refreshSyncMeta();
    },
    [cloudUser?.id, persistExchanges, refreshSyncMeta],
  );

  const settleShiftExchange = useCallback(
    async (id: string) => {
      const now = new Date().toISOString();
      let updated: ShiftExchangeRecord | null = null;
      const next = shiftExchangesRef.current.map((x) => {
        if (x.id !== id) return x;
        updated = { ...x, status: 'settled', updated_at: now, sync_status: 'pending' };
        return updated;
      });
      if (!updated) return;
      await persistExchanges(next);
      const db = getLocalDb();
      if (db) await db.shift_exchanges.put(updated).catch(() => {});
      await refreshSyncMeta();
    },
    [persistExchanges, refreshSyncMeta],
  );

  const deleteShiftExchange = useCallback(
    async (id: string) => {
      const next = shiftExchangesRef.current.filter((x) => x.id !== id);
      await persistExchanges(next);
      const db = getLocalDb();
      if (db) await db.shift_exchanges.delete(id).catch(() => {});
      await refreshSyncMeta();
    },
    [persistExchanges, refreshSyncMeta],
  );

  const createFamilyShareLink = useCallback(
    async (label: string, showNotes = false): Promise<{ token: string; url: string }> => {
      const token = encodeShareSnapshot({
        label: label.trim() || settings.unitName,
        year: ym.year,
        month: ym.month,
        templateId: sectorTemplateId,
        showNotes,
        shiftsByDate: individualShiftsRef.current,
      });
      const now = new Date().toISOString();
      const record: ShareLinkRecord = {
        id: makeUuid(),
        user_id: cloudUser?.id ?? 'local',
        token,
        label: label.trim() || settings.unitName,
        show_notes: showNotes,
        expires_at: null,
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
      };
      const db = getLocalDb();
      if (db) await db.share_links.put(record).catch(() => {});
      await refreshSyncMeta();
      if (cloudUser) void syncNow();

      const origin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'https://vardiyapro.app';
      return { token, url: `${origin}/share/${token}` };
    },
    [cloudUser, refreshSyncMeta, sectorTemplateId, settings.unitName, syncNow, ym.month, ym.year],
  );

  useEffect(() => repository.onAuth((u) => {
    setUser(u);
    setAuthChecked(true);
  }), []);

  useEffect(() => {
    if (!user) return;
    const u1 = repository.subscribeStaff((s) => {
      setStaff(s);
      setLoaded((l) => ({ ...l, staff: true }));
    });
    const u2 = repository.subscribeSettings((s) => {
      setSettings(s ? { ...DEFAULT_SETTINGS, ...s, demandDefaults: { ...DEFAULT_SETTINGS.demandDefaults, ...(s.demandDefaults ?? {}) } } : DEFAULT_SETTINGS);
      setLoaded((l) => ({ ...l, settings: true }));
    });
    const u3 = repository.subscribeHolidayEdits((e) => setHolidayEdits(e ?? { added: [], removed: [] }));
    return () => {
      u1();
      u2();
      u3();
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const id = monthId(ym.year, ym.month);
    setLoaded((l) => ({ ...l, plan: false }));
    setPlan(emptyPlan(ym.year, ym.month));
    const pm = prevMonth(ym.year, ym.month);
    const u1 = repository.subscribeMonthPlan(id, (p) => {
      setPlan(p ? { ...emptyPlan(ym.year, ym.month), ...p } : emptyPlan(ym.year, ym.month));
      setLoaded((l) => ({ ...l, plan: true }));
    });
    const u2 = repository.subscribeMonthPlan(monthId(pm.year, pm.month), (p) => setPrevPlan(p));
    return () => {
      u1();
      u2();
    };
  }, [user, ym.year, ym.month]);

  // İlk kurulum: personel listesi boşsa ve daha önce eklenmediyse varsayılan kadroyu ekle
  useEffect(() => {
    if (!user || user.role !== 'admin' || !loaded.staff || staff.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        if ((await AsyncStorage.getItem('vardiyapro:seeded')) === '1') return;
        const plans = await repository.listMonthPlans();
        if (cancelled || plans.length > 0) return;
        await AsyncStorage.setItem('vardiyapro:seeded', '1');
        const base = Date.now();
        for (let i = 0; i < DEFAULT_STAFF.length; i++) {
          const d = DEFAULT_STAFF[i];
          await repository.saveStaff({
            id: 'p_seed' + (i + 1),
            name: d.name,
            active: true,
            canNobet: d.canNobet,
            leaves: [],
            requestsEnabled: false,
            requests: [],
            createdAt: new Date(base + i * 1000).toISOString(),
            ...(d.note ? { note: d.note } : {}),
          });
        }
      } catch {
        /* varsayılan kadro eklenemezse kullanıcı elle ekler */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, loaded.staff, staff.length]);

  const activeStaff = useMemo(() => staff.filter((s) => s.active), [staff]);
  const holidays = useMemo(() => getHolidays(ym.year, holidayEdits), [ym.year, holidayEdits]);
  const calendar = useMemo(
    () => buildMonthCalendar(ym.year, ym.month, holidays, settings, plan.demandOverrides),
    [ym.year, ym.month, holidays, settings, plan.demandOverrides],
  );
  const monthHolidays = useMemo(() => {
    const pre = monthId(ym.year, ym.month);
    return holidays.filter((h) => h.date.startsWith(pre));
  }, [holidays, ym.year, ym.month]);
  const prev = useMemo(() => prevInfoFromPlan(prevPlan), [prevPlan]);

  const planStaff = useMemo(
    () => (plan.cells && plan.staffSnapshot.length ? plan.staffSnapshot : activeStaff),
    [plan.cells, plan.staffSnapshot, activeStaff],
  );
  const staffChangedSincePlan = useMemo(
    () => !!plan.cells && staffSig(plan.staffSnapshot) !== staffSig(activeStaff),
    [plan.cells, plan.staffSnapshot, activeStaff],
  );

  // Kullanıcı bu ay için zorunlu gün aşırıyı onayladıysa doğrulama/istatistik 'soft' kuralla yapılır
  // Uzun boşluk onaylandıysa boşluk kuralı da 'soft' (yalnızca uyarı) değerlendirilir
  const effSettings = useMemo<Settings>(() => {
    let s = settings;
    if (plan.allowGunAsiri) s = { ...s, gunAsiriMode: 'soft' };
    if (plan.allowLongGap) s = { ...s, gapMode: 'soft' };
    return s;
  }, [plan.allowGunAsiri, plan.allowLongGap, settings]);
  const stats = useMemo(
    () => (plan.cells ? computeStats(calendar, planStaff, plan.cells, effSettings, prev, plan.nobetOverrides ?? {}) : null),
    [plan.cells, calendar, planStaff, effSettings, prev, plan.nobetOverrides],
  );
  const violations = useMemo(
    () => (plan.cells ? validateSchedule(calendar, planStaff, plan.cells, effSettings, prev, plan.nobetOverrides ?? {}) : []),
    [plan.cells, calendar, planStaff, effSettings, prev, plan.nobetOverrides],
  );

  const canEdit = user?.role === 'admin';
  const guard = useCallback(() => {
    if (!canEdit) throw new Error('Bu işlem için yönetici yetkisi gerekir.');
  }, [canEdit]);

  const persistPlan = useCallback(async (p: MonthPlan) => {
    setPlan(p);
    await repository.saveMonthPlan(p);
  }, []);

  const saveStaff = useCallback(async (s: Staff) => {
    guard();
    await repository.saveStaff(s);
  }, [guard]);
  const deleteStaff = useCallback(async (id: string) => {
    guard();
    await repository.deleteStaff(id);
  }, [guard]);
  const saveSettings = useCallback(async (s: Settings) => {
    guard();
    setSettings(s);
    await repository.saveSettings(s);
  }, [guard]);
  const saveHolidayEdits = useCallback(async (e: HolidayEdits) => {
    guard();
    setHolidayEdits(e);
    await repository.saveHolidayEdits(e);
  }, [guard]);

  const setDemandOverride = useCallback(async (day: number, d: DayDemand | null) => {
    guard();
    const cur = planRef.current;
    const o = { ...cur.demandOverrides };
    if (d) o[day] = d;
    else delete o[day];
    await persistPlan({ ...cur, demandOverrides: o });
  }, [guard, persistPlan]);

  const confirmDemand = useCallback(async () => {
    guard();
    await persistPlan({ ...planRef.current, demandConfirmed: true });
  }, [guard, persistPlan]);

  const [gunAsiriPrompt, setGunAsiriPrompt] = useState<{ keepLocks: boolean; count: number; allowLongGap: boolean } | null>(null);
  const [gapPrompt, setGapPrompt] = useState<GapPrompt | null>(null);

  const setNobetOverride = useCallback(async (staffId: string, v: { count?: number; days?: number[] } | null) => {
    guard();
    const cur = planRef.current;
    const o = { ...(cur.nobetOverrides ?? {}) };
    if (!v || (v.count === undefined && !(v.days && v.days.length))) delete o[staffId];
    else o[staffId] = v;
    await persistPlan({ ...cur, nobetOverrides: o });
  }, [guard, persistPlan]);

  const generate = useCallback(async (keepLocks: boolean, allowGunAsiri = false, allowLongGap = false) => {
    guard();
    const cur = planRef.current;
    setGunAsiriPrompt(null);
    setGapPrompt(null);
    let runSettings: Settings = allowGunAsiri ? { ...settings, gunAsiriMode: 'soft' } : settings;
    if (allowLongGap) runSettings = { ...runSettings, gapMode: 'soft' };
    const step = async (i: number) => {
      setGeneration({ running: true, fraction: (i / GENERATION_STEPS.length) * 0.35, stage: GENERATION_STEPS[i] });
      await sleep(110);
    };
    try {
      for (let i = 0; i < 9; i++) await step(i);
      const cal = buildMonthCalendar(cur.year, cur.month, getHolidays(cur.year, holidayEdits), settings, cur.demandOverrides);
      const locks: Locks = {};
      if (keepLocks && cur.cells) {
        for (const s of activeStaff) {
          const row = cur.cells[s.id];
          if (!row) continue;
          for (const [d, c] of Object.entries(row)) {
            if (!c.locked) continue;
            const v: LockValue = c.t === 'NOBET' ? 'NOBET' : c.t === 'MESAI' ? 'MESAI' : 'BOS';
            (locks[s.id] ??= {})[Number(d)] = v;
          }
        }
      }
      // Onaylanan ekip mazeret / izin taleplerini doğrudan OR-Tools çözücü kısıtlarına enjekte et
      const injected = injectApprovedLeaveRequests(
        activeStaff,
        cur.nobetOverrides ?? {},
        teamLeaveRequestsRef.current,
        cur.year,
        cur.month,
      );
      const effActiveStaff = injected.staff;
      const effOverrides = injected.nobetOverrides;

      // Kişiye özel istenen nöbet günleri → NOBET kilidi
      for (const [sid, ov] of Object.entries(effOverrides)) {
        if (!effActiveStaff.some((x) => x.id === sid)) continue;
        for (const d of ov.days ?? []) (locks[sid] ??= {})[d] = 'NOBET';
      }
      const diagnoses: Diagnosis[] = [];
      if (effActiveStaff.length === 0) {
        diagnoses.push({ message: 'Aktif personel yok.', suggestion: 'Personel ekranından en az bir aktif personel ekleyin.' });
      }
      let result: SolveResult = diagnoses.length
        ? { ok: false, diagnoses }
        : await solve({
            calendar: cal,
            staff: effActiveStaff,
            settings: runSettings,
            prev,
            locks,
            nobetOverrides: effOverrides,
            onProgress: (f, stage) =>
              setGeneration({ running: true, fraction: 0.35 + f * 0.5, stage: `${GENERATION_STEPS[9]} — ${stage}` }),
          });
      // Kesin kuralla çözüm yoksa: gün aşırıya / uzun boşluğa izin verilirse çözüm var mı? Varsa yazmadan ÖNCE
      // kullanıcıya sor. İkisi birden gerekiyorsa önce gün aşırı sorulur; onaydan sonraki çalıştırma boşluğu sorar.
      const gc = gapConfig(settings);
      const gapHardActive = !allowLongGap && gc.hard && gc.maxGap > 0;
      const gaHardActive = !allowGunAsiri && settings.gunAsiriMode === 'hard';
      const ov = cur.nobetOverrides ?? {};
      const trySolve = (s: Settings) => solve({ calendar: cal, staff: activeStaff, settings: s, prev, locks, nobetOverrides: cur.nobetOverrides });
      const clean = (r: SolveResult, s: Settings): r is Extract<SolveResult, { ok: true }> =>
        r.ok && !hasHardViolations(validateSchedule(cal, activeStaff, r.cells, s, prev, ov));
      if (!result.ok && !diagnoses.length && result.reason === 'gap' && gapHardActive) {
        setGeneration({ running: true, fraction: 0.86, stage: 'Uzun boşluk gerekip gerekmediği denetleniyor' });
        const softGap: Settings = { ...runSettings, gapMode: 'soft' };
        const alt = await trySolve(softGap);
        if (clean(alt, softGap)) {
          const items = findLongGaps(cal, activeStaff, alt.cells, runSettings, prev, ov);
          if (items.length) {
            setGapPrompt({ keepLocks, allowGunAsiri, year: cur.year, month: cur.month, maxGap: gc.maxGap, items });
            setGeneration({ running: false, fraction: 1, stage: 'Onay bekleniyor' });
            return;
          }
          // 'soft' çözümde uzun boşluk kalmadıysa kesin kuralı zaten sağlıyor: doğrudan kullan
          result = alt;
        }
      } else if (!result.ok && !diagnoses.length && gaHardActive) {
        setGeneration({ running: true, fraction: 0.86, stage: 'Gün aşırı gerekip gerekmediği denetleniyor' });
        let soft: Settings = { ...runSettings, gunAsiriMode: 'soft' };
        let alt = await trySolve(soft);
        if (!alt.ok && alt.reason === 'gap' && gapHardActive) {
          soft = { ...soft, gapMode: 'soft' };
          alt = await trySolve(soft);
        }
        if (clean(alt, soft)) {
          setGunAsiriPrompt({ keepLocks, count: alt.stats.gunAsiriTotal, allowLongGap });
          setGeneration({ running: false, fraction: 1, stage: 'Onay bekleniyor' });
          return;
        }
      }
      if (result.ok) {
        setGeneration({ running: true, fraction: 0.88, stage: GENERATION_STEPS[10] });
        await sleep(90);
        setGeneration({ running: true, fraction: 0.93, stage: GENERATION_STEPS[11] });
        // Bağımsız doğrulayıcı: kesin kural ihlali varsa çizelge BAŞARILI SAYILMAZ
        const v = validateSchedule(cal, activeStaff, result.cells, runSettings, prev, cur.nobetOverrides ?? {});
        if (hasHardViolations(v)) {
          result = {
            ok: false,
            diagnoses: v
              .filter((x) => x.severity === 'hard')
              .slice(0, 12)
              .map((x) => ({ day: x.day, staffId: x.staffId, message: x.message, suggestion: 'Personel ihtiyacını, izinleri veya kilitli görevleri gözden geçirin.' })),
          };
        }
      }
      await sleep(90);
      setGeneration({ running: true, fraction: 0.97, stage: GENERATION_STEPS[12] });
      if (result.ok) {
        await persistPlan({
          ...cur,
          cells: result.cells,
          status: 'generated',
          generatedAt: new Date().toISOString(),
          staffSnapshot: activeStaff,
          warnings: result.warnings,
          diagnoses: [],
          demandConfirmed: true,
          allowGunAsiri,
          allowLongGap,
        });
        setGeneration({ running: false, fraction: 1, stage: 'Tamamlandı', lastResult: 'ok' });
      } else {
        // İmkânsız çizelge: mevcut (varsa) çizelge korunur, neden ve öneriler kaydedilir
        await persistPlan({ ...cur, status: cur.cells ? cur.status : 'infeasible', diagnoses: result.diagnoses, warnings: [] });
        setGeneration({ running: false, fraction: 1, stage: 'Çizelge oluşturulamadı', lastResult: 'infeasible' });
      }
    } catch (e) {
      setGeneration({ running: false, fraction: 0, stage: '', lastResult: 'infeasible' });
      await persistPlan({
        ...cur,
        diagnoses: [{ message: 'Beklenmeyen hata: ' + (e instanceof Error ? e.message : String(e)), suggestion: 'Tekrar deneyin.' }],
      });
    }
  }, [guard, holidayEdits, settings, activeStaff, prev, persistPlan]);

  const applyCells = useCallback(async (cells: Cells): Promise<string | null> => {
    const cur = planRef.current;
    const st = cur.staffSnapshot.length ? cur.staffSnapshot : activeStaff;
    const before = cur.cells ? validateSchedule(calendar, st, cur.cells, effSettings, prev, cur.nobetOverrides ?? {}) : [];
    const derived = recomputeDerivedCells(calendar, st, cells, prev);
    const after = validateSchedule(calendar, st, derived, effSettings, prev, cur.nobetOverrides ?? {});
    // Günlük sayı ve uzun boşluk ihlalleri uyarıdır (düzenleme birkaç adımda yapılabilir, listede görünür);
    // diğer kesin kurallar engellenir
    const key = (v: Violation) => `${v.code}|${v.staffId}|${v.day}`;
    const old = new Set(before.map(key));
    const blocking = after.find(
      (v) => v.severity === 'hard' && v.code !== 'DEMAND_NOBET' && v.code !== 'DEMAND_MESAI' && v.code !== 'LONG_GAP' && !old.has(key(v)),
    );
    if (blocking) return blocking.message;
    await persistPlan({ ...cur, cells: derived, status: 'edited', diagnoses: [] });
    return null;
  }, [activeStaff, calendar, effSettings, prev, persistPlan]);

  const confirmGunAsiri = useCallback(async () => {
    const p = gunAsiriPrompt;
    if (!p) return;
    await generate(p.keepLocks, true, p.allowLongGap);
  }, [gunAsiriPrompt, generate]);
  const dismissGunAsiriPrompt = useCallback(() => {
    setGunAsiriPrompt(null);
    setGeneration({ running: false, fraction: 0, stage: '' });
  }, []);
  const confirmGap = useCallback(async () => {
    const p = gapPrompt;
    if (!p) return;
    await generate(p.keepLocks, p.allowGunAsiri, true);
  }, [gapPrompt, generate]);
  const dismissGapPrompt = useCallback(() => {
    setGapPrompt(null);
    setGeneration({ running: false, fraction: 0, stage: '' });
  }, []);

  const editCell = useCallback(async (staffId: string, day: number, value: LockValue): Promise<string | null> => {
    if (!canEdit) return 'Bu işlem için yönetici yetkisi gerekir.';
    const cur = planRef.current;
    if (!cur.cells) return 'Önce çizelge oluşturun.';
    const cells: Cells = { ...cur.cells, [staffId]: { ...(cur.cells[staffId] ?? {}) } };
    const old = cells[staffId][day];
    cells[staffId][day] = { t: value, ...(old?.locked ? { locked: true } : {}) };
    return applyCells(cells);
  }, [canEdit, applyCells]);

  const swapCells = useCallback(async (day: number, a: string, b: string): Promise<string | null> => {
    if (!canEdit) return 'Bu işlem için yönetici yetkisi gerekir.';
    const cur = planRef.current;
    if (!cur.cells) return 'Önce çizelge oluşturun.';
    const norm = (t?: string): LockValue => (t === 'NOBET' ? 'NOBET' : t === 'MESAI' ? 'MESAI' : 'BOS');
    const ta = norm(cur.cells[a]?.[day]?.t);
    const tb = norm(cur.cells[b]?.[day]?.t);
    const cells: Cells = { ...cur.cells, [a]: { ...(cur.cells[a] ?? {}) }, [b]: { ...(cur.cells[b] ?? {}) } };
    cells[a][day] = { t: tb };
    cells[b][day] = { t: ta };
    return applyCells(cells);
  }, [canEdit, applyCells]);

  const toggleLock = useCallback(async (staffId: string, day: number) => {
    guard();
    const cur = planRef.current;
    if (!cur.cells) return;
    const row = { ...(cur.cells[staffId] ?? {}) };
    const c = row[day] ?? { t: 'BOS' as const };
    const next = { ...c };
    if (c.locked) delete next.locked;
    else next.locked = true;
    row[day] = next;
    await persistPlan({ ...cur, cells: { ...cur.cells, [staffId]: row } });
  }, [guard, persistPlan]);

  const clearSchedule = useCallback(async () => {
    guard();
    await persistPlan({ ...planRef.current, cells: null, status: 'empty', staffSnapshot: [], warnings: [], diagnoses: [], generatedAt: undefined });
  }, [guard, persistPlan]);

  // ---- B2B2C: Ekibe Yayınla, Birime Katıl, Mazeret Talepleri, Akıllı Nöbet Değişimi ----
  const syncJoinedMemberShifts = useCallback(
    async (targetPlan: MonthPlan, targetStaffId: string, unitId: string): Promise<number> => {
      const cal = buildMonthCalendar(targetPlan.year, targetPlan.month, getHolidays(targetPlan.year, holidayEdits), settings, targetPlan.demandOverrides);
      const extracted = extractPublishedShiftsForStaff(
        targetPlan,
        cal,
        settings,
        targetStaffId,
        cloudUser?.id ?? 'local',
        unitId,
        sectorTemplate.isHazardDefault,
      );
      const cur = { ...individualShiftsRef.current };
      const prefix = `${targetPlan.year}-${String(targetPlan.month).padStart(2, '0')}-`;
      for (const k of Object.keys(cur)) {
        if (k.startsWith(prefix)) delete cur[k];
      }
      for (const rec of extracted) cur[rec.shift_date] = rec;
      await persistIndividualMap(cur);
      const db = getLocalDb();
      if (db && extracted.length > 0) {
        await db.shifts.bulkPut(extracted).catch(() => {});
      }
      await refreshSyncMeta();
      return extracted.length;
    },
    [cloudUser?.id, holidayEdits, persistIndividualMap, refreshSyncMeta, sectorTemplate.isHazardDefault, settings],
  );

  const publishPlanToTeam = useCallback(async (): Promise<PublishedUnitInfo> => {
    guard();
    const cur = planRef.current;
    const now = new Date().toISOString();
    const existing = publishedUnitRef.current;
    const info: PublishedUnitInfo = {
      id: existing?.id ?? makeUuid(),
      name: settings.unitName.trim() || 'VardiyaPro',
      inviteCode: existing?.inviteCode ?? generateUnitInviteCode(),
      publishedMonthId: cur.id,
      publishedAt: now,
    };
    setPublishedUnit(info);
    await AsyncStorage.setItem(K_PUBLISHED_UNIT, JSON.stringify(info)).catch(() => {});

    const db = getLocalDb();
    if (db) {
      const unitRec: UnitRecord = {
        id: info.id,
        owner_id: cloudUser?.id ?? 'local',
        name: info.name,
        sector: sectorTemplate.sector,
        invite_code: info.inviteCode,
        rules_json: {
          gunAsiriMode: settings.gunAsiriMode,
          maxGap: settings.maxGap,
          nobetCreditHours: settings.nobetCreditHours,
          equalizeWeekend: settings.equalizeWeekend,
          equalizeHoliday: settings.equalizeHoliday,
        },
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
      };
      const members: UnitMemberRecord[] = activeStaff.map((s) => ({
        id: s.id,
        unit_id: info.id,
        user_id: null,
        display_name: s.name,
        role: 'member',
        is_active: s.active,
        created_at: s.createdAt ?? now,
        updated_at: now,
        sync_status: 'pending',
      }));
      await db.transaction('rw', [db.units, db.unit_members], async () => {
        await db.units.put(unitRec);
        if (members.length > 0) await db.unit_members.bulkPut(members);
      }).catch(() => {});
    }

    // Aynı cihazda bağlı bir ekip üyesi varsa kişisel takvimini anında güncelle
    if (joinedUnitRef.current && cur.cells) {
      await syncJoinedMemberShifts(cur, joinedUnitRef.current.myStaffId, info.id);
    }
    if (cloudUser) void syncNow();
    return info;
  }, [activeStaff, cloudUser, guard, sectorTemplate.sector, settings, syncJoinedMemberShifts, syncNow]);

  const joinUnitByCode = useCallback(
    async (inviteCode: string, staffId: string): Promise<{ importedCount: number }> => {
      const cleanCode = inviteCode.trim().toUpperCase();
      const pub = publishedUnitRef.current;
      if (!pub || pub.inviteCode.toUpperCase() !== cleanCode) {
        throw new Error('INVALID_INVITE_CODE');
      }
      const st = planStaff.find((s) => s.id === staffId) ?? activeStaff.find((s) => s.id === staffId);
      if (!st) throw new Error('STAFF_NOT_FOUND');

      const info: JoinedUnitInfo = {
        unitId: pub.id,
        inviteCode: pub.inviteCode,
        unitName: pub.name,
        myStaffId: st.id,
        myStaffName: st.name,
      };
      setJoinedUnit(info);
      await AsyncStorage.setItem(K_JOINED_UNIT, JSON.stringify(info)).catch(() => {});

      const importedCount = planRef.current.cells
        ? await syncJoinedMemberShifts(planRef.current, st.id, pub.id)
        : 0;
      return { importedCount };
    },
    [activeStaff, planStaff, syncJoinedMemberShifts],
  );

  const leaveUnit = useCallback(async () => {
    setJoinedUnit(null);
    await AsyncStorage.removeItem(K_JOINED_UNIT).catch(() => {});
  }, []);

  const persistTeamLeaves = useCallback(async (next: LeaveRequestRecord[]) => {
    setTeamLeaveRequests(next);
    await AsyncStorage.setItem(K_TEAM_LEAVES, JSON.stringify(next)).catch(() => {});
  }, []);

  const submitLeaveRequest = useCallback(
    async (input: { memberId: string; date: string; type: LeaveRequestType; reason: string }) => {
      const now = new Date().toISOString();
      const rec: LeaveRequestRecord = {
        id: makeUuid(),
        unit_id: publishedUnitRef.current?.id ?? joinedUnitRef.current?.unitId ?? 'local-unit',
        member_id: input.memberId,
        request_date: input.date,
        request_type: input.type,
        reason: input.reason.trim(),
        status: 'pending',
        created_at: now,
        updated_at: now,
        sync_status: 'pending',
      };
      const next = [rec, ...teamLeaveRequestsRef.current];
      await persistTeamLeaves(next);
      const db = getLocalDb();
      if (db) await db.leave_requests.put(rec).catch(() => {});
      await refreshSyncMeta();
    },
    [persistTeamLeaves, refreshSyncMeta],
  );

  const reviewLeaveRequest = useCallback(
    async (id: string, status: 'approved' | 'rejected') => {
      guard();
      const now = new Date().toISOString();
      let updated: LeaveRequestRecord | null = null;
      const next = teamLeaveRequestsRef.current.map((r) => {
        if (r.id !== id) return r;
        updated = { ...r, status, updated_at: now, sync_status: 'pending' };
        return updated;
      });
      if (!updated) return;
      await persistTeamLeaves(next);
      const db = getLocalDb();
      if (db) await db.leave_requests.put(updated).catch(() => {});
      await refreshSyncMeta();
    },
    [guard, persistTeamLeaves, refreshSyncMeta],
  );

  const persistTeamSwaps = useCallback(async (next: TeamSwapRequest[]) => {
    setTeamSwapRequests(next);
    await AsyncStorage.setItem(K_TEAM_SWAPS, JSON.stringify(next)).catch(() => {});
  }, []);

  const requestSmartSwap = useCallback(
    async (input: { day: number; date: string; requesterStaffId: string; targetStaffId: string; note: string }) => {
      const reqStaff = planStaff.find((s) => s.id === input.requesterStaffId) ?? activeStaff.find((s) => s.id === input.requesterStaffId);
      const tgtStaff = planStaff.find((s) => s.id === input.targetStaffId) ?? activeStaff.find((s) => s.id === input.targetStaffId);
      const now = new Date().toISOString();
      const swap: TeamSwapRequest = {
        id: makeUuid(),
        unitId: publishedUnitRef.current?.id ?? joinedUnitRef.current?.unitId ?? 'local-unit',
        day: input.day,
        shiftDate: input.date,
        requesterStaffId: input.requesterStaffId,
        requesterName: reqStaff?.name ?? input.requesterStaffId,
        targetStaffId: input.targetStaffId,
        targetName: tgtStaff?.name ?? input.targetStaffId,
        note: input.note.trim(),
        counterpartyAccepted: false,
        status: 'pending',
        createdAt: now,
      };
      const next = [swap, ...teamSwapRequestsRef.current];
      await persistTeamSwaps(next);
    },
    [activeStaff, persistTeamSwaps, planStaff],
  );

  const acceptSmartSwap = useCallback(
    async (id: string) => {
      const next = teamSwapRequestsRef.current.map((s) =>
        s.id === id ? { ...s, counterpartyAccepted: true } : s,
      );
      await persistTeamSwaps(next);
    },
    [persistTeamSwaps],
  );

  const approveSmartSwap = useCallback(
    async (id: string): Promise<string | null> => {
      guard();
      const target = teamSwapRequestsRef.current.find((s) => s.id === id);
      if (!target) return null;
      const err = await swapCells(target.day, target.requesterStaffId, target.targetStaffId);
      if (err) return err;

      const next = teamSwapRequestsRef.current.map((s) =>
        s.id === id ? { ...s, counterpartyAccepted: true, status: 'approved' as const } : s,
      );
      await persistTeamSwaps(next);

      // Kişisel takvimi atomik olarak güncelle (bağlı personel etkilenenlerden biriyse)
      const joined = joinedUnitRef.current;
      if (
        joined &&
        planRef.current.cells &&
        (joined.myStaffId === target.requesterStaffId || joined.myStaffId === target.targetStaffId)
      ) {
        await syncJoinedMemberShifts(planRef.current, joined.myStaffId, joined.unitId);
      }
      return null;
    },
    [guard, persistTeamSwaps, swapCells, syncJoinedMemberShifts],
  );

  const rejectSmartSwap = useCallback(
    async (id: string) => {
      guard();
      const next = teamSwapRequestsRef.current.map((s) =>
        s.id === id ? { ...s, status: 'rejected' as const } : s,
      );
      await persistTeamSwaps(next);
    },
    [guard, persistTeamSwaps],
  );

  const saveWorkProfile = useCallback(
    async (profile: WorkProfile, starterCyclePattern?: (ShiftType | null)[] | null) => {
      setWorkProfileState(profile);
      setRoleModeState(profile.roleMode);
      setOnboardingDone(true);
      setOnboardingOpen(false);
      await Promise.all([
        AsyncStorage.setItem(K_WORK_PROFILE, JSON.stringify(profile)),
        AsyncStorage.setItem(K_ROLE_MODE, profile.roleMode),
        AsyncStorage.setItem(K_ONBOARDING_DONE, '1'),
      ]).catch(() => {});

      // Yönetici OR-Tools ayarlarını seçilen saatlerle uyumlu hale getir
      const dutyDef = profile.shiftDefinitions.find((d) => d.category === 'on_call_24h');
      const dayDef = profile.shiftDefinitions.find((d) => d.category === 'morning' || d.category === 'shift_12h_day');
      if (canEdit && (dutyDef || dayDef)) {
        const nextSettings: Settings = {
          ...settings,
          ...(dutyDef ? { nobetStart: dutyDef.startTime } : {}),
          ...(dayDef ? { mesaiStart: dayDef.startTime, mesaiEnd: dayDef.endTime } : {}),
        };
        setSettings(nextSettings);
        await repository.saveSettings(nextSettings).catch(() => {});
      }

      if (starterCyclePattern && starterCyclePattern.length > 0 && profile.roleMode === 'individual') {
        const nDays = daysInMonth(ym.year, ym.month);
        const startIso = `${ym.year}-${String(ym.month).padStart(2, '0')}-01`;
        const endIso = `${ym.year}-${String(ym.month).padStart(2, '0')}-${String(nDays).padStart(2, '0')}`;
        await applyIndividualCycle(startIso, endIso, starterCyclePattern);
      }
    },
    [applyIndividualCycle, canEdit, settings, ym.month, ym.year],
  );

  const setMonth = useCallback((year: number, month: number) => setYm({ year, month }), []);

  const value: AppState = {
    ready: authChecked && (!user || (loaded.staff && loaded.settings && loaded.plan)),
    user,
    authChecked,
    canEdit,
    repoKind: repository.kind,
    staff,
    activeStaff,
    settings,
    holidayEdits,
    year: ym.year,
    month: ym.month,
    setMonth,
    holidays,
    monthHolidays,
    calendar,
    plan,
    planStaff,
    staffChangedSincePlan,
    prev,
    stats,
    violations,
    generation,
    saveStaff,
    deleteStaff,
    saveSettings,
    saveHolidayEdits,
    setDemandOverride,
    confirmDemand,
    setNobetOverride,
    generate,
    gunAsiriPrompt,
    confirmGunAsiri,
    dismissGunAsiriPrompt,
    gapPrompt,
    confirmGap,
    dismissGapPrompt,
    editCell,
    toggleLock,
    swapCells,
    clearSchedule,
    signIn: repository.signIn.bind(repository),
    signUp: repository.signUp.bind(repository),
    signOut: repository.signOut.bind(repository),
    cloudConfigured: isSupabaseConfigured,
    cloudUser,
    cloudSyncing,
    lastSyncedAt,
    pendingSyncCount,
    signInWithGoogle,
    signOutCloud,
    syncNow,
    roleMode,
    setRoleMode,
    sectorTemplateId,
    sectorTemplate,
    setSectorTemplateId,
    onboardingDone,
    onboardingOpen,
    setOnboardingOpen,
    completeOnboarding,
    workProfile,
    saveWorkProfile,
    individualShifts,
    paintIndividualShift,
    updateShiftNote,
    applyIndividualCycle,
    importIndividualShifts,
    clearIndividualMonth,
    shiftExchanges,
    addShiftExchange,
    settleShiftExchange,
    deleteShiftExchange,
    createFamilyShareLink,
    publishedUnit,
    publishPlanToTeam,
    joinedUnit,
    joinUnitByCode,
    leaveUnit,
    teamLeaveRequests,
    submitLeaveRequest,
    reviewLeaveRequest,
    teamSwapRequests,
    requestSmartSwap,
    acceptSmartSwap,
    approveSmartSwap,
    rejectSmartSwap,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AppProvider eksik');
  return v;
}

export function newStaff(name: string): Staff {
  return {
    id: 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    name: name.trim(),
    active: true,
    canNobet: true,
    leaves: [],
    requestsEnabled: false,
    requests: [],
    createdAt: new Date().toISOString(),
  };
}
