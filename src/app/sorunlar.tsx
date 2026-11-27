/**
 * Sorunlar: "oluşturulamadı" yerine hangi gün, kaç kişi lazım, kaç kişi uygun, kim neden atanamadı.
 * Yalnızca yapılandırılmış Diagnosis alanlarından beslenir (code, relax, need, available, unavailable).
 * Yasal nedenler kilitli gösterilir ve asla gevşetme seçeneği olarak sunulmaz.
 */
import { useRouter } from 'expo-router';
import { ChevronLeft, Lock } from 'lucide-react-native';
import React, { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { DayDemand, Diagnosis, MonthPlan, RelaxOption, Settings } from '../core/types';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { usePlanContext } from '../store/hooks';
import { effectiveSettings, increasedDemand, initials, problemDayCount, reducedDemand, visibleDiagnoses } from '../store/planning';
import { fewerGunAsiriOrder } from '../store/serviceBuild';
import { overtimeCapMinutes } from '../core/hours';
import { gunAsiriQuestion } from '../features/schedule/gunAsiriQuestion';
import { fmtDayLong, fmtMonth } from '../ui/format';
import {
  Alert,
  Avatar,
  Button,
  Header,
  ICON,
  IconButton,
  List,
  Muted,
  Pill,
  ProgressBar,
  Row,
  RowText,
  Screen,
  SectionLabel,
  T,
  Title,
} from '../ui/kit';
import { useTheme } from '../ui/theme';
import { DIAGNOSIS_KEY, REASON_KEY, RELAX_KIND } from '../ui/violationText';

/** Gevşetmenin dokunduğu plan alanları (iptalde geri yüklenir; çizelge hücreleri dahil). */
function pickRelaxFields(p: MonthPlan): Partial<MonthPlan> {
  return { allowGunAsiri: p.allowGunAsiri, allowLongGap: p.allowLongGap, demandOverrides: p.demandOverrides, cells: p.cells, priority: p.priority };
}

interface Action {
  key: string;
  label: string;
  run: () => Promise<void> | void;
}

function NeedBar({ need, available }: { need: number; available: number }) {
  const t = useTheme();
  const n = Math.min(need, 20);
  return (
    <View style={{ flexDirection: 'row', gap: 3, marginTop: 8 }}>
      {Array.from({ length: n }).map((_, i) => (
        <View key={i} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i < available ? t.text : t.surfaceAlt }} />
      ))}
    </View>
  );
}

