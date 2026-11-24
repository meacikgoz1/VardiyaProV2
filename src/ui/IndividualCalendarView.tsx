import { Eraser, Plus, Repeat, SlidersHorizontal, StickyNote, Trash2, Upload, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { CYCLE_PRESETS, findShiftPreset, type ShiftPreset } from '../config/sectorTemplates';
import { COLOR_TOKEN_MAP, shiftDefinitionToPreset, shiftDefinitionToShiftType } from '../types/shiftConfig';
import { fromUTC, toUTC } from '../core/dates';
import type { DayInfo } from '../core/types';
import type { ShiftRecord, ShiftType } from '../db/localDb';
import { getColleaguesOnDay } from '../engines/teamLoopEngine';
import { AiImportSheet } from '../features/aiImport/AiImportSheet';
import { useI18n } from '../i18n';
import { triggerHaptic } from '../lib/haptics';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, Field, Hairline, MetricStrip, Notice, Screen, Segmented, Sheet, T } from './kit';
import { MonthSwitcher } from './MonthSwitcher';
import { radius, space, useLayout, useTheme } from './theme';
import { showUndoToast } from './UndoToast';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isValidDate = (d: string) => DATE_RE.test(d) && fromUTC(toUTC(d)) === d;

const DOW_HEADERS_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const DOW_HEADERS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

type BrushValue = ShiftType | 'erase';
type InteractionMode = 'paint' | 'inspect';

