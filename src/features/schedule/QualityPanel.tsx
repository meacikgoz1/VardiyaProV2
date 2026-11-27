/**
 * Listenin altı: kalite karnesi, "gün aşırı neden var / ne kalkarsa azalır" ve öncelik karşılaştırması.
 * "Kaçınılmaz" yalnız CP-SAT kanıtladıysa ve girdiler o günden beri değişmediyse yazılır.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { Cells, EngineReport } from '../../core/types';
import { computeBlocks } from '../../core/calendar';
import { overtimeCapMinutes } from '../../core/hours';
import { gunAsiriProven, type SolverService } from '../../engines/cpsat/client';
import { useI18n } from '../../i18n';
import { buildArgs, useApp } from '../../store/appStore';
import { shortName, type PlanContext } from '../../store/planning';
import { scheduleSignature } from '../../store/serviceBuild';
import { useSolverService } from '../../store/solver';
import { fmtMonth } from '../../ui/format';
import { Button, LinkButton, List, Muted, Pill, Row, SectionLabel, T, type Tone } from '../../ui/kit';
import { useTheme } from '../../ui/theme';
import { compactDays } from '../build/LeaveStep';
import { fairState } from './explainDay';
import { scheduleQuality, type Quality } from './quality';
import { applyAndRegenerate, choosePriority } from './retry';
import { capApplies, compareAlternatives, suggestChanges, type Alternative, type Goal, type PriorityId, type Suggestion } from './suggest';

const hours = (n: number) => String(Math.round(n * 100) / 100);

/** Kanıtlar yalnız servisin kurduğu ve girdileri değişmemiş çizelge için geçerlidir. */
function useFresh(engine: EngineReport | undefined, cells: Cells): boolean {
  const staff = useApp((s) => s.staff);
  const settings = useApp((s) => s.settings);
  const plan = useApp((s) => s.plan);
  return useMemo(
    () => engine?.source === 'cpsat' && !!engine.signature && scheduleSignature(buildArgs(), cells) === engine.signature,
    [engine, cells, staff, settings, plan], // eslint-disable-line react-hooks/exhaustive-deps
  );
}

export function OfflineBanner({ engine }: { engine: EngineReport | undefined }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  if (engine?.source !== 'offline') return null;
  return (
    <View accessibilityRole="alert" style={{ padding: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: th.surfaceAlt, marginBottom: 12 }}>
      <T size={14} weight="700">
        {tr('v3.engine.offline')}
      </T>
      <Muted style={{ marginTop: 2 }}>{tr(`v3.engine.why_${engine.offlineReason ?? 'notConfigured'}`)}</Muted>
    </View>
  );
}

function Line({ label, value, tone, note }: { label: string; value: string; tone: Tone; note?: string | null }) {
  return (
    <Row>
      <View style={{ flex: 1 }}>
        <T size={15}>{label}</T>
        {note ? <Muted style={{ marginTop: 2 }}>{note}</Muted> : null}
      </View>
      <Pill tone={tone}>{value}</Pill>
    </Row>
  );
}

