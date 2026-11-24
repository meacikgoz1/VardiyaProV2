import { useRouter } from 'expo-router';
import { CalendarClock, CalendarDays, Check, ChevronRight, Inbox, SlidersHorizontal } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { useCloud, useReadOnly } from '../store/cloudStore';
import { daysInMonth, monthId } from '../core/dates';
import { repository, type MonthPlanSummary } from '../data';
import { useCloudPendingCount } from '../features/requests/CloudRequests';
import { visibleEarnings } from '../features/pay/earnings';
import { MonthSummaryCard } from '../features/pay/HoursCard';
import { useMonthHours, usePayRates, useViewer } from '../features/pay/hooks';
import { useMonthPlan } from '../store/hooks';
import { initials, nextDuty, shortName, todayAssignments } from '../store/planning';
import { Avatar, Button, Gap, Header, ICON, IconButton, IconTile, List, LogoMark, Muted, Pill, Row, RowText, Screen, SectionLabel, T, Title } from '../ui/kit';
import { useTheme } from '../ui/theme';
import type { CellType } from '../core/types';
import { fmtDayLong, fmtMonth, fmtMonthYear } from '../ui/format';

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
  const localSwaps = useApp((s) => s.swaps.length);
  const cloudPending = useCloudPendingCount();
  const linked = useCloud((s) => !!s.link);
  const pending = linked ? cloudPending : localSwaps;

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const cur = useMonthPlan(y, m);
  const next = useMonthPlan(ny, nm);
  const readOnly = useReadOnly();
  const viewer = useViewer();
  const rates = usePayRates();
  const hours = useMonthHours(cur);
  const hourRows = React.useMemo(() => visibleEarnings(hours, viewer), [hours, viewer]);

  const active = React.useMemo(() => staff.filter((s) => s.active), [staff]);
  // Çizelgedeki herkes (sonradan pasife alınan da) bugün/yarın listesinde görünür
  const today = React.useMemo(() => todayAssignments(cur, staff, d), [cur, staff, d]);
  const hasCur = !!cur?.cells;
  const hasNext = !!next?.cells;
  // Yarın nöbette olanlar (ayın son günüyse gelecek ayın 1'i)
  const tomorrow = React.useMemo(
    () => (d < daysInMonth(y, m) ? todayAssignments(cur, staff, d + 1) : todayAssignments(next, staff, 1)).nobet,
    [cur, next, staff, d, y, m],
  );
  // Personel cihazı: kişinin sıradaki nöbeti
  const myNext = React.useMemo(
    () => (viewer.role === 'staff' && viewer.staffId ? nextDuty(cur, next, viewer.staffId, d) : null),
    [viewer, cur, next, d],
  );

  // Diğer ayların çizelgeleri (en yeni önce; bu ay hariç)
  const curId = monthId(y, m);
  const [othersList, setOthers] = React.useState<MonthPlanSummary[] | null>(null);
  const others = othersList ?? [];
  React.useEffect(() => {
    let alive = true;
    void repository.listMonthPlans().then((list) => {
      if (alive) setOthers(list.filter((p) => p.id !== curId && (p.status === 'generated' || p.status === 'edited')).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 4));
    });
    return () => {
      alive = false;
    };
  }, [curId, cur, next]);

  const create = (yy: number, mm: number) => {
    useApp.getState().setMonth(yy, mm);
    router.push('/olustur');
  };
  const open = (yy: number, mm: number, path: '/cizelge' | '/denge') => {
    useApp.getState().setMonth(yy, mm);
    if (path === '/cizelge') router.replace(path);
    else router.push(path);
  };

  // Bağlama göre ay kartı: bu ay başladı ama çizelge yok / gelecek ay yaklaşıyor
  const monthBlock = (yy: number, mm: number, title: string, hint: string) => (
    <List padded style={{ marginBottom: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <IconTile tone="accent">
          <CalendarClock size={16} strokeWidth={ICON} color={th.primary} />
        </IconTile>
        <View style={{ flex: 1 }}>
          <T size={16} weight="600">
            {title}
          </T>
        </View>
      </View>
      <Muted style={{ marginBottom: 14 }}>{hint}</Muted>
      <Button title={tr('v3.today.create', { month: fmtMonth(yy, mm, locale) })} onPress={() => create(yy, mm)} />
    </List>
  );

  const daysLeft = daysInMonth(y, m) - d + 1;
  const firstRun = !readOnly && (active.length === 0 || (cur !== undefined && !hasCur && othersList !== null && others.length === 0));
  let block: React.ReactNode = null;
  if (readOnly) {
    // Personel cihazı: çizelgeyi yönetici kurar ve yayınlar
  } else if (firstRun) {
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
  } else if (cur !== undefined && !hasCur) {
    block = monthBlock(
      y,
      m,
      tr('v3.today.curMissing', { month: fmtMonth(y, m, locale) }),
      tr('v3.today.curMissingHint', { count: active.length, left: daysLeft }),
    );
  } else if (cur !== undefined && daysLeft <= 15 && next !== undefined && !hasNext) {
    block = monthBlock(
      ny,
      nm,
      tr('v3.today.nextSoon', { month: fmtMonth(ny, nm, locale), count: daysLeft }),
      tr('v3.today.nextSoonHint', { count: active.length }),
    );
  }

  const summaryTitle =
    viewer.role === 'staff' ? tr('v3.hours.myMonth', { month: fmtMonth(y, m, locale) }) : tr('v3.hours.teamMonth', { month: fmtMonth(y, m, locale) });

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

      {active.length > 0 && !firstRun ? (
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
              {tomorrow.length ? (
                <Row>
                  <RowText title={tr('v3.today.tomorrow')} sub={tomorrow.map((s) => shortName(s.name)).join(', ')} titleSize={15} />
                </Row>
              ) : null}
              <Row onPress={() => open(y, m, '/cizelge')} label={tr('v3.today.onMesai', { count: today.mesai.length })}>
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

      {myNext ? (
        <>
          <SectionLabel>{tr('v3.today.myNext')}</SectionLabel>
          <List>
            <Row>
              <IconTile tone="nobet">
                <CalendarClock size={16} strokeWidth={ICON} color={th.cell.NOBET.fg} />
              </IconTile>
              <RowText
                title={myNext.year === y && myNext.month === m && myNext.day === d ? tr('v3.today.todayWord') : fmtDayLong(myNext.year, myNext.month, myNext.day, locale)}
                sub={tr('v3.today.dutyTime', { start: settings.nobetStart })}
                titleSize={15}
              />
            </Row>
          </List>
        </>
      ) : null}

      {hasCur && hourRows.length ? (
        <>
          <SectionLabel>{tr('v3.hours.title')}</SectionLabel>
          <MonthSummaryCard rows={hourRows} mine={viewer.role === 'staff'} rates={rates} title={summaryTitle} onPress={() => open(y, m, '/denge')} />
        </>
      ) : null}

      {pending > 0 ? (
        <>
          <SectionLabel>{tr('v3.today.pending')}</SectionLabel>
          <List>
            <Row onPress={() => router.replace('/talepler')} label={tr('v3.today.pendingN', { count: pending })}>
              <IconTile tone="danger">
                <Inbox size={16} strokeWidth={ICON} color={th.danger} />
              </IconTile>
              <RowText title={tr('v3.today.pendingN', { count: pending })} titleSize={15} />
              <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
            </Row>
          </List>
        </>
      ) : null}

      {others.length ? (
        <>
          <SectionLabel>{tr('v3.today.otherPlans')}</SectionLabel>
          <List>
            {others.map((p) => {
              const [py, pm] = p.id.split('-').map(Number);
              const label = fmtMonthYear(py, pm, locale);
              return (
                <Row key={p.id} onPress={() => open(py, pm, '/cizelge')} label={label}>
                  <CalendarDays size={18} strokeWidth={ICON} color={th.textMuted} />
                  <RowText title={label} titleSize={15} />
                  <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
                </Row>
              );
            })}
          </List>
        </>
      ) : null}
      <Gap h={8} />
    </Screen>
  );
}