export default function IssuesScreen() {
  const t = useTheme();
  const router = useRouter();
  const { t: tr, locale } = useI18n();
  const plan = useApp((s) => s.plan);
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const generation = useApp((s) => s.generation);
  const lastTried = useApp((s) => s.lastTried);
  const ctx = usePlanContext();
  const [note, setNote] = useState<string | null>(null);
  const beforeRef = useRef<{ settings: Settings; plan: MonthPlan } | null>(null);
  /** Her gevşetme eyleminden önce çağrılır */
  const snapshot = () => {
    const s = useApp.getState();
    beforeRef.current = { settings: s.settings, plan: s.plan };
  };

  const list = useMemo(() => visibleDiagnoses(plan.diagnoses), [plan.diagnoses]);
  const shown = list.slice(0, 3);
  const nameOf = (id?: string) => staff.find((s) => s.id === id)?.name ?? '';
  const dateOf = (d?: number) => (typeof d === 'number' ? fmtDayLong(plan.year, plan.month, d, locale) : '');
  const demandOf = (d: number): DayDemand => ctx.calendar.days[d - 1]?.demand ?? { nobet: 0, mesai: 0 };

  const rerun = async (opts?: Parameters<ReturnType<typeof useApp.getState>['generate']>[0]) => {
    setNote(null);
    // Gevşetme öncesi durum: kullanıcı durdurursa hiçbir değişiklik kalmaz
    const before = beforeRef.current;
    beforeRef.current = null;
    const r = await useApp.getState().generate(opts);
    if (r === 'cancelled' && before) {
      await useApp.getState().saveSettings(before.settings);
      await useApp.getState().savePlan({ ...useApp.getState().plan, ...pickRelaxFields(before.plan) });
    }
    if (r === 'ok') {
      if (opts?.demandPatch) {
        const day = Number(Object.keys(opts.demandPatch)[0]);
        useApp.getState().setFocus({ day, staffId: null });
      } else {
        useApp.getState().showToast(tr('v3.issues.solved', { month: fmtMonth(plan.year, plan.month, locale) }));
      }
      router.replace('/cizelge');
    } else if (r === 'infeasible') {
      setNote(tr('v3.issues.stillFailing'));
    } else {
      setNote(tr('v3.issues.stopped'));
    }
  };

  /** Bir tanı için önerilebilecek çözümler (yalnızca diagnosis.relax'tan; yasal olanlar orada asla yer almaz). */
  const actionsFor = (d: Diagnosis): Action[] => {
    const out: Action[] = [];
    let team = false;
    for (const r of d.relax ?? ([] as RelaxOption[])) {
      if (RELAX_KIND[r] === 'team') {
        if (!team) {
          team = true;
          out.push({ key: 'team', label: tr(r === 'addStaff' && (d.relax ?? []).length === 1 ? 'v3.issues.relax.addStaff' : 'v3.issues.relax.team'), run: () => router.replace('/ekip') });
        }
        continue;
      }
      switch (r) {
        case 'gunAsiriSoft':
          out.push({
            key: r,
            label: tr('v3.issues.relax.gunAsiriSoft'),
            run: async () => {
              await useApp.getState().savePlan({ ...useApp.getState().plan, allowGunAsiri: true });
              await rerun();
            },
          });
          break;
        case 'overtimeLoose':
          if (d.looseHours === undefined) break;
          out.push({
            key: r,
            label: tr('v3.issues.relax.overtimeLoose', { hours: d.looseHours }),
            run: async () => {
              const s = useApp.getState();
              await s.savePlan({ ...s.plan, priority: fewerGunAsiriOrder(effectiveSettings(s.settings, s.plan)) });
              await rerun();
            },
          });
          break;
        case 'gapSoft':
          out.push({
            key: r,
            label: tr('v3.issues.relax.gapSoft'),
            run: async () => {
              await useApp.getState().savePlan({ ...useApp.getState().plan, allowLongGap: true });
              await rerun();
            },
          });
          break;
        case 'gapIncrease': {
          const cur = settings.gapRule?.maxDays ?? settings.maxGap;
          if (cur >= 15) break;
          out.push({
            key: r,
            label: tr('v3.issues.relax.gapIncrease', { from: cur, to: cur + 1 }),
            run: async () => {
              const s = useApp.getState().settings;
              await useApp.getState().saveSettings({ ...s, maxGap: cur + 1, gapRule: { mode: 'max_days', maxDays: cur + 1 } });
              await rerun();
            },
          });
          break;
        }
        case 'reduceDemand':
        case 'increaseDemand': {
          if (typeof d.day !== 'number') break;
          const day = d.day;
          const next = r === 'reduceDemand' ? reducedDemand(demandOf(day), d) : increasedDemand(demandOf(day), d, plan.cells);
          if (!next) break;
          out.push({
            key: r,
            label: tr('v3.issues.relax.setDemand', { date: dateOf(day), nobet: next.nobet, mesai: next.mesai }),
            run: async () => {
              await useApp.getState().setDemandOverride(day, next);
              await rerun();
            },
          });
          break;
        }
        case 'removeLock': {
          if (!d.staffId || typeof d.day !== 'number') break;
          const sid = d.staffId;
          const day = d.day;
          const ov = plan.nobetOverrides?.[sid];
          const pinned = !!ov?.days?.includes(day) || !!ov?.mesaiDays?.includes(day);
          const cellLock = !!plan.cells?.[sid]?.[day]?.locked;
          if (!pinned && !cellLock) break;
          out.push({
            key: r,
            label: tr(pinned ? 'v3.issues.relax.removePin' : 'v3.issues.relax.removeLock', { name: nameOf(sid), date: dateOf(day) }),
            run: async () => {
              const st = useApp.getState();
              const o = st.plan.nobetOverrides?.[sid];
              if (o?.days?.includes(day)) await st.setPinnedDays(sid, o.days.filter((x) => x !== day), 'nobet');
              if (o?.mesaiDays?.includes(day)) await st.setPinnedDays(sid, o.mesaiDays.filter((x) => x !== day), 'mesai');
              const p = useApp.getState().plan;
              if (p.cells?.[sid]?.[day]?.locked) {
                const row = { ...p.cells[sid] };
                row[day] = { ...row[day], locked: false };
                await useApp.getState().savePlan({ ...p, cells: { ...p.cells, [sid]: row } });
              }
              await rerun();
            },
          });
          break;
        }
      }
    }
    return out;
  };

  const primary = shown[0];
  const actions = primary ? actionsFor(primary) : [];
  const runAction = actions.find((a) => a.key !== 'team');
  // Yalnızca kişi yetmediği için kurulamıyorsa: tek izinle hepsi mümkün olan sayıyla kurulur
  const capDays = list.length > 0 && list.every((d) => (d.code === 'CAP_WORK' || d.code === 'CAP_AFTER_REST') && typeof d.day === 'number' && demandOf(d.day).mesai >= (d.need ?? 0) - (d.available ?? 0)) ? list : [];
  const tried = lastTried.flatMap((n) => (n.kind === 'tried' ? n.steps : []));
  const others = actions.filter((a) => a !== runAction);
  // "Elle düzenle" yalnızca kapasite sorunlarında anlamlı: o gün düşük ihtiyaçla kurulur, açık elle kapatılır
  const MANUAL_CODES = new Set(['CAP_NOBET', 'CAP_WORK', 'CAP_TWO_DAYS', 'CAP_AFTER_REST', 'CAP_GUN_ASIRI', 'SEARCH_FAILED']);
  const manualDay = primary && typeof primary.day === 'number' && primary.code && MANUAL_CODES.has(primary.code) ? primary.day : null;
  const manualPatch = manualDay ? reducedDemand(demandOf(manualDay), primary) : null;
  // O günün nöbetçisini boş bırakacaksa bunu düğmenin üstünde açıkça söyle
  const manualDropsNobet = !!manualDay && !!manualPatch && manualPatch.nobet < demandOf(manualDay).nobet;
  const internalOnly = !!primary && (!primary.code || primary.code === 'INTERNAL');

  const header = (
    <Header
      left={
        <IconButton label={tr('v3.common.back')} onPress={() => (generation.running ? undefined : router.canGoBack() ? router.back() : router.replace('/cizelge'))}>
          <ChevronLeft size={20} strokeWidth={ICON} color={t.text} />
        </IconButton>
      }
    />
  );

  if (!list.length) {
    return (
      <Screen>
        {header}
        <Title size={26}>{tr('v3.issues.noneTitle')}</Title>
        <Button title={tr('v3.issues.toSchedule')} variant="secondary" onPress={() => router.replace('/cizelge')} />
      </Screen>
    );
  }

  const days = problemDayCount(list);

  return (
    <Screen>
        {header}
      <Title size={26} style={{ marginBottom: 6 }}>
        {days > 0 && list.some((d) => typeof d.day === 'number') ? tr('v3.issues.title', { count: days }) : tr('v3.issues.titleGeneric')}
      </Title>
      <Muted style={{ marginBottom: 20 }}>{tr(capDays.length ? 'v3.issues.permLead' : 'v3.issues.lead')}</Muted>
      {tried.length ? (
        <View style={{ marginBottom: 16 }}>
          <Alert tone="info">{tr('v3.issues.tried', { steps: tried.map((x) => tr(`v3.issues.step.${x}`)).join(', ') })}</Alert>
        </View>
      ) : null}

      {shown.map((d, i) => {
        const gap = typeof d.need === 'number' && typeof d.available === 'number' ? d.need - d.available : 0;
        const dem = typeof d.day === 'number' ? demandOf(d.day) : null;
        return (
          <List key={i} padded style={{ marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <T size={16} weight="500" tabular style={{ flex: 1 }}>
                {typeof d.day === 'number' ? dateOf(d.day) : d.staffId ? nameOf(d.staffId) : tr('v3.issues.general')}
              </T>
              {gap > 0 ? <Pill tone="danger">{tr('v3.issues.missing', { count: gap })}</Pill> : null}
            </View>
            {typeof d.need === 'number' && typeof d.available === 'number' ? (
              <>
                <T size={13} muted tabular style={{ marginTop: 6 }}>
                  {dem && dem.nobet + dem.mesai === d.need
                    ? tr('v3.issues.needLine', { need: d.need, nobet: dem.nobet, mesai: dem.mesai, available: d.available })
                    : tr('v3.issues.needLineShort', { need: d.need, available: d.available })}
                </T>
                <NeedBar need={d.need} available={d.available} />
              </>
            ) : null}
            <T size={13} muted style={{ marginTop: 10, lineHeight: 19 }}>
              {d.code === 'GUN_ASIRI_INFEASIBLE' && d.min !== undefined
                ? gunAsiriQuestion(d, overtimeCapMinutes(ctx.settings) / 60, ctx.settings.equalizeWeekend, tr)
                : d.code && d.code !== 'INTERNAL' && DIAGNOSIS_KEY[d.code] ? tr(DIAGNOSIS_KEY[d.code], { name: nameOf(d.staffId) }) : d.message || tr('v3.issues.code.INTERNAL')}
            </T>
            {d.unavailable?.length ? (
              <>
                <SectionLabel>{tr('v3.issues.why')}</SectionLabel>
                {d.unavailable.slice(0, 8).map((u) => (
                  <Row key={u.staffId + u.reason} style={{ minHeight: 52 }}>
                    <Avatar text={initials(nameOf(u.staffId))} />
                    <RowText titleSize={15} title={nameOf(u.staffId)} sub={tr(REASON_KEY[u.reason])} />
                    {u.legal ? (
                      <Pill tone="neutral" icon={<Lock size={12} strokeWidth={ICON} color={t.textMuted} />}>
                        {u.reason === 'IZIN' || u.reason === 'IZIN_HS' ? tr('v3.common.leave') : tr('v3.common.legal')}
                      </Pill>
                    ) : (
                      <Pill tone="mesai">{tr('v3.common.preference')}</Pill>
                    )}
                  </Row>
                ))}
              </>
            ) : null}
          </List>
        );
      })}
      {list.length > shown.length ? <Muted style={{ marginBottom: 8 }}>{tr('v3.issues.more', { count: list.length - shown.length })}</Muted> : null}

      <SectionLabel>{tr('v3.issues.fix')}</SectionLabel>
      <List padded>
        {generation.running ? (
          <View>
            <ProgressBar value={generation.fraction} />
            <Muted style={{ marginTop: 8, marginBottom: 12 }}>{tr(`v3.stage.${generation.stage}`)}</Muted>
            <Button title={tr('v3.issues.stop')} variant="secondary" onPress={() => useApp.getState().cancelGeneration()} />
          </View>
        ) : (
          <View>
            {capDays.length ? (
              <>
                <T size={15} weight="600">
                  {tr('v3.issues.permTitle')}
                </T>
                {capDays.map((d) => {
                  const want = demandOf(d.day!).mesai;
                  return (
                    <T key={d.day} size={14} tabular style={{ marginTop: 6 }}>
                      {tr('v3.issues.permLine', { date: dateOf(d.day), want, got: want - ((d.need ?? 0) - (d.available ?? 0)) })}
                    </T>
                  );
                })}
                <Muted style={{ marginTop: 6, marginBottom: 14 }}>{tr('v3.issues.permNote')}</Muted>
                <Button title={tr('v3.issues.permYes')} onPress={() => void rerun({ acceptClamp: true })} />
              </>
            ) : runAction ? (
              <>
                <T size={15} weight="500">
                  {runAction.label}
                </T>
                <Muted style={{ marginTop: 4, marginBottom: 14 }}>{tr('v3.issues.rerunNote')}</Muted>
                <Button
                  title={tr('v3.issues.applyRerun')}
                  onPress={() => {
                    snapshot();
                    void runAction.run();
                  }}
                />
              </>
            ) : (
              <Muted style={{ marginBottom: 8 }}>{tr('v3.issues.noRelax')}</Muted>
            )}
            {(capDays.length ? actions.filter((a) => a.key === 'team') : others).map((a) => (
              <Button
                key={a.key}
                title={a.label}
                variant="secondary"
                style={{ marginTop: 8 }}
                onPress={() => {
                  snapshot();
                  void a.run();
                }}
              />
            ))}
            {!capDays.length && manualDay && manualPatch && plan.diagnoses.every((x) => x.code !== 'NO_STAFF') ? (
              <Button
                title={manualDropsNobet ? tr('v3.issues.manualNoDuty', { date: dateOf(manualDay) }) : tr('v3.issues.manual')}
                variant="ghost"
                style={{ marginTop: 4 }}
                onPress={() => void rerun({ demandPatch: { [manualDay]: manualPatch } })}
              />
            ) : null}
            {internalOnly && plan.cells ? <Button title={tr('v3.issues.manual')} variant="ghost" style={{ marginTop: 4 }} onPress={() => router.replace('/cizelge')} /> : null}
            {note ? (
              <View style={{ marginTop: 12 }}>
                <Alert tone="soft">{note}</Alert>
              </View>
            ) : null}
          </View>
        )}
      </List>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 14, alignItems: 'center' }}>
        <Lock size={16} strokeWidth={ICON} color={t.textMuted} />
        <Muted style={{ flex: 1 }}>{tr('v3.issues.legalNote')}</Muted>
      </View>
    </Screen>
  );
}
