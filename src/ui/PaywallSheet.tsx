import { Check, ShieldCheck } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useEntitlements } from '../hooks/useEntitlements';
import { useI18n } from '../i18n';
import { BILLING_PACKAGES, type BillingPackageId } from '../lib/billing';
import { triggerHaptic } from '../lib/haptics';
import { Badge, Button, Hairline, Notice, Sheet, T } from './kit';
import { radius, space, useTheme } from './theme';

export function PaywallSheet() {
  const t = useTheme();
  const { locale, currency, t: tr } = useI18n();
  const ent = useEntitlements();

  const [selected, setSelected] = useState<BillingPackageId>('pro_yearly');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const trialEndDate = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toLocaleDateString(locale === 'en' ? 'en-US' : 'tr-TR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }, [locale]);

  const activePkg = useMemo(
    () => BILLING_PACKAGES.find((p) => p.id === selected) ?? BILLING_PACKAGES[1],
    [selected],
  );

  const handlePurchase = async () => {
    triggerHaptic('light');
    setMsg(null);
    setBusy(true);
    try {
      await ent.purchase(selected);
      triggerHaptic('success');
    } catch (e) {
      setMsg({ tone: 'danger', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    triggerHaptic('light');
    setMsg(null);
    setBusy(true);
    try {
      const tier = await ent.restore();
      setMsg({ tone: 'success', text: tr('paywall.restored', { tier: tier.toUpperCase() }) });
      triggerHaptic('success');
    } catch (e) {
      setMsg({ tone: 'danger', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const features = [
    tr('paywall.featAi'),
    tr('paywall.featPdf'),
    tr('paywall.featTax'),
    tr('paywall.featTeam'),
  ];

  return (
    <Sheet
      visible={ent.paywallOpen}
      onClose={ent.closePaywall}
      title={tr('paywall.title')}
      footer={
        <>
          <Button
            title={tr('paywall.restore')}
            variant="ghost"
            disabled={busy}
            onPress={() => void handleRestore()}
          />
          <Button
            title={activePkg.hasFreeTrial ? tr('paywall.ctaTrial') : tr('paywall.ctaBuy')}
            variant="primary"
            loading={busy}
            onPress={() => void handlePurchase()}
          />
        </>
      }
    >
      {/* Editorial Bağlam & Şeffaf 7 Gün Ücretsiz Deneme + Kesin İptal Tarihi */}
      <View style={{ gap: 6 }}>
        <T size={13} muted style={{ lineHeight: 19 }}>
          {tr(`paywall.trigger_${ent.paywallTrigger}`)}
        </T>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 10,
            padding: space.md,
            borderRadius: radius.md,
            backgroundColor: t.surfaceAlt,
          }}
        >
          <View style={{ paddingTop: 1 }}>
            <ShieldCheck size={18} strokeWidth={1.5} color={t.primary} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <T size={13} weight="700" tabular color={t.text}>
              {tr('paywall.trialBanner', { date: trialEndDate })}
            </T>
            <T size={12} muted style={{ lineHeight: 17 }}>
              {tr('paywall.subtitle')}
            </T>
          </View>
        </View>
      </View>

      <Hairline />

      {/* Özellik Listesi — İnce 1.5px onay ikonları, sakin tipografi */}
      <View style={{ gap: 10 }}>
        {features.map((feat) => (
          <View key={feat} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Check size={16} strokeWidth={1.5} color={t.primary} />
            <T size={13.5} weight="500" style={{ flex: 1, lineHeight: 19 }}>
              {feat}
            </T>
          </View>
        ))}
      </View>

      <Hairline />

      {/* Editorial Plan Seçici — Parlak kenarlıklar yerine sakin 1px seçili yüzey ve tabular fiyatlar */}
      <View style={{ gap: 8 }}>
        {BILLING_PACKAGES.map((pkg) => {
          const active = pkg.id === selected;
          const price = currency === 'TRY' && locale === 'tr' ? pkg.priceTr : pkg.priceGlobal;
          return (
            <Pressable
              key={pkg.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                triggerHaptic('selection');
                setSelected(pkg.id);
              }}
              style={{
                minHeight: 52,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 14,
                paddingVertical: 11,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: active ? t.primary : t.border,
                backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                gap: 10,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
                <View
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? t.primary : t.textMuted,
                    backgroundColor: active ? t.primary : 'transparent',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {active ? <Check size={11} strokeWidth={1.5} color={t.onPrimary} /> : null}
                </View>
                <T size={14} weight={active ? '700' : '600'} color={active ? t.primary : t.text}>
                  {tr(pkg.periodKey)}
                </T>
                {pkg.badgeKey ? <Badge text={tr(pkg.badgeKey)} color={t.primary} bg={t.primarySoft} /> : null}
              </View>
              <T size={14.5} weight="700" tabular color={active ? t.primary : t.text}>
                {price}
              </T>
            </Pressable>
          );
        })}
      </View>

      {msg ? (
        <Notice tone={msg.tone}>
          <T size={12.5}>{msg.text}</T>
        </Notice>
      ) : null}
    </Sheet>
  );
}