function Scorecard({ ctx, quality: q, overtimeNote, weekendNote }: { ctx: PlanContext; quality: Quality; overtimeNote: string | null; weekendNote: string | null }) {
  const { t: tr, locale } = useI18n();
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const month = fmtMonth(ctx.calendar.year, ctx.calendar.month, locale);
  const dash = '–';
  return (
    <>
      <SectionLabel>{tr('v3.quality.title')}</SectionLabel>
      <List>
        <Line label={tr('v3.quality.gunAsiri')} value={String(q.gunAsiri)} tone={q.gunAsiri ? 'nobet' : 'rest'} />
        <Line label={tr('v3.quality.overtime')} note={overtimeNote} value={q.overtimeRange === null ? dash : tr('v3.rules.hoursN', { n: hours(q.overtimeRange) })} tone={q.overtimeRange ? 'mesai' : 'rest'} />
        <Line label={tr('v3.quality.nobet')} value={q.nobetRange === null ? dash : String(q.nobetRange)} tone={(q.nobetRange ?? 0) > 1 ? 'mesai' : 'rest'} />
        <Line label={tr('v3.quality.longest')} value={tr('v3.quality.days', { count: q.longestGap })} tone="neutral" />
        <Row>
          <View style={{ flex: 1 }}>
            <T size={15}>{tr('v3.quality.blocks', { n: q.blockLen })}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {q.blocks.map((b) => (
                <Pill key={b.id} tone="neutral">
                  {nameOf(b.id)} {b.count}
                </Pill>
              ))}
            </View>
          </View>
        </Row>
        <Row>
          <View style={{ flex: 1 }}>
            <T size={15}>{tr('v3.quality.weekend')}</T>
            {weekendNote ? <Muted style={{ marginTop: 2 }}>{weekendNote}</Muted> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {q.weekend.map((b) => (
                <Pill key={b.id} tone="neutral">
                  {nameOf(b.id)} {b.count}
                </Pill>
              ))}
            </View>
          </View>
        </Row>
        {q.week
          ? ([
              ['heavy', q.week.heavy],
              ['over', q.week.over],
            ] as const).map(([key, list]) => (
              <Line
                key={key}
                label={tr(`v3.quality.week_${key}`, { shifts: q.week!.shifts, duties: q.week!.duties })}
                note={list.length ? list.map((x) => `${nameOf(x.id)} ${x.count}`).join(' · ') : null}
                value={list.length ? String(list.reduce((n, x) => n + x.count, 0)) : tr('v3.quality.none')}
                tone={list.length ? 'mesai' : 'rest'}
              />
            ))
          : null}
        <Row>
          <View style={{ flex: 1 }}>
            <T size={15}>{tr('v3.quality.short')}</T>
            {q.shortDays.length ? (
              <Muted style={{ marginTop: 2 }}>
                {compactDays(q.shortDays.map((x) => x.day))} {month}
              </Muted>
            ) : null}
          </View>
          <Pill tone={q.shortDays.length ? 'danger' : 'rest'}>
            {q.shortDays.length ? tr('v3.quality.shortN', { count: q.shortDays.reduce((n, x) => n + x.want - x.got, 0) }) : tr('v3.quality.none')}
          </Pill>
        </Row>
      </List>
    </>
  );
}

export function QualityPanel({ ctx, cells, readOnly }: { ctx: PlanContext; cells: Cells; readOnly: boolean }) {
  const { t: tr } = useI18n();
  const engine = useApp((s) => s.plan.engine);
  const priority = useApp((s) => s.plan.priority);
  const running = useApp((s) => s.generation.running);
  const quality = useMemo(() => scheduleQuality(ctx, cells), [ctx, cells]);
  const fresh = useFresh(engine, cells);
  const solverService = useSolverService();
  const proven = fresh && gunAsiriProven(engine!.stages);
  // 'tidy' kullanıcı kuralı değil, eşitlik bozucu küçük tercihtir
  const allProven = fresh && !!engine!.stages?.every((s) => s.proven || s.key === 'tidy');
  const countsGA = ctx.settings.gunAsiriRule !== 'free';
  const shortTotal = quality.shortDays.reduce((n, x) => n + x.want - x.got, 0);

  // Mesai farkı sınırı (bir mesai) ve bunun için eklenen gün aşırı
  const cap = overtimeCapMinutes(ctx.settings) / 60;
  const over = cap > 0 && (quality.overtimeRange ?? 0) > cap;
  const base = fresh && engine!.gunAsiriBase?.proven ? engine!.gunAsiriBase.value : undefined;
  const added = proven && base !== undefined ? Math.max(0, quality.gunAsiri - base) : 0;
  // Eklenenin ne kadarı hafta sonu eşitliği için, ne kadarı mesai farkı sınırı için
  const beforeWeekend = fresh && engine!.gunAsiriBeforeWeekend?.proven ? engine!.gunAsiriBeforeWeekend.value : undefined;
  const weekendRule = ctx.settings.equalizeWeekend && (!priority || capApplies(priority));
  // Hafta sonu yoklaması kanıtlanmadıysa eklenen sayı iki kurala paylaştırılamaz
  const unsplit = weekendRule && beforeWeekend === undefined;
  const forWeekend = proven && beforeWeekend !== undefined ? Math.min(added, Math.max(0, quality.gunAsiri - beforeWeekend)) : 0;
  const forCap = unsplit ? 0 : added - forWeekend;
  const capNote = forCap > 0 && cap > 0 ? tr(over ? 'v3.engine.capCostPartial' : 'v3.engine.capCost', { count: forCap, cap }) : null;
  const weekendNote = forWeekend > 0 ? tr('v3.engine.weekendCost', { count: forWeekend }) : unsplit && added > 0 ? tr('v3.engine.balanceCost', { count: added }) : null;
  // Kuralsız sayı ölçülemediyse "kaçınılmaz" eşitlik kuralları koşuluyla söylenir
  const underRules = base === undefined && (!priority || capApplies(priority)) && (cap > 0 || ctx.settings.equalizeWeekend);

  const engineLine = !engine
    ? null
    : engine.source === 'offline'
      ? tr('v3.engine.lineOffline')
      : tr(!fresh ? 'v3.engine.lineEdited' : allProven ? 'v3.engine.lineProven' : 'v3.engine.lineUnproven', { s: (engine.ms / 1000).toFixed(1) });

  return (
    <View style={{ marginTop: 8 }}>
      <Scorecard ctx={ctx} quality={quality} overtimeNote={capNote} weekendNote={weekendNote} />
      {engineLine ? <Muted style={{ marginTop: 8 }}>{engineLine}</Muted> : null}
      {!readOnly && over ? (
        <CapCard key={`o${engine?.signature ?? ''}`} ctx={ctx} cells={cells} cap={cap} range={quality.overtimeRange!} shortTotal={shortTotal} fresh={fresh} offline={engine?.source === 'offline'} service={solverService} />
      ) : null}
      {!readOnly && countsGA && fresh && quality.gunAsiri > 0 ? (
        <WhyCard key={engine!.signature} ctx={ctx} count={quality.gunAsiri} shortTotal={shortTotal} proven={proven} base={base} added={added} underRules={underRules} why={[capNote, weekendNote].filter(Boolean).join(' ')} service={solverService} />
      ) : null}
      {!readOnly && fresh && solverService && (quality.gunAsiri > 0 || (quality.nobetRange ?? 0) > 1 || (quality.overtimeRange ?? 0) > 0 || priority) ? (
        <Compare key={`c${engine!.signature}`} service={solverService} disabled={running} />
      ) : null}
      {!readOnly && priority ? <LinkButton title={tr('v3.engine.priorityReset')} onPress={() => void choosePriority(undefined)} /> : null}
    </View>
  );
}

function Card({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  const th = useTheme();
  return (
    <View style={{ marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: th.border, backgroundColor: th.surface }}>
      <T size={15} weight="700">
        {title}
      </T>
      <Muted style={{ marginTop: 4 }}>{text}</Muted>
      {children}
    </View>
  );
}

/** Hangi istek, kilit ya da sabit gün kalkarsa hedef düşer: her aday sunucuda ölçülür, "Dene" uygular. */
function Suggestions({ ctx, goal, current, shortTotal, service }: { ctx: PlanContext; goal: Goal; current: number; shortTotal: number; service: SolverService }) {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  const running = useApp((s) => s.generation.running);
  const [list, setList] = useState<Suggestion[] | 'failed' | null>(null);
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const month = fmtMonth(ctx.calendar.year, ctx.calendar.month, locale);

  useEffect(() => {
    const ctl = new AbortController();
    const near = (useApp.getState().plan.buildNotes ?? []).flatMap((n) => (n.kind === 'gunAsiri' ? [n.day] : []));
    suggestChanges(service, buildArgs(), { value: current, shortTotal }, near, ctl.signal, goal).then(
      (r) => !ctl.signal.aborted && setList(r),
      () => !ctl.signal.aborted && setList('failed'),
    );
    return () => ctl.abort();
  }, [service, goal, current, shortTotal]);

  if (list === null)
    return (
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 10 }}>
        <ActivityIndicator color={th.textMuted} />
        <Muted>{tr('v3.engine.searching')}</Muted>
      </View>
    );
  if (list === 'failed') return <Muted style={{ marginTop: 10 }}>{tr('v3.engine.searchFailed')}</Muted>;
  if (!list.length) return <Muted style={{ marginTop: 10 }}>{tr(goal === 'gunAsiri' ? 'v3.engine.noSingle' : 'v3.engine.noSingleCap')}</Muted>;
  return (
    <>
      {list.map((s) => (
        <View key={`${s.change.kind}${s.change.staffId}${s.change.days.join('.')}`} style={{ marginTop: 10 }}>
          <T size={14} tabular style={{ lineHeight: 20 }}>
            {tr(`v3.engine.${goal === 'gunAsiri' ? 'change' : 'capChange'}_${s.change.kind}`, {
              name: nameOf(s.change.staffId),
              days: `${compactDays(s.change.days)} ${month}`,
              weekday: s.change.kind === 'weekly' ? tr('v3.build.weekdaysShort').split(' ')[(s.change.weekday + 6) % 7] : '',
              from: goal === 'gunAsiri' ? current : hours(current / 60),
              to: goal === 'gunAsiri' ? s.value : hours(s.value / 60),
            })}
          </T>
          <Button title={tr('v3.engine.try')} variant="secondary" disabled={running} style={{ marginTop: 6 }} onPress={() => void applyAndRegenerate(s.change, tr)} />
        </View>
      ))}
    </>
  );
}

