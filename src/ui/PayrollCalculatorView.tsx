import AsyncStorage from '@react-native-async-storage/async-storage';
import { FileText, TrendingUp } from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { findShiftPreset } from '../config/sectorTemplates';
import {
  calculateMonthlyPayroll,
  DEFAULT_PAYROLL_CONFIG,
  type PayrollConfig,
  type PayrollProfile,
} from '../engines/payrollEngine';
import { exportPayrollProofPdf } from '../export/payrollPdf';
import { useEntitlements } from '../hooks/useEntitlements';
import { CURRENCY_SYMBOL, useI18n } from '../i18n';
import { useApp } from '../store/AppContext';
import { Accordion, Badge, Button, Card, Field, Hairline, MetricStrip, Notice, Screen, Segmented, T } from './kit';
import { MonthSwitcher } from './MonthSwitcher';
import { radius, space, useTheme } from './theme';

const K_PAYROLL_CFG = 'vardiyapro:payrollConfig';

function parseNum(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function NumInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const display = focused ? text : String(value);

  return (
    <Field
      label={label}
      value={display}
      keyboardType="decimal-pad"
      onFocus={() => {
        setText(String(value));
        setFocused(true);
      }}
      onBlur={() => setFocused(false)}
      onChangeText={(x) => {
        setText(x);
        const n = parseNum(x);
        if (n !== null) onChange(n);
      }}
    />
  );
}

