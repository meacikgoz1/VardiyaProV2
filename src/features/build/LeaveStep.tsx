/**
 * Oluşturma akışı: "Bu ay izin veya istek var mı?" adımı.
 * Kayıtlar doğrudan personelin `leaves` (yıllık izin / rapor — yasal, kesin) ve `requests`
 * (boş gün isteği) alanlarına yazılır; Ekip ekranındaki veriyle aynı kaynaktır, kopya tutulmaz.
 */
import { Check, Plus } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { computeBlocks } from '../../core/calendar';
import type { Staff } from '../../core/types';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { usePlanContext } from '../../store/hooks';
import { monthDaysIn, replaceMonthDays } from '../../store/planning';
import { Alert, Button, Gap, ICON, LinkButton, List, MonthGrid, Muted, Pill, Row, RowText, Segmented, Sheet, T, Title } from '../../ui/kit';
import { fmtDayLong, fmtMonth } from '../../ui/format';
import { useTheme } from '../../ui/theme';

export type AbsenceKind = 'leave' | 'request' | 'pin' | 'pinM';

/** İstek anahtarı kapalıysa kayıtlı istekler motor tarafından yok sayılır (Ekip ekranıyla aynı kural). */
const requestsOf = (s: Staff) => (s.requestsEnabled ? s.requests : []);