/** Mesai farkı sınırı tutmadıysa: kanıtlıysa neden ve hangi değişikliğin düşüreceği. */
function CapCard({ ctx, cells, cap, range, shortTotal, fresh, offline, service }: { ctx: PlanContext; cells: Cells; cap: number; range: number; shortTotal: number; fresh: boolean; offline: boolean; service: SolverService | undefined }) {
  const { t: tr } = useI18n();
  const engine = useApp((s) => s.plan.engine);
  const priority = useApp((s) => s.plan.priority);
  const chosen = !!priority && !capApplies(priority);
  const proven = fresh && !chosen && !!engine?.stages?.find((s) => s.key === 'overtimeCap')?.proven;
  if (!offline && !fresh) return null;

  const people = fairState(ctx, cells).people;
  const hi = people[0];
  const lo = people[people.length - 1];
  const person = (id: string) => ctx.staff.find((s) => s.id === id);
  const blocked = Object.keys(computeBlocks(person(lo.id)!, ctx.calendar, ctx.prev).byDay).length;
  const reason = tr('v3.engine.capReason', {
    hi: shortName(person(hi.id)?.name ?? ''),
    hiHours: hours(hi.net),
    lo: shortName(person(lo.id)?.name ?? ''),
    loHours: hours(lo.net),
    count: blocked,
  });
  const why = proven ? 'v3.engine.capProvenWhy' : chosen ? 'v3.engine.capPriority' : offline ? 'v3.engine.capOffline' : 'v3.engine.capUnproven';

  return (
    <Card title={tr(proven ? 'v3.engine.capImpossible' : 'v3.engine.capOver', { cap, hours: hours(range) })} text={`${tr(why, { cap })} ${reason}`}>
      {proven && service ? <Suggestions ctx={ctx} goal="overtimeCap" current={Math.round(range * 60)} shortTotal={shortTotal} service={service} /> : null}
    </Card>
  );
}

