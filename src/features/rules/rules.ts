/**
 * Çizelge kuralları: soru, seçenekler ve seçime göre değişen örnek (saf veri; ekran `app/kurallar.tsx`).
 * İzin ve saat örnekleri çekirdekten hesaplanır; böylece örnek, motorun gerçekte yaptığından sapamaz.
 */
import { buildMonthCalendar, computeBlocks } from '../../core/calendar';
import { gapConfig } from '../../core/gaps';
import { hourModel } from '../../core/hours';
import type { CellType, Settings, Staff } from '../../core/types';
import { normalizeRules } from '../../store/planning';

/** 'FREE': ne yazılacağına çizelge karar verir · 'OK' yazılabilir · 'NO' yazılamaz */
export type ExCell = CellType | 'FREE' | 'OK' | 'NO' | { text: string };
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
  | 'leaveWeekend' | 'leaveSide' | 'leaveDuty' | 'fridayNobet' | 'fridayMesai' | 'gunAsiri' | 'gap' | 'gapOver'
  | 'extraMesai' | 'shortStaff' | 'autoMesai' | 'eqNobet' | 'eqOvertime' | 'eqGaps' | 'spreadMesai' | 'weekPattern' | 'eqWeekend' | 'eqHoliday' | 'attribution';

export interface RuleDef {
  id: RuleId;
  /** 'advanced': "Detaylı ayarlar" altında katlanmış durur */
  section: 'leave' | 'duty' | 'mesai' | 'fair' | 'advanced' | 'hours';
  options: string[];
  get: (s: Settings) => string;
  set: (s: Settings, v: string) => Partial<Settings>;
  example: (s: Settings) => Example;
  /** Başka bir seçim yüzünden anlamsızsa gizlenir */
  visible?: (s: Settings) => boolean;
}

const nums = (...n: number[]): ExCell[] => n.map((x) => ({ text: String(x) }));
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const dowOf = (d: number) => (new Date(Date.UTC(2026, 11, d)).getUTCDay() + 6) % 7;

/** 7–11 Aralık 2026 (Pazartesi–Cuma) izinli kişinin çevresindeki günlere ne yazılabilir? Çekirdekten hesaplanır. */
function leaveExample(settings: Settings): Example {
  const s = normalizeRules(settings);
  const cal = buildMonthCalendar(2026, 12, [], s);
  const person: Staff = {
    id: 'x', name: 'x', active: true, canNobet: true, leaves: [{ start: '2026-12-07', end: '2026-12-11' }], requestsEnabled: false, requests: [], createdAt: '',
  };
  const { byDay, noNobet, noMesai } = computeBlocks(person, cal, { nobetOnLastDay: [], nobetOnSecondLastDay: [] });
  const days = range(4, 14);
  const cell = (d: number, duty: boolean): ExCell => {
    if (byDay[d] === 'IZIN') return 'IZIN';
    if (byDay[d]) return 'BOS';
    // Nöbet ertesi sabah biter: ertesi gün izinse yazılamaz
    return (duty ? noNobet?.[d] || byDay[d + 1] === 'IZIN' : noMesai?.[d]) ? 'NO' : 'OK';
  };
  return { head: days.map(dowOf), dates: days, rows: [{ label: 'duty', cells: days.map((d) => cell(d, true)) }, { label: 'shift', cells: days.map((d) => cell(d, false)) }] };
}

const bool = (v: boolean) => (v ? 'yes' : 'no');
export const gapMode = (s: Settings) => (s.gapRule?.mode === 'full' ? 'full' : gapConfig(s).mode);
export const maxGapDays = (s: Settings) => Math.max(1, Math.min(15, s.gapRule?.maxDays ?? s.maxGap ?? 4));

