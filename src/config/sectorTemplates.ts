import type { ShiftType } from '../db/localDb';

export type SectorCategory = 'healthcare' | 'security' | 'industry';

export interface ShiftPreset {
  type: ShiftType;
  shortCode: string;
  labelKey: string;
  shortLabelKey: string;
  startTime: string;
  endTime: string;
  hours: number;
  color: string;
  textColor: string;
}

export interface CyclePreset {
  id: string;
  labelKey: string;
  /** null = boş gün (off / sil) */
  pattern: (ShiftType | null)[];
}

export interface SectorTemplate {
  id: string;
  sector: SectorCategory;
  labelKey: string;
  isHazardDefault: boolean;
  defaultCycleId: string;
  shifts: ShiftPreset[];
}

const P_24H: ShiftPreset = {
  type: '24h',
  shortCode: '24s',
  labelKey: 'shift.24h',
  shortLabelKey: 'shift.24hShort',
  startTime: '08:30',
  endTime: '08:30',
  hours: 24,
  color: 'rgba(190, 18, 60, 0.14)',
  textColor: '#BE123C',
};

const P_DAY_8: ShiftPreset = {
  type: 'day',
  shortCode: 'SBH',
  labelKey: 'shift.day',
  shortLabelKey: 'shift.dayShort',
  startTime: '08:00',
  endTime: '16:00',
  hours: 8,
  color: 'rgba(180, 83, 9, 0.14)',
  textColor: '#B45309',
};

const P_DAY_12: ShiftPreset = {
  type: 'day',
  shortCode: 'SBH',
  labelKey: 'shift.day',
  shortLabelKey: 'shift.dayShort',
  startTime: '08:00',
  endTime: '20:00',
  hours: 12,
  color: 'rgba(180, 83, 9, 0.14)',
  textColor: '#B45309',
};

const P_EVENING_8: ShiftPreset = {
  type: 'evening',
  shortCode: 'AKŞ',
  labelKey: 'shift.evening',
  shortLabelKey: 'shift.eveningShort',
  startTime: '16:00',
  endTime: '00:00',
  hours: 8,
  color: 'rgba(67, 56, 202, 0.14)',
  textColor: '#4338CA',
};

const P_NIGHT_8: ShiftPreset = {
  type: 'night',
  shortCode: 'GCE',
  labelKey: 'shift.night',
  shortLabelKey: 'shift.nightShort',
  startTime: '00:00',
  endTime: '08:00',
  hours: 8,
  color: 'rgba(29, 78, 216, 0.14)',
  textColor: '#1D4ED8',
};

const P_NIGHT_12: ShiftPreset = {
  type: 'night',
  shortCode: 'GCE',
  labelKey: 'shift.night',
  shortLabelKey: 'shift.nightShort',
  startTime: '20:00',
  endTime: '08:00',
  hours: 12,
  color: 'rgba(29, 78, 216, 0.14)',
  textColor: '#1D4ED8',
};

const P_NIGHT_16: ShiftPreset = {
  type: 'night',
  shortCode: 'GCE',
  labelKey: 'shift.night',
  shortLabelKey: 'shift.nightShort',
  startTime: '16:00',
  endTime: '08:00',
  hours: 16,
  color: 'rgba(29, 78, 216, 0.14)',
  textColor: '#1D4ED8',
};

const P_ON_CALL: ShiftPreset = {
  type: 'on_call',
  shortCode: 'İCP',
  labelKey: 'shift.on_call',
  shortLabelKey: 'shift.on_callShort',
  startTime: '16:30',
  endTime: '08:30',
  hours: 16,
  color: 'rgba(109, 40, 217, 0.14)',
  textColor: '#6D28D9',
};

const P_LEAVE: ShiftPreset = {
  type: 'leave',
  shortCode: 'DİN',
  labelKey: 'shift.leave',
  shortLabelKey: 'shift.leaveShort',
  startTime: '00:00',
  endTime: '00:00',
  hours: 0,
  color: 'rgba(21, 128, 61, 0.14)',
  textColor: '#15803D',
};

const HEALTH_SHIFTS: ShiftPreset[] = [
  P_24H,
  { ...P_DAY_8, startTime: '08:30', endTime: '16:30' },
  P_NIGHT_16,
  P_ON_CALL,
  P_LEAVE,
];

const SECURITY_12_SHIFTS: ShiftPreset[] = [
  P_DAY_12,
  P_NIGHT_12,
  { ...P_24H, startTime: '08:00', endTime: '08:00' },
  P_ON_CALL,
  P_LEAVE,
];

const FIRE_24_SHIFTS: ShiftPreset[] = [
  { ...P_24H, startTime: '08:00', endTime: '08:00' },
  P_DAY_12,
  P_NIGHT_12,
  P_ON_CALL,
  P_LEAVE,
];

const FACTORY_3_SHIFTS: ShiftPreset[] = [
  P_DAY_8,
  P_EVENING_8,
  P_NIGHT_8,
  P_ON_CALL,
  P_LEAVE,
];

