/** Kalite karnesi: çizelgenin kendisinden hesaplanır (hangi motor kurmuş olursa olsun). Saf fonksiyon. */
import { fairGroups } from '../../core/fairness';
import { gapConfig, staffGapRuns } from '../../core/gaps';
import { weekLimits } from '../../core/hours';
import type { Cells } from '../../core/types';
import { dayShortfall, type PlanContext } from '../../store/planning';
import { fairState } from './explainDay';

export interface Quality {
  /** nöbet – boş – nöbet (önceki ayın son günleri dahil) */
  gunAsiri: number;
  /** eşitlik grubunda en çok ile en az nöbet arasındaki fark (grup tek kişiyse null) */
  nobetRange: number | null;
  /** nöbet tutanlar arasında fazla mesai farkı (saat; grup tek kişiyse null) */
  overtimeRange: number | null;
  /** en uzun peş peşe boş gün */
  longestGap: number;
  blockLen: number;
  /** nöbet tutan kişi başına "blockLen gün ve üzeri boşluk" sayısı */
  blocks: { id: string; count: number }[];
  /** nöbet tutabilen kişi başına hafta sonu nöbeti */
  weekend: { id: string; count: number }[];
  /** haftalık düzen (kapalıysa null) */
  week: { shifts: number; duties: number; over: { id: string; count: number }[]; heavy: { id: string; count: number }[] } | null;
  /** istenen mesai sayısının altında kalan günler */
  shortDays: { day: number; want: number; got: number }[];
}

export function scheduleQuality(ctx: PlanContext, cells: Cells): Quality {
  const { calendar: cal, prev, settings, overrides } = ctx;
  const staff = ctx.staff.filter((s) => s.active && cells[s.id]);
  const ids = fairGroups(cal, staff, settings, prev, overrides).eq;
  const group = staff.filter((s) => ids.has(s.id));
  const isDuty = (id: string, d: number) => cells[id]?.[d]?.t === 'NOBET';

  let gunAsiri = 0;
  for (const s of staff) {
    for (let d = 1; d + 2 <= cal.daysInMonth; d++) if (isDuty(s.id, d) && isDuty(s.id, d + 2)) gunAsiri++;
    if (prev.nobetOnSecondLastDay.includes(s.id) && isDuty(s.id, 1)) gunAsiri++;
    if (prev.nobetOnLastDay.includes(s.id) && isDuty(s.id, 2)) gunAsiri++;
  }
  const counts = group.map((s) => cal.days.filter((d) => isDuty(s.id, d.day)).length);
  const gc = gapConfig(settings);
  const blockLen = gc.maxGap > 0 ? gc.maxGap : 4;
  let longestGap = 0;
  const blocks: Quality['blocks'] = [];
  for (const s of staff) {
    const runs = staffGapRuns(cal, s, cells, settings, prev, overrides);
    for (const r of runs) if (r.length > longestGap) longestGap = r.length;
    // İki görev arasındaki uzun boşluklar (ay başı/sonu ve izinle kesilenler sayılmaz)
    const worked = (d: number) => ['NOBET', 'MESAI'].includes(cells[s.id]?.[d]?.t ?? '');
    if (group.includes(s)) blocks.push({ id: s.id, count: runs.filter((r) => r.length >= blockLen && worked(r.from - 1) && worked(r.to + 1)).length });
  }
  const canDuty = staff.filter((s) => s.canNobet || !!overrides[s.id]?.days?.length || (overrides[s.id]?.count ?? 0) > 0);
  const weekend = canDuty.map((s) => ({ id: s.id, count: cal.days.filter((d) => (d.dow === 0 || d.dow === 6) && isDuty(s.id, d.day)).length }));
  const limit = weekLimits(settings);
  let week: Quality['week'] = null;
  if (limit.weekNobet) {
    week = { shifts: limit.weekMesai, duties: limit.weekNobet, over: [], heavy: [] };
    for (const s of group) {
      let shifts = 0;
      let duties = 0;
      let weekendDuty = false;
      let over = 0;
      let heavy = 0;
      for (const d of cal.days) {
        const t = cells[s.id]?.[d.day]?.t;
        if (t === 'MESAI') shifts++;
        if (t === 'NOBET') {
          duties++;
          if (d.dow === 0 || d.dow === 6) weekendDuty = true;
        }
        // hafta Pazar günü (ya da ayın son günü) kapanır
        if (d.dow === 0 || d.day === cal.daysInMonth) {
          if (shifts > limit.weekMesai || duties > limit.weekNobet) over++;
          if (weekendDuty && shifts > limit.weekMesai) heavy++;
          shifts = 0;
          duties = 0;
          weekendDuty = false;
        }
      }
      if (over) week.over.push({ id: s.id, count: over });
      if (heavy) week.heavy.push({ id: s.id, count: heavy });
    }
  }
  const shortDays = cal.days.flatMap((d) => {
    const short = dayShortfall(ctx, cells, d.day).mesai;
    return short > 0 ? [{ day: d.day, want: d.demand.mesai, got: d.demand.mesai - short }] : [];
  });
  return {
    gunAsiri,
    nobetRange: counts.length > 1 ? Math.max(...counts) - Math.min(...counts) : null,
    overtimeRange: group.length > 1 ? fairState(ctx, cells).range : null,
    longestGap,
    blockLen,
    blocks,
    weekend,
    week,
    shortDays,
  };
}
