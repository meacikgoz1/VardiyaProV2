import { useRouter } from 'expo-router';
import { ChevronRight, SlidersHorizontal } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { useReadOnly } from '../store/cloudStore';
import { useMonthPlan } from '../store/hooks';
import { initials, todayAssignments } from '../store/planning';
import { Avatar, Button, Gap, Header, ICON, IconButton, List, LogoMark, Muted, Pill, Row, RowText, Screen, SectionLabel, T, Title } from '../ui/kit';
import { useTheme } from '../ui/theme';
import { fmtDayLong, fmtMonth } from '../ui/format';

export default function TodayScreen() {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const swaps = useApp((s) => s.swaps.length);

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const cur = useMonthPlan(y, m);
  const next = useMonthPlan(ny, nm);

  const active = React.useMemo(() => staff.filter((s) => s.active), [staff]);
  const today = React.useMemo(() => todayAssignments(cur, active, d), [cur, active, d]);
  const hasCur = !!cur?.cells;
  const hasNext = !!next?.cells;

  const create = (yy: number, mm: number) => {
    useApp.getState().setMonth(yy, mm);
    router.push('/olustur');
  };

  const buildBlock = (yy: number, mm: number) => (
    <List padded style={{ marginBottom: 4 }}>
      <T size={16} weight="500">
        {tr('v3.today.notReady', { month: fmtMonth(yy, mm, locale) })}
      </T>
      <Muted style={{ marginTop: 4, marginBottom: 14 }}>{tr('v3.today.notReadyHint', { count: active.length })}</Muted>
      <Button title={tr('v3.today.create', { month: fmtMonth(yy, mm, locale) })} onPress={() => create(yy, mm)} />
    </List>
  );

  const readOnly = useReadOnly();
  let block: React.ReactNode = null;
  if (readOnly) {
    // Personel cihazı: çizelgeyi yönetici kurar ve yayınlar
  } else if (active.length === 0) {
    block = (
      <List padded>
        <T size={16} weight="500">
          {tr('v3.today.emptyTitle')}
        </T>
        <Muted style={{ marginTop: 4, marginBottom: 14 }}>{tr('v3.today.emptyHint')}</Muted>
        <Button title={tr('v3.today.emptyCta')} onPress={() => router.replace('/ekip')} />
      </List>
    );
  } else if (cur !== undefined && !hasCur) {
    block = buildBlock(y, m);
  } else if (cur !== undefined && d >= 15 && next !== undefined && !hasNext) {
    block = buildBlock(ny, nm);
  }

  return (
    <Screen>
      <Header
        left={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <LogoMark />
            <T size={17} weight="600" numberOfLines={1}>
              {settings.unitName.trim() || tr('v3.today.unitFallback')}
            </T>
          </View>
        }
        right={
          <IconButton label={tr('v3.common.settings')} onPress={() => router.push('/ayarlar')}>
            <SlidersHorizontal size={22} strokeWidth={ICON} color={th.text} />
          </IconButton>
        }
      />
      <Title>{fmtDayLong(y, m, d, locale)}</Title>
      {block}

      {active.length > 0 ? (
        <>
          <SectionLabel first={!block}>{tr('v3.today.onDuty')}</SectionLabel>
          {hasCur ? (
            <List>
              {today.nobet.map((s) => (
                <Row key={s.id}>
                  <Avatar text={initials(s.name)} />
                  <RowText title={s.name} sub={tr('v3.today.dutyTime', { start: settings.nobetStart })} />
                  <Pill tone="nobet">{tr('v3.cell.NOBET')}</Pill>
                </Row>
              ))}
              <Row onPress={() => router.replace('/cizelge')} label={tr('v3.today.onMesai', { count: today.mesai.length })}>
                <RowText
                  title={tr('v3.today.onMesai', { count: today.mesai.length })}
                  sub={`${settings.mesaiStart} – ${settings.mesaiEnd}`}
                  titleSize={15}
                />
                <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
              </Row>
            </List>
          ) : (
            <Muted>{tr('v3.today.noPlan')}</Muted>
          )}
        </>
      ) : null}

      {swaps > 0 ? (
        <>
          <SectionLabel>{tr('v3.today.pending')}</SectionLabel>
          <List>
            <Row onPress={() => router.replace('/talepler')} label={tr('v3.today.swaps', { count: swaps })}>
              <RowText title={tr('v3.today.swaps', { count: swaps })} titleSize={15} />
              <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
            </Row>
          </List>
        </>
      ) : null}
      <Gap h={8} />
    </Screen>
  );
}
