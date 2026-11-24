/** Denge — adalet görünür olsun (maket S.stats). */
import { useRouter } from 'expo-router';
import { CalendarDays, Check, ChevronLeft, TriangleAlert, Users } from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { Animated, ScrollView, View } from 'react-native';
import type { PersonStats } from '../core/types';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { usePlanContext, useStats } from '../store/hooks';
import { initials } from '../store/planning';
import { Button, DUR_OPEN, EASE_OPEN, Header, ICON, IconButton, IconTile, List, Muted, Screen, SectionLabel, T, useNative, useReduceMotion } from '../ui/kit';
import { fmtMonth } from '../ui/format';
import { useTheme } from '../ui/theme';
import { visibleEarnings } from '../features/pay/earnings';
import { HoursList } from '../features/pay/HoursCard';
import { useMonthHours, usePayRates, useViewer } from '../features/pay/hooks';

const BAR_H = 80;

function BarItem({ value, max, label, hi }: { value: number; max: number; label: string; hi: boolean }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const target = Math.max(6 / BAR_H, value / Math.max(max, 1));
  const [s] = useState(() => new Animated.Value(reduced ? target : 0));
  useEffect(() => {
    if (reduced) s.setValue(target);
    else Animated.timing(s, { toValue: target, duration: DUR_OPEN, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  }, [target, reduced, s]);
  return (
    <View style={{ alignItems: 'center', width: 28 }} accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={{ height: BAR_H, justifyContent: 'flex-end' }}>
        <Animated.View
          style={{
            width: 8,
            height: BAR_H,
            borderRadius: 4,
            backgroundColor: hi ? t.primary : t.surfaceAlt,
            transformOrigin: 'bottom',
            transform: [{ scaleY: s }],
            ...(hi ? { shadowColor: t.primary, shadowOpacity: 0.45, shadowRadius: 7, shadowOffset: { width: 0, height: 0 } } : {}),
          }}
        />
      </View>
      <T size={11} muted style={{ marginTop: 6 }}>
        {label}
      </T>
    </View>
  );
}

function Bars({ people, pick }: { people: PersonStats[]; pick: (p: PersonStats) => number }) {
  const vals = people.map(pick);
  const max = Math.max(...vals, 0);
  const row = (
    <View style={{ flexDirection: 'row', gap: 12, minHeight: 96, paddingTop: 12 }}>
      {people.map((p, i) => (
        <BarItem key={p.staffId} value={vals[i]} max={max} label={initials(p.name)} hi={max > 0 && vals[i] === max} />
      ))}
    </View>
  );
  return people.length > 10 ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {row}
    </ScrollView>
  ) : (
    row
  );
}

export default function BalanceScreen() {
  const t = useTheme();
  const router = useRouter();
  const { t: tr, locale } = useI18n();
  const year = useApp((s) => s.year);
  const month = useApp((s) => s.month);
  const plan = useApp((s) => s.plan);
  const settings = useApp((s) => s.settings);
  const ctx = usePlanContext();
  const stats = useStats(ctx);
  const viewer = useViewer();
  const rates = usePayRates();
  const hours = useMonthHours(plan);
  const hourRows = useMemo(() => visibleEarnings(hours, viewer), [hours, viewer]);
  const people = useMemo(() => (stats ? stats.persons.filter((p) => p.nobetCount > 0 || p.canNobet) : []), [stats]);

  const header = (
    <Header
      left={
        <>
          <IconButton label={tr('v3.common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/cizelge'))}>
            <ChevronLeft size={24} strokeWidth={ICON} color={t.text} />
          </IconButton>
          <T size={17} weight="700">
            {tr('v3.balance.title', { month: fmtMonth(year, month, locale) })}
          </T>
        </>
      }
    />
  );

  if (!plan.cells || !stats) {
    return (
      <Screen>
        {header}
        <Muted style={{ marginTop: 8, marginBottom: 16 }}>{tr('v3.balance.empty')}</Muted>
        <Button title={tr('v3.balance.create')} variant="secondary" onPress={() => router.push('/olustur')} />
      </Screen>
    );
  }

  const totals = people.map((p) => p.nobetCount);
  const maxT = Math.max(...totals, 0);
  const diff = people.length ? maxT - Math.min(...totals) : 0;
  const ok = diff <= 1;
  const restFg = t.cell.DINLENME.fg;
  const warnFg = t.cell.MESAI.fg;

  return (
    <Screen>
      {header}
      <View style={{ height: 8 }} />
      <List padded>
        <Muted>{tr('v3.balance.diff')}</Muted>
        <T size={40} weight="700" tabular style={{ marginTop: 4 }}>
          {diff}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
          {ok ? <Check size={14} strokeWidth={ICON} color={restFg} /> : <TriangleAlert size={14} strokeWidth={ICON} color={warnFg} />}
          <T size={13} color={ok ? restFg : warnFg}>
            {ok ? tr('v3.balance.equal') : tr('v3.balance.large')}
          </T>
        </View>
      </List>

      <List padded style={{ marginTop: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T size={16} weight="500">
            {tr('v3.balance.weekend')}
          </T>
          <IconTile tone="nobet">
            <CalendarDays size={16} strokeWidth={ICON} color={t.cell.NOBET.fg} />
          </IconTile>
        </View>
        <Muted>{tr('v3.balance.weekendSub', { state: settings.equalizeWeekend ? tr('v3.balance.on') : tr('v3.balance.off') })}</Muted>
        <Bars people={people} pick={(p) => p.weekendNobetCount} />
      </List>

      <List padded style={{ marginTop: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <T size={16} weight="500">
            {tr('v3.balance.total')}
          </T>
          <IconTile tone="mesai">
            <Users size={16} strokeWidth={ICON} color={t.cell.MESAI.fg} />
          </IconTile>
        </View>
        <Muted>{tr('v3.balance.totalSub', { min: totals.length ? Math.min(...totals) : 0, max: maxT })}</Muted>
        <Bars people={people} pick={(p) => p.nobetCount} />
      </List>

      {hourRows.length ? (
        <>
          <SectionLabel>{tr('v3.hours.title')}</SectionLabel>
          <HoursList rows={hourRows} rates={rates} />
        </>
      ) : null}

      <Muted style={{ marginTop: 14 }}>{tr('v3.balance.footer')}</Muted>
    </Screen>
  );
}
