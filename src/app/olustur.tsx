/** Çizelge oluşturma — 3 adım (maket S.build). Seçili ay için ihtiyaç → kurallar → oluştur. */
import { useRouter } from 'expo-router';
import { ChevronLeft, Lock, Plus } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, View } from 'react-native';
import { gapConfig } from '../core/gaps';
import type { DayDemand, DayKind, Settings } from '../core/types';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { useReadOnly } from '../store/cloudStore';
import { usePlanContext } from '../store/hooks';
import {
  Alert,
  Button,
  DUR_OPEN,
  EASE_OPEN,
  EnterTransition,
  animateNextLayout,
  Gap,
  Header,
  ICON,
  IconButton,
  LinkButton,
  List,
  MonthGrid,
  Segmented,
  Muted,
  Pill,
  Row,
  RowText,
  Screen,
  SectionLabel,
  Sheet,
  Stepper,
  Switch,
  T,
  Title,
  useNative,
  useReduceMotion,
} from '../ui/kit';
import { Collapsible } from '../ui/Collapsible';
import { useTheme } from '../ui/theme';
import { fmtDayLong, fmtMonthYear } from '../ui/format';
import { DowDemandList, dowCount } from '../features/build/DowDemand';
import { LeaveStep } from '../features/build/LeaveStep';
import { RollingNumber, ScheduleAssembly, SmoothBar, StageText, useSmoothProgress } from '../ui/progress';
import { useBilling } from '../features/billing/billingStore';
import { monthDaysIn } from '../store/planning';

function StepBar({ on }: { on: boolean }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [o] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    if (reduced) o.setValue(on ? 1 : 0);
    else Animated.timing(o, { toValue: on ? 1 : 0, duration: DUR_OPEN, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  }, [on, reduced, o]);
  return (
    <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: t.surfaceAlt, overflow: 'hidden' }}>
      <Animated.View style={{ flex: 1, backgroundColor: t.primary, opacity: o }} />
    </View>
  );
}

/** add: takvimden bir veya birden çok gün seçilir; edit: tek tarihin sayıları değişir / kaldırılır. */
type DaySheet = { mode: 'add' | 'edit'; days: number[]; nobet: number; mesai: number; touched: boolean };

const STAGE_AT = [0, 14, 30, 58, 78, 92];
const stageIndex = (pct: number) => STAGE_AT.reduce((n, at, i) => (pct >= at ? i : n), 0);

/** Kurallar ekranına gidip dönünce kalınan adım */
const resume = { step: 0 };

