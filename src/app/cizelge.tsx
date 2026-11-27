/**
 * Çizelge: ay görünümü ana yüzey. Kişiler satırda, günler yatay kayar.
 * Hücreye dokun → elle değiştir → kurallar anında kontrol edilir (yasal = kırmızı, kaydedilmez;
 * tercih = sarı, kaydedilir ve kilitlenir). "Elle düzenle"den gelinirse sorunlu hücre parlar.
 */
import { useRouter } from 'expo-router';
import { AlertTriangle, BarChart3, ChevronLeft, ChevronRight, FileDown, Lock, Share2 } from 'lucide-react-native';
import { explainShortDays, fairState, type FairState } from '../features/schedule/explainDay';
import { FairPrompt } from '../features/schedule/FairPrompt';
import { OfflineBanner, QualityPanel } from '../features/schedule/QualityPanel';
import { ShortDays } from '../features/schedule/ShortDays';
import { ExportSheet } from '../features/output/ExportSheet';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { nextMonth, prevMonth } from '../core/dates';
import type { Cells, CellType, LockValue, MonthPlan } from '../core/types';
import { useI18n } from '../i18n';
import { commitCells, useApp } from '../store/appStore';
import { useCloud, useReadOnly } from '../store/cloudStore';
import { usePlanContext } from '../store/hooks';
import { dayShortfall, previewCellEdit, previewLeave, shortName, suggestFocusStaff, type EditPreview, type LeavePreview } from '../store/planning';
import { fmtDayLong, fmtDayShort, fmtMonth, fmtMonthYear, fmtWeekdayShort } from '../ui/format';
import {
  Alert,
  Button,
  EASE_OPEN,
  Header,
  ICON,
  IconButton,
  LinkButton,
  Muted,
  OptionGrid,
  Segmented,
  Pill,
  Screen,
  Sheet,
  T,
  Title,
  useNative,
  useReduceMotion,
} from '../ui/kit';
import { useLayout, useTheme } from '../ui/theme';
import { VIOLATION_KEY } from '../ui/violationText';

const COL = 44;
const ROW_H = 48;
const HEAD_H = 44;
const NAME_W = 92;
const TOT_W = 40;

const EDIT_OPTIONS: LockValue[] = ['NOBET', 'MESAI', 'BOS'];
/** Hücre menüsü: görevler + tek günlük yıllık izin (personelin izinlerine yazılır). */
type SheetOption = LockValue | 'IZIN';
const SHEET_OPTIONS: SheetOption[] = [...EDIT_OPTIONS, 'IZIN'];

/** Sorunlu hücre halkası: yalnızca opacity/scale (maketteki box-shadow parlamasının GPU karşılığı) */
function GlowRing() {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [p] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(p, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
        Animated.timing(p, { toValue: 0, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
      ]),
      { iterations: 4 },
    );
    pulse.start();
    return () => pulse.stop();
  }, [p, reduced]);
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: -6,
          left: -6,
          right: -6,
          bottom: -6,
          borderRadius: 16,
          borderWidth: 6,
          borderColor: t.primary,
          opacity: p.interpolate({ inputRange: [0, 1], outputRange: [0, 0.28] }),
        }}
      />
      <View pointerEvents="none" style={{ position: 'absolute', top: -3, left: -3, right: -3, bottom: -3, borderRadius: 13, borderWidth: 2, borderColor: t.primary }} />
    </>
  );
}

/**
 * Çizelge satırı: bir kişi vurgulanınca (Bugün'den "Mesaide" listesinden gelince) o satır parlar,
 * diğerleri solar. Yalnızca opacity/transform; azaltılmış harekette anlık.
 */
