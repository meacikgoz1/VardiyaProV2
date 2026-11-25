/**
 * Çizelge kuralları: soru, seçenekler ve seçime göre değişen örnek (saf veri; ekran `app/kurallar.tsx`).
 * İzin ve saat örnekleri çekirdekten hesaplanır; böylece örnek, motorun gerçekte yaptığından sapamaz.
 */
import { buildMonthCalendar, computeBlocks } from '../../core/calendar';
import { gapConfig } from '../../core/gaps';
import { buildCells, hourModel } from '../../core/hours';
import type { CellType, Settings, Staff } from '../../core/types';

/** 'FREE': o güne görev yazılabilir (ne yazılacağına çizelge karar verir). */
export type ExCell = CellType | 'FREE' | { text: string };
export type Verdict = 'yes' | 'no' | 'maybe';
export interface ExRow {
  /** i18n anahtarı (v3.rules.row.*) veya kişi adı */
  label?: string;
  cells: ExCell[];
  verdict?: Verdict;
}
export interface Example {
  /** Haftanın günü sırası (0 = Pazartesi); boşsa başlık satırı yok */
  head?: number[];
  /** Ayın günü (başlığın altında) */
  dates?: number[];
  rows: ExRow[];
}

export type RuleId =
  | 'leaveWeekend' | 'leaveTouch' | 'friday' | 'gunAsiri' | 'gap' | 'gapOver'
  | 'extraMesai' | 'shortStaff' | 'autoMesai' | 'eqWeekend' | 'eqHoliday' | 'attribution';

export interface RuleDef {
  id: RuleId;
  section: 'leave' | 'duty' | 'mesai' | 'fair' | 'hours';
  options: string[];
  get: (s: Settings) => string;
  set: (s: Settings, v: string) => Partial<Settings>;
  example: (s: Settings) => Example;
  /** Başka bir seçim yüzünden anlamsızsa gizlenir */
  visible?: (s: Settings) => boolean;
}

const nums = (...n: number[]): ExCell[] => n.map((x) => ({ text: String(x) }));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Aralık 2026: 4'ü Cuma, 7'si Pazartesi. Hücreler çekirdekten hesaplanır. */
function leaveExample(s: Settings, leave: [number, number], days: [number, number], duty?: number): { days: number[]; cells: ExCell[] } {
  const cal = buildMonthCalendar(2026, 12, [], s);
  const iso = (d: number) => `2026-12-${String(d).padStart(2, '0')}`;
  const person: Staff = {
    id: 'x', name: 'x', active: true, canNobet: true, leaves: [{ start: iso(leave[0]), end: iso(leave[1]) }], requestsEnabled: false, requests: [], createdAt: '',
  };
  const prev = { nobetOnLastDay: [], nobetOnSecondLastDay: [] };
  const blocks = computeBlocks(person, cal, prev);
  const built = buildCells(cal, [person], { x: duty ? { [duty]: 'NOBET' } : {} }, { x: blocks });
  const list = range(days[0], days[1]);
  return { days: list, cells: list.map((d) => (built.x[d].t === 'BOS' && !blocks.byDay[d] ? 'FREE' : built.x[d].t)) };
}
const dowOf = (d: number) => (new Date(Date.UTC(2026, 11, d)).getUTCDay() + 6) % 7;
const strip = (x: { days: number[]; cells: ExCell[] }, verdict?: Verdict): Example => ({ head: x.days.map(dowOf), dates: x.days, rows: [{ label: 'Ayşe', cells: x.cells, verdict }] });

const bool = (v: boolean) => (v ? 'yes' : 'no');
export const maxGapDays = (s: Settings) => Math.max(1, Math.min(15, s.gapRule?.maxDays ?? s.maxGap ?? 4));