export default function BuildScreen() {
  const t = useTheme();
  const router = useRouter();
  const { t: tr, locale } = useI18n();
  const year = useApp((s) => s.year);
  const month = useApp((s) => s.month);
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const plan = useApp((s) => s.plan);
  const generation = useApp((s) => s.generation);
  const { calendar } = usePlanContext();
  const [step, setStepRaw] = useState(() => resume.step || 1);
  useEffect(() => {
    resume.step = 0;
  }, []);
  // Yönlü geçiş: ileri sağdan, geri soldan gelir
  const [dir, setDir] = useState<'fwd' | 'back'>('fwd');
  const setStep = useCallback(
    (n: number) => {
      setDir(n > step ? 'fwd' : 'back');
      setStepRaw(n);
    },
    [step],
  );
  const readOnly = useReadOnly();
  const [sheet, setSheet] = useState<DaySheet | null>(null);
  const [specialMode, setSpecialMode] = useState<'date' | 'dow'>('date');
  // Oluşturma evreleri: running (çözücü çalışıyor), finishing (yüzde sona kadar dolar), idle
  const [phase, setPhase] = useState<'idle' | 'running' | 'finishing'>('idle');
  const finishRef = useRef<() => void>(() => {});
  const smooth = useSmoothProgress(phase !== 'idle', generation.fraction, phase === 'finishing', () => finishRef.current());
  const busyBuild = generation.running || phase !== 'idle';
  const activeCount = useMemo(() => staff.filter((s) => s.active).length, [staff]);
  const monthLabel = fmtMonthYear(year, month, locale);
  // Bu ay izin veya isteği olan kişi sayısı (özet satırı)
  const absentCount = useMemo(
    () =>
      staff.filter((s) => s.active && (monthDaysIn(s.leaves, year, month).length > 0 || (s.requestsEnabled && monthDaysIn(s.requests, year, month).length > 0)))
        .length,
    [staff, year, month],
  );
  const overrideDays = useMemo(
    () =>
      Object.keys(plan.demandOverrides)
        .map(Number)
        .sort((a, b) => a - b),
    [plan.demandOverrides],
  );

  // Elle düzenlemeden kalan kilitler yeniden oluşturmada korunur; kullanıcı isterse hepsini kaldırır
  const lockedCount = useMemo(() => Object.values(plan.cells ?? {}).reduce((n, row) => n + Object.values(row).filter((c) => c.locked).length, 0), [plan.cells]);
  const clearLocks = async () => {
    const before = useApp.getState().plan;
    if (!before.cells) return;
    const cells = Object.fromEntries(Object.entries(before.cells).map(([id, row]) => [id, Object.fromEntries(Object.entries(row).map(([d, c]) => [d, { ...c, locked: false }]))]));
    await useApp.getState().savePlan({ ...before, cells });
    useApp.getState().showToast(tr('v3.build.locksCleared'), () => useApp.getState().savePlan(before));
  };

  const goBack = useCallback(() => {
    if (busyBuild) return;
    if (step > 1) setStep(step - 1);
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [busyBuild, step, router, setStep]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busyBuild) return true;
      if (step > 1) {
        setStep(step - 1);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [busyBuild, step, setStep]);

  const setDemand = (kinds: DayKind[], key: keyof DayDemand, v: number) => {
    const dd = { ...settings.demandDefaults };
    for (const k of kinds) dd[k] = { ...dd[k], [key]: v };
    void useApp.getState().saveSettings({ ...settings, demandDefaults: dd });
  };
  const patch = (p: Partial<Settings>) => void useApp.getState().saveSettings({ ...settings, ...p });

  const gc = gapConfig(settings);
  const noGap = settings.gapRule?.mode === 'no_extra_gap' || settings.gapRule?.mode === 'full';
  const maxGapValue = Math.max(1, Math.min(15, settings.gapRule?.maxDays ?? settings.maxGap ?? 4));

  const openAdd = () => {
    const d = settings.demandDefaults.weekday;
    setSheet({ mode: 'add', days: [], nobet: d.nobet, mesai: d.mesai, touched: false });
  };
  const openEdit = (day: number) => {
    const d = plan.demandOverrides[day];
    setSheet({ mode: 'edit', days: [day], nobet: d.nobet, mesai: d.mesai, touched: true });
  };
  /** İlk seçilen gün, sayılara elle dokunulmadıysa o günün mevcut ihtiyacını başlangıç yapar. */
  const toggleSheetDay = (day: number) =>
    setSheet((s) => {
      if (!s) return s;
      const days = s.days.includes(day) ? s.days.filter((x) => x !== day) : [...s.days, day].sort((a, b) => a - b);
      if (!s.touched && s.days.length === 0 && days.length === 1) {
        const d = calendar.days[day - 1].demand;
        return { ...s, days, nobet: d.nobet, mesai: d.mesai };
      }
      return { ...s, days };
    });
  // Pazartesiden Pazara kısa gün adları (Intl kısaltmaları Türkçede belirsiz: Pzt/Paz → "Pz"/"Pa")
  const weekdayLabels = tr('v3.build.weekdaysShort').split(' ');

  const starting = React.useRef(false);
  const run = async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      await runOnce();
    } finally {
      starting.current = false;
    }
  };
  const runOnce = async () => {
    // Ödeme anı: ücretsiz ay dışındaki bir ayın çizelgesi (personel ve ilk ay hep ücretsiz)
    if (!(await useBilling.getState().requestAccess('generate', plan.id))) return;
    setPhase('running');
    const r = await useApp.getState().generate();
    if (r === 'ok') {
      void useBilling.getState().markGenerated(plan.id);
      // Yüzde sona kadar yavaşça dolar, sonra çizelgeye geçilir
      finishRef.current = () => {
        setPhase('idle');
        useApp.getState().showToast(tr('v3.build.done', { month: monthLabel }));
        router.replace('/cizelge');
      };
      setPhase('finishing');
    } else if (r === 'infeasible') {
      setPhase('idle');
      router.replace('/sorunlar');
    }
    // 'cancelled': ekran kalır, uyarı aşağıda gösterilir
    else {
      setPhase('idle');
      setCancelled(true);
    }
  };
  const [cancelled, setCancelled] = useState(false);

  const dd = settings.demandDefaults;
  const num = (label: string, node: React.ReactNode) => (
    <Row>
      <View style={{ flex: 1 }}>
        <T size={16} weight="500">
          {label}
        </T>
      </View>
      {node}
    </Row>
  );

  // Personel cihazında çizelgeyi yönetici oluşturur
  if (readOnly)
    return (
      <Screen>
        <Muted style={{ marginTop: 24, marginBottom: 12 }}>{tr('v3.schedule.readOnlyHint')}</Muted>
        <LinkButton title={tr('v3.common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/cizelge'))} />
      </Screen>
    );

  let body: React.ReactNode;
  let footer: React.ReactNode;

  if (step === 1) {
    body = (
      <>
        <Title size={26}>{tr('v3.build.t1')}</Title>
        <SectionLabel first>{tr('v3.build.weekday')}</SectionLabel>
        <List>
          {num(
            tr('v3.build.nobet'),
            <Stepper label={tr('v3.build.nobet')} value={dd.weekday.nobet} onChange={(v) => setDemand(['weekday', 'halfHoliday'], 'nobet', v)} />,
          )}
          {num(
            tr('v3.build.mesai'),
            <Stepper label={tr('v3.build.mesai')} value={dd.weekday.mesai} onChange={(v) => setDemand(['weekday', 'halfHoliday'], 'mesai', v)} />,
          )}
        </List>
        <SectionLabel>{tr('v3.build.weekend')}</SectionLabel>
        <List>
          {num(
            tr('v3.build.nobet'),
            <Stepper label={tr('v3.build.nobet')} value={dd.saturday.nobet} onChange={(v) => setDemand(['saturday', 'sunday', 'holiday'], 'nobet', v)} />,
          )}
          {num(
            tr('v3.build.mesai'),
            <Stepper label={tr('v3.build.mesai')} value={dd.saturday.mesai} onChange={(v) => setDemand(['saturday', 'sunday', 'holiday'], 'mesai', v)} />,
          )}
        </List>
        <SectionLabel>{tr('v3.build.special')}</SectionLabel>
        <Muted style={{ marginTop: -4, marginBottom: 10 }}>{tr('v3.build.specialHint')}</Muted>
        <Segmented
          options={[
            { value: 'date', label: tr('v3.build.byDate') },
            { value: 'dow', label: tr('v3.build.byDow') },
          ]}
          value={specialMode}
          onChange={setSpecialMode}
          style={{ marginBottom: 12 }}
        />
        <EnterTransition key={specialMode} from={specialMode === 'dow' ? 'right' : 'left'}>
          {specialMode === 'dow' ? (
            <DowDemandList />
          ) : (
            <List>
              {overrideDays.map((d) => (
                <Row key={d} onPress={() => openEdit(d)} label={fmtDayLong(year, month, d, locale)}>
                  <RowText title={fmtDayLong(year, month, d, locale)} titleSize={15} />
                  <Pill tone="nobet">{tr('v3.build.nobetN', { count: plan.demandOverrides[d].nobet })}</Pill>
                  <Pill tone="mesai">{tr('v3.build.mesaiN', { count: plan.demandOverrides[d].mesai })}</Pill>
                </Row>
              ))}
              <Row>
                <LinkButton title={tr('v3.build.addDay')} onPress={openAdd} icon={<Plus size={18} strokeWidth={ICON} color={t.primary} />} />
              </Row>
            </List>
          )}
        </EnterTransition>
      </>
    );
    footer = <Button title={tr('v3.common.continue')} onPress={() => setStep(2)} />;
  } else if (step === 2) {
    body = <LeaveStep />;
    footer = <Button title={tr('v3.common.continue')} onPress={() => setStep(3)} />;
  } else if (step === 3) {
    const toggle = (key: 'eqNobet' | 'eqOvertime' | 'noGap' | 'eqGaps' | 'spreadMesai' | 'weekPattern' | 'eqWeekend', value: boolean, onChange: (v: boolean) => void) => (
      <Row>
        <RowText title={tr(`v3.build.${key}`)} sub={tr(`v3.build.${key}Sub`)} titleSize={15} />
        <Switch label={tr(`v3.build.${key}`)} value={value} onChange={onChange} />
      </Row>
    );
    body = (
      <>
        <Title size={26}>{tr('v3.build.t2')}</Title>
        <Muted style={{ marginTop: -12, marginBottom: 8 }}>{tr('v3.build.rulesLead')}</Muted>
        <SectionLabel>{tr('v3.build.legalHead')}</SectionLabel>
        <List>
          {[tr('v3.build.legal1'), tr('v3.build.legal2')].map((s) => (
            <Row key={s}>
              <Lock size={18} strokeWidth={ICON} color={t.textMuted} />
              <RowText title={s} titleSize={15} />
            </Row>
          ))}
        </List>
        <SectionLabel>{tr('v3.build.prefs')}</SectionLabel>
        <List>
          <View style={{ paddingVertical: 14 }}>
            <T size={15} weight="500" style={{ marginBottom: 8 }}>
              {tr('v3.rules.gunAsiri.q')}
            </T>
            <Segmented
              options={(['forbid', 'minimize', 'free'] as const).map((v) => ({ value: v, label: tr(`v3.build.ga_${v}`) }))}
              value={settings.gunAsiriRule ?? 'minimize'}
              onChange={(v) => patch({ gunAsiriRule: v, gunAsiriMode: v === 'forbid' ? 'hard' : 'soft' })}
            />
            <Muted style={{ marginTop: 8 }}>{tr(`v3.build.gaSub_${settings.gunAsiriRule ?? 'minimize'}`)}</Muted>
          </View>
          {toggle('eqNobet', settings.equalizeNobet !== false, (v) => patch({ equalizeNobet: v }))}
          {toggle('eqOvertime', settings.equalizeOvertime !== false, (v) => patch({ equalizeOvertime: v }))}
        </List>
        <Collapsible title={tr('v3.rules.section.advanced')} sub={tr('v3.rules.advancedSub')}>
          <List>
            <Row style={{ opacity: noGap ? 0.4 : 1 }}>
              <RowText title={tr('v3.build.maxGap')} sub={noGap ? tr('v3.build.maxGapOff') : undefined} titleSize={15} />
              <Stepper
                label={tr('v3.build.maxGap')}
                value={maxGapValue}
                min={1}
                max={15}
                disabled={noGap}
                onChange={(v) => patch({ gapRule: { mode: 'max_days', maxDays: v }, maxGap: v })}
              />
            </Row>
            {toggle('noGap', noGap, (v) => patch({ gapRule: v ? { mode: 'no_extra_gap' } : { mode: 'max_days', maxDays: maxGapValue } }))}
            {toggle('eqGaps', settings.equalizeGaps !== false, (v) => patch({ equalizeGaps: v }))}
            {toggle('spreadMesai', settings.spreadMesai !== false, (v) => patch({ spreadMesai: v }))}
            {toggle('weekPattern', settings.weekPattern !== false, (v) => patch({ weekPattern: v }))}
            {settings.weekPattern !== false
              ? (
                  [
                    ['weekMesai', settings.weekMesai ?? 2, 0, 5],
                    ['weekNobet', settings.weekNobet ?? 1, 1, 3],
                  ] as const
                ).map(([key, value, min, max]) => (
                  <Row key={key}>
                    <RowText title={tr(`v3.build.${key}`)} titleSize={15} />
                    <Stepper label={tr(`v3.build.${key}`)} value={value} min={min} max={max} onChange={(v) => patch({ [key]: v })} />
                  </Row>
                ))
              : null}
            {toggle('eqWeekend', settings.equalizeWeekend, (v) => patch({ equalizeWeekend: v }))}
          </List>
        </Collapsible>
        <LinkButton
          title={tr('v3.rules.openAll')}
          onPress={() => {
            resume.step = 3;
            router.push('/kurallar');
          }}
        />
      </>
    );
    footer = <Button title={tr('v3.common.continue')} onPress={() => setStep(4)} />;
  } else {
    const gapText =
      settings.gapRule?.mode === 'full' ? tr('v3.build.gapFull') : gc.mode === 'max_days' ? tr('v3.build.gapMax', { count: gc.maxGap }) : gc.mode === 'no_extra_gap' ? tr('v3.build.gapNone') : tr('v3.build.gapOff');
    // Özel ihtiyaç: belirli tarihler ve haftanın günü ayarları tek satırda
    const specialParts = [
      overrideDays.length ? tr('v3.build.datesN', { count: overrideDays.length }) : null,
      dowCount(settings) ? tr('v3.build.dowN', { count: dowCount(settings) }) : null,
    ].filter(Boolean);
    const specialText = specialParts.length ? specialParts.join(' · ') : tr('v3.build.specialNone');
    const sum = (label: string, value: string) => (
      <Row>
        <View style={{ flex: 1 }}>
          <T size={15} weight="500">
            {label}
          </T>
        </View>
        <T size={15} muted tabular>
          {value}
        </T>
      </Row>
    );
    body = (
      <>
        <Title size={26}>{tr('v3.build.t3')}</Title>
        {busyBuild ? null : (
          <List>
          {sum(tr('v3.build.month'), monthLabel)}
          {sum(tr('v3.build.team'), tr('v3.common.people', { count: activeCount }))}
          {sum(tr('v3.build.weekday'), `${tr('v3.build.nobetN', { count: dd.weekday.nobet })} · ${tr('v3.build.mesaiN', { count: dd.weekday.mesai })}`)}
          {sum(tr('v3.build.weekend'), `${tr('v3.build.nobetN', { count: dd.saturday.nobet })} · ${tr('v3.build.mesaiN', { count: dd.saturday.mesai })}`)}
          {sum(tr('v3.build.specialRow'), specialText)}
          {sum(tr('v3.build.leaveRow'), tr('v3.common.people', { count: absentCount }))}
          {sum(tr('v3.build.gapRow'), gapText)}
          </List>
        )}
        {lockedCount > 0 && !busyBuild ? (
          <View style={{ marginTop: 12 }}>
            <Muted>{tr('v3.build.locksNote', { count: lockedCount })}</Muted>
            <LinkButton title={tr('v3.build.locksClear')} onPress={() => void clearLocks()} />
          </View>
        ) : null}
        {cancelled && !busyBuild ? (
          <View style={{ marginTop: 16 }}>
            <Alert tone="info">{tr('v3.build.cancelled')}</Alert>
          </View>
        ) : null}
        {busyBuild ? (
          <EnterTransition from="below">
            <View style={{ marginTop: 8, gap: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
                <RollingNumber value={smooth.pct} suffix="%" size={34} />
                <View style={{ flex: 1, alignItems: 'flex-end', paddingBottom: 8, marginLeft: 12 }}>
                  <StageText label={tr(`v3.stage.s${stageIndex(smooth.pct)}`)} />
                </View>
              </View>
              <ScheduleAssembly bar={smooth.bar} />
              <SmoothBar bar={smooth.bar} />
            </View>
          </EnterTransition>
        ) : null}
      </>
    );
    footer = busyBuild ? (
      <Button title={tr('v3.build.stop')} variant="secondary" disabled={phase === 'finishing'} onPress={() => useApp.getState().cancelGeneration()} />
    ) : (
      <View style={{ gap: 8 }}>
        {activeCount === 0 ? <Muted style={{ textAlign: 'center' }}>{tr('v3.build.noStaff')}</Muted> : null}
        <Button
          title={tr('v3.build.generate')}
          disabled={activeCount === 0}
          onPress={() => {
            setCancelled(false);
            void run();
          }}
        />
      </View>
    );
  }

  return (
    <Screen footer={footer}>
      <Header
        left={
          <IconButton label={tr('v3.common.back')} onPress={goBack}>
            <ChevronLeft size={24} strokeWidth={ICON} color={t.text} />
          </IconButton>
        }
        center={
          <T size={15} muted tabular>
            {tr('v3.build.stepOf', { step })}
          </T>
        }
        right={<View style={{ width: 44 }} />}
      />
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 4, marginBottom: 20 }}>
        {[1, 2, 3, 4].map((i) => (
          <StepBar key={i} on={i <= step} />
        ))}
      </View>
      <EnterTransition key={step} from={dir === 'fwd' ? 'right' : 'left'}>
        {body}
      </EnterTransition>
      <Gap h={8} />

      <Sheet visible={!!sheet} onClose={() => setSheet(null)} closeLabel={tr('v3.common.close')}>
        {sheet ? (
          <View>
            <T size={20} weight="700" style={{ marginBottom: 4 }}>
              {sheet.mode === 'add' ? tr('v3.build.addTitle') : tr('v3.build.editDay')}
            </T>
            <T size={15} muted tabular style={{ marginBottom: 12 }}>
              {sheet.mode === 'edit'
                ? fmtDayLong(year, month, sheet.days[0], locale)
                : sheet.days.length === 0
                  ? tr('v3.build.pickHint')
                  : sheet.days.length === 1
                    ? fmtDayLong(year, month, sheet.days[0], locale)
                    : tr('v3.build.selectedN', { count: sheet.days.length })}
            </T>
            {sheet.mode === 'add' ? (
              <View style={{ marginBottom: 12 }}>
                <MonthGrid
                  firstDow={calendar.days[0].dow}
                  daysInMonth={calendar.daysInMonth}
                  selected={sheet.days}
                  marked={overrideDays}
                  onToggle={toggleSheetDay}
                  dayLabel={(d) => fmtDayLong(year, month, d, locale)}
                  weekdayLabels={weekdayLabels}
                />
                {overrideDays.length ? <Muted style={{ marginTop: 6 }}>{tr('v3.build.markedHint')}</Muted> : null}
              </View>
            ) : null}
            <List>
              {num(
                tr('v3.build.nobet'),
                <Stepper label={tr('v3.build.nobet')} value={sheet.nobet} onChange={(v) => setSheet({ ...sheet, nobet: v, touched: true })} />,
              )}
              {num(
                tr('v3.build.mesai'),
                <Stepper label={tr('v3.build.mesai')} value={sheet.mesai} onChange={(v) => setSheet({ ...sheet, mesai: v, touched: true })} />,
              )}
            </List>
            <Gap h={16} />
            <Button
              title={tr('v3.common.save')}
              disabled={sheet.days.length === 0}
              onPress={() => {
                // Tek kayıtta yaz: ardışık setDemandOverride çağrıları birbirinin üzerine yazabilir
                const cur = useApp.getState().plan;
                const o = { ...cur.demandOverrides };
                for (const day of sheet.days) o[day] = { nobet: sheet.nobet, mesai: sheet.mesai };
                animateNextLayout();
                void useApp.getState().savePlan({ ...cur, demandOverrides: o });
                setSheet(null);
              }}
            />
            {sheet.mode === 'edit' ? (
              <View style={{ marginTop: 4 }}>
                <Button
                  title={tr('v3.build.removeDay')}
                  variant="dangerGhost"
                  onPress={() => {
                    animateNextLayout();
                    useApp.getState().setDemandOverride(sheet.days[0], null);
                    setSheet(null);
                  }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