function HlRow({ mode, style, children }: { mode: 'none' | 'hot' | 'dim'; style: ViewStyle; children: React.ReactNode }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [o] = useState(() => new Animated.Value(1));
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const to = mode === 'dim' ? 0.22 : 1;
    if (reduced) o.setValue(to);
    else Animated.timing(o, { toValue: to, duration: 320, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  }, [mode, reduced, o]);
  useEffect(() => {
    if (mode !== 'hot') {
      pulse.setValue(0);
      return;
    }
    if (reduced) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 550, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
        Animated.timing(pulse, { toValue: 0.25, duration: 550, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [mode, reduced, pulse]);
  return (
    <Animated.View style={[style, { opacity: o }]}>
      {mode === 'hot' ? (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: t.primary, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.08, 0.22] }) }]}
        />
      ) : null}
      {children}
    </Animated.View>
  );
}

/** Bir gün sütunu parlar, diğer günler solar (kişi seçili değilse). Yalnızca opacity. */
function DayGlow({ day, total }: { day: number | null; total: number }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [o] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));
  // Solarken son gün yerinde kalsın
  const [shown, setShown] = useState<number | null>(day);
  if (day !== null && day !== shown) setShown(day);
  const on = day !== null;
  useEffect(() => {
    if (reduced) {
      o.setValue(on ? 1 : 0);
      return;
    }
    Animated.timing(o, { toValue: on ? 1 : 0, duration: 320, easing: EASE_OPEN, useNativeDriver: useNative }).start();
    if (!on) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 550, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
        Animated.timing(pulse, { toValue: 0, duration: 550, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, reduced, o, pulse]);
  if (shown === null) return null;
  const fade = { position: 'absolute' as const, top: HEAD_H, bottom: 0, backgroundColor: t.surface, opacity: 0.78 };
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: o }]}>
      <View style={[fade, { left: 0, width: (shown - 1) * COL }]} />
      <View style={[fade, { left: shown * COL, width: (total - shown) * COL }]} />
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: (shown - 1) * COL,
          width: COL,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: t.primary,
          backgroundColor: t.primarySoft,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
        }}
      />
    </Animated.View>
  );
}

const Cell = memo(function Cell({
  type,
  locked,
  glow,
  selected,
  label,
  letter,
  onPress,
}: {
  type: CellType;
  locked: boolean;
  glow: boolean;
  selected: boolean;
  label: string;
  letter: string;
  onPress: () => void;
}) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const c = t.cell[type];
  const dashed = type === 'IZIN' || type === 'ISTEK';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ width: COL, height: ROW_H, alignItems: 'center', justifyContent: 'center' }}
    >
      {({ pressed }) => (
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 10,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: type === 'BOS' ? 'transparent' : c.bg,
          borderWidth: dashed ? 1 : 0,
          borderStyle: dashed ? 'dashed' : 'solid',
          borderColor: t.border,
          transform: pressed && !reduced ? [{ scale: 0.94 }] : [],
        }}
      >
      <T size={13} weight="700" color={c.fg}>
        {letter}
      </T>
      {locked ? <View style={{ position: 'absolute', top: 3, right: 3, width: 5, height: 5, borderRadius: 3, backgroundColor: c.fg }} /> : null}
      {selected && !glow ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: -3, left: -3, right: -3, bottom: -3, borderRadius: 13, borderWidth: 2, borderColor: t.primary }} />
      ) : null}
      {glow ? <GlowRing /> : null}
      </View>
      )}
    </Pressable>
  );
});

