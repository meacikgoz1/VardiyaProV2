import type { ShiftPreset } from '../config/sectorTemplates';
import type { RoleMode, ShiftType } from '../db/localDb';

export type WorkStyle = 'on_call_24h' | 'rotating_shifts' | 'hybrid';

export type ShiftCategory =
  | 'morning'
  | 'afternoon'
  | 'evening'
  | 'night'
  | 'shift_12h_day'
  | 'shift_12h_night'
  | 'on_call_24h'
  | 'icap'
  | 'custom';

export type ShiftColorToken = 'amber' | 'indigo' | 'blue' | 'crimson' | 'sage' | 'violet';

export interface ShiftDefinition {
  id: string;
  code: string;
  name: string;
  category: ShiftCategory;
  startTime: string; // 'HH:MM'
  endTime: string; // 'HH:MM'
  durationHours: number;
  requiresNextDayRest: boolean;
  colorToken: ShiftColorToken;
  isNightShift: boolean;
}

export interface WorkProfile {
  roleMode: RoleMode;
  workStyle: WorkStyle;
  presetId: string;
  shiftDefinitions: ShiftDefinition[];
  updatedAt: string;
}

export interface ShiftSystemPreset {
  id: string;
  labelKey: string;
  descKey: string;
  workStyles: WorkStyle[];
  shifts: ShiftDefinition[];
}

export const COLOR_TOKEN_MAP: Record<ShiftColorToken, { fgLight: string; fgDark: string; bgLight: string; bgDark: string; dot: string }> = {
  amber: { fgLight: '#B45309', fgDark: '#F59E0B', bgLight: 'rgba(180, 83, 9, 0.12)', bgDark: 'rgba(180, 83, 9, 0.18)', dot: '#B45309' },
  indigo: { fgLight: '#4338CA', fgDark: '#818CF8', bgLight: 'rgba(67, 56, 202, 0.12)', bgDark: 'rgba(67, 56, 202, 0.20)', dot: '#4338CA' },
  blue: { fgLight: '#1D4ED8', fgDark: '#60A5FA', bgLight: 'rgba(29, 78, 216, 0.12)', bgDark: 'rgba(29, 78, 216, 0.20)', dot: '#1D4ED8' },
  crimson: { fgLight: '#BE123C', fgDark: '#FB7185', bgLight: 'rgba(190, 18, 60, 0.12)', bgDark: 'rgba(190, 18, 60, 0.20)', dot: '#BE123C' },
  sage: { fgLight: '#15803D', fgDark: '#4ADE80', bgLight: 'rgba(21, 128, 61, 0.12)', bgDark: 'rgba(21, 128, 61, 0.18)', dot: '#15803D' },
  violet: { fgLight: '#6D28D9', fgDark: '#A78BFA', bgLight: 'rgba(109, 40, 217, 0.12)', bgDark: 'rgba(109, 40, 217, 0.20)', dot: '#6D28D9' },
};

