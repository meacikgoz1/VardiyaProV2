/**
 * v3 durum katmanı (Zustand). Eski 1500 satırlık AppContext'in yerini alır.
 * Veri kaynağı yerel depo (`src/data` → AsyncStorage). Giriş yapılmışsa her kaydetmeden sonra
 * bulut eşitlemesi arka planda tetiklenir (`cloudStore.requestCloudSync`, motor: `src/cloud/engine.ts`).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { monthId, prevMonth } from '../core/dates';
import { getHolidays } from '../core/holidays';
import {
  DEFAULT_SETTINGS,
  type BuildNote,
  type Cells,
  type DayDemand,
  type HolidayEdits,
  type MonthPlan,
  type Settings,
  type Staff,
} from '../core/types';
import { repository } from '../data';
import { requestCloudSync, useCloud } from './cloudStore';
import { runBuild, type BuildArgs, type BuildResult } from './buildRun';
import { scheduleSignature } from './serviceBuild';
import { currentSolverService } from './solver';
import { normalizeRules, effectiveSettings, emptyPlan, prevInfoFromPlan } from './planning';
import { animateNextLayout } from '../ui/kit';

/** İlk açılış ayarları: çekirdek varsayılanları, kişisel isim/imza olmadan. */
export const INITIAL_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  unitName: '',
  signatures: [],
  gapRule: { mode: 'max_days', maxDays: DEFAULT_SETTINGS.maxGap },
};

export type GenerationStage = 'prepare' | 'distribute' | 'check';
export interface GenerationState {
  running: boolean;
  fraction: number;
  stage: GenerationStage;
}
export type GenerateOutcome = 'ok' | 'infeasible' | 'cancelled';

export interface FocusCell {
  day: number;
  staffId: string | null;
}

export interface ToastState {
  id: number;
  message: string;
  undo?: () => void | Promise<void>;
}

/** Değişim talebi (Faz 4'te Supabase swap_requests'ten gelecek; şimdilik yerel). */
export interface SwapRequest {
  id: string;
  monthId: string;
  /** a, aDay günündeki görevini b'ye verir; b, bDay günündeki görevini a'ya verir */
  aStaffId: string;
  aDay: number;
  bStaffId: string;
  bDay: number;
  createdAt: string;
}

const K_SWAPS = 'vardiyapro:v3:swaps';

interface AppStore {
  ready: boolean;
  staff: Staff[];
  settings: Settings;
  holidayEdits: HolidayEdits | null;
  year: number;
  month: number;
  plan: MonthPlan;
  prevPlan: MonthPlan | null;
  generation: GenerationState;
  focus: FocusCell | null;
  /** Çizelgede kısa süre parlatılan kişi (Bugün ekranından gelince); diğerleri solar */
  highlightStaff: string | null;
  /** Parlayan gün sütunu (kişi de varsa o hücre); `highlightSeq` aynı nota yeniden dokununca tazeler */
  highlightDay: number | null;
  highlightSeq: number;
  /** Yeni oluşturulan çizelgenin notları bir kez kendiliğinden açılır */
  showNotes: boolean;
  /** Son başarısız oluşturmada denenen yollar (sorun ekranı) */
  lastTried: BuildNote[];
  toast: ToastState | null;
  swaps: SwapRequest[];

  init: () => () => void;
  setMonth: (year: number, month: number) => void;
  saveStaff: (s: Staff) => Promise<void>;
  deleteStaff: (id: string) => Promise<void>;
  saveSettings: (s: Settings) => Promise<void>;
  setDemandOverride: (day: number, d: DayDemand | null) => Promise<void>;
  /** Bu ay için kişiye sabit nöbet günleri (çözücüde NOBET kilidi); boş liste kaydı kaldırır. */
  setPinnedDays: (staffId: string, days: number[], kind?: 'nobet' | 'mesai') => Promise<void>;
  savePlan: (p: MonthPlan) => Promise<void>;
  /**
   * Çizelgeyi arka planda (işbirlikçi, parçalı) üretir. `demandPatch` yalnızca bu çalıştırma için
   * güne özel ihtiyacı değiştirir ("Elle düzenle": eksik gün düşük ihtiyaçla kurulur, açık elle kapatılır).
   */
  generate: (opts?: { acceptClamp?: boolean; demandPatch?: Record<number, DayDemand> }) => Promise<GenerateOutcome>;
  cancelGeneration: () => void;
  setFocus: (f: FocusCell | null) => void;
  setHighlight: (staffId: string | null, day?: number | null) => void;
  showToast: (message: string, undo?: () => void | Promise<void>) => void;
  dismissToast: () => void;
  removeSwap: (id: string) => Promise<void>;
  restoreSwap: (s: SwapRequest) => Promise<void>;
}

