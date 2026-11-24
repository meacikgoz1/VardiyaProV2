import { ArrowLeftRight, CalendarPlus, Check, LogOut, Send, Users } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { LeaveRequestType } from '../db/localDb';
import { findEligibleSwapCandidates, getColleaguesOnDay } from '../engines/teamLoopEngine';
import { useI18n } from '../i18n';
import { triggerHaptic } from '../lib/haptics';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, Field, Hairline, Notice, Segmented, Sheet, T } from './kit';
import { radius, space, useTheme } from './theme';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function TeamMemberPanel() {
  const t = useTheme();
  const app = useApp();
  const { t: tr } = useI18n();
  const { joinedUnit, plan, planStaff, activeStaff, calendar, settings, prev } = app;

  const roster = planStaff.length ? planStaff : activeStaff;

  // 1. Birime Katıl durumu
  const [inviteCode, setInviteCode] = useState(app.publishedUnit?.inviteCode ?? '');
  const [pickedStaffId, setPickedStaffId] = useState<string>(roster[0]?.id ?? '');
  const [joinMsg, setJoinMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);

  const handleJoin = async () => {
    triggerHaptic('light');
    setJoinMsg(null);
    setJoinBusy(true);
    try {
      const { importedCount } = await app.joinUnitByCode(inviteCode, pickedStaffId || roster[0]?.id || '');
      setJoinMsg({
        tone: 'success',
        text: tr('team.joinedSuccess', { unit: app.publishedUnit?.name ?? 'VardiyaPro', count: importedCount }),
      });
      triggerHaptic('success');
    } catch {
      setJoinMsg({ tone: 'danger', text: tr('team.joinInvalidCode') });
    } finally {
      setJoinBusy(false);
    }
  };

  // 2. Bugün Kiminle Nöbetçiyim?
  const [colleagueDate, setColleagueDate] = useState(() => {
    const today = todayIso();
    const prefix = `${app.year}-${String(app.month).padStart(2, '0')}-`;
    return today.startsWith(prefix) ? today : `${prefix}01`;
  });

  const colleagues = useMemo(
    () => getColleaguesOnDay(plan, roster, colleagueDate, joinedUnit?.myStaffId),
    [plan, roster, colleagueDate, joinedUnit?.myStaffId],
  );

  // 3. Mazeret / İzin Talebi
  const [reqType, setReqType] = useState<LeaveRequestType>('off_request');
  const [reqDate, setReqDate] = useState(todayIso);
  const [reqReason, setReqReason] = useState('');
  const [reqMsg, setReqMsg] = useState<string | null>(null);

  const handleSubmitLeave = async () => {
    if (!joinedUnit || !/^\d{4}-\d{2}-\d{2}$/.test(reqDate.trim())) return;
    triggerHaptic('light');
    await app.submitLeaveRequest({
      memberId: joinedUnit.myStaffId,
      date: reqDate.trim(),
      type: reqType,
      reason: reqReason.trim(),
    });
    setReqReason('');
    setReqMsg(tr('team.leaveReqSent'));
    triggerHaptic('success');
  };

  // 4. Kural Kontrollü Akıllı Nöbet Değişimi (Smart Shift Swap)
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapDay, setSwapDay] = useState<number | null>(null);
  const [swapNote, setSwapNote] = useState('');
  const [swapMsg, setSwapMsg] = useState<string | null>(null);

  const myDutyDays = useMemo(() => {
    if (!joinedUnit || !plan.cells) return [];
    const row = plan.cells[joinedUnit.myStaffId];
    if (!row) return [];
    const days: { day: number; date: string; type: 'NOBET' | 'MESAI' }[] = [];
    for (const d of calendar.days) {
      const ct = row[d.day]?.t;
      if (ct === 'NOBET' || ct === 'MESAI') days.push({ day: d.day, date: d.date, type: ct });
    }
    return days;
  }, [joinedUnit, plan.cells, calendar.days]);

  const effectiveSwapDay = swapDay ?? myDutyDays[0]?.day ?? null;

  const eligibleCandidates = useMemo(() => {
    if (!joinedUnit || !plan.cells || effectiveSwapDay === null) return [];
    return findEligibleSwapCandidates({
      calendar,
      staff: roster,
      cells: plan.cells,
      settings,
      prev,
      nobetOverrides: plan.nobetOverrides,
      requesterStaffId: joinedUnit.myStaffId,
      day: effectiveSwapDay,
    });
  }, [joinedUnit, plan.cells, plan.nobetOverrides, effectiveSwapDay, calendar, roster, settings, prev]);

  return (
    <Card style={{ gap: space.md }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Users size={17} strokeWidth={1.5} color={t.primary} />
          <T size={16} weight="700">
            {tr('team.joinTitle')}
          </T>
        </View>
        {joinedUnit ? (
          <Badge
            text={`${tr('team.joinedBadge')}: ${joinedUnit.unitName} (${joinedUnit.myStaffName})`}
            color={t.shift.leave.fg}
            bg={t.shift.leave.bg}
          />
        ) : null}
      </View>

      {!joinedUnit ? (
        <View style={{ gap: 12 }}>
          <T size={12.5} muted>
            {tr('team.joinSub')}
          </T>
          <Field
            label={tr('team.joinCodeLabel')}
            value={inviteCode}
            onChangeText={(x) => setInviteCode(x.toUpperCase())}
            autoCapitalize="characters"
            placeholder="VP7K9M"
            style={{ fontVariant: ['tabular-nums'] }}
          />
          {roster.length > 0 ? (
            <View style={{ gap: 6 }}>
              <T size={12} weight="600" muted>
                {tr('team.joinPickName')}
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {roster.map((s) => {
                  const active = (pickedStaffId || roster[0]?.id) === s.id;
                  return (
                    <Pressable
                      key={s.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        triggerHaptic('selection');
                        setPickedStaffId(s.id);
                      }}
                      style={{
                        minHeight: 44,
                        paddingHorizontal: 14,
                        paddingVertical: 8,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: active ? t.primary : t.border,
                        backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                        justifyContent: 'center',
                      }}
                    >
                      <T size={12.5} weight={active ? '700' : '500'} color={active ? t.primary : t.text}>
                        {s.name}
                      </T>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
          {joinMsg ? (
            <Notice tone={joinMsg.tone}>
              <T size={12.5} tabular>
                {joinMsg.text}
              </T>
            </Notice>
          ) : null}
          <View style={{ flexDirection: 'row' }}>
            <Button
              title={tr('team.joinBtn')}
              variant="primary"
              icon={<Check size={15} strokeWidth={1.5} color={t.onPrimary} />}
              loading={joinBusy}
              disabled={!inviteCode.trim() || joinBusy}
              onPress={() => void handleJoin()}
            />
          </View>
        </View>
      ) : (
        <View style={{ gap: space.md }}>
          {joinMsg ? (
            <Notice tone={joinMsg.tone}>
              <T size={12.5} tabular>
                {joinMsg.text}
              </T>
            </Notice>
          ) : null}

          <Hairline />

          {/* 1. Bugün Kiminle Nöbetçiyim? (Hairline-divided section, no nested bordered box) */}
          <View style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <T size={14} weight="700">
                {tr('team.colleaguesTitle')}
              </T>
              <View style={{ width: 144 }}>
                <Field
                  label=""
                  value={colleagueDate}
                  onChangeText={setColleagueDate}
                  placeholder="YYYY-MM-DD"
                  style={{ fontVariant: ['tabular-nums'] }}
                />
              </View>
            </View>
            {colleagues.length === 0 ? (
              <T size={12.5} muted>
                {tr('team.colleaguesEmpty')}
              </T>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {colleagues.map((c) => {
                  const isNobet = c.cellType === 'NOBET';
                  const cellTone = isNobet ? t.cell.NOBET : t.cell.MESAI;
                  return (
                    <Badge
                      key={c.staffId}
                      text={`${c.name} (${isNobet ? '24s' : 'M'})`}
                      color={cellTone.fg}
                      bg={cellTone.bg}
                    />
                  );
                })}
              </View>
            )}
          </View>

          {/* Kural Kontrollü Nöbet Değişimi (Tek Ana CTA — Von Restorff) */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Button
              title={tr('team.swapBtn')}
              variant="primary"
              icon={<ArrowLeftRight size={15} strokeWidth={1.5} color={t.onPrimary} />}
              disabled={myDutyDays.length === 0}
              onPress={() => {
                triggerHaptic('light');
                setSwapMsg(null);
                setSwapOpen(true);
              }}
            />
            <Button
              title={tr('team.leaveUnit')}
              variant="ghost"
              icon={<LogOut size={15} strokeWidth={1.5} color={t.textMuted} />}
              onPress={() => {
                triggerHaptic('light');
                void app.leaveUnit();
              }}
            />
          </View>
          {swapMsg ? (
            <Notice tone="success">
              <T size={12.5}>{swapMsg}</T>
            </Notice>
          ) : null}

          <Hairline />

          {/* 2. Gelecek Ay Mazeret / İzin Talebi (Hairline-divided section, secondary CTA) */}
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <CalendarPlus size={16} strokeWidth={1.5} color={t.primary} />
              <T size={14} weight="700">
                {tr('team.leaveReqTitle')}
              </T>
            </View>
            <T size={12.5} muted>
              {tr('team.leaveReqSub')}
            </T>
            <Segmented<LeaveRequestType>
              value={reqType}
              onChange={(v) => {
                triggerHaptic('selection');
                setReqType(v);
              }}
              options={[
                { value: 'off_request', label: tr('team.leaveReqTypeOff') },
                { value: 'annual_leave', label: tr('team.leaveReqTypeAnnual') },
                { value: 'must_work', label: tr('team.leaveReqTypeMust') },
              ]}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 140 }}>
                <Field
                  label={tr('team.leaveReqDate')}
                  value={reqDate}
                  onChangeText={setReqDate}
                  style={{ fontVariant: ['tabular-nums'] }}
                />
              </View>
              <View style={{ flex: 1.5, minWidth: 160 }}>
                <Field label={tr('team.leaveReqReason')} value={reqReason} onChangeText={setReqReason} />
              </View>
            </View>
            {reqMsg ? (
              <Notice tone="success">
                <T size={12.5}>{reqMsg}</T>
              </Notice>
            ) : null}
            <View style={{ flexDirection: 'row' }}>
              <Button
                title={tr('team.leaveReqSubmit')}
                variant="secondary"
                icon={<Send size={14} strokeWidth={1.5} color={t.text} />}
                onPress={() => void handleSubmitLeave()}
              />
            </View>
          </View>
        </View>
      )}

      {/* Kural Kontrollü Nöbet Değişimi Modalı */}
      <Sheet
        visible={swapOpen}
        onClose={() => setSwapOpen(false)}
        title={tr('team.swapTitle')}
        footer={<Button title={tr('individual.cancel')} variant="ghost" onPress={() => setSwapOpen(false)} />}
      >
        <T size={12.5} muted>
          {tr('team.swapSub')}
        </T>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {myDutyDays.map((d) => {
            const active = effectiveSwapDay === d.day;
            return (
              <Pressable
                key={d.day}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  triggerHaptic('selection');
                  setSwapDay(d.day);
                }}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: active ? t.primary : t.border,
                  backgroundColor: active ? t.primarySoft : t.surfaceAlt,
                  justifyContent: 'center',
                }}
              >
                <T size={12.5} weight="700" tabular color={active ? t.primary : t.text}>
                  {d.date.slice(8, 10)}.{d.date.slice(5, 7)} ({d.type === 'NOBET' ? '24s' : 'M'})
                </T>
              </Pressable>
            );
          })}
        </View>

        <Field label={tr('team.leaveReqReason')} value={swapNote} onChangeText={setSwapNote} />

        <Hairline />

        {eligibleCandidates.length === 0 ? (
          <Notice tone="warning">
            <T size={12.5}>{tr('team.swapNoCandidates')}</T>
          </Notice>
        ) : (
          <View>
            {eligibleCandidates.map((cand, idx) => {
              const targetDate = myDutyDays.find((d) => d.day === effectiveSwapDay)?.date ?? '';
              return (
                <View key={cand.staffId}>
                  {idx > 0 ? <Hairline style={{ marginVertical: 10 }} /> : null}
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingVertical: 4,
                    }}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <T size={14} weight="700">
                        {cand.name}
                      </T>
                      <T size={12} muted tabular>
                        {cand.nobetCount} nöbet · {cand.currentCell}
                      </T>
                    </View>
                    <Button
                      title={tr('team.swapSend')}
                      variant="secondary"
                      size="sm"
                      icon={<ArrowLeftRight size={14} strokeWidth={1.5} color={t.text} />}
                      onPress={async () => {
                        if (!joinedUnit || effectiveSwapDay === null) return;
                        triggerHaptic('light');
                        await app.requestSmartSwap({
                          day: effectiveSwapDay,
                          date: targetDate,
                          requesterStaffId: joinedUnit.myStaffId,
                          targetStaffId: cand.staffId,
                          note: swapNote,
                        });
                        setSwapNote('');
                        setSwapOpen(false);
                        setSwapMsg(tr('team.swapSent'));
                        triggerHaptic('success');
                      }}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </Sheet>
    </Card>
  );
}