/** "1–3, 20" biçiminde kısa gün listesi */
export function compactDays(days: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < days.length) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === days[j] + 1) j++;
    parts.push(j > i ? `${days[i]}–${days[j]}` : `${days[i]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

type Draft = { staffId: string | null; kind: AbsenceKind; days: number[]; fixed: boolean };

export function LeaveStep() {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  const year = useApp((s) => s.year);
  const month = useApp((s) => s.month);
  const staff = useApp((s) => s.staff);
  const { calendar, prev } = usePlanContext();
  const overrides = useApp((s) => s.plan.nobetOverrides);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [warnPerson, setWarnPerson] = useState(false);
  const active = useMemo(() => staff.filter((s) => s.active), [staff]);

  const existing = (s: Staff | undefined, kind: AbsenceKind): number[] =>
    s ? (kind === 'pin' ? (overrides?.[s.id]?.days ?? []) : kind === 'pinM' ? (overrides?.[s.id]?.mesaiDays ?? []) : monthDaysIn(kind === 'leave' ? s.leaves : requestsOf(s), year, month)) : [];

  const entries = useMemo(
    () =>
      active.flatMap((s) =>
        (['leave', 'request', 'pin', 'pinM'] as const)
          .map((kind) => ({
            s,
            kind,
            days: kind === 'pin' ? (overrides?.[s.id]?.days ?? []) : kind === 'pinM' ? (overrides?.[s.id]?.mesaiDays ?? []) : monthDaysIn(kind === 'leave' ? s.leaves : requestsOf(s), year, month),
          }))
          .filter((e) => e.days.length > 0),
      ),
    [active, year, month, overrides],
  );

  const pick = (staffId: string | null, kind: AbsenceKind, fixed = false) => {
    setWarnPerson(false);
    setDraft({ staffId, kind, fixed, days: existing(active.find((s) => s.id === staffId), kind) });
  };

  const save = async () => {
    if (!draft?.staffId) return;
    const s = useApp.getState().staff.find((x) => x.id === draft.staffId);
    if (!s) return;
    if (draft.kind === 'pin' || draft.kind === 'pinM') {
      await useApp.getState().setPinnedDays(s.id, draft.days, draft.kind === 'pinM' ? 'mesai' : 'nobet');
    } else {
      // İzin/istek, o günlere önceden verilmiş nöbet veya mesainin yerini alır
      const o = useApp.getState().plan.nobetOverrides?.[s.id];
      const off = new Set(draft.days);
      let removed = 0;
      for (const [list, k] of [[o?.days, 'nobet'], [o?.mesaiDays, 'mesai']] as const) {
        const keep = (list ?? []).filter((d) => !off.has(d));
        if (keep.length === (list ?? []).length) continue;
        removed += (list ?? []).length - keep.length;
        await useApp.getState().setPinnedDays(s.id, keep, k);
      }
      if (removed) useApp.getState().showToast(tr('v3.build.pinsReplaced', { name: s.name, count: removed }));
    }
    if (draft.kind === 'leave') {
      await useApp.getState().saveStaff({ ...s, leaves: replaceMonthDays(s.leaves, year, month, draft.days) });
    } else if (draft.kind === 'request') {
      const requests = replaceMonthDays(requestsOf(s), year, month, draft.days);
      await useApp.getState().saveStaff({ ...s, requests, requestsEnabled: requests.length > 0 });
    }
    setDraft(null);
  };

  const person = draft?.staffId ? active.find((s) => s.id === draft.staffId) : undefined;
  const kindLabel = (k: AbsenceKind) => tr(k === 'leave' ? 'v3.build.kindLeave' : k === 'pin' ? 'v3.build.kindPin' : k === 'pinM' ? 'v3.build.kindPinM' : 'v3.build.kindRequest');
  // Sabit gün seçimi: nöbet ve mesai birbirini dışlar; nöbetin ertesi günü (yasal dinlenme) kilitlenir.
  const pinInfo = useMemo(() => {
    const disabled: number[] = [];
    const badges: Record<number, { text: string; color: string }> = {};
    if (!person || !draft) return { disabled, badges };
    const by = computeBlocks(person, calendar, prev).byDay;
    const savedN = overrides?.[person.id]?.days ?? [];
    const savedM = overrides?.[person.id]?.mesaiDays ?? [];
    if (draft.kind === 'leave' || draft.kind === 'request') {
      // Verilmiş nöbet/mesai görünür (seçilirse yerini izin alır); nöbetin ertesi günü zaten dinlenme
      for (const d of savedM) badges[d] = { text: 'M', color: th.cell.MESAI.fg };
      for (const d of savedN) {
        badges[d] = { text: 'N', color: th.cell.NOBET.fg };
        if (!draft.days.includes(d)) disabled.push(d + 1);
      }
      return { disabled, badges };
    }
    const N = new Set(draft.kind === 'pin' ? draft.days : savedN);
    const M = new Set(draft.kind === 'pinM' ? draft.days : savedM);
    const other = draft.kind === 'pin' ? M : N;
    for (const d of other) badges[d] = draft.kind === 'pin' ? { text: 'M', color: th.cell.MESAI.fg } : { text: 'N', color: th.cell.NOBET.fg };
    for (let d = 1; d <= calendar.daysInMonth; d++) {
      let off = !!by[d] && by[d] !== 'IZIN_HS';
      if (draft.kind === 'pin') {
        const n = by[d + 1];
        if (n === 'IZIN' || n === 'ISTEK') off = true;
        if (M.has(d) || M.has(d + 1) || N.has(d - 1) || N.has(d + 1)) off = true;
      } else if (N.has(d) || N.has(d - 1)) off = true;
      if (off) disabled.push(d);
    }
    return { disabled, badges };
  }, [person, draft, calendar, prev, overrides, th]);
  const kindColor = (k: AbsenceKind) => (k === 'leave' ? th.cell.IZIN.fg : k === 'request' ? th.cell.ISTEK.fg : k === 'pin' ? th.cell.NOBET.fg : th.cell.MESAI.fg);

  return (
    <>
      <Title size={26}>{tr('v3.build.tLeave')}</Title>
      <Muted style={{ marginTop: -12, marginBottom: 16 }}>{tr('v3.build.leaveLead', { month: fmtMonth(year, month, locale) })}</Muted>
      <List>
        {entries.map(({ s, kind, days }) => (
          <Row key={`${s.id}-${kind}`} label={`${s.name}, ${kindLabel(kind)}`} onPress={() => pick(s.id, kind, true)}>
            <RowText title={s.name} sub={`${fmtMonth(year, month, locale)}: ${compactDays(days)}`} titleSize={15} />
            <Pill tone={kind === 'leave' ? 'rest' : kind === 'pin' ? 'nobet' : kind === 'pinM' ? 'mesai' : 'accent'}>{kindLabel(kind)}</Pill>
          </Row>
        ))}
        <Row>
          <LinkButton
            title={tr('v3.build.addLeave')}
            onPress={() => pick(active.length === 1 ? active[0].id : null, 'leave')}
            icon={<Plus size={18} strokeWidth={ICON} color={th.primary} />}
          />
        </Row>
        <Row>
          <LinkButton
            title={tr('v3.build.addPinM')}
            onPress={() => pick(active.length === 1 ? active[0].id : null, 'pinM')}
            icon={<Plus size={18} strokeWidth={ICON} color={th.primary} />}
          />
        </Row>
        <Row>
          <LinkButton
            title={tr('v3.build.addPin')}
            onPress={() => pick(active.length === 1 ? active[0].id : null, 'pin')}
            icon={<Plus size={18} strokeWidth={ICON} color={th.primary} />}
          />
        </Row>
      </List>
      {entries.length === 0 ? <Muted style={{ marginTop: 10 }}>{tr('v3.build.leaveNone')}</Muted> : null}

      <Sheet visible={!!draft} onClose={() => setDraft(null)} closeLabel={tr('v3.common.close')}>
        {draft ? (
          <View>
            <T size={20} weight="700" style={{ marginBottom: 12 }}>
              {draft.fixed && person ? person.name : tr(draft.kind === 'pin' || draft.kind === 'pinM' ? 'v3.build.pinTitle' : 'v3.build.addLeave')}
            </T>
            {draft.fixed ? null : (
              <>
                <T size={13} muted style={{ marginBottom: 6 }}>
                  {tr('v3.build.whoLabel')}
                </T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  {active.map((s) => {
                    const on = draft.staffId === s.id;
                    return (
                      <Button
                        key={s.id}
                        title={s.name}
                        variant={on ? 'secondary' : 'ghost'}
                        icon={on ? (c) => <Check size={16} strokeWidth={ICON} color={c} /> : undefined}
                        onPress={() => pick(s.id, draft.kind)}
                      />
                    );
                  })}
                </View>
              </>
            )}
            {warnPerson && !draft.staffId ? (
              <View style={{ marginBottom: 12 }}>
                <Alert tone="bad">{tr('v3.build.pickPersonFirst')}</Alert>
              </View>
            ) : null}
            <View style={{ opacity: draft.staffId ? 1 : 0.45 }}>
            {draft.fixed ? null : (
              <Segmented
                options={[
                  { value: 'leave', label: kindLabel('leave') },
                  { value: 'request', label: tr('v3.build.kindRequestShort') },
                  { value: 'pin', label: kindLabel('pin') },
                  { value: 'pinM', label: kindLabel('pinM') },
                ]}
                value={draft.kind}
                onChange={(k) => (draft.staffId ? pick(draft.staffId, k) : setWarnPerson(true))}
              />
            )}
            <Muted style={{ marginTop: -6, marginBottom: 12 }}>{tr(draft.kind === 'leave' ? 'v3.build.kindLeaveSub' : draft.kind === 'pin' ? 'v3.build.kindPinSub' : draft.kind === 'pinM' ? 'v3.build.kindPinMSub' : 'v3.build.kindRequestSub')}</Muted>
            <T size={15} muted tabular style={{ marginBottom: 8 }}>
              {draft.days.length === 0
                ? tr('v3.build.pickHint')
                : draft.days.length === 1
                  ? fmtDayLong(year, month, draft.days[0], locale)
                  : tr('v3.build.selectedN', { count: draft.days.length })}
            </T>
            <MonthGrid
              firstDow={calendar.days[0].dow}
              daysInMonth={calendar.daysInMonth}
              selected={draft.days}
              selectedColor={kindColor(draft.kind)}
              badges={pinInfo.badges}
              disabled={pinInfo.disabled}
              onToggle={(d) => {
                if (!draft.staffId) {
                  setWarnPerson(true);
                  return;
                }
                setDraft((x) => (x ? { ...x, days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d].sort((a, b) => a - b) } : x));
              }}
              dayLabel={(d) => fmtDayLong(year, month, d, locale)}
              weekdayLabels={tr('v3.build.weekdaysShort').split(' ')}
            />
            </View>
            {draft.kind === 'pin' && person && !person.canNobet ? <Muted style={{ marginTop: 8 }}>{tr('v3.build.pinMesaiOnlyNote')}</Muted> : null}
            <Gap h={16} />
            <Button
              title={draft.fixed && draft.days.length === 0 ? tr('v3.build.removeDay') : tr('v3.common.save')}
              variant={draft.fixed && draft.days.length === 0 ? 'dangerGhost' : 'primary'}
              disabled={!draft.staffId || (!draft.fixed && draft.days.length === 0)}
              onPress={() => void save()}
            />
          </View>
        ) : null}
      </Sheet>
    </>
  );
}
