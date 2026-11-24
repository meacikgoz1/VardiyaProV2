import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import {
  ArrowLeftRight,
  Bell,
  Check,
  Coffee,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Moon,
  Plus,
  Share2,
  Trash2,
  Users,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { buildSevenDayBiorhythmPlan } from '../engines/biorhythmEngine';
import { downloadShiftsIcs } from '../export/icsExport';
import { decodeShareToken, findMutualFreeDays, type SharedCalendarSnapshot } from '../features/social/shareCodec';
import { useI18n } from '../i18n';
import { triggerHaptic } from '../lib/haptics';
import { syncShiftNotifications } from '../lib/shiftNotifications';
import { useApp } from '../store/AppContext';
import { Accordion, Badge, Button, Card, Field, Hairline, Notice, Screen, T, Toggle } from './kit';
import { MonthSwitcher } from './MonthSwitcher';
import { TeamMemberPanel } from './TeamMemberPanel';
import { radius, space, useTheme } from './theme';

const K_PARTNER_CODE = 'vardiyapro:partnerShareCode';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function CoachSocialView() {
  const t = useTheme();
  const app = useApp();
  const router = useRouter();
  const { locale, t: tr } = useI18n();
  const { calendar, individualShifts, shiftExchanges, settings } = app;

  // 1. 7 Günlük Biyoritim Koçu (Today's Recovery Glance)
  const sevenDayPlan = useMemo(
    () => buildSevenDayBiorhythmPlan(todayIso(), individualShifts, locale),
    [individualShifts, locale],
  );
  const [selectedDayIdx, setSelectedDayIdx] = useState(0);
  const activeDayPlan = sevenDayPlan[selectedDayIdx] ?? sevenDayPlan[0];

  // 2. Akıllı Vardiya Alarmı
  const [alarmEnabled, setAlarmEnabled] = useState(true);
  const [alarmTime, setAlarmTime] = useState('07:00');
  const [alarmMsg, setAlarmMsg] = useState<string | null>(null);
  const [alarmBusy, setAlarmBusy] = useState(false);

  const handleSyncAlarms = async () => {
    triggerHaptic('light');
    setAlarmBusy(true);
    try {
      const res = await syncShiftNotifications(individualShifts, { enabled: alarmEnabled, alarmTime }, locale);
      setAlarmMsg(tr('alarm.syncedCount', { count: res.scheduled }));
      triggerHaptic('success');
    } finally {
      setAlarmBusy(false);
    }
  };

  // 3. Alacak-Verecek Takipçisi
  const [exPartner, setExPartner] = useState('');
  const [exDate, setExDate] = useState(todayIso);
  const [exHours, setExHours] = useState('24');
  const [exNote, setExNote] = useState('');
  const [exBusy, setExBusy] = useState(false);

  const netBalance = useMemo(
    () =>
      shiftExchanges
        .filter((x) => x.status !== 'settled' && x.status !== 'rejected')
        .reduce((sum, x) => sum + x.balance_hours, 0),
    [shiftExchanges],
  );

  const netBalanceLabel =
    netBalance > 0
      ? tr('social.exchangeNetPositive', { hours: netBalance })
      : netBalance < 0
        ? tr('social.exchangeNetNegative', { hours: netBalance })
        : tr('social.exchangeNetZero');

  const handleAddExchange = async () => {
    const hrs = Number(exHours.replace(',', '.'));
    if (!exPartner.trim() || !Number.isFinite(hrs) || hrs === 0) return;
    triggerHaptic('light');
    setExBusy(true);
    try {
      await app.addShiftExchange({
        partnerName: exPartner.trim(),
        shiftDate: /^\d{4}-\d{2}-\d{2}$/.test(exDate.trim()) ? exDate.trim() : todayIso(),
        balanceHours: hrs,
        note: exNote.trim(),
      });
      setExPartner('');
      setExNote('');
      triggerHaptic('success');
    } finally {
      setExBusy(false);
    }
  };

  // 4. ICS & Aile Paylaşım Linki
  const [shareLabel, setShareLabel] = useState(settings.unitName);
  const [shareShowNotes, setShareShowNotes] = useState(false);
  const [shareLink, setShareLink] = useState<{ token: string; url: string } | null>(null);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [icsBusy, setIcsBusy] = useState(false);

  const handleExportIcs = async (scope: 'month' | 'year') => {
    triggerHaptic('light');
    setIcsBusy(true);
    try {
      const prefix = scope === 'month' ? `${app.year}-${String(app.month).padStart(2, '0')}-` : `${app.year}-`;
      const list = Object.values(individualShifts).filter((s) => s.shift_date.startsWith(prefix));
      const filename =
        scope === 'month'
          ? `VardiyaPro_${app.year}_${String(app.month).padStart(2, '0')}.ics`
          : `VardiyaPro_${app.year}.ics`;
      await downloadShiftsIcs(list, filename, {
        locale,
        includeNotes: shareShowNotes,
        calendarName: shareLabel.trim() || 'VardiyaPro',
      });
      triggerHaptic('success');
    } finally {
      setIcsBusy(false);
    }
  };

  const handleCreateShareLink = async () => {
    triggerHaptic('light');
    const created = await app.createFamilyShareLink(shareLabel, shareShowNotes);
    setShareLink(created);
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(created.url).catch(() => {});
      setShareMsg(tr('social.shareCopied'));
    }
    triggerHaptic('success');
  };

  // 5. Ortak Boş Gün Bulucu
  const [partnerInput, setPartnerInput] = useState('');
  const [partnerSnap, setPartnerSnap] = useState<SharedCalendarSnapshot | null>(null);
  const [partnerErr, setPartnerErr] = useState<string | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(K_PARTNER_CODE)
      .then((saved) => {
        if (!saved) return;
        setPartnerInput(saved);
        const decoded = decodeShareToken(saved);
        if (decoded) setPartnerSnap(decoded);
      })
      .catch(() => {});
  }, []);

  const handleComparePartner = () => {
    triggerHaptic('light');
    setPartnerErr(null);
    const decoded = decodeShareToken(partnerInput);
    if (!decoded) {
      setPartnerSnap(null);
      setPartnerErr(tr('social.mutualInvalid'));
      return;
    }
    setPartnerSnap(decoded);
    triggerHaptic('success');
    AsyncStorage.setItem(K_PARTNER_CODE, partnerInput.trim()).catch(() => {});
  };

  const mutualFreeDays = useMemo(() => {
    if (!partnerSnap) return [];
    return findMutualFreeDays(app.year, app.month, calendar.daysInMonth, individualShifts, partnerSnap);
  }, [partnerSnap, app.year, app.month, calendar.daysInMonth, individualShifts]);

  const cardIcon = (kind: 'caffeine' | 'sleep' | 'hydration') => {
    if (kind === 'caffeine') return <Coffee size={16} strokeWidth={1.5} color={t.shift.day.fg} />;
    if (kind === 'sleep') return <Moon size={16} strokeWidth={1.5} color={t.shift.night.fg} />;
    return <Droplets size={16} strokeWidth={1.5} color={t.shift.leave.fg} />;
  };

  const cardLabel = (kind: 'caffeine' | 'sleep' | 'hydration') => {
    if (kind === 'caffeine') return tr('social.caffeineLabel');
    if (kind === 'sleep') return tr('social.sleepLabel');
    return tr('social.hydrationLabel');
  };

  const cardAccent = (kind: 'caffeine' | 'sleep' | 'hydration') => {
    if (kind === 'caffeine') return t.shift.day;
    if (kind === 'sleep') return t.shift.night;
    return t.shift.leave;
  };

  return (
    <Screen title={tr('social.tabCoach')} right={<MonthSwitcher />}>
      {/* 1. Today's Recovery Glance — 7 Günlük Biyoritim, Uyku ve Kafein Koçu */}
      <Card style={{ gap: space.md }}>
        <View style={{ gap: 4 }}>
          <T size={16} weight="700">
            {tr('social.coachTitle')}
          </T>
          <T size={12.5} muted>
            {tr('social.coachSub')}
          </T>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {sevenDayPlan.map((d, idx) => {
            const active = idx === selectedDayIdx;
            return (
              <Pressable
                key={d.date}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  triggerHaptic('selection');
                  setSelectedDayIdx(idx);
                }}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  minWidth: 96,
                  justifyContent: 'center',
                  gap: 2,
                }}
              >
                <T size={13} weight="700" tabular color={active ? t.primary : t.text}>
                  {d.date.slice(8, 10)}.{d.date.slice(5, 7)}
                </T>
                <T size={11} muted numberOfLines={1}>
                  {d.statusTag}
                </T>
              </Pressable>
            );
          })}
        </ScrollView>

        {activeDayPlan ? (
          <View>
            {activeDayPlan.cards.map((c, i) => {
              const tone = cardAccent(c.kind);
              return (
                <View key={c.kind}>
                  {i > 0 ? <Hairline style={{ marginVertical: 12 }} /> : null}
                  <View style={{ gap: 4 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                        {cardIcon(c.kind)}
                        <T size={12} weight="600" muted>
                          {cardLabel(c.kind)}
                        </T>
                      </View>
                      <Badge text={c.badge} color={tone.fg} bg={tone.bg} />
                    </View>
                    <T size={14} weight="700" tabular>
                      {c.headline}
                    </T>
                    <T size={12.5} muted style={{ lineHeight: 18 }}>
                      {c.advice}
                    </T>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </Card>

      {/* 2. Ekip Bağlantısı · Bugün Kiminle Nöbetçiyim · Mazeret · Akıllı Nöbet Değişimi */}
      <TeamMemberPanel />

      {/* 3. Akıllı Vardiya Alarmı (Sakin Accordion) */}
      <Accordion title={tr('alarm.title')} subtitle={tr('alarm.sub')} defaultOpen={false}>
        <Toggle
          label={tr('alarm.enable')}
          value={alarmEnabled}
          onChange={(v) => {
            triggerHaptic('selection');
            setAlarmEnabled(v);
          }}
        />
        <Hairline />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', flexWrap: 'wrap', gap: 10 }}>
          <View style={{ width: 160 }}>
            <Field
              label={tr('alarm.timeLabel')}
              value={alarmTime}
              onChangeText={setAlarmTime}
              placeholder="07:00"
              style={{ fontVariant: ['tabular-nums'] }}
            />
          </View>
          <Button
            title={tr('alarm.syncBtn')}
            variant="secondary"
            icon={<Bell size={15} strokeWidth={1.5} color={t.text} />}
            loading={alarmBusy}
            onPress={() => void handleSyncAlarms()}
          />
        </View>
        {alarmMsg ? (
          <Notice tone="success">
            <T size={12.5} tabular>
              {alarmMsg}
            </T>
          </Notice>
        ) : null}
      </Accordion>

      {/* 4. Nöbet Alacak-Verecek Takipçisi (Sakin Accordion, Hairline satırlar) */}
      <Accordion
        title={tr('social.exchangeTitle')}
        subtitle={`${netBalanceLabel} · ${tr('social.exchangeSub')}`}
        defaultOpen={shiftExchanges.length > 0}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <ArrowLeftRight size={15} strokeWidth={1.5} color={t.textMuted} />
            <T size={12.5} muted>
              {tr('social.exchangeSub')}
            </T>
          </View>
          <Badge
            text={netBalanceLabel}
            color={netBalance > 0 ? t.shift.leave.fg : netBalance < 0 ? t.danger : t.textMuted}
            bg={netBalance > 0 ? t.shift.leave.bg : netBalance < 0 ? t.dangerSoft : t.surfaceAlt}
          />
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 150 }}>
            <Field label={tr('social.exchangePartner')} value={exPartner} onChangeText={setExPartner} />
          </View>
          <View style={{ flex: 1, minWidth: 130 }}>
            <Field
              label={tr('social.exchangeDate')}
              value={exDate}
              onChangeText={setExDate}
              style={{ fontVariant: ['tabular-nums'] }}
            />
          </View>
          <View style={{ flex: 1, minWidth: 130 }}>
            <Field
              label={tr('social.exchangeHours')}
              value={exHours}
              onChangeText={setExHours}
              keyboardType="numbers-and-punctuation"
              style={{ fontVariant: ['tabular-nums'] }}
            />
          </View>
        </View>
        <Field label={tr('social.exchangeNote')} value={exNote} onChangeText={setExNote} />
        <View style={{ flexDirection: 'row' }}>
          <Button
            title={tr('social.exchangeAdd')}
            variant="secondary"
            icon={<Plus size={15} strokeWidth={1.5} color={t.text} />}
            loading={exBusy}
            disabled={!exPartner.trim() || exBusy}
            onPress={() => void handleAddExchange()}
          />
        </View>

        <Hairline />

        {shiftExchanges.length === 0 ? (
          <T size={12.5} muted>
            {tr('social.exchangeEmpty')}
          </T>
        ) : (
          <View>
            {shiftExchanges.map((ex, idx) => {
              const settled = ex.status === 'settled';
              return (
                <View key={ex.id}>
                  {idx > 0 ? <Hairline style={{ marginVertical: 8 }} /> : null}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingVertical: 4,
                      opacity: settled ? 0.6 : 1,
                    }}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <T size={13.5} weight="700">
                          {ex.partner_name}
                        </T>
                        <Badge
                          text={`${ex.balance_hours > 0 ? '+' : ''}${ex.balance_hours}${tr('shift.hoursShort')}`}
                          color={ex.balance_hours >= 0 ? t.shift.leave.fg : t.danger}
                          bg={ex.balance_hours >= 0 ? t.shift.leave.bg : t.dangerSoft}
                        />
                        {settled ? <Badge text={tr('social.exchangeSettled')} color={t.textMuted} bg={t.surfaceAlt} /> : null}
                      </View>
                      <T size={11.5} muted tabular>
                        {ex.shift_date}
                        {ex.note ? ` · ${ex.note}` : ''}
                      </T>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      {!settled ? (
                        <Button
                          title={tr('social.exchangeSettle')}
                          variant="secondary"
                          size="sm"
                          icon={<Check size={14} strokeWidth={1.5} color={t.shift.leave.fg} />}
                          onPress={() => {
                            triggerHaptic('success');
                            void app.settleShiftExchange(ex.id);
                          }}
                        />
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={tr('shift.erase')}
                        onPress={() => {
                          triggerHaptic('light');
                          void app.deleteShiftExchange(ex.id);
                        }}
                        style={{
                          width: 44,
                          height: 44,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: radius.sm,
                        }}
                      >
                        <Trash2 size={16} strokeWidth={1.5} color={t.textMuted} />
                      </Pressable>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </Accordion>

      {/* 5. Takvim Senkronizasyonu (.ics) ve Salt-Okunur Eş/Aile Linki (Sakin Accordion) */}
      <Accordion title={tr('social.icsTitle')} subtitle={tr('social.icsSub')} defaultOpen={false}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button
            title={tr('social.icsMonthBtn')}
            variant="secondary"
            icon={<Download size={15} strokeWidth={1.5} color={t.text} />}
            loading={icsBusy}
            onPress={() => void handleExportIcs('month')}
          />
          <Button
            title={tr('social.icsYearBtn')}
            variant="secondary"
            icon={<Download size={15} strokeWidth={1.5} color={t.text} />}
            loading={icsBusy}
            onPress={() => void handleExportIcs('year')}
          />
        </View>

        <Hairline />

        <Field label={tr('social.shareLabel')} value={shareLabel} onChangeText={setShareLabel} />
        <Toggle
          label={tr('social.shareShowNotes')}
          value={shareShowNotes}
          onChange={(v) => {
            triggerHaptic('selection');
            setShareShowNotes(v);
          }}
        />

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button
            title={tr('social.shareCreateBtn')}
            variant="secondary"
            icon={<Share2 size={15} strokeWidth={1.5} color={t.text} />}
            onPress={() => void handleCreateShareLink()}
          />
          {shareLink ? (
            <Button
              title={tr('social.shareOpenPreview')}
              variant="ghost"
              icon={<ExternalLink size={15} strokeWidth={1.5} color={t.text} />}
              onPress={() => router.navigate(`/share/${shareLink.token}` as never)}
            />
          ) : null}
        </View>

        {shareMsg ? (
          <Notice tone="success">
            <T size={12.5}>{shareMsg}</T>
          </Notice>
        ) : null}

        {shareLink ? (
          <View>
            <Hairline style={{ marginBottom: 8 }} />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <T size={12} muted tabular numberOfLines={1} style={{ flex: 1 }}>
                {shareLink.url}
              </T>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr('social.shareCopied')}
                onPress={() => {
                  triggerHaptic('success');
                  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
                    void navigator.clipboard.writeText(shareLink.url);
                    setShareMsg(tr('social.shareCopied'));
                  }
                }}
                style={{
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: radius.sm,
                }}
              >
                <Copy size={16} strokeWidth={1.5} color={t.primary} />
              </Pressable>
            </View>
          </View>
        ) : null}
      </Accordion>

      {/* 6. Ortak Boş Gün Bulucu (Sakin Accordion) */}
      <Accordion title={tr('social.mutualTitle')} subtitle={tr('social.mutualSub')} defaultOpen={Boolean(partnerSnap)}>
        <Field
          label={tr('social.mutualPlaceholder')}
          value={partnerInput}
          onChangeText={setPartnerInput}
          placeholder="https://.../share/vp1_..."
        />

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button
            title={tr('social.mutualApply')}
            variant="secondary"
            icon={<Users size={15} strokeWidth={1.5} color={t.text} />}
            onPress={handleComparePartner}
          />
          {partnerSnap ? (
            <Button
              title={tr('social.mutualClear')}
              variant="ghost"
              onPress={() => {
                triggerHaptic('light');
                setPartnerSnap(null);
                setPartnerInput('');
                AsyncStorage.removeItem(K_PARTNER_CODE).catch(() => {});
              }}
            />
          ) : null}
        </View>

        {partnerErr ? (
          <Notice tone="danger">
            <T size={12.5}>{partnerErr}</T>
          </Notice>
        ) : null}

        {partnerSnap ? (
          <View style={{ gap: 10 }}>
            <Hairline />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 6,
              }}
            >
              <T size={13.5} weight="700" tabular color={t.shift.leave.fg}>
                {tr('social.mutualResultTitle', { count: mutualFreeDays.length })}
              </T>
              <Badge text={partnerSnap.label} color={t.shift.leave.fg} bg={t.shift.leave.bg} />
            </View>

            {mutualFreeDays.length === 0 ? (
              <T size={12.5} muted>
                {tr('social.mutualNone')}
              </T>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {mutualFreeDays.map((dayNum) => {
                  const di = calendar.days[dayNum - 1];
                  const isWknd = di && (di.dow === 0 || di.dow === 6);
                  return (
                    <View
                      key={dayNum}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        backgroundColor: isWknd ? t.shift.leave.bg : t.surfaceAlt,
                        borderWidth: 1,
                        borderColor: isWknd ? t.shift.leave.fg : t.border,
                      }}
                    >
                      <T size={12} weight="700" tabular color={isWknd ? t.shift.leave.fg : t.text}>
                        {String(dayNum).padStart(2, '0')}.{String(app.month).padStart(2, '0')}
                        {isWknd ? ` · ${tr('social.mutualWeekend')}` : ''}
                      </T>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        ) : null}
      </Accordion>
    </Screen>
  );
}
