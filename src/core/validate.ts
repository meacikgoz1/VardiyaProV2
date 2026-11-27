import { computeBlocks, weeklyBlocks } from './calendar';
import { gapConfig, staffGapRuns } from './gaps';
import type {
  Cells,
  CellType,
  MonthCalendar,
  NobetOverrides,
  PrevMonthInfo,
  Settings,
  Staff,
  Violation,
} from './types';

const isWork = (t: CellType | undefined): boolean => t === 'NOBET' || t === 'MESAI';

/**
 * Bağımsız kural denetleyicisi. Çözücüden (solver) bağımsızdır; çizelgenin
 * sert/yumuşak kural ihlallerini listeler.
 */
export function validateSchedule(
  cal: MonthCalendar,
  staff: Staff[],
  cells: Cells,
  settings: Settings,
  prev: PrevMonthInfo,
  /** Bu ay için kişiye özel nöbet isteği: count > 0 ya da days içeren kişi o ay nöbet tutabilir. */
  nobetOverrides: NobetOverrides = {},
): Violation[] {
  const out: Violation[] = [];
  const N = cal.daysInMonth;
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  const dateStr = (day: number) => `${pad(day)}.${pad(cal.month)}.${cal.year}`;
  const type = (id: string, day: number): CellType | undefined => cells[id]?.[day]?.t;

  const staffById = new Map(staff.map((s) => [s.id, s]));

  // Listede olmayan veya pasif personele yazılmış görevler
  for (const id of Object.keys(cells)) {
    const s = staffById.get(id);
    if (s && s.active !== false) continue;
    const label = s ? s.name : `Bilinmeyen personel (${id})`;
    for (let d = 1; d <= N; d++) {
      if (isWork(type(id, d))) {
        out.push({
          code: 'INACTIVE_STAFF',
          severity: 'hard',
          staffId: id,
          day: d,
          message: `${label}, ${dateStr(d)} tarihinde ${s ? 'pasif personel' : 'personel listesinde olmadığı halde'} görevlendirilmiş.`,
        });
      }
    }
  }

  const active = staff.filter((s) => s.active !== false);

  for (const s of active) {
    const blocks = computeBlocks(s, cal, prev);

    for (let d = 1; d <= N; d++) {
      const t = type(s.id, d);
      const work = isWork(t);

      const ov = nobetOverrides[s.id];
      const ovAllows = !!ov && ((ov.count ?? 0) > 0 || !!ov.days?.includes(d));
      if (t === 'NOBET' && !s.canNobet && !ovAllows) {
        out.push({
          code: 'NOBET_NOT_ALLOWED',
          severity: 'hard',
          staffId: s.id,
          day: d,
          message: `${s.name}, ${dateStr(d)} tarihinde nöbet tutamayan personel olduğu halde nöbete yazılmış.`,
        });
      }

      if (work) {
        const b = blocks.byDay[d];
        if (b === 'IZIN') {
          out.push({
            code: 'WORK_ON_LEAVE',
            severity: 'hard',
            staffId: s.id,
            day: d,
            message: `${s.name}, ${dateStr(d)} tarihinde yıllık izinli olduğu halde görevlendirilmiş.`,
          });
        } else if (b === 'IZIN_HS') {
          out.push({
            code: 'WORK_ON_LEAVE_WEEKEND',
            severity: 'hard',
            staffId: s.id,
            day: d,
            message: `${s.name}, ${dateStr(d)} tarihinde izin öncesi/sonrası hafta sonu olduğu halde görevlendirilmiş.`,
          });
        } else if (b === 'ISTEK') {
          out.push({
            code: 'WORK_ON_REQUEST',
            severity: 'hard',
            staffId: s.id,
            day: d,
            message: `${s.name}, ${dateStr(d)} tarihinde boş gün isteği olduğu halde görevlendirilmiş.`,
          });
        }
      }
      const weekly = work && (blocks.byDay[d] === 'HAFTALIK' || (t === 'NOBET' && weeklyBlocks(s, cal.days[d - 1].date, 'weeklyNoNobet')));
      if (weekly) {
        out.push({
          code: 'WORK_ON_WEEKLY',
          severity: 'hard',
          staffId: s.id,
          day: d,
          message: `${s.name}, ${dateStr(d)} tarihinde haftalık kuralına rağmen ${t === 'NOBET' ? 'nöbete' : 'mesaiye'} yazılmış.`,
        });
      }

      if (!weekly && ((t === 'NOBET' && blocks.noNobet?.[d]) || (t === 'MESAI' && blocks.noMesai?.[d]))) {
        out.push({
          code: 'WORK_ON_LEAVE_WEEKEND',
          severity: 'hard',
          staffId: s.id,
          day: d,
          message: `${s.name}, ${dateStr(d)} tarihinde izin çevresi kuralı nedeniyle ${t === 'NOBET' ? 'nöbete' : 'mesaiye'} yazılamaz.`,
        });
      }

      if (t === 'NOBET') {
        // Nöbet sonrası dinlenme: bitiş günü tamamen boş olmalı
        if (d < N && isWork(type(s.id, d + 1))) {
          out.push({
            code: 'REST_AFTER_NOBET',
            severity: 'hard',
            staffId: s.id,
            day: d + 1,
            message: `${s.name}, ${dateStr(d)} tarihindeki nöbetin ertesi günü (${dateStr(d + 1)}) dinlenmesi gerekirken görevlendirilmiş.`,
          });
        }
        // Ertesi gün (veya sonraki ayın 1'i) izin/istek ise nöbet başlatılamaz
        if (d < N) {
          const nb = blocks.byDay[d + 1];
          if (nb === 'IZIN' || (nb === 'IZIN_HS' && !settings.nobetBeforeLeaveWeekend) || nb === 'ISTEK') {
            out.push({
              code: 'NOBET_INTO_BLOCKED',
              severity: 'hard',
              staffId: s.id,
              day: d,
              message: `${s.name}, ${dateStr(d)} tarihinde nöbet tutuyor ancak nöbetin bittiği gün (${dateStr(d + 1)}) izin/istek nedeniyle müsait değil.`,
            });
          }
        } else if (blocks.nextMonthFirstDayBlocked && !(settings.nobetBeforeLeaveWeekend && blocks.nextMonthFirstDayLeaveWeekend)) {
          out.push({
            code: 'NOBET_INTO_BLOCKED',
            severity: 'hard',
            staffId: s.id,
            day: d,
            message: `${s.name}, ayın son günü (${dateStr(d)}) nöbet tutuyor ancak nöbetin bittiği sonraki ayın 1. günü izin/istek nedeniyle müsait değil.`,
          });
        }
        // Gün aşırı (yumuşak)
        if (d + 2 <= N && type(s.id, d + 2) === 'NOBET') {
          out.push({
            code: 'GUN_ASIRI',
            severity: settings.gunAsiriMode === 'hard' ? 'hard' : 'soft',
            staffId: s.id,
            day: d + 2,
            message: `${s.name}, ${dateStr(d)} ve ${dateStr(d + 2)} tarihlerinde gün aşırı nöbet tutuyor.`,
          });
        }
      }
    }

    // Ay sınırı: önceki ayın son gününde nöbet tutanlar
    if (prev.nobetOnLastDay.includes(s.id)) {
      if (isWork(type(s.id, 1))) {
        out.push({
          code: 'REST_AFTER_NOBET',
          severity: 'hard',
          staffId: s.id,
          day: 1,
          message: `${s.name}, önceki ayın son günündeki nöbetin ertesi günü (${dateStr(1)}) dinlenmesi gerekirken görevlendirilmiş.`,
        });
      }
      if (N >= 2 && type(s.id, 2) === 'NOBET') {
        out.push({
          code: 'GUN_ASIRI',
          severity: settings.gunAsiriMode === 'hard' ? 'hard' : 'soft',
          staffId: s.id,
          day: 2,
          message: `${s.name}, önceki ayın son günü ve ${dateStr(2)} tarihinde gün aşırı nöbet tutuyor.`,
        });
      }
    }
    if (prev.nobetOnSecondLastDay.includes(s.id) && type(s.id, 1) === 'NOBET') {
      out.push({
        code: 'GUN_ASIRI',
        severity: settings.gunAsiriMode === 'hard' ? 'hard' : 'soft',
        staffId: s.id,
        day: 1,
        message: `${s.name}, önceki ayın sondan bir önceki günü ve ${dateStr(1)} tarihinde gün aşırı nöbet tutuyor.`,
      });
    }
  }

  // En uzun ardışık boşluk
  const gc = gapConfig(settings);
  if (gc.maxGap > 0) {
    for (const s of active) {
      for (const r of staffGapRuns(cal, s, cells, settings, prev, nobetOverrides)) {
        if (r.length <= gc.maxGap) continue;
        const fromTxt = r.length > r.to - r.from + 1 ? `önceki ayın son günü – ${dateStr(r.to)}` : `${dateStr(r.from)} – ${dateStr(r.to)}`;
        out.push({
          code: 'LONG_GAP',
          severity: gc.hard ? 'hard' : 'soft',
          staffId: s.id,
          day: r.from,
          message: `${s.name}, ${fromTxt} arasında ${r.length} gün üst üste görevsiz (en fazla ${gc.maxGap} gün olmalı).`,
        });
      }
    }
  }

  // Günlük ihtiyaç
  for (const di of cal.days) {
    const d = di.day;
    let nobet = 0;
    let mesai = 0;
    for (const s of active) {
      const t = type(s.id, d);
      if (t === 'NOBET') nobet++;
      else if (t === 'MESAI') mesai++;
    }
    if (nobet !== di.demand.nobet) {
      out.push({
        code: 'DEMAND_NOBET',
        severity: 'hard',
        day: d,
        message: `${dateStr(d)} tarihinde ${di.demand.nobet} nöbetçi gerekirken ${nobet} nöbetçi yazılmış.`,
      });
    }
    if (settings.mesaiDemandMode === 'exact') {
      if (mesai !== di.demand.mesai) {
        out.push({
          code: 'DEMAND_MESAI',
          severity: 'hard',
          day: d,
          message: `${dateStr(d)} tarihinde tam ${di.demand.mesai} mesai personeli gerekirken ${mesai} yazılmış.`,
        });
      }
    } else {
      if (mesai < di.demand.mesai) {
        out.push({
          code: 'DEMAND_MESAI',
          severity: 'hard',
          day: d,
          message: `${dateStr(d)} tarihinde en az ${di.demand.mesai} mesai personeli gerekirken ${mesai} yazılmış.`,
        });
      } else if (di.targetHours === 0 && mesai > di.demand.mesai) {
        out.push({
          code: 'DEMAND_MESAI',
          severity: 'hard',
          day: d,
          message: `${dateStr(d)} tarihi çalışma hedefi olmayan bir gün (hafta sonu/tatil); ihtiyaç ${di.demand.mesai} iken ${mesai} mesai yazılmış.`,
        });
      }
    }
  }

  return out;
}

export function hasHardViolations(v: Violation[]): boolean {
  return v.some((x) => x.severity === 'hard');
}