export const SECTOR_CATEGORIES: { id: SectorCategory; labelKey: string }[] = [
  { id: 'healthcare', labelKey: 'sector.healthcare' },
  { id: 'security', labelKey: 'sector.security' },
  { id: 'industry', labelKey: 'sector.industry' },
];

export const SECTOR_TEMPLATES: SectorTemplate[] = [
  // Sağlık
  {
    id: 'health_anesthesia',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_anesthesia',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: HEALTH_SHIFTS,
  },
  {
    id: 'health_or',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_or',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: HEALTH_SHIFTS,
  },
  {
    id: 'health_icu',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_icu',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: HEALTH_SHIFTS,
  },
  {
    id: 'health_er',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_er',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: HEALTH_SHIFTS,
  },
  {
    id: 'health_ward',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_ward',
    isHazardDefault: false,
    defaultCycleId: '24_72',
    shifts: HEALTH_SHIFTS,
  },
  {
    id: 'health_112',
    sector: 'healthcare',
    labelKey: 'sector.templates.health_112',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: [{ ...P_24H, startTime: '08:00', endTime: '08:00' }, P_DAY_12, P_NIGHT_12, P_ON_CALL, P_LEAVE],
  },

  // Güvenlik & Kamu
  {
    id: 'sec_police',
    sector: 'security',
    labelKey: 'sector.templates.sec_police',
    isHazardDefault: true,
    defaultCycleId: '12_24_12_48',
    shifts: SECURITY_12_SHIFTS,
  },
  {
    id: 'sec_gendarmerie',
    sector: 'security',
    labelKey: 'sector.templates.sec_gendarmerie',
    isHazardDefault: true,
    defaultCycleId: '12_24_12_48',
    shifts: SECURITY_12_SHIFTS,
  },
  {
    id: 'sec_private',
    sector: 'security',
    labelKey: 'sector.templates.sec_private',
    isHazardDefault: false,
    defaultCycleId: '12_36',
    shifts: SECURITY_12_SHIFTS,
  },
  {
    id: 'sec_fire',
    sector: 'security',
    labelKey: 'sector.templates.sec_fire',
    isHazardDefault: true,
    defaultCycleId: '24_72',
    shifts: FIRE_24_SHIFTS,
  },

  // Sanayi & Hizmet
  {
    id: 'ind_factory3',
    sector: 'industry',
    labelKey: 'sector.templates.ind_factory3',
    isHazardDefault: false,
    defaultCycleId: '2g_2a_2n_2off',
    shifts: FACTORY_3_SHIFTS,
  },
  {
    id: 'ind_aviation',
    sector: 'industry',
    labelKey: 'sector.templates.ind_aviation',
    isHazardDefault: false,
    defaultCycleId: '12_36',
    shifts: [P_DAY_12, P_EVENING_8, P_NIGHT_12, P_ON_CALL, P_LEAVE],
  },
  {
    id: 'ind_callcenter',
    sector: 'industry',
    labelKey: 'sector.templates.ind_callcenter',
    isHazardDefault: false,
    defaultCycleId: '5_2',
    shifts: FACTORY_3_SHIFTS,
  },
];

export const CYCLE_PRESETS: CyclePreset[] = [
  {
    id: '24_72',
    labelKey: 'individual.cycle.preset_24_72',
    pattern: ['24h', null, null, null],
  },
  {
    id: '12_36',
    labelKey: 'individual.cycle.preset_12_36',
    pattern: ['day', 'night', null, null],
  },
  {
    id: '2g_2a_2n_2off',
    labelKey: 'individual.cycle.preset_2g_2a_2n_2off',
    pattern: ['day', 'day', 'evening', 'evening', 'night', 'night', null, null],
  },
  {
    id: '12_24_12_48',
    labelKey: 'individual.cycle.preset_12_24_12_48',
    pattern: ['day', null, 'night', null, null],
  },
  {
    id: '5_2',
    labelKey: 'individual.cycle.preset_5_2',
    pattern: ['day', 'day', 'day', 'day', 'day', null, null],
  },
];

export const DEFAULT_TEMPLATE_ID = 'health_anesthesia';

export function getSectorTemplate(id?: string | null): SectorTemplate {
  return SECTOR_TEMPLATES.find((x) => x.id === id) ?? SECTOR_TEMPLATES[0];
}

export function findShiftPreset(template: SectorTemplate, type: ShiftType): ShiftPreset {
  const exact = template.shifts.find((s) => s.type === type);
  if (exact) return exact;
  switch (type) {
    case '24h':
      return P_24H;
    case 'day':
      return P_DAY_8;
    case 'evening':
      return P_EVENING_8;
    case 'night':
      return P_NIGHT_8;
    case 'on_call':
      return P_ON_CALL;
    case 'leave':
      return P_LEAVE;
    default:
      return {
        type: 'off',
        shortCode: '—',
        labelKey: 'shift.off',
        shortLabelKey: 'shift.offShort',
        startTime: '00:00',
        endTime: '00:00',
        hours: 0,
        color: '#2A2A2E',
        textColor: '#9A978F',
      };
  }
}