export function IndividualCalendarView() {
  const t = useTheme();
  const { isMobile } = useLayout();
  const app = useApp();
  const { locale, t: tr } = useI18n();
  const { calendar, sectorTemplate, individualShifts, plan, planStaff, activeStaff, joinedUnit } = app;

  const [interaction, setInteraction] = useState<InteractionMode>('paint');
  const [brush, setBrush] = useState<BrushValue>(() => sectorTemplate.shifts[0]?.type ?? '24h');
  const [cycleOpen, setCycleOpen] = useState(false);
  const [aiImportOpen, setAiImportOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null);
  const [dayNoteDraft, setDayNoteDraft] = useState('');

  const draggingRef = useRef(false);
  const paintedInDragRef = useRef<Set<string>>(new Set());

  const effectiveBrush: BrushValue =
    brush === 'erase' || sectorTemplate.shifts.some((s) => s.type === brush)
      ? brush
      : (sectorTemplate.shifts[0]?.type ?? '24h');

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const stop = () => {
      draggingRef.current = false;
      paintedInDragRef.current.clear();
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);

  const activePreset = useMemo<ShiftPreset | null>(() => {
    if (effectiveBrush === 'erase') return null;
    const customMatch = app.workProfile.shiftDefinitions.find(
      (d) => shiftDefinitionToShiftType(d) === effectiveBrush,
    );
    if (customMatch) return shiftDefinitionToPreset(customMatch);
    return findShiftPreset(sectorTemplate, effectiveBrush);
  }, [effectiveBrush, app.workProfile.shiftDefinitions, sectorTemplate]);

  const openDaySheet = useCallback(
    (isoDate: string) => {
      setSelectedDayIso(isoDate);
      setDayNoteDraft(individualShifts[isoDate]?.note ?? '');
    },
    [individualShifts],
  );

  const applyShiftWithUndo = useCallback(
    async (isoDate: string, nextPreset: ShiftPreset | null) => {
      const prevRecord: ShiftRecord | undefined = individualShifts[isoDate];
      const prevPreset =
        prevRecord && prevRecord.shift_type !== 'off'
          ? findShiftPreset(sectorTemplate, prevRecord.shift_type)
          : null;

      await app.paintIndividualShift(isoDate, nextPreset);
      showUndoToast({
        message: nextPreset ? tr('ui.shiftUpdated') : tr('ui.shiftCleared'),
        onUndo: async () => {
          await app.paintIndividualShift(isoDate, prevPreset);
          if (prevRecord?.note) {
            await app.updateShiftNote(isoDate, prevRecord.note);
          }
        },
      });
    },
    [app, individualShifts, sectorTemplate, tr],
  );

  const handleDayTap = useCallback(
    (isoDate: string) => {
      triggerHaptic('selection');
      if (interaction === 'inspect') {
        openDaySheet(isoDate);
        return;
      }
      void applyShiftWithUndo(isoDate, activePreset);
    },
    [interaction, openDaySheet, applyShiftWithUndo, activePreset],
  );

  const todayIso = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  const gridCells = useMemo(() => {
    const days = calendar.days;
    const firstDow = days[0]?.dow ?? 1;
    const leadingBlanks = (firstDow + 6) % 7;
    const cells: (DayInfo | null)[] = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push(null);
    for (const d of days) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calendar.days]);

  const monthSummary = useMemo(() => {
    let totalHours = 0;
    let dutyDays = 0;
    let nightOr24 = 0;
    let specialHours = 0;
    for (const d of calendar.days) {
      const rec = individualShifts[d.date];
      if (!rec) continue;
      totalHours += rec.hours;
      if (rec.shift_type !== 'leave' && rec.shift_type !== 'off') dutyDays++;
      if (rec.shift_type === '24h' || rec.shift_type === 'night') nightOr24++;
      if (rec.is_holiday || rec.is_hazard_unit) specialHours += rec.hours;
    }
    return { totalHours, dutyDays, nightOr24, specialHours };
  }, [calendar.days, individualShifts]);

  // Tekrarlayan Döngü Modalı
  const firstDayIso = calendar.days[0]?.date ?? `${app.year}-${String(app.month).padStart(2, '0')}-01`;
  const lastDayIso =
    calendar.days[calendar.days.length - 1]?.date ??
    `${app.year}-${String(app.month).padStart(2, '0')}-${String(calendar.daysInMonth).padStart(2, '0')}`;

  const [cycleStart, setCycleStart] = useState(firstDayIso);
  const [cycleEnd, setCycleEnd] = useState(lastDayIso);
  const [cyclePattern, setCyclePattern] = useState<(ShiftType | null)[]>(
    () => CYCLE_PRESETS.find((c) => c.id === sectorTemplate.defaultCycleId)?.pattern ?? CYCLE_PRESETS[0].pattern,
  );
  const [cycleErr, setCycleErr] = useState<string | null>(null);
  const [cycleBusy, setCycleBusy] = useState(false);

  const openCycleModal = () => {
    setCycleStart(firstDayIso);
    setCycleEnd(lastDayIso);
    setCycleErr(null);
    setCycleOpen(true);
  };

  const applyCycle = async () => {
    if (!isValidDate(cycleStart) || !isValidDate(cycleEnd) || cycleStart > cycleEnd) {
      setCycleErr(tr('individual.cycle.invalidRange'));
      return;
    }
    if (!cyclePattern.length) {
      setCycleErr(tr('individual.cycle.patternEmpty'));
      return;
    }
    setCycleErr(null);
    setCycleBusy(true);
    try {
      const count = await app.applyIndividualCycle(cycleStart, cycleEnd, cyclePattern);
      setCycleOpen(false);
      showUndoToast({
        message: tr('individual.cycle.appliedCount', { count }),
        onUndo: async () => {
          await app.clearIndividualMonth(app.year, app.month);
        },
      });
    } finally {
      setCycleBusy(false);
    }
  };

  const selectedDayColleagues = useMemo(() => {
    if (!selectedDayIso) return [];
    const roster = planStaff.length ? planStaff : activeStaff;
    return getColleaguesOnDay(plan, roster, selectedDayIso, joinedUnit?.myStaffId);
  }, [selectedDayIso, plan, planStaff, activeStaff, joinedUnit?.myStaffId]);

  const dowHeaders = locale === 'en' ? DOW_HEADERS_EN : DOW_HEADERS_TR;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Screen
        title={tr('individual.title')}
        subtitle={tr(sectorTemplate.labelKey)}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <MonthSwitcher />
            {/* Von Restorff: Ekranda yalnızca 1 ana aksiyon (Primary CTA) */}
            <Button
              title={tr('individual.applyCycle')}
              size="sm"
              icon={<Repeat size={15} strokeWidth={1.5} color={t.onPrimary} />}
              onPress={openCycleModal}
            />
          </View>
        }
      >
        {/* Tek Yüzeyde Sakin Özet Şeridi (tabular-nums, 4 ayrı kart yerine 1px çizgili tek şerit) */}
        <MetricStrip
          items={[
            { label: tr('individual.totalHours'), value: `${monthSummary.totalHours}${tr('shift.hoursShort')}` },
            { label: tr('individual.dutyDays'), value: String(monthSummary.dutyDays) },
            { label: tr('individual.nightOr24'), value: String(monthSummary.nightOr24) },
            { label: tr('individual.holidayHours'), value: `${monthSummary.specialHours}${tr('shift.hoursShort')}` },
          ]}
        />

        {/* İkincil Araç Çubuğu */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Segmented<InteractionMode>
            value={interaction}
            onChange={setInteraction}
            options={[
              { value: 'paint', label: tr('ui.modePaint') },
              { value: 'inspect', label: tr('ui.modeInspect') },
            ]}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button
              title={tr('aiImport.button')}
              size="sm"
              variant="secondary"
              icon={<Upload size={14} strokeWidth={1.5} color={t.text} />}
              onPress={() => setAiImportOpen(true)}
            />
            <Button
              title={tr('individual.templateBadge')}
              size="sm"
              variant="ghost"
              icon={<SlidersHorizontal size={14} strokeWidth={1.5} color={t.textMuted} />}
              onPress={() => app.setOnboardingOpen(true)}
            />
            <Button
              title={tr('individual.clearMonth')}
              size="sm"
              variant="ghost"
              icon={<Trash2 size={14} strokeWidth={1.5} color={t.textMuted} />}
              onPress={() => setClearOpen(true)}
            />
          </View>
        </View>

        {/* Apple Calendar / Notion Calendar Temizliğinde Takvim Izgarası */}
        <Card pad={false} style={{ overflow: 'hidden' }}>
          <View
            style={{
              flexDirection: 'row',
              borderBottomWidth: 1,
              borderColor: t.border,
              backgroundColor: t.surfaceAlt,
            }}
          >
            {dowHeaders.map((label, idx) => (
              <View key={label} style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
                <T size={11.5} weight="600" color={idx >= 5 ? t.text : t.textMuted}>
                  {label}
                </T>
              </View>
            ))}
          </View>

          {Array.from({ length: gridCells.length / 7 }).map((_, rowIdx) => (
            <View
              key={rowIdx}
              style={{
                flexDirection: 'row',
                borderBottomWidth: rowIdx < gridCells.length / 7 - 1 ? 1 : 0,
                borderColor: t.border,
              }}
            >
              {gridCells.slice(rowIdx * 7, rowIdx * 7 + 7).map((dayInfo, colIdx) => {
                if (!dayInfo) {
                  return (
                    <View
                      key={`empty-${rowIdx}-${colIdx}`}
                      style={{
                        flex: 1,
                        minHeight: isMobile ? 64 : 76,
                        backgroundColor: t.bg,
                        borderRightWidth: colIdx < 6 ? 1 : 0,
                        borderColor: t.border,
                      }}
                    />
                  );
                }

                const rec = individualShifts[dayInfo.date];
                const hasShift = Boolean(rec && rec.shift_type !== 'off');
                const preset = hasShift && rec ? findShiftPreset(sectorTemplate, rec.shift_type) : null;
                const sem = hasShift && rec ? t.shift[rec.shift_type] : null;
                const isWeekend = dayInfo.dow === 0 || dayInfo.dow === 6;
                const isHoliday = dayInfo.kind === 'holiday' || dayInfo.kind === 'halfHoliday';
                const isToday = dayInfo.date === todayIso;

                const webDragProps =
                  Platform.OS === 'web' && interaction === 'paint'
                    ? {
                        onPointerDown: () => {
                          draggingRef.current = true;
                          paintedInDragRef.current.clear();
                          paintedInDragRef.current.add(dayInfo.date);
                          handleDayTap(dayInfo.date);
                        },
                        onPointerEnter: () => {
                          if (!draggingRef.current) return;
                          if (paintedInDragRef.current.has(dayInfo.date)) return;
                          paintedInDragRef.current.add(dayInfo.date);
                          void app.paintIndividualShift(dayInfo.date, activePreset);
                        },
                      }
                    : {};

                return (
                  <Pressable
                    key={dayInfo.date}
                    onPress={() => {
                      if (Platform.OS !== 'web' || interaction === 'inspect') {
                        handleDayTap(dayInfo.date);
                      }
                    }}
                    onLongPress={() => openDaySheet(dayInfo.date)}
                    {...(webDragProps as Record<string, unknown>)}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: isMobile ? 64 : 76,
                      padding: isMobile ? 5 : 8,
                      borderRightWidth: colIdx < 6 ? 1 : 0,
                      borderColor: t.border,
                      backgroundColor: pressed ? t.surfaceAlt : isWeekend ? t.weekendCol : t.surface,
                      justifyContent: 'space-between',
                    })}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      {isToday ? (
                        <View
                          style={{
                            minWidth: 22,
                            height: 22,
                            paddingHorizontal: 5,
                            borderRadius: 99,
                            backgroundColor: t.primary,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <T size={11.5} weight="700" tabular color={t.onPrimary}>
                            {dayInfo.day}
                          </T>
                        </View>
                      ) : (
                        <T
                          size={12.5}
                          weight={isHoliday ? '700' : '600'}
                          tabular
                          color={isHoliday ? t.warning : isWeekend ? t.textMuted : t.text}
                        >
                          {dayInfo.day}
                        </T>
                      )}
                      {rec?.note?.trim() ? (
                        <StickyNote size={11} strokeWidth={1.5} color={t.textMuted} />
                      ) : null}
                    </View>

                    {/* Düşük doygunluklu semantik soft pill (renk + 2-3 harfli kod) */}
                    {preset && sem ? (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          paddingHorizontal: isMobile ? 4 : 7,
                          paddingVertical: 4,
                          borderRadius: 6,
                          backgroundColor: sem.bg,
                        }}
                      >
                        <View style={{ width: 5, height: 5, borderRadius: 99, backgroundColor: sem.dot }} />
                        <T size={11} weight="700" color={sem.fg} numberOfLines={1} tabular>
                          {tr(preset.shortLabelKey)}
                        </T>
                      </View>
                    ) : (
                      <View style={{ height: 22 }} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </Card>
      </Screen>

      {/* Alt Sabit Hızlı Boyama Çubuğu (yalnızca Boya modunda görünür) */}
      {interaction === 'paint' ? (
        <View
          style={{
            backgroundColor: t.surface,
            borderTopWidth: 1,
            borderTopColor: t.border,
            paddingVertical: 8,
            paddingHorizontal: space.md,
          }}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
            {app.workProfile.shiftDefinitions.map((def) => {
              const sType = shiftDefinitionToShiftType(def);
              const active = effectiveBrush === sType;
              const tok = COLOR_TOKEN_MAP[def.colorToken] ?? COLOR_TOKEN_MAP.amber;
              const fg = t.dark ? tok.fgDark : tok.fgLight;
              const bg = t.dark ? tok.bgDark : tok.bgLight;
              return (
                <Pressable
                  key={def.id}
                  onPress={() => {
                    triggerHaptic('selection');
                    setBrush(sType);
                  }}
                  style={{
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 12,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: active ? tok.dot : t.border,
                    backgroundColor: active ? bg : t.surfaceAlt,
                  }}
                >
                  <View style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: tok.dot }} />
                  <T size={12.5} weight="700" color={active ? fg : t.text}>
                    {def.code}
                  </T>
                  {def.durationHours > 0 ? (
                    <T size={11.5} tabular muted>
                      {def.durationHours}
                      {tr('shift.hoursShort')}
                    </T>
                  ) : null}
                </Pressable>
              );
            })}

            {(() => {
              const leavePreset = findShiftPreset(sectorTemplate, 'leave');
              const active = effectiveBrush === 'leave';
              const sem = t.shift.leave;
              return (
                <Pressable
                  key="leave"
                  onPress={() => {
                    triggerHaptic('selection');
                    setBrush('leave');
                  }}
                  style={{
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 12,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: active ? sem.dot : t.border,
                    backgroundColor: active ? sem.bg : t.surfaceAlt,
                  }}
                >
                  <View style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: sem.dot }} />
                  <T size={12.5} weight="700" color={active ? sem.fg : t.text}>
                    {tr(leavePreset.shortLabelKey)}
                  </T>
                </Pressable>
              );
            })()}

            <Pressable
              onPress={() => {
                triggerHaptic('selection');
                setBrush('erase');
              }}
              style={{
                minHeight: 44,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 12,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: effectiveBrush === 'erase' ? t.danger : t.border,
                backgroundColor: effectiveBrush === 'erase' ? t.dangerSoft : t.surfaceAlt,
              }}
            >
              <Eraser size={14} strokeWidth={1.5} color={effectiveBrush === 'erase' ? t.danger : t.textMuted} />
              <T size={12.5} weight="700" color={effectiveBrush === 'erase' ? t.danger : t.text}>
                {tr('shift.erase')}
              </T>
            </Pressable>
          </ScrollView>
        </View>
      ) : null}

      {/* Gün Bağlam Paneli (Mobilde Bottom Sheet / Masaüstünde Slide-over) */}
      <Sheet
        visible={!!selectedDayIso}
        onClose={() => setSelectedDayIso(null)}
        title={`${tr('ui.daySheetTitle')} · ${selectedDayIso ?? ''}`}
        slideOver
        footer={
          <>
            <Button title={tr('ui.close')} variant="ghost" onPress={() => setSelectedDayIso(null)} />
            <Button
              title={tr('social.noteSave')}
              onPress={async () => {
                if (!selectedDayIso) return;
                await app.updateShiftNote(selectedDayIso, dayNoteDraft);
                setSelectedDayIso(null);
                showUndoToast({ message: tr('social.noteSaved') });
              }}
            />
          </>
        }
      >
        {selectedDayIso ? (
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {sectorTemplate.shifts.map((preset) => {
                const current = individualShifts[selectedDayIso]?.shift_type === preset.type;
                const sem = t.shift[preset.type];
                return (
                  <Pressable
                    key={preset.type}
                    onPress={() => void applyShiftWithUndo(selectedDayIso, preset)}
                    style={{
                      minHeight: 44,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingHorizontal: 12,
                      borderRadius: radius.md,
                      borderWidth: 1,
                      borderColor: current ? sem.dot : t.border,
                      backgroundColor: current ? sem.bg : t.surfaceAlt,
                    }}
                  >
                    <View style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: sem.dot }} />
                    <T size={13} weight="700" color={current ? sem.fg : t.text}>
                      {tr(preset.labelKey)}
                    </T>
                  </Pressable>
                );
              })}
              <Button
                title={tr('shift.erase')}
                variant="ghost"
                onPress={() => void applyShiftWithUndo(selectedDayIso, null)}
              />
            </View>

            <Hairline />

            <Field
              label={tr('social.noteModalTitle')}
              value={dayNoteDraft}
              onChangeText={setDayNoteDraft}
              placeholder={tr('social.notePlaceholder')}
              multiline
            />

            {selectedDayColleagues.length > 0 ? (
              <>
                <Hairline />
                <View style={{ gap: 6 }}>
                  <T size={12.5} weight="700" muted>
                    {tr('team.colleaguesTitle')}
                  </T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {selectedDayColleagues.map((c) => (
                      <Badge
                        key={c.staffId}
                        text={`${c.name} · ${c.cellType === 'NOBET' ? '24s' : 'SBH'}`}
                        color={t.text}
                        bg={t.surfaceAlt}
                      />
                    ))}
                  </View>
                </View>
              </>
            ) : null}
          </View>
        ) : null}
      </Sheet>

      {/* Tekrarlayan Döngü Uygula Modalı */}
      <Sheet
        visible={cycleOpen}
        onClose={() => setCycleOpen(false)}
        title={tr('individual.cycle.title')}
        footer={
          <>
            <Button title={tr('individual.cancel')} variant="ghost" onPress={() => setCycleOpen(false)} />
            <Button
              title={tr('individual.cycle.apply')}
              icon={<Repeat size={15} strokeWidth={1.5} color={t.onPrimary} />}
              loading={cycleBusy}
              onPress={() => void applyCycle()}
            />
          </>
        }
      >
        <T size={12.5} muted>
          {tr('individual.cycle.subtitle')}
        </T>

        <View style={{ gap: 6 }}>
          <T size={12.5} weight="700">
            {tr('individual.cycle.presets')}
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CYCLE_PRESETS.map((preset) => (
              <Pressable
                key={preset.id}
                onPress={() => setCyclePattern([...preset.pattern])}
                style={{
                  minHeight: 40,
                  justifyContent: 'center',
                  paddingHorizontal: 11,
                  borderRadius: radius.sm,
                  borderWidth: 1,
                  borderColor: t.border,
                  backgroundColor: t.surfaceAlt,
                }}
              >
                <T size={12} weight="600">
                  {tr(preset.labelKey)}
                </T>
              </Pressable>
            ))}
          </View>
        </View>

        <Hairline />

        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <T size={12.5} weight="700">
              {tr('individual.cycle.customBuilder')}
            </T>
            <Pressable onPress={() => setCyclePattern([])}>
              <T size={12} weight="600" color={t.primary}>
                {tr('individual.cycle.clearPattern')}
              </T>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {sectorTemplate.shifts.map((s) => {
              const sem = t.shift[s.type];
              return (
                <Pressable
                  key={s.type}
                  onPress={() => setCyclePattern((prev) => [...prev, s.type])}
                  style={{
                    minHeight: 38,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    backgroundColor: sem.bg,
                  }}
                >
                  <Plus size={12} strokeWidth={1.5} color={sem.fg} />
                  <T size={12} weight="700" color={sem.fg}>
                    {tr(s.shortLabelKey)}
                  </T>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setCyclePattern((prev) => [...prev, null])}
              style={{
                minHeight: 38,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.border,
                backgroundColor: t.surfaceAlt,
              }}
            >
              <Plus size={12} strokeWidth={1.5} color={t.textMuted} />
              <T size={12} weight="600" muted>
                {tr('shift.offShort')}
              </T>
            </Pressable>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {cyclePattern.map((step, idx) => {
              const p = step ? findShiftPreset(sectorTemplate, step) : null;
              const sem = step ? t.shift[step] : null;
              return (
                <Pressable
                  key={`${step ?? 'off'}-${idx}`}
                  onPress={() => setCyclePattern((prev) => prev.filter((_, i) => i !== idx))}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: sem ? sem.bg : t.surfaceAlt,
                    borderWidth: sem ? 0 : 1,
                    borderColor: t.border,
                  }}
                >
                  <T size={11.5} weight="700" tabular color={sem ? sem.fg : t.textMuted}>
                    {idx + 1}. {p ? tr(p.shortLabelKey) : tr('shift.offShort')}
                  </T>
                  <X size={11} strokeWidth={1.5} color={sem ? sem.fg : t.textMuted} />
                </Pressable>
              );
            })}
          </View>
        </View>

        <Hairline />

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Field label={tr('individual.cycle.startDate')} value={cycleStart} onChangeText={setCycleStart} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label={tr('individual.cycle.endDate')} value={cycleEnd} onChangeText={setCycleEnd} />
          </View>
        </View>

        {cycleErr ? (
          <Notice tone="danger">
            <T size={12.5}>{cycleErr}</T>
          </Notice>
        ) : null}
      </Sheet>

      <AiImportSheet
        visible={aiImportOpen}
        onClose={() => setAiImportOpen(false)}
        onImported={(count) => showUndoToast({ message: tr('aiImport.importedSuccess', { count }) })}
      />

      <Sheet
        visible={clearOpen}
        onClose={() => setClearOpen(false)}
        title={tr('individual.clearConfirmTitle')}
        footer={
          <>
            <Button title={tr('individual.cancel')} variant="ghost" onPress={() => setClearOpen(false)} />
            <Button
              title={tr('individual.confirm')}
              variant="danger"
              onPress={async () => {
                setClearOpen(false);
                await app.clearIndividualMonth(app.year, app.month);
                showUndoToast({ message: tr('ui.monthCleared') });
              }}
            />
          </>
        }
      >
        <T>{tr('individual.clearConfirmBody')}</T>
      </Sheet>
    </View>
  );
}
