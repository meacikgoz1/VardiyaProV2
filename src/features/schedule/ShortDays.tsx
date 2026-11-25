/**
 * Çizelgenin üstündeki açıklama: hangi gün neden eksik. Kimse kalmadıysa bunu söyler; boşta biri
 * varsa tek dokunuşla yazdırır (geri alınabilir).
 */
import { ChevronRight, Info, UserPlus } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';
import type { BuildNote, Cells } from '../../core/types';
import { useI18n } from '../../i18n';
import { commitCells, useApp } from '../../store/appStore';
import { previewCellEdit, shortName, type PlanContext } from '../../store/planning';
import { compactDays } from '../build/LeaveStep';
import { fmtDayLong, fmtDayShort } from '../../ui/format';
import { Button, ICON, LinkButton, Muted, Sheet, T } from '../../ui/kit';
import { useTheme } from '../../ui/theme';
import type { AbsentReason, DayExplanation } from './explainDay';

const ORDER: AbsentReason[] = ['leave', 'leaveWeekend', 'request', 'duty', 'rest', 'mesai', 'lockedOff', 'rule'];

export function ShortDays({ ctx, cells, list, notes, readOnly, onShowDay, onLocate }: { ctx: PlanContext; cells: Cells; list: DayExplanation[]; notes: BuildNote[]; readOnly: boolean; onShowDay: (day: number) => void; /** Çizelgede o satırı/günü parlat */ onLocate: (staffId: string | null, day: number) => void }) {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  // Yeni oluşturulan çizelgede bir kez kendiliğinden açılır
  const open = useApp((s) => s.showNotes);
  const setOpen = (v: boolean) => useApp.setState({ showNotes: v });
  const { year, month } = ctx.calendar;
  const nameOf = (id: string) => shortName(ctx.staff.find((s) => s.id === id)?.name ?? '');
  const dayText = (d: number) => fmtDayShort(year, month, d, locale);
  // 'clamp' günleri aşağıda kişi kişi açıklanır; burada tekrar edilmez
  const lines = notes.flatMap((n): { text: string; staffId: string | null; day: number | null }[] => {
    switch (n.kind) {
      case 'midweek':
        return [{ text: tr('v3.short.n_midweek', { name: nameOf(n.staffId), date: dayText(n.day) }), staffId: n.staffId, day: n.day }];
      case 'gunAsiri':
        return [{ text: tr('v3.short.n_gunAsiri', { name: nameOf(n.staffId), a: dayText(n.day), b: dayText(n.day + 2) }), staffId: n.staffId, day: n.day }];
      case 'pinDropped':
        return [{ text: tr('v3.short.n_pinDropped', { name: nameOf(n.staffId), days: compactDays(n.days) }), staffId: n.staffId, day: n.days[0] }];
      case 'raised':
        return [{ text: tr('v3.short.n_raised', { date: dayText(n.day), from: n.from, to: n.to }), staffId: null, day: n.day }];
      case 'longGap':
        return [{ text: tr('v3.short.n_longGap'), staffId: null, day: null }];
      default:
        return [];
    }
  });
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
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 6, opacity: pressed ? 0.6 : 1 })}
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
  if (!list.length && !lines.length) return null;
  const title = list.length ? tr('v3.short.title', { count: list.length }) : tr('v3.short.didTitle');
  const anyDuty = list.some((x) => x.missing === 'NOBET');
  const names = (ids: string[]) => ids.map(nameOf).join(', ');

  const headline = (x: DayExplanation) =>
    tr(x.missing === 'NOBET' ? 'v3.short.nobet' : 'v3.short.mesai', {
      want: x.missing === 'NOBET' ? x.want.nobet : x.want.mesai,
      got: x.missing === 'NOBET' ? x.got.nobet : x.got.mesai,
    });
  const verdict = (x: DayExplanation) => {
    const free = x.byReason.free ?? [];
    return free.length ? tr('v3.short.someFree', { names: names(free) }) : tr('v3.short.noOne');
  };
  const why = (x: DayExplanation) =>
    ORDER.filter((r) => x.byReason[r]?.length)
      .map((r) => tr(`v3.short.r_${r}`, { names: names(x.byReason[r]!) }))
      .join(' · ');

  const assign = async (x: DayExplanation, id: string) => {
    const p = previewCellEdit(ctx, cells, id, x.day, x.missing);
    if (p.level !== 'ok') return;
    const before = await commitCells(p.cells);
    useApp.getState().showToast(tr('v3.schedule.edited', { name: nameOf(id), date: fmtDayShort(year, month, x.day, locale), type: tr(`v3.cell.${x.missing}`) }), () =>
      useApp.getState().savePlan(before),
    );
  };

  const block = (x: DayExplanation, full: boolean) => (
    <View key={x.day} style={{ marginTop: 4 }}>
      {tappable(
        `d${x.day}`,
        fmtDayLong(year, month, x.day, locale),
        null,
        x.day,
        <>
          <T size={14} weight="600" tabular>
            {fmtDayLong(year, month, x.day, locale)}
          </T>
          <T size={13} tabular style={{ lineHeight: 19 }}>
            {headline(x)} {verdict(x)}
          </T>
          <Muted>{why(x)}</Muted>
        </>,
      )}
      {full && !readOnly
        ? (x.byReason.free ?? []).map((id) => (
            <Button
              key={id}
              title={tr(x.missing === 'NOBET' ? 'v3.short.addDuty' : 'v3.short.addMesai', { name: nameOf(id) })}
              variant="secondary"
              style={{ marginTop: 8 }}
              icon={(c) => <UserPlus size={16} strokeWidth={ICON} color={c} />}
              onPress={() => void assign(x, id)}
            />
          ))
        : null}
      {full && x.missing === 'NOBET' && !readOnly ? (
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

  return (
    <>
      <View style={{ padding: 14, borderRadius: 12, backgroundColor: anyDuty ? th.dangerSoft : th.surfaceAlt, marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Info size={18} strokeWidth={ICON} color={anyDuty ? th.danger : th.textMuted} />
          <T size={15} weight="700" color={anyDuty ? th.danger : undefined} style={{ flex: 1 }}>
            {title}
          </T>
        </View>
        {list.slice(0, 2).map((x) => block(x, false))}
        {list.length ? null : lines.slice(0, 2).map(line)}
        {list.length > 2 || lines.length > 0 ? <LinkButton title={tr('v3.short.all')} onPress={() => setOpen(true)} /> : list.some((x) => x.byReason.free?.length) ? <LinkButton title={tr('v3.short.fix')} onPress={() => setOpen(true)} /> : null}
      </View>
      <Sheet visible={open} onClose={() => setOpen(false)} closeLabel={tr('v3.common.close')}>
        <T size={20} weight="700">
          {title}
        </T>
        {lines.length ? (
          <>
            <T size={15} weight="600" style={{ marginTop: 12 }}>
              {tr('v3.short.didTitle')}
            </T>
            {lines.map(line)}
          </>
        ) : null}
        {list.length ? <Muted style={{ marginTop: 12 }}>{tr('v3.short.lead')}</Muted> : null}
        {list.map((x) => block(x, true))}
        <Button title={tr('v3.short.ok')} variant="secondary" style={{ marginTop: 16 }} onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}