export const RULES: RuleDef[] = [
  {
    id: 'leaveWeekend',
    section: 'leave',
    options: ['both', 'before', 'after', 'none'],
    get: (s) => s.leaveWeekend ?? 'both',
    set: (_s, v) => ({ leaveWeekend: v as Settings['leaveWeekend'] }),
    example: (s) => strip(leaveExample(s, [7, 11], [4, 14])),
  },
  {
    id: 'leaveTouch',
    section: 'leave',
    options: ['ifNeeded', 'nearest', 'adjacent'],
    get: (s) => s.leaveWeekendTouch ?? 'ifNeeded',
    set: (_s, v) => ({ leaveWeekendTouch: v as Settings['leaveWeekendTouch'] }),
    example: (s) => strip(leaveExample(s, [9, 9], [4, 14])),
    visible: (s) => s.leaveWeekend !== 'none',
  },
  {
    id: 'friday',
    section: 'leave',
    options: ['ifNeeded', 'free', 'never'],
    get: (s) => s.fridayBeforeLeave ?? 'ifNeeded',
    set: (_s, v) => ({ fridayBeforeLeave: v as Settings['fridayBeforeLeave'] }),
    example: (s) => strip(leaveExample(s, [7, 11], [3, 11], 4), s.fridayBeforeLeave === 'free' ? 'yes' : s.fridayBeforeLeave === 'never' ? 'no' : 'maybe'),
    visible: (s) => s.leaveWeekend !== 'none',
  },
  {
    id: 'gunAsiri',
    section: 'duty',
    options: ['hard', 'soft'],
    get: (s) => s.gunAsiriMode,
    set: (_s, v) => ({ gunAsiriMode: v as Settings['gunAsiriMode'] }),
    example: (s) => ({
      head: [0, 1, 2, 3],
      rows: [
        { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'NOBET', 'DINLENME'], verdict: s.gunAsiriMode === 'hard' ? 'no' : 'maybe' },
        { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'FREE', 'NOBET'], verdict: 'yes' },
      ],
    }),
  },
  {
    id: 'gap',
    section: 'duty',
    options: ['max_days', 'no_extra_gap', 'none'],
    get: (s) => gapConfig(s).mode,
    set: (s, v) => ({ gapRule: v === 'max_days' ? { mode: 'max_days', maxDays: maxGapDays(s) } : { mode: v as 'none' | 'no_extra_gap' } }),
    example: (s) => {
      const mode = gapConfig(s).mode;
      if (mode === 'none') return { rows: [{ label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'BOS', 'BOS', 'BOS', 'BOS', 'BOS', 'MESAI'], verdict: 'yes' }] };
      if (mode === 'no_extra_gap')
        return {
          rows: [
            { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'MESAI'], verdict: 'yes' },
            { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'BOS', 'MESAI'], verdict: 'maybe' },
          ],
        };
      // Nöbet sonrası dinlenme de boşluğa sayılır
      const run = (n: number): ExCell[] => ['NOBET', ...range(1, n).map((i): ExCell => (i === 1 ? 'DINLENME' : 'BOS')), 'MESAI'];
      const n = maxGapDays(s);
      return {
        rows: [
          { label: 'Ayşe', cells: run(n), verdict: 'yes' },
          { label: 'Ayşe', cells: run(n + 1), verdict: s.gapMode === 'soft' ? 'maybe' : 'no' },
        ],
      };
    },
  },
  {
    id: 'gapOver',
    section: 'duty',
    options: ['hard', 'soft'],
    get: (s) => s.gapMode,
    set: (_s, v) => ({ gapMode: v as Settings['gapMode'] }),
    example: () => ({ rows: [] }),
    visible: (s) => gapConfig(s).mode === 'max_days',
  },
  {
    id: 'extraMesai',
    section: 'mesai',
    options: ['no', 'yes'],
    get: (s) => bool(!!s.extraMesai),
    set: (_s, v) => ({ extraMesai: v === 'yes' }),
    example: (s) => ({
      head: [0, 1, 2, 3, 4],
      rows: [
        { label: 'want', cells: nums(3, 4, 4, 4, 3) },
        { label: 'written', cells: s.extraMesai ? nums(5, 4, 4, 5, 3) : nums(3, 4, 4, 4, 3) },
      ],
    }),
  },
  {
    id: 'shortStaff',
    section: 'mesai',
    options: ['small', 'reduce', 'ask'],
    get: (s) => s.shortStaff ?? 'small',
    set: (_s, v) => ({ shortStaff: v as Settings['shortStaff'] }),
    example: (s) => {
      const mode = s.shortStaff ?? 'small';
      const q: ExCell = { text: '?' };
      return {
        head: [0, 1, 2, 3, 4],
        rows: [
          { label: 'want', cells: nums(3, 4, 4, 4, 3) },
          { label: 'can', cells: nums(3, 3, 2, 4, 3) },
          { label: 'written', cells: mode === 'reduce' ? nums(3, 3, 2, 4, 3) : mode === 'small' ? [...nums(3, 3), q, ...nums(4, 3)] : [...nums(3), q, q, ...nums(4, 3)] },
        ],
      };
    },
  },
  {
    id: 'autoMesai',
    section: 'mesai',
    options: ['yes', 'no'],
    get: (s) => bool(s.autoMesai !== false),
    set: (_s, v) => ({ autoMesai: v === 'yes' }),
    example: (s) => {
      const f: ExCell = s.autoMesai !== false ? 'MESAI' : 'FREE';
      return { head: [0, 1, 2, 3, 4], rows: [{ label: 'Elif', cells: [f, 'NOBET', 'DINLENME', f, f] }] };
    },
  },
  {
    id: 'eqWeekend',
    section: 'fair',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeWeekend),
    set: (_s, v) => ({ equalizeWeekend: v === 'yes' }),
    example: (s) => fair(s.equalizeWeekend),
  },
  {
    id: 'eqHoliday',
    section: 'fair',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeHoliday),
    set: (_s, v) => ({ equalizeHoliday: v === 'yes' }),
    example: (s) => fair(s.equalizeHoliday),
  },
  {
    id: 'attribution',
    section: 'hours',
    options: ['startMonth', 'split'],
    get: (s) => s.nobetAttribution,
    set: (_s, v) => ({ nobetAttribution: v as Settings['nobetAttribution'] }),
    example: (s) => {
      const m = lastNightSplit(s);
      return { rows: [{ label: 'thisMonth', cells: [{ text: m.thisMonth }] }, { label: 'nextMonth', cells: [{ text: m.nextMonth }] }] };
    },
  },
];