export default function ScheduleScreen() {
  const t = useTheme();
  const router = useRouter();
  const { t: tr, locale } = useI18n();
  const { width } = useLayout();
  const plan = useApp((s) => s.plan);
  const year = useApp((s) => s.year);
  const month = useApp((s) => s.month);
  const focus = useApp((s) => s.focus);
  const hlStaff = useApp((s) => s.highlightStaff);
  const hlMode = (id: string): 'none' | 'hot' | 'dim' => (!hlStaff ? 'none' : id === hlStaff ? 'hot' : 'dim');
  const hlDay = useApp((s) => s.highlightDay);
  const hlSeq = useApp((s) => s.highlightSeq);
  const hlOn = !!hlStaff || hlDay !== null;
  // Vurgu 4 sn sürer, sonra yumuşakça normale döner; sayfadan çıkınca da temizlenir
  useEffect(() => {
    if (!hlOn) return;
    const id = setTimeout(() => useApp.getState().setHighlight(null), 4000);
    return () => clearTimeout(id);
  }, [hlOn, hlSeq]);
  useEffect(() => () => useApp.getState().setHighlight(null), []);
  const running = useApp((s) => s.generation.running);
  const ctx = usePlanContext();
  const cells = plan.cells;
  const days = ctx.calendar.days;
  const hScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const vScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const gridY = useRef(0);

  const [sel, setSel] = useState<{ staffId: string; day: number } | null>(null);
  const [msg, setMsg] = useState<{ tone: 'bad' | 'soft'; text: string; confirm?: SheetOption } | null>(null);
  const reduced = useReduceMotion();

  // Odak: "Elle düzenle" ile gelinen gün; kişi verilmemişse o güne yazılabilecek ilk kişi seçilir
  const short = useMemo(() => (focus && cells ? dayShortfall(ctx, cells, focus.day) : null), [focus, cells, ctx]);
  const focusValue: LockValue = short && short.nobet > 0 ? 'NOBET' : 'MESAI';
  const focusStaff = useMemo(() => {
    if (!focus || !cells) return null;
    return focus.staffId ?? suggestFocusStaff(ctx, cells, focus.day, focusValue);
  }, [focus, cells, ctx, focusValue]);

  useEffect(() => {
    if (!focus) return;
    const x = Math.max(0, (focus.day - 1) * COL - (width - NAME_W - TOT_W - 40) / 2);
    const id = setTimeout(() => hScroll.current?.scrollTo({ x, animated: !reduced }), 120);
    return () => clearTimeout(id);
  }, [focus, width, reduced]);

  // Nota dokununca: ilgili güne ve satıra kaydır (sheet kapanırken başlamasın diye kısa gecikme)
  const rowIds = ctx.staff.map((s) => s.id).join('|');
  useEffect(() => {
    if (hlDay === null) return;
    const id = setTimeout(() => {
      hScroll.current?.scrollTo({ x: Math.max(0, (hlDay - 1) * COL - (width - NAME_W - TOT_W - 40) / 2), animated: !reduced });
      const row = hlStaff ? Math.max(0, rowIds.split('|').indexOf(hlStaff)) : 0;
      vScroll.current?.scrollTo({ y: Math.max(0, gridY.current + (hlStaff ? HEAD_H + row * ROW_H - 200 : -24)), animated: !reduced });
    }, 220);
    return () => clearTimeout(id);
  }, [hlDay, hlStaff, hlSeq, rowIds, width, reduced]);

  // Eksik kapandıysa odağı bırak
  useEffect(() => {
    if (focus && short && short.nobet === 0 && short.mesai === 0) {
      useApp.getState().setFocus(null);
      useApp.getState().showToast(tr('v3.schedule.focusDone', { month: fmtMonth(year, month, locale) }));
    }
  }, [focus, short, tr, year, month, locale]);

  // Personel cihazı: salt okunur, "Ekip / Ben" görünümü
  const readOnly = useReadOnly();
  const me = useCloud((s) => s.link?.memberId ?? null);
  const conflicted = useCloud((s) => s.conflicts.includes(plan.id));
  const [view, setView] = useState<'team' | 'me'>('team');
  const rows = readOnly && me && view === 'me' ? ctx.staff.filter((s) => s.id === me) : ctx.staff;
  const selStaff = sel ? ctx.staff.find((s) => s.id === sel.staffId) : undefined;
  const selCell = sel && cells ? cells[sel.staffId]?.[sel.day] : undefined;
  const previews = useMemo(() => {
    if (!sel || !cells) return null;
    const out = {} as Record<SheetOption, EditPreview>;
    for (const v of EDIT_OPTIONS) out[v] = previewCellEdit(ctx, cells, sel.staffId, sel.day, v);
    out.IZIN = previewLeave(ctx, cells, sel.staffId, sel.day);
    return out;
  }, [sel, cells, ctx]);

  const violationText = (p: EditPreview) =>
    p.violations
      .slice(0, 2)
      .map((v) => {
        const who = ctx.staff.find((s) => s.id === v.staffId)?.name ?? '';
        const date = v.day ? fmtDayShort(year, month, v.day, locale) : '';
        return tr(VIOLATION_KEY[v.code], { name: who, date });
      })
      .join(' ');

  // Elle değişiklik saatleri eşitsizleştirdiyse sor (zaten eşitsizdiyse ve kötüleşmediyse sorma)
  const [fair, setFair] = useState<FairState | null>(null);
  const askFair = (before: MonthPlan, next: Cells) => {
    if (!before.cells) return;
    const now = fairState(ctx, next);
    if (now.range > fairState(ctx, before.cells).range) {
      useApp.setState({ showNotes: false });
      setFair(now);
    }
  };

  const closeSheet = () => {
    setSel(null);
    setMsg(null);
  };

  const choose = async (v: SheetOption, confirmed = false) => {
    if (!sel || !previews || !selStaff) return;
    if (v === 'IZIN' && selCell?.t === 'IZIN') {
      closeSheet();
      return;
    }
    const p = previews[v];
    if (p.level === 'legal') {
      setMsg({ tone: 'bad', text: violationText(p) });
      return;
    }
    // Tercih ihlali: sarı uyarı, kullanıcı onaylarsa kaydedilir ve kilitlenir
    if (p.level === 'preference' && !confirmed) {
      setMsg({ tone: 'soft', text: violationText(p), confirm: v });
      return;
    }
    const date = fmtDayShort(year, month, sel.day, locale);
    const first = selStaff.name.split(/\s+/)[0];
    if (v === 'IZIN') {
      const before = selStaff;
      const updated = (p as LeavePreview).staff.find((s) => s.id === before.id);
      if (updated) await useApp.getState().saveStaff(updated);
      const prev = await commitCells(p.cells);
      closeSheet();
      useApp.getState().showToast(tr('v3.schedule.leaveAdded', { name: first, date }), async () => {
        await useApp.getState().saveStaff(before);
        await useApp.getState().savePlan(prev);
      });
      return;
    }
    const prev = await commitCells(p.cells);
    closeSheet();
    askFair(prev, p.cells);
    useApp.getState().showToast(tr('v3.schedule.edited', { name: first, date, type: tr(`v3.cell.${v}`) }), () => useApp.getState().savePlan(prev));
  };

  const unlock = async () => {
    if (!sel || !cells || !selCell) return;
    const row = { ...(cells[sel.staffId] ?? {}) };
    row[sel.day] = { ...selCell, locked: false };
    const prev = await commitCells({ ...cells, [sel.staffId]: row });
    closeSheet();
    useApp.getState().showToast(tr('v3.schedule.unlocked'), () => useApp.getState().savePlan(prev));
  };

  const [exportOpen, setExportOpen] = useState(false);
  const go = (dir: -1 | 1) => {
    const n = dir < 0 ? prevMonth(year, month) : nextMonth(year, month);
    useApp.getState().setMonth(n.year, n.month);
  };

  const header = (
    <Header
      left={
        <>
          <IconButton label={tr('v3.common.prevMonth')} onPress={() => !running && go(-1)}>
            <ChevronLeft size={20} strokeWidth={ICON} color={t.text} />
          </IconButton>
          <T size={17} weight="700" tabular>
            {fmtMonthYear(year, month, locale)}
          </T>
          <IconButton label={tr('v3.common.nextMonth')} onPress={() => !running && go(1)}>
            <ChevronRight size={20} strokeWidth={ICON} color={t.text} />
          </IconButton>
        </>
      }
      right={
        cells ? (
          <>
            <IconButton label={tr('v3.schedule.balance')} onPress={() => router.push('/denge')}>
              <BarChart3 size={20} strokeWidth={ICON} color={t.text} />
            </IconButton>
            {readOnly ? null : (
              <IconButton label={tr('v3.export.title')} onPress={() => setExportOpen(true)}>
                <FileDown size={20} strokeWidth={ICON} color={t.text} />
              </IconButton>
            )}
            {readOnly ? null : (
              <IconButton label={tr('v3.schedule.share')} onPress={() => router.push('/paylas')}>
                <Share2 size={20} strokeWidth={ICON} color={t.text} />
              </IconButton>
            )}
          </>
        ) : null
      }
    />
  );

  if (!cells) {
    const failed = plan.diagnoses.some((d) => d.code !== 'CANCELLED');
    return (
      <Screen>
        {header}
        <Title size={26}>{tr('v3.schedule.emptyTitle')}</Title>
        <Muted style={{ marginTop: -12, marginBottom: 20 }}>{tr('v3.schedule.emptyText', { month: fmtMonth(year, month, locale) })}</Muted>
        {readOnly ? (
          <Muted>{tr('v3.schedule.notPublished')}</Muted>
        ) : (
          <Button title={tr('v3.schedule.create', { month: fmtMonth(year, month, locale) })} onPress={() => router.push('/olustur')} />
        )}
        {failed && !readOnly ? <Button title={tr('v3.schedule.seeIssues')} variant="ghost" onPress={() => router.push('/sorunlar')} style={{ marginTop: 4 }} /> : null}
      </Screen>
    );
  }

  const missing = short ? short.nobet + short.mesai : 0;
  // Odak yokken de eksik günler, nedenleriyle görünür
  const shortList = focus ? [] : explainShortDays(ctx, cells);

  return (
    <Screen scrollRef={vScroll}>
      {header}
      {focus && missing > 0 ? (
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: t.primarySoft, marginBottom: 12 }}>
          <AlertTriangle size={18} strokeWidth={ICON} color={t.primary} />
          <T size={13} color={t.primary} style={{ flex: 1 }}>
            <T size={13} weight="700" color={t.primary}>
              {fmtDayLong(year, month, focus.day, locale)}:{' '}
            </T>
            {focusStaff
              ? tr('v3.schedule.focusHint', { count: missing, type: tr(`v3.cell.${focusValue}`) })
              : tr('v3.schedule.focusNoOne', { count: missing, type: tr(`v3.cell.${focusValue}`) })}
          </T>
        </View>
      ) : null}

      {focus ? null : <OfflineBanner engine={plan.engine} />}
      <ShortDays ctx={ctx} cells={cells} list={shortList}
        notes={focus ? [] : (plan.buildNotes ?? [])}
        readOnly={readOnly}
        onShowDay={(day) => useApp.getState().setFocus({ day, staffId: null })}
        onLocate={(staffId, day) => useApp.getState().setHighlight(staffId, day)}
        onEdited={askFair}
      />
      <FairPrompt ctx={ctx} state={fair} onClose={() => setFair(null)} />

      {conflicted ? (
        <View style={{ marginBottom: 12 }}>
          <Alert tone="soft">{tr('v3.schedule.conflictNote')}</Alert>
        </View>
      ) : null}
      {readOnly && me ? (
        <Segmented<'team' | 'me'>
          value={view}
          onChange={setView}
          options={[
            { value: 'team', label: tr('v3.schedule.viewTeam') },
            { value: 'me', label: tr('v3.schedule.viewMe') },
          ]}
          style={{ marginBottom: 12 }}
        />
      ) : null}
      <View
        onLayout={(e) => {
          gridY.current = e.nativeEvent.layout.y;
        }}
        style={{ flexDirection: 'row', borderWidth: 1, borderColor: t.border, borderRadius: 14, backgroundColor: t.surface, overflow: 'hidden', marginHorizontal: -4 }}
      >
        {/* İsim sütunu */}
        <View style={{ width: NAME_W, borderRightWidth: 1, borderRightColor: t.border }}>
          <View style={{ height: HEAD_H, justifyContent: 'center', paddingLeft: 12, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <T size={13} muted numberOfLines={1}>
              {fmtMonth(year, month, locale)}
            </T>
          </View>
          {rows.map((s) => (
            <HlRow key={s.id} mode={hlMode(s.id)} style={{ height: ROW_H, justifyContent: 'center', paddingLeft: 12, paddingRight: 8, borderBottomWidth: 1, borderBottomColor: t.border }}>
              <T size={13} weight={hlMode(s.id) === 'hot' ? '700' : '500'} numberOfLines={1} color={hlMode(s.id) === 'hot' ? t.primary : undefined}>
                {shortName(s.name)}
              </T>
            </HlRow>
          ))}
        </View>

        {/* Günler */}
        <ScrollView horizontal ref={hScroll} showsHorizontalScrollIndicator={false} style={{ flex: 1 }}>
          <View>
            <View style={{ flexDirection: 'row', height: HEAD_H, borderBottomWidth: 1, borderBottomColor: t.border }}>
              {days.map((d) => {
                const off = d.dow === 0 || d.dow === 6 || d.kind === 'holiday';
                const hot = focus?.day === d.day || hlDay === d.day;
                return (
                  <View key={d.day} style={{ width: COL, alignItems: 'center', justifyContent: 'center', backgroundColor: off ? t.surfaceAlt : 'transparent' }}>
                    <T size={11} color={hot ? t.primary : t.textMuted} style={{ lineHeight: 13 }}>
                      {fmtWeekdayShort(year, month, d.day, locale)}
                    </T>
                    <T size={12} weight="700" tabular color={hot ? t.primary : t.text} style={{ lineHeight: 15 }}>
                      {d.day}
                    </T>
                  </View>
                );
              })}
            </View>
            {rows.map((s) => (
              <HlRow key={s.id} mode={hlMode(s.id)} style={{ flexDirection: 'row', height: ROW_H, borderBottomWidth: 1, borderBottomColor: t.border }}>
                {days.map((d) => {
                  const c = cells[s.id]?.[d.day];
                  const type: CellType = c?.t ?? 'BOS';
                  const off = d.dow === 0 || d.dow === 6 || d.kind === 'holiday';
                  return (
                    <View key={d.day} style={{ width: COL, backgroundColor: off ? t.surfaceAlt : 'transparent' }}>
                      <Cell
                        type={type}
                        locked={!!c?.locked}
                        glow={(!!focus && focus.day === d.day && focusStaff === s.id) || (hlDay === d.day && hlStaff === s.id)}
                        selected={sel?.staffId === s.id && sel.day === d.day}
                        letter={type === 'BOS' ? '' : tr(`v3.letter.${type}`)}
                        label={`${s.name}, ${fmtDayShort(year, month, d.day, locale)}, ${tr(`v3.cell.${type}`)}`}
                        onPress={() => {
                          if (readOnly) return;
                          setMsg(null);
                          setSel({ staffId: s.id, day: d.day });
                        }}
                      />
                    </View>
                  );
                })}
              </HlRow>
            ))}
            <DayGlow day={hlStaff ? null : hlDay} total={days.length} />
          </View>
        </ScrollView>

        {/* Toplam nöbet */}
        <View style={{ width: TOT_W, borderLeftWidth: 1, borderLeftColor: t.border }}>
          <View style={{ height: HEAD_H, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: t.border }}>
            <T size={12} muted>
              {tr('v3.letter.NOBET')}
            </T>
          </View>
          {rows.map((s) => {
            let n = 0;
            for (const d of days) if (cells[s.id]?.[d.day]?.t === 'NOBET') n++;
            return (
              <HlRow key={s.id} mode={hlMode(s.id)} style={{ height: ROW_H, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: t.border }}>
                <T size={12} weight="600" tabular>
                  {n}
                </T>
              </HlRow>
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Pill tone="nobet">{`${tr('v3.letter.NOBET')} · ${tr('v3.cell.NOBET')}`}</Pill>
        <Pill tone="mesai">{`${tr('v3.letter.MESAI')} · ${tr('v3.cell.MESAI')}`}</Pill>
        <Pill tone="rest">{`${tr('v3.letter.DINLENME')} · ${tr('v3.cell.DINLENME')}`}</Pill>
        <Pill tone="neutral">{`${tr('v3.letter.IZIN')} · ${tr('v3.cell.IZIN')}`}</Pill>
      </View>
      <Muted style={{ marginTop: 14 }}>{tr(readOnly ? 'v3.schedule.readOnlyHint' : 'v3.schedule.editHint')}</Muted>
      {focus ? null : <QualityPanel ctx={ctx} cells={cells} readOnly={readOnly} />}
      {readOnly ? null : (
        <View style={{ marginTop: 4 }}>
          <LinkButton title={tr('v3.schedule.rebuild')} onPress={() => !running && router.push('/olustur')} />
        </View>
      )}

      <Sheet visible={!!sel} onClose={closeSheet} closeLabel={tr('v3.common.close')}>
        {sel && selStaff && previews ? (
          <View>
            <T size={16} weight="600">
              {selStaff.name}
            </T>
            <T size={13} muted tabular style={{ marginTop: 2 }}>
              {tr('v3.schedule.cellNow', { date: fmtDayShort(year, month, sel.day, locale), type: tr(`v3.cell.${selCell?.t ?? 'BOS'}`) })}
            </T>
            {selCell?.t === 'IZIN' ? (
              <View style={{ marginTop: 12 }}>
                <Alert tone="info">{tr('v3.schedule.leaveCell')}</Alert>
              </View>
            ) : (
            <>
            <OptionGrid
              options={SHEET_OPTIONS.map((v) => ({
                value: v,
                label: tr(`v3.cell.${v}`),
              }))}
              value={selCell && (SHEET_OPTIONS as string[]).includes(selCell.t) ? (selCell.t as SheetOption) : undefined}
              onSelect={choose}
            />
            {/* Canlı kural durumu: her seçenek için önceden doğrulanmış */}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: -4, marginBottom: 12 }}>
              {SHEET_OPTIONS.map((v) => {
                const lv = previews[v].level;
                return (
                  <View key={v} style={{ flex: 1, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 4 }}>
                    {lv === 'legal' ? <Lock size={12} strokeWidth={ICON} color={t.danger} /> : null}
                    <T size={11} color={lv === 'legal' ? t.danger : lv === 'preference' ? t.warning : t.textMuted}>
                      {tr(`v3.schedule.level.${lv}`)}
                    </T>
                  </View>
                );
              })}
            </View>
            </>
            )}
            {msg ? (
              <Alert
                tone={msg.tone}
                icon={(c) => (msg.tone === 'bad' ? <Lock size={18} strokeWidth={ICON} color={c} /> : <AlertTriangle size={18} strokeWidth={ICON} color={c} />)}
              >
                {msg.text}
              </Alert>
            ) : null}
            {msg?.confirm ? (
              <Button
                title={tr('v3.schedule.saveAnyway')}
                variant="secondary"
                style={{ marginTop: 8 }}
                onPress={() => msg.confirm && void choose(msg.confirm, true)}
              />
            ) : null}
            {selCell?.locked ? (
              <View style={{ marginTop: 8 }}>
                <LinkButton title={tr('v3.schedule.unlock')} onPress={unlock} />
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
      <ExportSheet visible={exportOpen} onClose={() => setExportOpen(false)} />
    </Screen>
  );
}
