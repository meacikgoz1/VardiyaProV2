/**
 * Saat / fazla mesai / tahmini kazanç kartları. Satırlar çağıran tarafta `visibleEarnings` ile
 * süzülmüş gelir: personel cihazında yalnızca kişinin kendi satırı.
 */
import React from 'react';
import { View } from 'react-native';
import { useI18n } from '../../i18n';
import { List, Muted, Row, RowText, T } from '../../ui/kit';
import { fmtHours, fmtMoney } from '../../ui/format';
import { useTheme } from '../../ui/theme';
import { estimatePay, hasRates, teamHours, type PayRates, type PersonHours } from './earnings';

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  const th = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <T size={12} muted numberOfLines={1}>
        {label}
      </T>
      <T size={20} weight="700" tabular numberOfLines={1} color={accent ? th.cell.MESAI.fg : undefined} style={{ marginTop: 2 }}>
        {value}
      </T>
    </View>
  );
}

/** Ana sayfa: personel → kendi ayı; yönetici → ekip özeti. */
export function MonthSummaryCard({
  rows,
  mine,
  rates,
  title,
  onPress,
}: {
  rows: PersonHours[];
  /** true: tek kişinin (kendi) satırı gösterilir */
  mine: boolean;
  rates: PayRates;
  title: string;
  onPress?: () => void;
}) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const h = (v: number) => tr('v3.hours.h', { v: fmtHours(v, locale) });
  const me = mine ? rows[0] : undefined;
  if (mine && !me) return null;
  const team = teamHours(rows);
  const pay = me ? estimatePay(me, rates) : null;

  const body = (
    <View style={{ flex: 1 }}>
      <T size={15} weight="600" style={{ marginBottom: 10 }}>
        {title}
      </T>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {me ? (
          <>
            <Stat label={tr('v3.hours.planned')} value={h(me.plannedHours)} />
            <Stat label={tr('v3.hours.worked')} value={h(me.workedHours)} />
            <Stat label={tr('v3.hours.overtime')} value={tr('v3.hours.plus', { v: fmtHours(me.overtimeHours, locale) })} accent={me.overtimeHours > 0} />
          </>
        ) : (
          <>
            <Stat label={tr('v3.hours.planned')} value={h(team.plannedHours)} />
            <Stat label={tr('v3.hours.perPerson')} value={h(team.perPersonHours)} />
            <Stat label={tr('v3.hours.overtime')} value={tr('v3.hours.plus', { v: fmtHours(team.overtimeHours, locale) })} accent={team.overtimeHours > 0} />
          </>
        )}
      </View>
      {me ? (
        <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: th.border, paddingTop: 12 }}>
          {pay != null ? (
            <>
              <T size={12} muted>
                {tr('v3.pay.myEstimate')}
              </T>
              <T size={24} weight="700" tabular style={{ marginTop: 2 }}>
                {fmtMoney(pay, locale)}
              </T>
              <Muted style={{ marginTop: 2 }}>{tr('v3.pay.note')}</Muted>
            </>
          ) : (
            <Muted>{tr('v3.pay.setRate')}</Muted>
          )}
        </View>
      ) : (
        <Muted style={{ marginTop: 10 }}>{`${tr('v3.hours.worked')}: ${h(team.workedHours)}`}</Muted>
      )}
    </View>
  );

  return onPress ? (
    <List>
      <Row onPress={onPress} label={title}>
        {body}
      </Row>
    </List>
  ) : (
    <List padded>{body}</List>
  );
}

/** Denge: kişi başı planlanan / hedef / fazla mesai (+ ücret girildiyse tahmini kazanç). */
export function HoursList({ rows, rates }: { rows: PersonHours[]; rates: PayRates }) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const withPay = hasRates(rates);
  return (
    <>
      <List>
        {rows.map((p) => {
          const pay = withPay ? estimatePay(p, rates) : null;
          return (
            <Row key={p.staffId}>
              <RowText
                title={p.name}
                sub={tr('v3.hours.personSub', { planned: fmtHours(p.plannedHours, locale), target: fmtHours(p.targetHours, locale) })}
                titleSize={15}
              />
              <View style={{ alignItems: 'flex-end' }}>
                <T size={15} weight="600" tabular color={p.overtimeHours > 0 ? th.cell.MESAI.fg : th.textMuted}>
                  {tr('v3.hours.plus', { v: fmtHours(p.overtimeHours, locale) })}
                </T>
                {pay != null ? (
                  <T size={13} muted tabular>
                    {fmtMoney(pay, locale)}
                  </T>
                ) : null}
              </View>
            </Row>
          );
        })}
      </List>
      {withPay ? <Muted style={{ marginTop: 6 }}>{tr('v3.pay.note')}</Muted> : null}
    </>
  );
}
