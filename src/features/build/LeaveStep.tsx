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
import { Button, Gap, ICON, LinkButton, List, MonthGrid, Muted, Pill, Row, RowText, Segmented, Sheet, T, Title } from '../../ui/kit';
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

  const pick = (staffId: string | null, kind: AbsenceKind, fixed = false) =>
    setDraft({ staffId, kind, fixed, days: existing(active.find((s) => s.id === staffId), kind) });

  const save = async () => {
    if (!draft?.staffId) return;
    const s = useApp.getState().staff.find((x) => x.id === draft.staffId);
    if (!s) return;
    if (draft.kind === 'pin' || draft.kind === 'pinM') {
      await useApp.getState().setPinnedDays(s.id, draft.days, draft.kind === 'pinM' ? 'mesai' : 'nobet');
    } else if (draft.kind === 'leave') {
      await useApp.getState().saveStaff({ ...s, leaves: replaceMonthDays(s.leaves, year, month, draft.days) });
    } else {
      const requests = replaceMonthDays(requestsOf(s), year, month, draft.days);
      await useApp.getState().saveStaff({ ...s, requests, requestsEnabled: requests.length > 0 });
    }
    setDraft(null);
  };

  const person = draft?.staffId ? active.find((s) => s.id === draft.staffId) : undefined;
  const kindLabel = (k: AbsenceKind) => tr(k === 'leave' ? 'v3.build.kindLeave' : k === 'pin' ? 'v3.build.kindPin' : k === 'pinM' ? 'v3.build.kindPinM' : 'v3.build.kindRequest');
  // Sabit nöbet günü seçilemeyen günler: kişinin izin/isteği veya ertesi gün izin/istek
  const blockedPin = useMemo(() => {
    const st = person;
    if (!st) return new Set<number>();
    const by = computeBlocks(st, calendar, prev).byDay;
    const out = new Set<number>();
    for (let d = 1; d <= calendar.daysInMonth; d++) {
      const n = by[d + 1];
      if (by[d] || (draft?.kind !== 'pinM' && (n === 'IZIN' || n === 'IZIN_HS' || n === 'ISTEK'))) out.add(d);
    }
    return out;
  }, [person, calendar, prev, draft?.kind]);

  return (
    <>
      <Title size={26}>{tr('v3.build.tLeave')}</Title>
      <Muted style={{ marginTop: -12, marginBottom: 16 }}>{tr('v3.build.leaveLead', { month: fmtMonth(year, month, locale) })}</Muted>
      <List>
        {entries.map(({ s, kind, days }) => (
          <Row key={`${s.id}-${kind}`} label={`${s.name}, ${kindLabel(kind)}`} onPress={() => pick(s.id, kind, true)}>
            <RowText title={s.name} sub={`${fmtMonth(year, month, locale)}: ${compactDays(days)}`} titleSize={15} />
            <Pill tone={kind === 'leave' ? 'rest' : kind === 'pin' || kind === 'pinM' ? 'accent' : 'neutral'}>{kindLabel(kind)}</Pill>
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
            {draft.fixed ? null : (
              <Segmented
                options={[
                  { value: 'leave', label: kindLabel('leave') },
                  { value: 'request', label: tr('v3.build.kindRequestShort') },
                  { value: 'pin', label: kindLabel('pin') },
                  { value: 'pinM', label: kindLabel('pinM') },
                ]}
                value={draft.kind}
                onChange={(k) => pick(draft.staffId, k)}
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
              onToggle={(d) => {
                if ((draft.kind === 'pin' || draft.kind === 'pinM') && blockedPin.has(d)) return;
                setDraft((x) => (x ? { ...x, days: x.days.includes(d) ? x.days.filter((y) => y !== d) : [...x.days, d].sort((a, b) => a - b) } : x));
              }}
              dayLabel={(d) => fmtDayLong(year, month, d, locale)}
              weekdayLabels={tr('v3.build.weekdaysShort').split(' ')}
            />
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
