/**
 * Çizelge kuralları: her kural bir soru, sade seçenekler ve seçime göre değişen bir örnek.
 * Satıra dokununca açılır; kapalıyken şu anki yanıt görünür. Yasal kurallar kilitlidir.
 */
import { useRouter } from 'expo-router';
import { Check, ChevronDown, ChevronLeft, CircleHelp, Lock, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { BackHandler, Pressable, View } from 'react-native';
import { parseHM } from '../core/dates';
import type { Settings } from '../core/types';
import { defaultRules, lastNightSplit, maxGapDays, monthTarget, RULES, type ExCell, type Example, type RuleDef, type RuleId, type Verdict } from '../features/rules/rules';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { useReadOnly } from '../store/cloudStore';
import { Button, Header, ICON, IconButton, LinkButton, List, Muted, Reveal, Row, Screen, SectionLabel, Sheet, Stepper, T, Title } from '../ui/kit';
import { Collapsible } from '../ui/Collapsible';
import { useTheme } from '../ui/theme';

const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const toMin = (s: string) => Math.round(parseHM(s) * 60);
const LEGAL: Example = {
  rows: [
    { cells: ['NOBET', 'DINLENME', 'FREE'], verdict: 'yes' },
    { cells: ['NOBET', 'MESAI', 'FREE'], verdict: 'no' },
    { cells: ['NOBET', 'IZIN', 'IZIN'], verdict: 'no' },
  ],
};

export default function RulesScreen() {
  const { t: tr } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const saved = useApp((s) => s.settings);
  const readOnly = useReadOnly();
  // Değişiklikler taslakta tutulur; "Kaydet"e basınca yazılır
  const [draft, setDraft] = useState<Partial<Settings>>({});
  const settings = React.useMemo<Settings>(() => ({ ...saved, ...draft }), [saved, draft]);
  const dirty = (Object.keys(draft) as (keyof Settings)[]).some((k) => JSON.stringify(draft[k]) !== JSON.stringify(saved[k]));
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState<RuleId | 'legal' | null>(null);
  const toggle = (id: RuleId | 'legal') => setOpen((o) => (o === id ? null : id));
  const patch = (p: Partial<Settings>) => setDraft((d) => ({ ...d, ...p }));
  // Oluşturma akışından gelindiyse geri dönüş aynı adıma (3) açılır
  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/ayarlar')), [router]);
  const back = useCallback(() => (dirty ? setConfirm(true) : leave()), [dirty, leave]);
  const save = () => {
    void useApp.getState().saveSettings({ ...useApp.getState().settings, ...draft });
    useApp.getState().showToast(tr('v3.rules.saved'));
    leave();
  };
  const reset = () => {
    setDraft(defaultRules(settings));
    useApp.getState().showToast(tr('v3.rules.resetDone'));
  };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);

  return (
    <Screen footer={readOnly ? undefined : <Button title={tr(dirty ? 'v3.rules.save' : 'v3.rules.noChange')} disabled={!dirty} onPress={save} />}>
      <Header
        left={
          <IconButton label={tr('v3.common.back')} onPress={back}>
            <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
          </IconButton>
        }
      />
      <Title size={26}>{tr('v3.rules.title')}</Title>
      <Muted style={{ marginTop: -12, marginBottom: 12 }}>{tr(readOnly ? 'v3.rules.leadStaff' : 'v3.rules.lead')}</Muted>
      <Legend />

      <SectionLabel>{tr('v3.rules.section.legal')}</SectionLabel>
      <List>
        <RuleBlock
          title={tr('v3.rules.legal.q')}
          value={tr('v3.rules.legal.value')}
          open={open === 'legal'}
          onToggle={() => toggle('legal')}
          icon={<Lock size={16} strokeWidth={ICON} color={th.textMuted} />}
        >
          <ExampleBox example={LEGAL} text={tr('v3.rules.legal.ex')} />
        </RuleBlock>
      </List>

      {(['leave', 'duty', 'mesai', 'fair', 'advanced', 'hours'] as const).map((section) => {
        const list = (
          <>
            {section === 'hours' ? <HoursRows settings={settings} patch={patch} readOnly={readOnly} /> : null}
            <List>
              {RULES.filter((r) => r.section === section && (r.visible?.(settings) ?? true)).map((r) => (
                <RuleBlock key={r.id} title={tr(`v3.rules.${r.id}.q`)} value={tr(`v3.rules.${r.id}.o_${r.get(settings)}`)} open={open === r.id} onToggle={() => toggle(r.id)}>
                  <RuleBody rule={r} settings={settings} patch={patch} readOnly={readOnly} />
                </RuleBlock>
              ))}
            </List>
          </>
        );
        return section === 'advanced' ? (
          <Collapsible key={section} title={tr('v3.rules.section.advanced')} sub={tr('v3.rules.advancedSub')}>
            {list}
          </Collapsible>
        ) : (
          <React.Fragment key={section}>
            <SectionLabel>{tr(`v3.rules.section.${section}`)}</SectionLabel>
            {list}
          </React.Fragment>
        );
      })}

      <Muted style={{ marginTop: 16 }}>{tr('v3.rules.when')}</Muted>
      {readOnly ? null : <LinkButton title={tr('v3.rules.reset')} onPress={reset} />}
      <Sheet visible={confirm} onClose={() => setConfirm(false)} closeLabel={tr('v3.common.close')}>
        <T size={20} weight="700">
          {tr('v3.rules.leaveTitle')}
        </T>
        <Muted style={{ marginTop: 4, marginBottom: 16 }}>{tr('v3.rules.leaveText')}</Muted>
        <Button title={tr('v3.rules.save')} onPress={save} />
        <Button title={tr('v3.rules.leaveDiscard')} variant="ghost" style={{ marginTop: 4 }} onPress={leave} />
      </Sheet>
    </Screen>
  );
}