export function PayrollCalculatorView() {
  const t = useTheme();
  const app = useApp();
  const ent = useEntitlements();
  const { locale, currency, t: tr } = useI18n();
  const { calendar, individualShifts, sectorTemplate, settings } = app;

  const [cfg, setCfg] = useState<PayrollConfig>(() => ({
    ...DEFAULT_PAYROLL_CONFIG,
    profile: locale === 'en' || currency !== 'TRY' ? 'GLOBAL' : 'TR',
  }));
  const [profileOverride, setProfileOverride] = useState<PayrollProfile | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfErr, setPdfErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(K_PAYROLL_CFG)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as Partial<PayrollConfig>;
        if (parsed && typeof parsed === 'object') {
          setCfg((prev) => ({ ...prev, ...parsed }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const effectiveProfile: PayrollProfile =
    profileOverride ?? (locale === 'en' || currency !== 'TRY' ? 'GLOBAL' : 'TR');

  const effectiveCfg = useMemo<PayrollConfig>(
    () => ({ ...cfg, profile: effectiveProfile }),
    [cfg, effectiveProfile],
  );

  const patchCfg = (patch: Partial<PayrollConfig>) => {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      AsyncStorage.setItem(K_PAYROLL_CFG, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const summary = useMemo(
    () => calculateMonthlyPayroll(calendar, individualShifts, effectiveCfg),
    [calendar, individualShifts, effectiveCfg],
  );

  const sym = CURRENCY_SYMBOL[currency];
  const fmtMoney = (n: number) => {
    const formatted = n.toLocaleString(locale === 'en' ? 'en-US' : 'tr-TR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return locale === 'en' ? `${sym}${formatted}` : `${formatted} ${sym}`;
  };

  const handleExportPdf = async () => {
    if (!ent.canExportPayrollPdf) {
      ent.openPaywall('payroll_pdf');
      return;
    }
    setPdfErr(null);
    setPdfBusy(true);
    try {
      await exportPayrollProofPdf(summary, {
        unitName: settings.unitName,
        templateName: tr(sectorTemplate.labelKey),
        currency,
        locale,
      });
    } catch (e) {
      setPdfErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPdfBusy(false);
    }
  };

  const summaryRows = [
    { label: tr('payroll.rowNormalOt'), hours: `${summary.normalOvertimeHours}${tr('shift.hoursShort')}`, amount: summary.normalOvertimePay, show: true },
    { label: tr('payroll.rowHazardOt'), hours: `${summary.hazardOvertimeHours}${tr('shift.hoursShort')}`, amount: summary.hazardOvertimePay, show: summary.profile === 'TR' && summary.hazardOvertimeHours > 0 },
    { label: tr('payroll.rowOnCall'), hours: `${summary.onCallHours}${tr('shift.hoursShort')}`, amount: summary.onCallPay, show: summary.onCallHours > 0 },
    { label: tr('payroll.rowHolidayBonus'), hours: `${summary.holidayHours}${tr('shift.hoursShort')}`, amount: summary.holidayBonusPay, show: summary.holidayHours > 0 },
    { label: tr('payroll.rowNightDiff'), hours: `${summary.nightHours}${tr('shift.hoursShort')}`, amount: summary.nightDiffPay, show: summary.nightHours > 0 },
    { label: tr('payroll.rowWeekendDiff'), hours: `${summary.weekendHours}${tr('shift.hoursShort')}`, amount: summary.weekendDiffPay, show: summary.profile === 'GLOBAL' && summary.weekendHours > 0 },
  ].filter((r) => r.show);

  return (
    <Screen
      title={tr('payroll.tabPayroll')}
      subtitle={`${tr('individual.templateBadge')}: ${tr(sectorTemplate.labelKey)}`}
      right={<MonthSwitcher />}
    >
      {/* Sakin Apple HIG Özet Kartı (tek yüzeyde Net Gelir + 4 metrik şeridi, yüzen KPI kartları yok) */}
      <Card pad={false} style={{ overflow: 'hidden' }}>
        <View style={{ padding: space.lg, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <View style={{ gap: 4, flex: 1, minWidth: 200 }}>
              <T size={12.5} weight="600" muted>
                {tr('payroll.heroTitle')}
              </T>
              <T size={32} weight="800" tabular color={t.text}>
                {fmtMoney(summary.netExtraPay)}
              </T>
              <T size={12.5} muted tabular>
                {tr('payroll.grossLabel')}: {fmtMoney(summary.grossExtraPay)} · {tr('payroll.workedHours')}: {summary.totalWorkedHours}
                {tr('shift.hoursShort')}
              </T>
            </View>
            <Button
              title={pdfBusy ? tr('payroll.exportingPdf') : tr('payroll.exportPdf')}
              icon={<FileText size={16} strokeWidth={1.5} color={t.onPrimary} />}
              loading={pdfBusy}
              onPress={() => void handleExportPdf()}
            />
          </View>
          {pdfErr ? (
            <Notice tone="danger">
              <T size={12.5}>{pdfErr}</T>
            </Notice>
          ) : null}
        </View>
        <Hairline />
        <MetricStrip
          bare
          items={[
            { label: tr('payroll.overtimeHours'), value: `${summary.overtimeHours}${tr('shift.hoursShort')}` },
            { label: tr('payroll.nightHours'), value: `${summary.nightHours}${tr('shift.hoursShort')}` },
            { label: tr('payroll.remainingLeave'), value: `${summary.remainingLeaveDays} ${tr('payroll.daysShort')}` },
            { label: tr('payroll.mandatoryHours'), value: `${summary.mandatoryHours}${tr('shift.hoursShort')}` },
          ]}
        />
      </Card>

      {/* TR Kümülatif Vergi Dilimi Simülasyonu */}
      {summary.profile === 'TR' ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TrendingUp size={17} strokeWidth={1.5} color={t.primary} />
              <T size={15} weight="700">
                {tr('payroll.taxSimTitle')}
              </T>
            </View>
            <Badge
              text={
                summary.taxSimulation.bracketTransition
                  ? tr('payroll.taxBracketTransition', {
                      from: Math.round(summary.taxSimulation.startingRate * 100),
                      to: Math.round(summary.taxSimulation.endingRate * 100),
                    })
                  : tr('payroll.taxBracketSteady', {
                      rate: Math.round(summary.taxSimulation.endingRate * 100),
                    })
              }
              color={summary.taxSimulation.bracketTransition ? t.warning : t.primary}
              bg={t.primarySoft}
            />
          </View>

          <View style={{ flexDirection: 'row', gap: 6 }}>
            {[0.15, 0.2, 0.27, 0.35].map((rate) => {
              const active =
                rate >= summary.taxSimulation.startingRate - 0.001 &&
                rate <= summary.taxSimulation.endingRate + 0.001;
              return (
                <View
                  key={rate}
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: radius.sm,
                    alignItems: 'center',
                    borderWidth: 1,
                    borderColor: active ? t.primary : t.border,
                    backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  }}
                >
                  <T size={13} weight="700" tabular color={active ? t.primary : t.textMuted}>
                    %{Math.round(rate * 100)}
                  </T>
                </View>
              );
            })}
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
            <T size={12.5} muted>
              {tr('payroll.incomeTax')}: <T size={12.5} weight="700" tabular>-{fmtMoney(summary.taxSimulation.incomeTax)}</T>
            </T>
            <T size={12.5} muted>
              {tr('payroll.stampTax')}: <T size={12.5} weight="700" tabular>-{fmtMoney(summary.taxSimulation.stampTax)}</T>
            </T>
          </View>
        </Card>
      ) : null}

      {/* Ay Sonu Bordro Kontrol Özeti Tablosu */}
      <Card style={{ gap: 10 }}>
        <T size={15} weight="800">
          {tr('payroll.summaryTitle')}
        </T>
        <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.md, overflow: 'hidden' }}>
          <View
            style={{
              flexDirection: 'row',
              paddingVertical: 8,
              paddingHorizontal: 10,
              backgroundColor: t.surfaceAlt,
              borderBottomWidth: 1,
              borderBottomColor: t.border,
            }}
          >
            <T size={11.5} weight="800" muted style={{ flex: 2 }}>
              {tr('payroll.colItem')}
            </T>
            <T size={11.5} weight="800" muted style={{ flex: 1, textAlign: 'right' }}>
              {tr('payroll.colHours')}
            </T>
            <T size={11.5} weight="800" muted style={{ flex: 1.4, textAlign: 'right' }}>
              {tr('payroll.colAmount')}
            </T>
          </View>

          {summaryRows.map((row) => (
            <View
              key={row.label}
              style={{
                flexDirection: 'row',
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderBottomWidth: 1,
                borderBottomColor: t.border,
              }}
            >
              <T size={12.5} style={{ flex: 2 }}>
                {row.label}
              </T>
              <T size={12.5} muted tabular style={{ flex: 1, textAlign: 'right' }}>
                {row.hours}
              </T>
              <T size={12.5} weight="700" tabular style={{ flex: 1.4, textAlign: 'right' }}>
                {fmtMoney(row.amount)}
              </T>
            </View>
          ))}

          <View
            style={{
              flexDirection: 'row',
              paddingVertical: 9,
              paddingHorizontal: 10,
              backgroundColor: t.surfaceAlt,
              borderBottomWidth: 1,
              borderBottomColor: t.border,
            }}
          >
            <T size={12.5} weight="700" style={{ flex: 2 }}>
              {tr('payroll.rowGrossTotal')}
            </T>
            <T size={12.5} muted style={{ flex: 1, textAlign: 'right' }}>
              —
            </T>
            <T size={12.5} weight="700" tabular style={{ flex: 1.4, textAlign: 'right' }}>
              {fmtMoney(summary.grossExtraPay)}
            </T>
          </View>

          <View
            style={{
              flexDirection: 'row',
              paddingVertical: 8,
              paddingHorizontal: 10,
              borderBottomWidth: 1,
              borderBottomColor: t.border,
            }}
          >
            <T size={12.5} muted style={{ flex: 2 }}>
              {tr('payroll.rowDeductions')}
            </T>
            <T size={12.5} muted style={{ flex: 1, textAlign: 'right' }}>
              —
            </T>
            <T size={12.5} weight="700" tabular color={t.danger} style={{ flex: 1.4, textAlign: 'right' }}>
              -{fmtMoney(summary.taxSimulation.totalDeductions)}
            </T>
          </View>

          <View
            style={{
              flexDirection: 'row',
              paddingVertical: 10,
              paddingHorizontal: 10,
              backgroundColor: t.primarySoft,
            }}
          >
            <T size={13} weight="800" color={t.primary} style={{ flex: 2 }}>
              {tr('payroll.rowNetTotal')}
            </T>
            <T size={12.5} muted style={{ flex: 1, textAlign: 'right' }}>
              —
            </T>
            <T size={13.5} weight="800" tabular color={t.primary} style={{ flex: 1.4, textAlign: 'right' }}>
              {fmtMoney(summary.netExtraPay)}
            </T>
          </View>
        </View>
      </Card>

      {/* Profil ve Parametreler (Progresif Açılım — cevap önce, ayarlar isteğe bağlı) */}
      <Accordion
        title={tr('payroll.profileTitle')}
        subtitle={effectiveProfile === 'TR' ? tr('payroll.profileTr') : tr('payroll.profileGlobal')}
      >
        <Segmented<PayrollProfile>
          value={effectiveProfile}
          onChange={setProfileOverride}
          options={[
            { value: 'TR', label: tr('payroll.profileTr') },
            { value: 'GLOBAL', label: tr('payroll.profileGlobal') },
          ]}
        />

        {effectiveProfile === 'TR' ? (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.hourlyRate')} value={cfg.trHourlyRate} onChange={(v) => patchCfg({ trHourlyRate: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.hazardMultiplier')} value={cfg.trHazardMultiplier} onChange={(v) => patchCfg({ trHazardMultiplier: v })} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.onCallRate')} value={cfg.trOnCallRate} onChange={(v) => patchCfg({ trOnCallRate: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.holidayBonus')} value={cfg.trHolidayBonusRate} onChange={(v) => patchCfg({ trHolidayBonusRate: v })} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.nightDiff')} value={cfg.trNightDiffPerHour} onChange={(v) => patchCfg({ trNightDiffPerHour: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.adminLeaveHours')} value={cfg.adminLeaveHours} onChange={(v) => patchCfg({ adminLeaveHours: v })} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.monthlySalaryBase')} value={cfg.trMonthlySalaryBase} onChange={(v) => patchCfg({ trMonthlySalaryBase: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.priorCumulativeBase')} value={cfg.trPriorCumulativeBase} onChange={(v) => patchCfg({ trPriorCumulativeBase: v })} />
              </View>
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.baseHourlyRate')} value={cfg.globalBaseHourlyRate} onChange={(v) => patchCfg({ globalBaseHourlyRate: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160, gap: 6 }}>
                <T size={12.5} weight="700" muted>
                  {tr('payroll.overtimeMultiplier')}
                </T>
                <Segmented<'1.5' | '2'>
                  value={cfg.globalOvertimeMultiplier === 2 ? '2' : '1.5'}
                  onChange={(v) => patchCfg({ globalOvertimeMultiplier: v === '2' ? 2 : 1.5 })}
                  options={[
                    { value: '1.5', label: '1.5x' },
                    { value: '2', label: '2.0x' },
                  ]}
                />
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.nightDiff')} value={cfg.globalNightDiffPerHour} onChange={(v) => patchCfg({ globalNightDiffPerHour: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.weekendMultiplier')} value={cfg.globalWeekendMultiplier} onChange={(v) => patchCfg({ globalWeekendMultiplier: v })} />
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.holidayMultiplier')} value={cfg.globalHolidayMultiplier} onChange={(v) => patchCfg({ globalHolidayMultiplier: v })} />
              </View>
              <View style={{ flex: 1, minWidth: 160 }}>
                <NumInput label={tr('payroll.estimatedTaxRate')} value={cfg.globalEstimatedTaxRate} onChange={(v) => patchCfg({ globalEstimatedTaxRate: v })} />
              </View>
            </View>
          </View>
        )}

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 160 }}>
            <NumInput label={tr('payroll.annualLeaveEntitlement')} value={cfg.annualLeaveEntitlement} onChange={(v) => patchCfg({ annualLeaveEntitlement: v })} />
          </View>
          <View style={{ flex: 1, minWidth: 160 }}>
            <NumInput label={tr('payroll.usedLeaveBefore')} value={cfg.usedLeaveDaysBeforeMonth} onChange={(v) => patchCfg({ usedLeaveDaysBeforeMonth: v })} />
          </View>
        </View>
      </Accordion>

      {/* Tarih Tarih Nöbet Dökümü (Hairline ayırıcılar, kart içinde kart yok) */}
      <Card pad={false} style={{ overflow: 'hidden' }}>
        <View style={{ padding: space.lg, paddingBottom: space.md }}>
          <T size={15} weight="700" tabular>
            {tr('payroll.ledgerTitle')} ({summary.rows.length})
          </T>
        </View>
        <Hairline />
        {summary.rows.length === 0 ? (
          <View style={{ padding: space.lg }}>
            <T size={12.5} muted>
              {tr('payroll.ledgerEmpty')}
            </T>
          </View>
        ) : (
          <View>
            {summary.rows.map((r, idx) => {
              const p = findShiftPreset(sectorTemplate, r.shiftType);
              const sem = t.shift[r.shiftType];
              return (
                <View key={r.date}>
                  {idx > 0 ? <Hairline /> : null}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingVertical: 11,
                      paddingHorizontal: space.lg,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 6,
                          backgroundColor: sem ? sem.bg : t.surfaceAlt,
                        }}
                      >
                        <View style={{ width: 5, height: 5, borderRadius: 99, backgroundColor: sem ? sem.dot : t.primary }} />
                        <T size={11.5} weight="700" color={sem ? sem.fg : t.text}>
                          {tr(p.shortLabelKey)}
                        </T>
                      </View>
                      <View style={{ flex: 1 }}>
                        <T size={13} weight="700" tabular>
                          {r.date}
                        </T>
                        <T size={11.5} muted tabular>
                          {r.startTime}–{r.endTime}
                          {r.nightHours > 0 ? ` · ${r.nightHours}${tr('shift.hoursShort')} ${tr('shift.nightShort')}` : ''}
                          {r.isHoliday ? ` · ${r.holidayName ?? 'Tatil'}` : ''}
                        </T>
                      </View>
                    </View>
                    <T size={13.5} weight="700" tabular color={t.text}>
                      {r.hours > 0 ? `${r.hours}${tr('shift.hoursShort')}` : r.onCallHours > 0 ? `${r.onCallHours}${tr('shift.hoursShort')}` : '—'}
                    </T>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </Card>
    </Screen>
  );
}
