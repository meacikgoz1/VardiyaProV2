/**
 * Çizelgenin üstündeki açıklama: hangi gün neden eksik. Önce çalışanlar, sonra çalışamayanlar, sonra
 * sonuç ve (varsa) öneri. Öneri kendiliğinden yazılmaz; kullanıcı dokunmazsa çizelge böyle kalır.
 */
import { ChevronRight, Info, UserPlus } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';
import type { BuildNote, Cells, MonthPlan } from '../../core/types';
import { useI18n } from '../../i18n';
import { commitCells, useApp } from '../../store/appStore';
import { previewCellEdit, shortName, type PlanContext } from '../../store/planning';
import { fmtDayLong, fmtDayShort } from '../../ui/format';
import { Button, ICON, LinkButton, Muted, Pill, Sheet, T, type Tone } from '../../ui/kit';
import { useTheme } from '../../ui/theme';
import { compactDays } from '../build/LeaveStep';
import { suggestContext, withoutRequest, type DayExplanation, type OffReason, type SuggestWhy } from './explainDay';

const OFF_TONE: Record<OffReason, Tone> = { leave: 'rest', leaveWeekend: 'rest', weekly: 'accent', rest: 'rest', request: 'accent', lockedOff: 'neutral', rule: 'neutral', free: 'neutral' };