function RuleBlock({
  title,
  value,
  open,
  onToggle,
  icon,
  children,
}: {
  title: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const th = useTheme();
  return (
    <View>
      <Row label={`${title} ${value}`} onPress={onToggle}>
        {icon}
        <View style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}>
          <T size={15} weight="600">
            {title}
          </T>
          <T size={13} color={th.primary} style={{ marginTop: 2 }}>
            {value}
          </T>
        </View>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <ChevronDown size={18} strokeWidth={ICON} color={th.textMuted} />
        </View>
      </Row>
      <Reveal open={open}>
        <View style={{ paddingBottom: 14 }}>{children}</View>
      </Reveal>
    </View>
  );
}

function RuleBody({ rule, settings, patch, readOnly }: { rule: RuleDef; settings: Settings; patch: (p: Partial<Settings>) => void; readOnly: boolean }) {
  const { t: tr } = useI18n();
  const value = rule.get(settings);
  const days = maxGapDays(settings);
  return (
    <>
      <View accessibilityRole="radiogroup" style={{ marginBottom: 8 }}>
        {rule.options.map((o) => (
          <Choice key={o} label={tr(`v3.rules.${rule.id}.o_${o}`)} on={o === value} disabled={readOnly} onPress={() => patch(rule.set(settings, o))} />
        ))}
      </View>
      {rule.id === 'gap' && value === 'max_days' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <T size={15}>{tr('v3.rules.gap.days')}</T>
          <Stepper label={tr('v3.rules.gap.days')} value={days} min={1} max={15} disabled={readOnly} onChange={(v) => patch({ gapRule: { mode: 'max_days', maxDays: v }, maxGap: v })} />
        </View>
      ) : null}
      {rule.id === 'weekPattern' && value === 'yes'
        ? (
            [
              ['weekMesai', settings.weekMesai ?? 2, 0, 5],
              ['weekNobet', settings.weekNobet ?? 1, 1, 3],
            ] as const
          ).map(([key, v, min, max]) => (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <T size={15}>{tr(`v3.build.${key}`)}</T>
              <Stepper label={tr(`v3.build.${key}`)} value={v} min={min} max={max} disabled={readOnly} onChange={(n) => patch({ [key]: n })} />
            </View>
          ))
        : null}
      <ExampleBox
        example={rule.example(settings)}
        text={tr(`v3.rules.${rule.id}.ex_${value}`, { days, over: days + 1, shifts: settings.weekMesai ?? 2, duties: settings.weekNobet ?? 1, ...lastNightSplit(settings) })}
      />
    </>
  );
}

