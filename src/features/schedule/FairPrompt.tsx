/**
 * Elle değişiklikten sonra fazla mesailer eşitsizleştiyse sorar: "Eşitle" listeyi (elle yapılan değişikliği
 * koruyarak) yeniden kurar, "Böyle kalsın" hiçbir şeyi değiştirmez. Daha eşit liste yoksa eskisi geri gelir.
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import type { MonthPlan } from '../../core/types';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { shortName, type PlanContext } from '../../store/planning';
import { Button, Muted, ProgressBar, Sheet, T } from '../../ui/kit';
import { fairState, type FairState } from './explainDay';

const hours = (n: number) => String(Math.round(n * 100) / 100);

export function FairPrompt({ ctx, state, onClose }: { ctx: PlanContext; state: FairState | null; onClose: () => void }) {
  const { t: tr } = useI18n();
  const running = useApp((s) => s.generation.running);
  const fraction = useApp((s) => s.generation.fraction);
  const [busy, setBusy] = useState(false);
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');

  const equalize = async () => {
    if (!state) return;
    setBusy(true);
    const before: MonthPlan = useApp.getState().plan;
    const r = await useApp.getState().generate({ acceptClamp: true });
    const after = useApp.getState().plan;
    const now = r === 'ok' && after.cells ? fairState(ctx, after.cells).range : Infinity;
    setBusy(false);
    onClose();
    const toast = useApp.getState().showToast;
    if (now < state.range) {
      toast(tr(now === 0 ? 'v3.fair.done' : 'v3.fair.better', { range: hours(now) }), () => useApp.getState().savePlan(before));
      return;
    }
    // Bulunamadı, durduruldu ya da daha iyi değil: liste olduğu gibi kalır
    await useApp.getState().savePlan(before);
    useApp.setState({ showNotes: false });
    toast(tr('v3.fair.none'));
  };

  return (
    <Sheet visible={!!state} onClose={() => (busy ? undefined : onClose())} closeLabel={tr('v3.common.close')}>
      {state ? (
        <View>
          <T size={20} weight="700">
            {tr('v3.fair.title')}
          </T>
          <Muted style={{ marginTop: 4, marginBottom: 10 }}>{tr('v3.fair.lead', { range: hours(state.range) })}</Muted>
          {state.people.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 32 }}>
              <T size={15}>{nameOf(p.id)}</T>
              <T size={15} weight={p.net === state.people[0].net ? '700' : '400'} tabular>
                {tr('v3.rules.hoursN', { n: hours(p.net) })}
              </T>
            </View>
          ))}
          {busy || running ? (
            <View style={{ marginTop: 16 }}>
              <ProgressBar value={fraction} />
              <Muted style={{ marginTop: 8 }}>{tr('v3.fair.busy')}</Muted>
              <Button title={tr('v3.build.stop')} variant="secondary" style={{ marginTop: 8 }} onPress={() => useApp.getState().cancelGeneration()} />
            </View>
          ) : (
            <View style={{ marginTop: 16 }}>
              <Button title={tr('v3.fair.yes')} onPress={() => void equalize()} />
              <Button title={tr('v3.fair.no')} variant="secondary" style={{ marginTop: 8 }} onPress={onClose} />
              <Muted style={{ marginTop: 8 }}>{tr('v3.fair.note')}</Muted>
            </View>
          )}
        </View>
      ) : null}
    </Sheet>
  );
}
