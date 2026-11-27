/** "Gün aşırı: olmasın" iken sorulan soru: kaç tane gerektiği, bunun neden gerektiği ve bedeli. */
import type { Diagnosis } from '../../core/types';
import type { useI18n } from '../../i18n';

export function gunAsiriQuestion(d: Diagnosis, capHours: number, weekend: boolean, tr: ReturnType<typeof useI18n>['t']): string {
  const count = d.min ?? 0;
  if (!d.proven) return tr('v3.engine.askUnproven', { count });
  if (d.base === undefined || d.base >= count || (!capHours && !weekend)) return tr('v3.engine.askProven', { count });
  if (weekend) {
    const why = tr('v3.engine.askBalance', { count, base: d.base });
    if (d.looseHours === undefined) return why;
    // Mesai farkı sınırı kapalıysa saat bedeli anlamsızdır
    return `${why} ${capHours ? tr('v3.engine.askBalanceLoose', { hours: d.looseHours }) : tr('v3.engine.askWeekendLoose')}`;
  }
  const why = d.base === 0 ? tr('v3.engine.askCap', { count, cap: capHours }) : tr('v3.engine.askCapBase', { count, base: d.base, cap: capHours });
  return d.looseHours === undefined ? why : `${why} ${tr('v3.engine.askCapLoose', { hours: d.looseHours })}`;
}