let controller: AbortController | null = null;
let planUnsubs: (() => void)[] = [];
let toastSeq = 0;
let idSeq = 0;

const now = new Date();

export const useApp = create<AppStore>((set, get) => {
  const subscribeMonth = (year: number, month: number) => {
    for (const u of planUnsubs) u();
    const pm = prevMonth(year, month);
    planUnsubs = [
      repository.subscribeMonthPlan(monthId(year, month), (p) => {
        if (get().year !== year || get().month !== month) return;
        set({ plan: p ? { ...emptyPlan(year, month), ...p } : emptyPlan(year, month) });
      }),
      repository.subscribeMonthPlan(monthId(pm.year, pm.month), (p) => {
        if (get().year !== year || get().month !== month) return;
        set({ prevPlan: p });
      }),
    ];
  };

  const persistSwaps = async (swaps: SwapRequest[]) => {
    set({ swaps });
    await AsyncStorage.setItem(K_SWAPS, JSON.stringify(swaps)).catch(() => {});
  };

  return {
    ready: false,
    staff: [],
    settings: INITIAL_SETTINGS,
    holidayEdits: null,
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    plan: emptyPlan(now.getFullYear(), now.getMonth() + 1),
    prevPlan: null,
    generation: { running: false, fraction: 0, stage: 'prepare' },
    focus: null,
    highlightStaff: null,
    highlightDay: null,
    highlightSeq: 0,
    showNotes: false,
    lastTried: [],
    toast: null,
    swaps: [],

    init: () => {
      useCloud.getState().init();
      let gotStaff = false;
      let gotSettings = false;
      const markReady = () => {
        if (gotStaff && gotSettings) set({ ready: true });
      };
      const u1 = repository.subscribeStaff((staff) => {
        // Kişi eklenince/silinince listeler yumuşakça yer açar (ilk yüklemede değil)
        if (gotStaff && staff.length !== get().staff.length) animateNextLayout();
        gotStaff = true;
        set({ staff });
        markReady();
      });
      const u2 = repository.subscribeSettings((s) => {
        gotSettings = true;
        set({ settings: normalizeRules(s ? { ...INITIAL_SETTINGS, ...s } : INITIAL_SETTINGS) });
        markReady();
      });
      const u3 = repository.subscribeHolidayEdits((e) => set({ holidayEdits: e }));
      AsyncStorage.getItem(K_SWAPS)
        .then((raw) => {
          if (!raw) return;
          const list: unknown = JSON.parse(raw);
          if (!Array.isArray(list)) return;
          const ok = (x: unknown): x is SwapRequest => {
            const r = x as SwapRequest;
            return !!r && typeof r.id === 'string' && /^\d{4}-\d{2}$/.test(r.monthId) && typeof r.aStaffId === 'string' &&
              typeof r.bStaffId === 'string' && Number.isInteger(r.aDay) && Number.isInteger(r.bDay) && typeof r.createdAt === 'string';
          };
          set({ swaps: list.filter(ok) });
        })
        .catch(() => {});
      const { year, month } = get();
      subscribeMonth(year, month);
      return () => {
        u1();
        u2();
        u3();
        for (const u of planUnsubs) u();
        planUnsubs = [];
      };
    },

    setMonth: (year, month) => {
      if (get().generation.running) return;
      set({ year, month, plan: emptyPlan(year, month), prevPlan: null, focus: null });
      subscribeMonth(year, month);
    },

    saveStaff: async (s) => {
      const { pinnedWeekend: _derived, liftedWeekly: _lifted, ...clean } = s;
      await repository.saveStaff(clean);
      requestCloudSync();
    },
    deleteStaff: async (id) => {
      await repository.deleteStaff(id);
      requestCloudSync();
    },
    saveSettings: async (s) => {
      set({ settings: s });
      await repository.saveSettings(s);
      requestCloudSync();
    },

    savePlan: async (p) => {
      // Geri alma başka ay açıkken gelebilir: yalnızca o ay seçiliyse ekrandaki planı değiştir
      if (get().year === p.year && get().month === p.month) set({ plan: p });
      await repository.saveMonthPlan(p);
      requestCloudSync();
    },

    setDemandOverride: async (day, d) => {
      const cur = get().plan;
      const o = { ...cur.demandOverrides };
      if (d) o[day] = d;
      else delete o[day];
      await get().savePlan({ ...cur, demandOverrides: o });
    },

    setPinnedDays: async (staffId, days, kind = 'nobet') => {
      const cur = get().plan;
      const all = { ...(cur.nobetOverrides ?? {}) };
      const next = { ...(all[staffId] ?? {}) };
      const key = kind === 'mesai' ? 'mesaiDays' : 'days';
      if (days.length) next[key] = [...days].sort((a, b) => a - b);
      else delete next[key];
      if (Object.keys(next).length) all[staffId] = next;
      else delete all[staffId];
      await get().savePlan({ ...cur, nobetOverrides: all });
    },

    generate: async (opts) => {
      if (get().generation.running) return 'cancelled';
      controller?.abort();
      const ctl = new AbortController();
      controller = ctl;
      const args = buildArgs(opts?.demandPatch);
      const active = args.staff;
      set({ generation: { running: true, fraction: 0.02, stage: 'prepare' } });
      // Arayüzün ilerleme çubuğunu çizmesine izin ver
      await new Promise((r) => setTimeout(r, 30));

      let result: BuildResult;
      try {
        result = await runBuild({
          ...args,
          service: await currentSolverService(),
          acceptClamp: opts?.acceptClamp,
          signal: ctl.signal,
          onProgress: (f) => {
            if (ctl.signal.aborted) return;
            set({ generation: { running: true, fraction: 0.05 + f * 0.85, stage: f < 0.1 ? 'prepare' : 'distribute' } });
          },
        });
      } catch (e) {
        result = {
          ok: false,
          diagnoses: [{ message: e instanceof Error ? e.message : String(e), suggestion: '', code: 'INTERNAL' }],
          notes: [],
        };
      }

      if (ctl.signal.aborted || (!result.ok && result.reason === 'cancelled')) {
        // İptal: hiçbir şey kaydedilmez
        if (controller === ctl) controller = null;
        set({ generation: { running: false, fraction: 0, stage: 'prepare' } });
        return 'cancelled';
      }

      set({ generation: { running: true, fraction: 0.94, stage: 'check' } });
      const latest = get().plan;
      if (result.ok) {
        await get().savePlan({
          ...latest,
          cells: result.cells,
          status: opts?.demandPatch ? 'edited' : 'generated',
          generatedAt: new Date().toISOString(),
          staffSnapshot: active,
          warnings: result.warnings,
          diagnoses: [],
          demandConfirmed: true,
          buildNotes: result.notes,
          engine: result.engine && {
            ...result.engine,
            ...(result.engine.source === 'cpsat' ? { signature: scheduleSignature(args, result.cells) } : {}),
          },
        });
        set({ showNotes: true });
      } else {
        await get().savePlan({
          ...latest,
          status: latest.cells ? latest.status : 'infeasible',
          diagnoses: result.diagnoses,
          warnings: [],
        });
      }
      if (controller === ctl) controller = null;
      set({ generation: { running: false, fraction: 1, stage: 'check' }, lastTried: result.ok ? [] : result.notes });
      return result.ok ? 'ok' : 'infeasible';
    },

    cancelGeneration: () => {
      controller?.abort();
    },

    setFocus: (focus) => set({ focus }),
    setHighlight: (highlightStaff, highlightDay = null) => set((s) => ({ highlightStaff, highlightDay, highlightSeq: s.highlightSeq + 1 })),

    showToast: (message, undo) => set({ toast: { id: ++toastSeq, message, undo } }),
    dismissToast: () => set({ toast: null }),

    removeSwap: async (id) => {
      await persistSwaps(get().swaps.filter((s) => s.id !== id));
    },
    restoreSwap: async (s) => {
      if (get().swaps.some((x) => x.id === s.id)) return;
      await persistSwaps([...get().swaps, s].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    },
  };
});

export function newStaff(name: string, canNobet = true): Staff {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? 'p_' + Date.now().toString(36) + (idSeq++).toString(36) + Math.random().toString(36).slice(2, 9),
    name: name.trim(),
    active: true,
    canNobet,
    leaves: [],
    requestsEnabled: false,
    requests: [],
    createdAt: new Date().toISOString(),
  };
}

/** Seçili ayın oluşturma girdisi (oluşturma, öneri hesabı ve karne aynı girdiyi kullanır). */
export function buildArgs(demandPatch?: Record<number, DayDemand>): BuildArgs {
  const { plan, staff, settings, holidayEdits, prevPlan } = useApp.getState();
  return {
    year: plan.year,
    month: plan.month,
    staff: staff.filter((s) => s.active),
    settings: effectiveSettings(settings, plan),
    holidays: getHolidays(plan.year, holidayEdits),
    demand: { ...plan.demandOverrides, ...(demandPatch ?? {}) },
    cells: plan.cells,
    overrides: plan.nobetOverrides ?? {},
    prev: prevInfoFromPlan(prevPlan),
  };
}

/** Elle düzenleme / onay sonrası hücreleri kaydeder ve önceki planı geri alma için döndürür. */
export async function commitCells(cells: Cells): Promise<MonthPlan> {
  const { plan, savePlan } = useApp.getState();
  await savePlan({ ...plan, cells, status: 'edited', diagnoses: [] });
  return plan;
}