function fair(on: boolean): Example {
  const c = on ? [2, 2, 2] : [4, 1, 1];
  return { rows: ['Ayşe', 'Mehmet', 'Elif'].map((label, i) => ({ label, cells: nums(c[i]) })) };
}

const h = (min: number) => String(Math.round((min / 60) * 100) / 100);
/** Ayın son günü başlayan nöbetin saatleri hangi aya yazılır (çekirdek hesabı). */
export function lastNightSplit(s: Settings): { thisMonth: string; nextMonth: string } {
  const cal = buildMonthCalendar(2026, 12, [], s);
  const hm = hourModel(cal, s);
  return { thisMonth: h(hm.nobet[31]), nextMonth: h(hm.prevSpill) };
}

/** Aralık 2026 (23 iş günü): izinsiz kişinin aylık hedefi, saat. */
export function monthTarget(s: Settings): number {
  return buildMonthCalendar(2026, 12, [], s).days.reduce((n, d) => n + d.targetHours, 0);
}

/** Kuralların varsayılanı; çalışma saatlerine dokunmaz. */
export function defaultRules(s: Settings): Settings {
  return {
    ...s,
    leaveWeekend: 'both', leaveWeekendTouch: 'ifNeeded', fridayBeforeLeave: 'ifNeeded',
    gunAsiriMode: 'hard', gapRule: { mode: 'max_days', maxDays: 4 }, maxGap: 4, gapMode: 'hard',
    extraMesai: false, shortStaff: 'small', autoMesai: true, equalizeWeekend: false, equalizeHoliday: false,
  };
}