function Choice({ label, on, disabled, onPress }: { label: string; on: boolean; disabled: boolean; onPress: () => void }) {
  const th = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: on ? 6 : 1.5, borderColor: on ? th.primary : th.textMuted }} />
      <T size={15} weight={on ? '600' : '400'} style={{ flex: 1 }}>
        {label}
      </T>
    </Pressable>
  );
}

function VerdictLine({ v }: { v: Verdict }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const color = v === 'yes' ? th.success : v === 'no' ? th.danger : th.warning;
  const Icon = v === 'yes' ? Check : v === 'no' ? X : CircleHelp;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
      <Icon size={14} strokeWidth={1.5} color={color} />
      <T size={12} weight="600" color={color}>
        {tr(`v3.rules.verdict.${v}`)}
      </T>
    </View>
  );
}

function Cell({ c }: { c: ExCell }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const base = { flex: 1, minWidth: 0, maxWidth: 44, height: 30, borderRadius: 7, alignItems: 'center' as const, justifyContent: 'center' as const };
  if (typeof c === 'object')
    return (
      <View style={[base, { maxWidth: 72, backgroundColor: th.surface }]}>
        <T size={13} weight="600" tabular>
          {c.text}
        </T>
      </View>
    );
  if (c === 'OK' || c === 'NO') {
    const Icon = c === 'OK' ? Check : X;
    return (
      <View style={[base, { backgroundColor: c === 'OK' ? th.cell.DINLENME.bg : th.dangerSoft }]}>
        <Icon size={14} strokeWidth={1.5} color={c === 'OK' ? th.success : th.danger} />
      </View>
    );
  }
  if (c === 'FREE')
    return (
      <View style={[base, { borderWidth: 1, borderStyle: 'dashed', borderColor: th.textMuted }]}>
        <T size={12} muted>
          ?
        </T>
      </View>
    );
  const empty = c === 'BOS';
  return (
    <View style={[base, { backgroundColor: empty ? th.surface : th.cell[c].bg }]}>
      <T size={12} weight="600" color={th.cell[c].fg}>
        {empty ? '–' : tr(`v3.letter.${c}`)}
      </T>
    </View>
  );
}

const OWN_LABELS = new Set(['duty', 'shift', 'want', 'written', 'can', 'thisMonth', 'nextMonth']);

