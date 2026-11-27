/**
 * Listenin altı: kalite karnesi, "gün aşırı neden var / ne kalkarsa azalır" ve öncelik karşılaştırması.
 * "Kaçınılmaz" yalnız CP-SAT kanıtladıysa ve girdiler o günden beri değişmediyse yazılır.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import type { Cells, EngineReport } from '../../core/types';
import { gunAsiriProven, type SolverService } from '../../engines/cpsat/client';
import { useI18n } from '../../i18n';
import { buildArgs, useApp } from '../../store/appStore';
import { shortName, type PlanContext } from '../../store/planning';
import { scheduleSignature } from '../../store/serviceBuild';
import { solverService } from '../../store/solver';
import { fmtMonth } from '../../ui/format';
import { Button, LinkButton, List, Muted, Pill, Row, SectionLabel, T, type Tone } from '../../ui/kit';
import { useTheme } from '../../ui/theme';
import { compactDays } from '../build/LeaveStep';
import { scheduleQuality, type Quality } from './quality';
import { applyAndRegenerate, choosePriority } from './retry';
import { compareAlternatives, suggestChanges, type Alternative, type PriorityId, type Suggestion } from './suggest';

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

function Line({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return (
    <Row>
      <View style={{ flex: 1 }}>
        <T size={15}>{label}</T>
      </View>
      <Pill tone={tone}>{value}</Pill>
    </Row>
  );
}

function Scorecard({ ctx, quality: q }: { ctx: PlanContext; quality: Quality }) {
  const { t: tr, locale } = useI18n();
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const month = fmtMonth(ctx.calendar.year, ctx.calendar.month, locale);
  const dash = '–';
  return (
    <>
      <SectionLabel>{tr('v3.quality.title')}</SectionLabel>
      <List>
        <Line label={tr('v3.quality.gunAsiri')} value={String(q.gunAsiri)} tone={q.gunAsiri ? 'nobet' : 'rest'} />
        <Line label={tr('v3.quality.overtime')} value={q.overtimeRange === null ? dash : tr('v3.rules.hoursN', { n: hours(q.overtimeRange) })} tone={q.overtimeRange ? 'mesai' : 'rest'} />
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
  const proven = fresh && gunAsiriProven(engine!.stages);
  // 'tidy' kullanıcı kuralı değil, eşitlik bozucu küçük tercihtir
  const allProven = fresh && !!engine!.stages?.every((s) => s.proven || s.key === 'tidy');
  const countsGA = ctx.settings.gunAsiriRule !== 'free';

  const engineLine = !engine
    ? null
    : engine.source === 'offline'
      ? tr('v3.engine.lineOffline')
      : tr(!fresh ? 'v3.engine.lineEdited' : allProven ? 'v3.engine.lineProven' : 'v3.engine.lineUnproven', { s: (engine.ms / 1000).toFixed(1) });

  return (
    <View style={{ marginTop: 8 }}>
      <Scorecard ctx={ctx} quality={quality} />
      {engineLine ? <Muted style={{ marginTop: 8 }}>{engineLine}</Muted> : null}
      {!readOnly && countsGA && fresh && quality.gunAsiri > 0 ? (
        <WhyCard key={engine!.signature} ctx={ctx} count={quality.gunAsiri} shortTotal={quality.shortDays.reduce((n, x) => n + x.want - x.got, 0)} proven={proven} service={solverService} />
      ) : null}
      {!readOnly && fresh && solverService && (quality.gunAsiri > 0 || (quality.nobetRange ?? 0) > 1 || (quality.overtimeRange ?? 0) > 0 || priority) ? (
        <Compare key={`c${engine!.signature}`} service={solverService} disabled={running} />
      ) : null}
      {!readOnly && priority ? <LinkButton title={tr('v3.engine.priorityReset')} onPress={() => void choosePriority(undefined)} /> : null}
    </View>
  );
}

/** Gün aşırı neden var: kanıt varsa hangi istek/kilit kalkarsa azaldığı ölçülür. */
function WhyCard({ ctx, count, shortTotal, proven, service }: { ctx: PlanContext; count: number; shortTotal: number; proven: boolean; service: SolverService | undefined }) {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  const running = useApp((s) => s.generation.running);
  const chosen = useApp((s) => !!s.plan.priority);
  const [list, setList] = useState<Suggestion[] | 'failed' | null>(null);
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const month = fmtMonth(ctx.calendar.year, ctx.calendar.month, locale);

  useEffect(() => {
    if (!proven || !service) return;
    const ctl = new AbortController();
    const near = (useApp.getState().plan.buildNotes ?? []).flatMap((n) => (n.kind === 'gunAsiri' ? [n.day] : []));
    suggestChanges(service, buildArgs(), { gunAsiri: count, shortTotal }, near, ctl.signal).then(
      (r) => !ctl.signal.aborted && setList(r),
      () => !ctl.signal.aborted && setList('failed'),
    );
    return () => ctl.abort();
  }, [proven, service, count, shortTotal]);

  return (
    <View style={{ marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: th.border, backgroundColor: th.surface }}>
      <T size={15} weight="700">
        {tr(proven ? 'v3.engine.unavoidable' : 'v3.engine.notProven', { count })}
      </T>
      <Muted style={{ marginTop: 4 }}>{tr(proven ? 'v3.engine.unavoidableWhy' : chosen ? 'v3.engine.priorityWhy' : 'v3.engine.notProvenWhy')}</Muted>
      {!proven ? null : list === null ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 10 }}>
          <ActivityIndicator color={th.textMuted} />
          <Muted>{tr('v3.engine.searching')}</Muted>
        </View>
      ) : list === 'failed' ? (
        <Muted style={{ marginTop: 10 }}>{tr('v3.engine.searchFailed')}</Muted>
      ) : list.length === 0 ? (
        <Muted style={{ marginTop: 10 }}>{tr('v3.engine.noSingle')}</Muted>
      ) : (
        list.map((s) => (
          <View key={`${s.change.kind}${s.change.staffId}${s.change.days.join('.')}`} style={{ marginTop: 10 }}>
            <T size={14} tabular style={{ lineHeight: 20 }}>
              {tr(`v3.engine.change_${s.change.kind}`, { name: nameOf(s.change.staffId), days: `${compactDays(s.change.days)} ${month}`, from: count, to: s.gunAsiri })}
            </T>
            <Button title={tr('v3.engine.try')} variant="secondary" disabled={running} style={{ marginTop: 6 }} onPress={() => void applyAndRegenerate(s.change, tr)} />
          </View>
        ))
      )}
    </View>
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