export const RULES: RuleDef[] = [
  {
    id: 'leaveWeekend',
    section: 'leave',
    options: ['yes', 'no'],
    get: (s) => bool(s.leaveWeekend !== 'none'),
    set: (s, v) => ({ leaveWeekend: v === 'no' ? 'none' : s.leaveWeekend && s.leaveWeekend !== 'none' ? s.leaveWeekend : 'both' }),
    example: leaveExample,
  },
  {
    id: 'leaveSide',
    section: 'leave',
    options: ['both', 'before', 'after'],
    get: (s) => (s.leaveWeekend === 'before' || s.leaveWeekend === 'after' ? s.leaveWeekend : 'both'),
    set: (_s, v) => ({ leaveWeekend: v as Settings['leaveWeekend'] }),
    example: leaveExample,
    visible: (s) => s.leaveWeekend !== 'none',
  },
  {
    id: 'leaveDuty',
    section: 'leave',
    options: ['both', 'mesai', 'nobet'],
    get: (s) => s.leaveWeekendDuty ?? 'both',
    set: (_s, v) => ({ leaveWeekendDuty: v as Settings['leaveWeekendDuty'] }),
    example: leaveExample,
    visible: (s) => (s.leaveWeekend ?? 'both') !== 'both',
  },
  {
    id: 'fridayNobet',
    section: 'leave',
    options: ['yes', 'no'],
    get: (s) => bool(s.fridayNobet !== false),
    set: (_s, v) => ({ fridayNobet: v === 'yes' }),
    example: leaveExample,
  },
  {
    id: 'fridayMesai',
    section: 'leave',
    options: ['yes', 'no'],
    get: (s) => bool(s.fridayMesai !== false),
    set: (_s, v) => ({ fridayMesai: v === 'yes' }),
    example: leaveExample,
  },
  {
    id: 'gunAsiri',
    section: 'duty',
    options: ['forbid', 'minimize', 'free'],
    get: (s) => s.gunAsiriRule ?? 'minimize',
    set: (_s, v) => ({ gunAsiriRule: v as Settings['gunAsiriRule'], gunAsiriMode: v === 'forbid' ? 'hard' : 'soft' }),
    example: (s) => {
      const rule = s.gunAsiriRule ?? 'minimize';
      return {
        head: [0, 1, 2, 3],
        rows: [
          { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'NOBET', 'DINLENME'], verdict: rule === 'forbid' ? 'no' : rule === 'free' ? 'yes' : 'maybe' },
          { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'FREE', 'NOBET'], verdict: 'yes' },
        ],
      };
    },
  },
  {
    id: 'gap',
    section: 'duty',
    options: ['max_days', 'no_extra_gap', 'full', 'none'],
    get: gapMode,
    set: (s, v) => ({ gapRule: v === 'max_days' ? { mode: 'max_days', maxDays: maxGapDays(s) } : { mode: v as 'none' | 'no_extra_gap' | 'full' } }),
    example: (s) => {
      const mode = gapMode(s);
      if (mode === 'full')
        return {
          head: [0, 1, 2, 3, 4],
          rows: [
            { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'MESAI', 'MESAI', 'MESAI'], verdict: 'yes' },
            { label: 'Ayşe', cells: ['NOBET', 'DINLENME', 'BOS', 'MESAI', 'MESAI'], verdict: 'no' },
          ],
        };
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
    visible: (s) => gapMode(s) === 'max_days',
  },
  {
    id: 'extraMesai',
    section: 'mesai',
    options: ['no', 'yes'],
    get: (s) => bool(!!s.extraMesai),
    // "Hiç boşluk olmasın" zaten sayının üstüne yazar
    visible: (s) => gapMode(s) !== 'full',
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
    id: 'eqNobet',
    section: 'fair',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeNobet !== false),
    set: (_s, v) => ({ equalizeNobet: v === 'yes' }),
    example: (s) => counts(s.equalizeNobet !== false ? [6, 6, 5] : [7, 5, 5]),
  },
  {
    id: 'eqOvertime',
    section: 'fair',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeOvertime !== false),
    set: (_s, v) => ({ equalizeOvertime: v === 'yes' }),
    example: (s) => counts(s.equalizeOvertime !== false ? [40, 40, 40] : [56, 40, 24]),
  },
  {
    id: 'eqGaps',
    section: 'advanced',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeGaps !== false),
    set: (_s, v) => ({ equalizeGaps: v === 'yes' }),
    example: (s) => counts(s.equalizeGaps !== false ? [1, 1, 1] : [3, 0, 0]),
  },
  {
    id: 'spreadMesai',
    section: 'advanced',
    options: ['yes', 'no'],
    get: (s) => bool(s.spreadMesai !== false),
    set: (_s, v) => ({ spreadMesai: v === 'yes' }),
    example: (s) => ({
      head: [0, 1, 2, 3, 4],
      rows: [
        { label: 'Ayşe', cells: ['MESAI', 'MESAI', 'MESAI', 'MESAI', 'BOS'], verdict: s.spreadMesai !== false ? 'maybe' : 'yes' },
        { label: 'Ayşe', cells: ['MESAI', 'MESAI', 'BOS', 'MESAI', 'MESAI'], verdict: 'yes' },
      ],
    }),
  },
  {
    id: 'weekPattern',
    section: 'advanced',
    options: ['yes', 'no'],
    get: (s) => bool(s.weekPattern !== false),
    set: (_s, v) => ({ weekPattern: v === 'yes' }),
    example: (s) => {
      const shifts = s.weekMesai ?? 2;
      const duties = s.weekNobet ?? 1;
      // Bir hafta: mesailer, ardından nöbetler (her nöbetin ertesi günü dinlenme)
      const week = (m: number): ExCell[] =>
        [...range(1, m).map((): ExCell => 'MESAI'), ...range(1, duties).flatMap((): ExCell[] => ['NOBET', 'DINLENME']), ...range(1, 7).map((): ExCell => 'BOS')].slice(0, 7);
      return {
        head: [0, 1, 2, 3, 4, 5, 6],
        rows: [
          { label: 'Ayşe', cells: week(shifts), verdict: 'yes' },
          { label: 'Ayşe', cells: ['MESAI', 'MESAI', 'MESAI', 'MESAI', 'MESAI', 'NOBET', 'DINLENME'], verdict: s.weekPattern === false ? 'yes' : 'maybe' },
        ],
      };
    },
  },
  {
    id: 'eqWeekend',
    section: 'advanced',
    options: ['yes', 'no'],
    get: (s) => bool(s.equalizeWeekend),
    set: (_s, v) => ({ equalizeWeekend: v === 'yes' }),
    example: (s) => fair(s.equalizeWeekend),
  },
  {
    id: 'eqHoliday',
    section: 'advanced',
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

function counts(c: number[]): Example {
  return { rows: ['Ayşe', 'Mehmet', 'Elif'].map((label, i) => ({ label, cells: nums(c[i]) })) };
}
const fair = (on: boolean) => counts(on ? [2, 2, 2] : [4, 1, 1]);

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
    leaveWeekend: 'both', leaveWeekendDuty: 'both', fridayNobet: true, fridayMesai: true,
    gunAsiriRule: 'minimize', gunAsiriMode: 'soft', gapRule: { mode: 'max_days', maxDays: 4 }, maxGap: 4, gapMode: 'hard',
    extraMesai: false, shortStaff: 'small', autoMesai: true, equalizeNobet: true, equalizeOvertime: true,
    equalizeGaps: true, spreadMesai: true, weekPattern: true, weekMesai: 2, weekNobet: 1, equalizeWeekend: false, equalizeHoliday: false,
  };
}