/** Gün aşırı neden var: kaçı sınır yüzünden, kaçı kaçınılmaz; hangi istek/kilit kalkarsa azalır. */
function WhyCard({ ctx, count, shortTotal, proven, base, added, underRules, why, service }: { ctx: PlanContext; count: number; shortTotal: number; proven: boolean; base: number | undefined; added: number; underRules: boolean; why: string; service: SolverService | undefined }) {
  const { t: tr } = useI18n();
  const chosen = useApp((s) => !!s.plan.priority);
  const title = !proven || added > 0 ? 'v3.engine.notProven' : 'v3.engine.unavoidable';
  const text = !proven
    ? tr(chosen ? 'v3.engine.priorityWhy' : 'v3.engine.notProvenWhy')
    : added > 0
      ? [base ? tr('v3.engine.baseWhy', { count: base }) : '', why].filter(Boolean).join(' ')
      : tr(underRules ? 'v3.engine.unavoidableRules' : 'v3.engine.unavoidableWhy');
  return (
    <Card title={tr(title, { count })} text={text}>
      {proven && service ? <Suggestions ctx={ctx} goal="gunAsiri" current={count} shortTotal={shortTotal} service={service} /> : null}
    </Card>
  );
}

function Compare({ service, disabled }: { service: SolverService; disabled: boolean }) {
  const { t: tr } = useI18n();
  const priority = useApp((s) => s.plan.priority);
  const [rows, setRows] = useState<Alternative[] | 'busy' | 'failed' | null>(null);

  const load = () => {
    setRows('busy');
    compareAlternatives(service, buildArgs()).then(setRows, () => setRows('failed'));
  };
  if (rows === null) return <LinkButton title={tr('v3.engine.compare')} onPress={load} />;
  if (rows === 'busy') return <Muted style={{ marginTop: 12 }}>{tr('v3.engine.searching')}</Muted>;
  if (rows === 'failed') return <LinkButton title={tr('v3.engine.compareRetry')} onPress={load} />;
  if (rows.length < 2) return <Muted style={{ marginTop: 12 }}>{tr('v3.engine.compareSame')}</Muted>;

  const current: PriorityId = rows.find((r) => JSON.stringify(r.order) === JSON.stringify(priority))?.id ?? 'default';
  const cell = (text: string, key: string, head = false) => (
    <T key={key} size={head ? 11 : 14} muted={head} weight={head ? '600' : '500'} tabular style={{ flex: 1, textAlign: 'center' }}>
      {text}
    </T>
  );
  return (
    <>
      <SectionLabel>{tr('v3.engine.compareTitle')}</SectionLabel>
      <Muted style={{ marginTop: -4, marginBottom: 8 }}>{tr('v3.engine.compareLead')}</Muted>
      <List>
        {rows.map((r) => (
          <View key={r.id} style={{ paddingVertical: 12 }}>
            <T size={15} weight="600" style={{ marginBottom: 6 }}>
              {tr(`v3.engine.p_${r.id}`)}
            </T>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {(['colGA', 'colNobet', 'colOver', 'colShort'] as const).map((k) => cell(tr(`v3.engine.${k}`), k, true))}
            </View>
            <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }}>
              {cell(String(r.metrics.gunAsiri), 'a')}
              {cell(String(r.metrics.nobetRange), 'b')}
              {cell(tr('v3.rules.hoursN', { n: hours(r.metrics.overtimeGroupRangeMin / 60) }), 'c')}
              {cell(String(r.metrics.shortTotal), 'd')}
            </View>
            {r.id === current ? (
              <Muted style={{ marginTop: 6 }}>{tr('v3.engine.current')}</Muted>
            ) : (
              <Button title={tr('v3.engine.choose')} variant="secondary" disabled={disabled} style={{ marginTop: 8 }} onPress={() => void choosePriority(r.id === 'default' ? undefined : r.order)} />
            )}
          </View>
        ))}
      </List>
    </>
  );
}
