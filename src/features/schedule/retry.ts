/** "Dene" ve "Bunu seç": değişikliği uygulayıp yeniden oluşturur; olmazsa ya da geri alınırsa eski hâl döner. */
import type { StageKey } from '../../core/types';
import type { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { shortName } from '../../store/planning';
import { unlockDays, withoutPins, withoutRequestDays, withoutWeekly, type Change } from './suggest';

export async function applyAndRegenerate(change: Change, tr: ReturnType<typeof useI18n>['t']): Promise<void> {
  const st = useApp.getState();
  if (st.generation.running) return;
  const planBefore = st.plan;
  const person = st.staff.find((s) => s.id === change.staffId);
  if (!person) return;
  const restore = async () => {
    if (change.kind === 'request' || change.kind === 'weekly') await useApp.getState().saveStaff(person);
    await useApp.getState().savePlan(planBefore);
  };

  if (change.kind === 'request') await st.saveStaff(withoutRequestDays(person, planBefore.year, planBefore.month, change.days));
  if (change.kind === 'weekly') await st.saveStaff(withoutWeekly(person, change));
  if (change.kind === 'pin') await st.setPinnedDays(change.staffId, withoutPins(planBefore.nobetOverrides ?? {}, change), change.duty);
  if (change.kind === 'lock' || change.kind === 'pin') {
    const p = useApp.getState().plan;
    if (p.cells) await useApp.getState().savePlan({ ...p, cells: unlockDays(p.cells, change.staffId, change.days) });
  }
  // Eksik gün izni önceki oluşturmada verildiyse yeniden sorulmaz
  const r = await useApp.getState().generate({ acceptClamp: !!planBefore.buildNotes?.some((n) => n.kind === 'clamp') });
  if (r !== 'ok') {
    await restore();
    useApp.getState().showToast(tr('v3.engine.tryFailed'));
    return;
  }
  useApp.setState({ showNotes: false });
  useApp.getState().showToast(tr('v3.engine.tried', { name: shortName(person.name) }), restore);
}

export async function choosePriority(order: StageKey[] | undefined): Promise<void> {
  const st = useApp.getState();
  if (st.generation.running) return;
  const before = st.plan;
  await st.savePlan({ ...before, priority: order });
  const r = await useApp.getState().generate({ acceptClamp: true });
  if (r !== 'ok') await useApp.getState().savePlan(before);
  else useApp.setState({ showNotes: false });
}
