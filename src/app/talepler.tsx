import { ArrowLeftRight, Check, TriangleAlert } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';
import { CloudRequestsList } from '../features/requests/CloudRequests';
import { useBilling } from '../features/billing/billingStore';
import { useI18n } from '../i18n';
import { useCloud } from '../store/cloudStore';
import { commitCells, useApp, type SwapRequest } from '../store/appStore';
import { usePlanContext } from '../store/hooks';
import { previewExchange } from '../store/planning';
import { fmtDayShort } from '../ui/format';
import { Alert, Button, Header, ICON, List, Muted, Screen, T, Title } from '../ui/kit';
import { useTheme } from '../ui/theme';

function SwapCard({ swap }: { swap: SwapRequest }) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const staff = useApp((s) => s.staff);
  const plan = useApp((s) => s.plan);
  const ctx = usePlanContext();

  const [yy, mm] = swap.monthId.split('-').map(Number);
  const a = staff.find((s) => s.id === swap.aStaffId);
  const b = staff.find((s) => s.id === swap.bStaffId);
  const typeOf = (id: string, day: number) => {
    const c = plan.cells?.[id]?.[day]?.t;
    return c === 'NOBET' || c === 'MESAI' ? tr(`v3.cell.${c}`) : '';
  };
  const label = (id: string, day: number) =>
    tr('v3.requests.gives', { date: fmtDayShort(yy, mm, day, locale), type: typeOf(id, day) }).replace(/\s+/g, ' ').trim();

  const loaded = swap.monthId === plan.id && !!plan.cells && !!a && !!b;
  const preview = loaded ? previewExchange(ctx, plan.cells!, swap.aStaffId, swap.aDay, swap.bStaffId, swap.bDay) : null;

  const reject = async () => {
    const st = useApp.getState();
    await st.removeSwap(swap.id);
    st.showToast(tr('v3.requests.rejected'), () => useApp.getState().restoreSwap(swap));
  };
  const approve = async () => {
    if (!preview || preview.level === 'legal') return;
    if (!(await useBilling.getState().requestAccess('swapApproval', swap.monthId))) return;
    const prev = await commitCells(preview.cells);
    const st = useApp.getState();
    await st.removeSwap(swap.id);
    st.showToast(tr('v3.requests.approved'), async () => {
      await useApp.getState().savePlan(prev);
      await useApp.getState().restoreSwap(swap);
    });
  };

  return (
    <List padded style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <T size={15} weight="500" numberOfLines={1}>
            {a?.name ?? '?'}
          </T>
          <T size={13} muted tabular style={{ marginTop: 2 }}>
            {label(swap.aStaffId, swap.aDay)}
          </T>
        </View>
        <ArrowLeftRight size={18} strokeWidth={ICON} color={th.textMuted} />
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          <T size={15} weight="500" numberOfLines={1}>
            {b?.name ?? '?'}
          </T>
          <T size={13} muted tabular style={{ marginTop: 2, textAlign: 'right' }}>
            {label(swap.bStaffId, swap.bDay)}
          </T>
        </View>
      </View>
      <View style={{ marginBottom: 12 }}>
        {!preview ? (
          <Muted>{tr('v3.requests.openMonth')}</Muted>
        ) : preview.level === 'ok' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Check size={14} strokeWidth={ICON} color={th.cell.DINLENME.fg} />
            <T size={13} color={th.cell.DINLENME.fg}>
              {tr('v3.requests.ok')}
            </T>
          </View>
        ) : preview.level === 'preference' ? (
          <Alert tone="soft" icon={(c) => <TriangleAlert size={16} strokeWidth={ICON} color={c} />}>
            {tr('v3.requests.preference')}
          </Alert>
        ) : (
          <Alert tone="bad" icon={(c) => <TriangleAlert size={16} strokeWidth={ICON} color={c} />}>
            {tr('v3.requests.legal')}
          </Alert>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button flex variant="secondary" title={tr('v3.requests.reject')} onPress={reject} />
        <Button flex title={tr('v3.requests.approve')} onPress={approve} disabled={!preview || preview.level === 'legal'} />
      </View>
    </List>
  );
}

export default function RequestsScreen() {
  const { t: tr } = useI18n();
  const swaps = useApp((s) => s.swaps);
  const linked = useCloud((s) => !!s.link);

  return (
    <Screen>
      <Header
        left={
          <T size={17} weight="700">
            {tr('v3.tabs.requests')}
          </T>
        }
      />
      {linked ? (
        <CloudRequestsList />
      ) : swaps.length === 0 ? (
        <>
          <Title style={{ marginBottom: 8 }}>{tr('v3.requests.noneTitle')}</Title>
          <Muted>{tr('v3.requests.noneHint')}</Muted>
        </>
      ) : (
        <>
          <Title>{tr('v3.requests.waiting', { count: swaps.length })}</Title>
          {swaps.map((s) => (
            <SwapCard key={s.id} swap={s} />
          ))}
          <Muted>{tr('v3.requests.footer')}</Muted>
        </>
      )}
    </Screen>
  );
}