export function computeDurationHours(startTime: string, endTime: string): number {
  const parse = (s: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const a = parse(startTime);
  const b = parse(endTime);
  if (a === null || b === null) return 8;
  if (a === b) return 24;
  const diff = b > a ? b - a : 1440 - a + b;
  return Math.round((diff / 60) * 10) / 10;
}

export const SHIFT_SYSTEM_PRESETS: ShiftSystemPreset[] = [
  {
    id: 'pure_24h',
    labelKey: 'wizard.presetPure24',
    descKey: 'wizard.presetPure24Desc',
    workStyles: ['on_call_24h'],
    shifts: [
      {
        id: 'def_24h',
        code: '24s',
        name: '24 Saat Nöbet',
        category: 'on_call_24h',
        startTime: '08:30',
        endTime: '08:30',
        durationHours: 24,
        requiresNextDayRest: true,
        colorToken: 'crimson',
        isNightShift: true,
      },
      {
        id: 'def_icap',
        code: 'İCP',
        name: 'İcap Nöbeti',
        category: 'icap',
        startTime: '16:30',
        endTime: '08:30',
        durationHours: 16,
        requiresNextDayRest: false,
        colorToken: 'violet',
        isNightShift: true,
      },
    ],
  },
  {
    id: 'classic_3',
    labelKey: 'wizard.presetClassic3',
    descKey: 'wizard.presetClassic3Desc',
    workStyles: ['rotating_shifts', 'hybrid'],
    shifts: [
      {
        id: 'def_morning',
        code: 'SBH',
        name: 'Sabah',
        category: 'morning',
        startTime: '08:00',
        endTime: '16:00',
        durationHours: 8,
        requiresNextDayRest: false,
        colorToken: 'amber',
        isNightShift: false,
      },
      {
        id: 'def_evening',
        code: 'AKŞ',
        name: 'Öğlen / Akşam',
        category: 'evening',
        startTime: '16:00',
        endTime: '24:00',
        durationHours: 8,
        requiresNextDayRest: false,
        colorToken: 'indigo',
        isNightShift: false,
      },
      {
        id: 'def_night',
        code: 'GCE',
        name: 'Gece',
        category: 'night',
        startTime: '00:00',
        endTime: '08:00',
        durationHours: 8,
        requiresNextDayRest: false,
        colorToken: 'blue',
        isNightShift: true,
      },
    ],
  },
  {
    id: 'two_12h',
    labelKey: 'wizard.presetTwo12',
    descKey: 'wizard.presetTwo12Desc',
    workStyles: ['rotating_shifts', 'hybrid'],
    shifts: [
      {
        id: 'def_12d',
        code: 'G12',
        name: '12s Gündüz',
        category: 'shift_12h_day',
        startTime: '08:00',
        endTime: '20:00',
        durationHours: 12,
        requiresNextDayRest: false,
        colorToken: 'amber',
        isNightShift: false,
      },
      {
        id: 'def_12n',
        code: 'N12',
        name: '12s Gece',
        category: 'shift_12h_night',
        startTime: '20:00',
        endTime: '08:00',
        durationHours: 12,
        requiresNextDayRest: false,
        colorToken: 'blue',
        isNightShift: true,
      },
    ],
  },
  {
    id: 'hospital_8_16',
    labelKey: 'wizard.presetHosp816',
    descKey: 'wizard.presetHosp816Desc',
    workStyles: ['rotating_shifts', 'hybrid'],
    shifts: [
      {
        id: 'def_h8',
        code: 'SBH',
        name: 'Gündüz (8s)',
        category: 'morning',
        startTime: '08:00',
        endTime: '16:00',
        durationHours: 8,
        requiresNextDayRest: false,
        colorToken: 'amber',
        isNightShift: false,
      },
      {
        id: 'def_h16',
        code: '16s',
        name: 'Akşam-Gece (16s)',
        category: 'night',
        startTime: '16:00',
        endTime: '08:00',
        durationHours: 16,
        requiresNextDayRest: true,
        colorToken: 'blue',
        isNightShift: true,
      },
    ],
  },
  {
    id: 'duty_24_day',
    labelKey: 'wizard.preset24Day',
    descKey: 'wizard.preset24DayDesc',
    workStyles: ['hybrid', 'on_call_24h'],
    shifts: [
      {
        id: 'def_day9',
        code: 'SBH',
        name: 'Gündüz Mesai',
        category: 'morning',
        startTime: '08:00',
        endTime: '17:00',
        durationHours: 9,
        requiresNextDayRest: false,
        colorToken: 'amber',
        isNightShift: false,
      },
      {
        id: 'def_24h',
        code: '24s',
        name: '24 Saat Nöbet',
        category: 'on_call_24h',
        startTime: '08:00',
        endTime: '08:00',
        durationHours: 24,
        requiresNextDayRest: true,
        colorToken: 'crimson',
        isNightShift: true,
      },
    ],
  },
];

export const DEFAULT_WORK_PROFILE: WorkProfile = {
  roleMode: 'manager',
  workStyle: 'hybrid',
  presetId: 'duty_24_day',
  shiftDefinitions: SHIFT_SYSTEM_PRESETS.find((p) => p.id === 'duty_24_day')!.shifts,
  updatedAt: new Date(0).toISOString(),
};

export function shiftDefinitionToShiftType(def: ShiftDefinition): ShiftType {
  switch (def.category) {
    case 'on_call_24h':
      return '24h';
    case 'morning':
    case 'shift_12h_day':
      return 'day';
    case 'afternoon':
    case 'evening':
      return 'evening';
    case 'night':
    case 'shift_12h_night':
      return 'night';
    case 'icap':
      return 'on_call';
    default:
      return def.durationHours >= 24 ? '24h' : def.isNightShift ? 'night' : 'day';
  }
}

export function shiftDefinitionToPreset(def: ShiftDefinition): ShiftPreset {
  const tok = COLOR_TOKEN_MAP[def.colorToken] ?? COLOR_TOKEN_MAP.amber;
  const type = shiftDefinitionToShiftType(def);
  return {
    type,
    shortCode: def.code,
    labelKey: `shift.${type}`,
    shortLabelKey: `shift.${type}Short`,
    startTime: def.startTime,
    endTime: def.endTime,
    hours: def.durationHours,
    color: tok.bgLight,
    textColor: tok.fgLight,
  };
}
