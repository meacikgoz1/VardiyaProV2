/**
 * Paywall — yalnızca doğal ödeme anlarında açılır (bkz. policy.ts). Baskı yok: geri sayım yok,
 * sahte aciliyet yok, "Şimdi değil" her zaman görünür.
 */
import { Check } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { Alert, Button, ICON, LinkButton, Muted, Pill, Row, RowText, Segmented, Sheet, T } from '../../ui/kit';
import { fmtMonth } from '../../ui/format';
import { Collapsible } from '../../ui/Collapsible';
import { useTheme } from '../../ui/theme';
import { useBilling } from './billingStore';
import { recommendedTier, SEAT_LIMIT, type Period, type Tier } from './policy';

export function PaywallHost() {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const req = useBilling((s) => s.paywall);
  const offers = useBilling((s) => s.offers);
  const mode = useBilling((s) => s.mode);
  const busy = useBilling((s) => s.busy);
  const error = useBilling((s) => s.error);
  const activeStaff = useApp((s) => s.staff.filter((x) => x.active).length);
  const [tier, setTier] = useState<Exclude<Tier, 'free'>>('small');
  const [period, setPeriod] = useState<Period>('yearly');

  // Yeni istek açılınca önerilen paket ve yıllık seçili başlar (efekt yerine render sırasında)
  const [seen, setSeen] = useState(req);
  if (req !== seen) {
    setSeen(req);
    if (req) {
      setTier(req.verdict === 'needsBiggerPlan' ? 'unit' : recommendedTier(activeStaff));
      setPeriod('yearly');
    }
  }

  const options = useMemo(() => offers.filter((o) => o.tier === tier).sort((a) => (a.period === 'yearly' ? -1 : 1)), [offers, tier]);
  const selected = options.find((o) => o.period === period) ?? options[0];

  const close = () => useBilling.getState().closePaywall();
  return (
    <Sheet visible={!!req} onClose={close} closeLabel={tr('v3.common.close')}>
      {req ? body() : null}
    </Sheet>
  );

  function body() {
    if (!req) return null;
    const [y, m] = req.monthId.split('-').map(Number);
    const title =
      req.verdict === 'needsBiggerPlan'
        ? tr('v3.paywall.titleBigger')
        : req.moment === 'browse'
          ? tr('v3.paywall.titleBrowse')
          : req.moment === 'generate'
            ? tr('v3.paywall.titleGenerate', { month: fmtMonth(y, m, locale) })
            : req.moment === 'export'
              ? tr('v3.paywall.titleExport')
              : tr('v3.paywall.titleSwap');
    const lead =
      req.moment === 'browse'
        ? tr('v3.paywall.leadBrowse')
        : req.verdict === 'needsBiggerPlan'
          ? tr('v3.paywall.leadBigger', { count: activeStaff })
          : tr('v3.paywall.lead');

    return (
      <>
        <T size={20} weight="700" style={{ marginBottom: 6 }}>
          {title}
        </T>
        <Muted style={{ marginBottom: 14 }}>{lead}</Muted>
        <Segmented
          options={
            // Ekibe yetmeyen paket seçilemez
            activeStaff > SEAT_LIMIT.small
              ? [{ value: 'unit', label: tr('v3.paywall.unit') }]
              : [
                  { value: 'small', label: tr('v3.paywall.small') },
                  { value: 'unit', label: tr('v3.paywall.unit') },
                ]
          }
          value={tier}
          onChange={setTier}
        />
        {/* Von Restorff: önerilen (yıllık) seçenek tek vurguyla öne çıkar, diğeri nötr kalır */}
        <View style={{ gap: 8, marginTop: 4 }}>
          {options.map((o) => {
            const on = selected?.id === o.id;
            const rec = o.period === 'yearly';
            return (
              <View
                key={o.id}
                style={{
                  borderRadius: 14,
                  overflow: 'hidden',
                  borderWidth: rec ? 1.5 : 1,
                  borderColor: rec ? th.primary : th.border,
                  backgroundColor: rec ? th.primarySoft : th.surface,
                }}
              >
                <Row onPress={() => setPeriod(o.period)} label={tr(`v3.paywall.${o.period}`)}>
                  <View style={{ width: 22, alignItems: 'center' }}>{on ? <Check size={18} strokeWidth={ICON} color={th.primary} /> : null}</View>
                  <RowText title={tr(`v3.paywall.${o.period}`)} sub={tr(`v3.paywall.${o.period}Price`, { price: o.price })} titleSize={15} />
                  {rec ? <Pill tone="accent">{tr('v3.paywall.recommended')}</Pill> : null}
                </Row>
              </View>
            );
          })}
        </View>
        <Muted style={{ marginTop: 8 }}>{tr('v3.paywall.limits')}</Muted>
        <View style={{ marginTop: 14, gap: 6 }}>
          <T size={13} weight="600" color={th.textMuted}>
            {tr('v3.paywall.includesTitle')}
          </T>
          {(['inc1', 'inc2', 'inc3'] as const).map((k) => (
            <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Check size={16} strokeWidth={ICON} color={th.success} />
              <T size={14}>{tr(`v3.paywall.${k}`)}</T>
            </View>
          ))}
        </View>
        {mode === 'sandbox' ? (
          <View style={{ marginTop: 12 }}>
            <Alert tone="info">{tr('v3.paywall.sandbox')}</Alert>
          </View>
        ) : null}
        {error ? (
          <View style={{ marginTop: 12 }}>
            <Alert tone="bad">{tr('v3.paywall.error', { message: error })}</Alert>
          </View>
        ) : null}
        <View style={{ marginTop: 16, gap: 4 }}>
          <Button
            title={busy ? tr('v3.paywall.busy') : tr('v3.paywall.cta')}
            disabled={busy || !selected}
            onPress={() => selected && void useBilling.getState().purchase(selected.id)}
          />
          <Button title={tr('v3.paywall.notNow')} variant="ghost" onPress={close} />
        </View>
        {mode === 'store' ? <LinkButton title={tr('v3.paywall.restore')} onPress={() => void useBilling.getState().restore()} /> : null}
        <Collapsible title={tr('v3.paywall.faqTitle')}>
          {(['faq1', 'faq2', 'faq3'] as const).map((k) => (
            <View key={k} style={{ marginBottom: 10 }}>
              <T size={14} weight="600">
                {tr(`v3.paywall.${k}q`)}
              </T>
              <Muted style={{ marginTop: 2 }}>{tr(`v3.paywall.${k}a`)}</Muted>
            </View>
          ))}
        </Collapsible>
        <Muted style={{ marginTop: 8 }}>{tr('v3.paywall.footer')}</Muted>
      </>
    );
  }
}
