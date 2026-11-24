import { useRouter } from 'expo-router';
import { Check, ChevronRight, SlidersHorizontal } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { useReadOnly } from '../store/cloudStore';
import { useMonthPlan } from '../store/hooks';
import { initials, todayAssignments } from '../store/planning';
import { Avatar, Button, Gap, Header, ICON, IconButton, List, LogoMark, Muted, Pill, Row, RowText, Screen, SectionLabel, T, Title } from '../ui/kit';
import { useTheme } from '../ui/theme';
import type { CellType } from '../core/types';
import { fmtDayLong, fmtMonth } from '../ui/format';

// Örnek çizelge önizlemesi: 4 kişi × 7 gün (yalnızca görsel; harf ve renkler gerçek hücre tipleri)
const SAMPLE: CellType[][] = [
  ['NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET', 'DINLENME', 'MESAI'],
  ['MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET', 'DINLENME'],
  ['MESAI', 'MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI', 'NOBET'],
  ['IZIN', 'IZIN', 'MESAI', 'NOBET', 'DINLENME', 'MESAI', 'MESAI'],
];
const SAMPLE_PEOPLE = ['AK', 'MT', 'SE', 'CY'];

function SamplePreview() {
  const th = useTheme();
  const { t: tr } = useI18n();
  return (
    <View accessible accessibilityLabel={tr('v3.today.guideExample')} style={{ gap: 4 }}>
      {SAMPLE.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ width: 30 }}>
            <T size={11} weight="600" muted>
              {SAMPLE_PEOPLE[r]}
            </T>
          </View>
          {row.map((c, i) => (
            <View key={i} style={{ flex: 1, height: 26, borderRadius: 7, backgroundColor: th.cell[c].bg, alignItems: 'center', justifyContent: 'center' }}>
              <T size={11} weight="600" color={th.cell[c].fg}>
                {tr(`v3.letter.${c}`)}
              </T>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

type StepState = 'done' | 'current' | 'todo';

function GuideStep({ n, state, title, sub, last }: { n: number; state: StepState; title: string; sub: string; last?: boolean }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const ok = th.cell.DINLENME;
  return (
    <View style={{ flexDirection: 'row', gap: 12 }} accessibilityLabel={state === 'done' ? `${title}, ${tr('v3.today.stepDone')}` : title}>
      <View style={{ alignItems: 'center' }}>
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: state === 'done' ? ok.bg : 'transparent',
            borderWidth: state === 'done' ? 0 : 1.5,
            borderColor: state === 'current' ? th.primary : th.border,
          }}
        >
          {state === 'done' ? (
            <Check size={15} strokeWidth={ICON} color={ok.fg} />
          ) : (
            <T size={13} weight="600" tabular color={state === 'current' ? th.primary : th.textMuted}>
              {n}
            </T>
          )}
        </View>
        {last ? null : <View style={{ flex: 1, width: 1, minHeight: 14, backgroundColor: th.border, marginVertical: 4 }} />}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 14, paddingTop: 3 }}>
        <T size={15} weight={state === 'current' ? '600' : '500'} muted={state === 'done'}>
          {title}
        </T>
        <Muted style={{ marginTop: 2 }}>{sub}</Muted>
      </View>
    </View>
  );
}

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
  } else if (active.length === 0 || (cur !== undefined && !hasCur)) {
    // İlk kullanım: nasıl çalıştığını anlatan 4 adımlı rehber; sıradaki adımda tek ana düğme
    const teamDone = active.length > 0;
    const steps: { state: StepState; title: string; sub: string }[] = [
      { state: teamDone ? 'done' : 'current', title: tr('v3.today.step1'), sub: tr('v3.today.step1Sub') },
      { state: teamDone ? 'current' : 'todo', title: tr('v3.today.step2'), sub: tr('v3.today.step2Sub') },
      { state: 'todo', title: tr('v3.today.step3'), sub: tr('v3.today.step3Sub') },
      { state: 'todo', title: tr('v3.today.step4'), sub: tr('v3.today.step4Sub') },
    ];
    block = (
      <>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <SectionLabel first>{tr('v3.today.guideLabel')}</SectionLabel>
          <T size={13} muted tabular>
            {tr('v3.today.guideProgress', { done: teamDone ? 1 : 0 })}
          </T>
        </View>
        <List padded>
          <T size={20} weight="700">
            {tr('v3.today.guideTitle')}
          </T>
          <Muted style={{ marginTop: 6, marginBottom: 16 }}>{tr('v3.today.guideLead')}</Muted>
          <SamplePreview />
          <View style={{ height: 1, backgroundColor: th.border, marginVertical: 18 }} />
          {steps.map((st, i) => (
            <GuideStep key={i} n={i + 1} state={st.state} title={st.title} sub={st.sub} last={i === steps.length - 1} />
          ))}
          <View style={{ height: 18 }} />
          {teamDone ? (
            <Button title={tr('v3.today.create', { month: fmtMonth(y, m, locale) })} onPress={() => create(y, m)} />
          ) : (
            <Button title={tr('v3.today.step1')} onPress={() => router.replace('/ekip')} />
          )}
        </List>
      </>
    );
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