function ExampleBox({ example, text }: { example: Example; text: string }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const wd = tr('v3.build.weekdaysShort').split(' ');
  const caps = example.rows.some((r) => r.label === 'duty');
  const wide = !caps && example.rows.some((r) => r.label && OWN_LABELS.has(r.label));
  const labelW = caps ? 46 : wide ? 84 : 58;
  // Uzun şeritte isim sütunu yer kaplamasın (metin zaten kişiyi söylüyor)
  const stacked = !caps && example.rows.some((r) => r.cells.length > 7);
  const numeric = wide || example.rows.every((r) => r.cells.every((c) => typeof c === 'object'));
  return (
    <View style={{ borderRadius: 12, padding: 12, backgroundColor: th.surfaceAlt }}>
      <T size={12} weight="700" muted style={{ marginBottom: example.rows.length ? 8 : 4 }}>
        {tr('v3.rules.example')}
      </T>
      {example.head ? (
        <View style={{ flexDirection: 'row', gap: 3, marginBottom: 4 }}>
          {stacked ? null : <View style={{ width: labelW }} />}
          {example.head.map((d, i) => (
            <View key={i} style={{ flex: 1, maxWidth: numeric ? 72 : 44, alignItems: 'center' }}>
              <T size={11} muted>
                {wd[d]}
              </T>
              {example.dates ? (
                <T size={11} weight="600" tabular>
                  {example.dates[i]}
                </T>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {example.rows.map((r, i) => (
        <View key={i} style={{ marginBottom: r.verdict ? 8 : 4 }}>
          <View style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}>
            {stacked || !r.label ? null : (
              <View style={{ width: labelW }}>
                <T size={12} weight="500" numberOfLines={1}>
                  {OWN_LABELS.has(r.label) ? tr(`v3.rules.row.${r.label}`) : r.label}
                </T>
              </View>
            )}
            {r.cells.map((c, j) => (
              <Cell key={j} c={c} />
            ))}
          </View>
          {r.verdict ? <VerdictLine v={r.verdict} /> : null}
        </View>
      ))}
      <T size={13} style={{ marginTop: example.rows.length ? 4 : 0, lineHeight: 19 }}>
        {text}
      </T>
    </View>
  );
}

/** Örneklerdeki harflerin anlamı */
const LEGEND: [ExCell, string][] = [
  ['NOBET', 'N'],
  ['MESAI', 'M'],
  ['DINLENME', 'D'],
  ['IZIN', 'I'],
  ['BOS', 'B'],
  ['OK', 'O'],
  ['NO', 'X'],
  ['FREE', 'F'],
];
function Legend() {
  const { t: tr } = useI18n();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 4 }}>
      {LEGEND.map(([c, k]) => (
        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 28, flexDirection: 'row' }}>
            <Cell c={c} />
          </View>
          <T size={12} muted>
            {tr(`v3.rules.legend.${k}`)}
          </T>
        </View>
      ))}
    </View>
  );
}

function HoursRows({ settings: s, patch, readOnly }: { settings: Settings; patch: (p: Partial<Settings>) => void; readOnly: boolean }) {
  const { t: tr } = useI18n();
  const ms = toMin(s.mesaiStart);
  const me = toMin(s.mesaiEnd);
  const ns = toMin(s.nobetStart);
  const hours = (v: number) => tr('v3.rules.hoursN', { n: v });
  const row = (key: string, node: React.ReactNode, sub: string) => (
    <Row key={key}>
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}>
        <T size={15} weight="600">
          {tr(`v3.rules.h.${key}`)}
        </T>
        <T size={13} muted tabular style={{ marginTop: 2 }}>
          {sub}
        </T>
      </View>
      {node}
    </Row>
  );
  const time = (key: string, v: number, min: number, max: number, set: (m: number) => void) => (
    <Stepper label={tr(`v3.rules.h.${key}`)} value={v} step={30} min={min} max={max} format={hm} disabled={readOnly} onChange={set} />
  );
  const num = (key: string, v: number, step: number, min: number, max: number, set: (n: number) => void) => (
    <Stepper label={tr(`v3.rules.h.${key}`)} value={v} step={step} min={min} max={max} format={hours} disabled={readOnly} onChange={set} />
  );
  return (
    <List style={{ marginBottom: 12 }}>
      {row('nobetStart', time('nobetStart', ns, 0, 1410, (m) => patch({ nobetStart: hm(m) })), tr('v3.rules.h.nobetStartEx', { t: hm(ns) }))}
      {row('credit', num('credit', s.nobetCreditHours, 1, 1, 24, (v) => patch({ nobetCreditHours: v })), tr('v3.rules.h.creditEx', { total: s.nobetCreditHours * 6 }))}
      {row('mesaiStart', time('mesaiStart', ms, 0, me - 60, (m) => patch({ mesaiStart: hm(m) })), tr('v3.rules.h.mesaiStartEx', { a: hm(ms), b: hm(me) }))}
      {row('mesaiEnd', time('mesaiEnd', me, ms + 60, 1410, (m) => patch({ mesaiEnd: hm(m) })), tr('v3.rules.h.mesaiEndEx', { n: (me - ms) / 60 }))}
      {row('daily', num('daily', s.dailyNormalHours, 0.5, 1, 12, (v) => patch({ dailyNormalHours: v })), tr('v3.rules.h.dailyEx', { n: s.dailyNormalHours, total: monthTarget(s) }))}
      {row('half', num('half', s.halfDayHours, 0.5, 0, 12, (v) => patch({ halfDayHours: v })), tr('v3.rules.h.halfEx', { n: s.halfDayHours }))}
    </List>
  );
}