export function ShortDays({
  ctx,
  cells,
  list,
  notes,
  readOnly,
  onShowDay,
  onLocate,
  onEdited,
}: {
  ctx: PlanContext;
  cells: Cells;
  list: DayExplanation[];
  notes: BuildNote[];
  readOnly: boolean;
  onShowDay: (day: number) => void;
  /** Çizelgede o satırı/günü parlat */
  onLocate: (staffId: string | null, day: number) => void;
  /** Öneri uygulandı (saat eşitliği denetimi için) */
  onEdited: (before: MonthPlan, next: Cells) => void;
}) {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  // Yeni oluşturulan çizelgede bir kez kendiliğinden açılır
  const open = useApp((s) => s.showNotes);
  const setOpen = (v: boolean) => useApp.setState({ showNotes: v });
  const { year, month } = ctx.calendar;
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const dayText = (d: number) => fmtDayShort(year, month, d, locale);

  const lines = notes.flatMap((n): { text: string; staffId: string | null; day: number | null }[] => {
    switch (n.kind) {
      case 'gunAsiri':
        return [{ text: tr('v3.short.n_gunAsiri', { name: nameOf(n.staffId), a: dayText(n.day), b: dayText(n.day + 2) }), staffId: n.staffId, day: n.day }];
      case 'pinDropped':
        return [{ text: tr('v3.short.n_pinDropped', { name: nameOf(n.staffId), days: compactDays(n.days) }), staffId: n.staffId, day: n.days[0] }];
      case 'raised':
        return [{ text: tr('v3.short.n_raised', { date: dayText(n.day), from: n.from, to: n.to }), staffId: null, day: n.day }];
      case 'longGap':
        return [{ text: tr('v3.short.n_longGap'), staffId: null, day: null }];
      default:
        return []; // 'clamp' günleri aşağıda kişi kişi açıklanır
    }
  });
  if (!list.length && !lines.length) return null;
  const title = list.length ? tr('v3.short.title', { count: list.length }) : tr('v3.short.didTitle');
  const anyDuty = list.some((x) => x.missing === 'NOBET');

  const locate = (staffId: string | null, day: number) => {
    setOpen(false);
    onLocate(staffId, day);
  };
  /** Dokununca çizelgede ilgili yere gider */
  const tappable = (key: string, label: string, staffId: string | null, day: number | null, children: React.ReactNode) =>
    day === null ? (
      <View key={key} style={{ marginTop: 8 }}>
        {children}
      </View>
    ) : (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${tr('v3.short.showDay')}`}
        onPress={() => locate(staffId, day)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flex: 1 }}>{children}</View>
        <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
      </Pressable>
    );
  const line = (x: (typeof lines)[number]) =>
    tappable(
      x.text,
      x.text,
      x.staffId,
      x.day,
      <T size={14} tabular style={{ lineHeight: 20 }}>
        {x.text}
      </T>,
    );
  const dayHead = (x: DayExplanation) =>
    tappable(
      `d${x.day}`,
      fmtDayLong(year, month, x.day, locale),
      null,
      x.day,
      <>
        <T size={15} weight="600" tabular>
          {fmtDayLong(year, month, x.day, locale)}
        </T>
        <T size={13} muted tabular>
          {tr(x.missing === 'NOBET' ? 'v3.short.nobet' : 'v3.short.mesai', {
            want: x.missing === 'NOBET' ? x.want.nobet : x.want.mesai,
            got: x.missing === 'NOBET' ? x.got.nobet : x.got.mesai,
          })}
        </T>
      </>,
    );

  const apply = async (x: DayExplanation, id: string, why: SuggestWhy) => {
    const p = previewCellEdit(suggestContext(ctx, id, x.day, why), cells, id, x.day, x.missing);
    if (p.level === 'legal') return;
    const person = useApp.getState().staff.find((s) => s.id === id);
    // Boş gün isteği varken yazmak: istek o gün için kaldırılır, yoksa yeniden oluşturmada kaybolur
    if (why === 'request' && person) await useApp.getState().saveStaff(withoutRequest(person, year, month, x.day));
    const before = await commitCells(p.cells);
    useApp.getState().showToast(tr('v3.schedule.edited', { name: nameOf(id), date: dayText(x.day), type: tr(`v3.cell.${x.missing}`) }), async () => {
      if (why === 'request' && person) await useApp.getState().saveStaff(person);
      await useApp.getState().savePlan(before);
    });
    onEdited(before, p.cells);
  };

  const personRow = (id: string, label: string, tone: Tone) => (
    <View key={id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 }}>
      <T size={14}>{nameOf(id)}</T>
      <Pill tone={tone}>{label}</Pill>
    </View>
  );
  const group = (label: string, rows: React.ReactNode) => (
    <View style={{ marginTop: 6 }}>
      <T size={12} weight="600" muted>
        {label}
      </T>
      {rows}
    </View>
  );

  const detail = (x: DayExplanation) => {
    const best = x.suggestions[0];
    return (
      <View key={x.day} style={{ marginTop: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: th.border }}>
        {dayHead(x)}
        {x.working.length ? group(tr('v3.short.working'), x.working.map((w) => personRow(w.id, tr(w.t === 'NOBET' ? 'v3.short.onDuty' : 'v3.short.onMesai'), w.t === 'NOBET' ? 'nobet' : 'mesai'))) : null}
        {x.off.length ? group(tr('v3.short.off'), x.off.map((o) => personRow(o.id, tr(`v3.short.r_${o.reason}`), OFF_TONE[o.reason]))) : null}
        <T size={14} weight="600" style={{ marginTop: 10, lineHeight: 20 }}>
          {tr(best ? 'v3.short.because' : 'v3.short.noOne')}
        </T>
        {best && !readOnly ? (
          <>
            <T size={14} style={{ marginTop: 2, lineHeight: 20 }}>
              {tr(`v3.short.s_${best.why}`, { name: nameOf(best.id) })}
            </T>
            {x.suggestions.slice(0, 2).map((s) => (
              <Button
                key={s.id}
                title={tr(x.missing === 'NOBET' ? 'v3.short.addDuty' : 'v3.short.addMesai', { name: nameOf(s.id) })}
                variant="secondary"
                style={{ marginTop: 8 }}
                icon={(c) => <UserPlus size={16} strokeWidth={ICON} color={c} />}
                onPress={() => void apply(x, s.id, s.why)}
              />
            ))}
            <Muted style={{ marginTop: 6 }}>{tr('v3.short.stays')}</Muted>
          </>
        ) : null}
        {x.missing === 'NOBET' && !readOnly ? (
          <LinkButton
            title={tr('v3.short.fillDuty')}
            onPress={() => {
              setOpen(false);
              onShowDay(x.day);
            }}
          />
        ) : null}
      </View>
    );
  };

  return (
    <>
      <View style={{ padding: 14, borderRadius: 12, backgroundColor: anyDuty ? th.dangerSoft : th.surfaceAlt, marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: 4 }}>
          <Info size={18} strokeWidth={ICON} color={anyDuty ? th.danger : th.textMuted} />
          <T size={15} weight="700" color={anyDuty ? th.danger : undefined} style={{ flex: 1 }}>
            {title}
          </T>
        </View>
        {list.slice(0, 2).map(dayHead)}
        {list.length ? null : lines.slice(0, 2).map(line)}
        <LinkButton title={tr('v3.short.all')} onPress={() => setOpen(true)} />
      </View>
      <Sheet visible={open} onClose={() => setOpen(false)} closeLabel={tr('v3.common.close')}>
        <T size={20} weight="700">
          {title}
        </T>
        {list.length ? <Muted style={{ marginTop: 4 }}>{tr('v3.short.lead')}</Muted> : null}
        {lines.length ? (
          <View style={{ marginTop: 10 }}>
            {list.length ? (
              <T size={15} weight="600">
                {tr('v3.short.didTitle')}
              </T>
            ) : null}
            {lines.map(line)}
          </View>
        ) : null}
        {list.map(detail)}
        <Button title={tr('v3.short.ok')} variant="secondary" style={{ marginTop: 16 }} onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
