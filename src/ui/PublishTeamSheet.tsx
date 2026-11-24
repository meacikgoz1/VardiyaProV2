import { Check, Copy, Send, X } from 'lucide-react-native';
import React, { useState } from 'react';
import { Platform, View } from 'react-native';
import { useEntitlements } from '../hooks/useEntitlements';
import { useI18n } from '../i18n';
import { useApp } from '../store/AppContext';
import { Badge, Button, Notice, Sheet, T } from './kit';
import { QrCodeSvg } from './QrCodeSvg';
import { radius, useTheme } from './theme';

export function PublishTeamSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const t = useTheme();
  const app = useApp();
  const ent = useEntitlements();
  const { t: tr } = useI18n();

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const pub = app.publishedUnit;
  const staffMap = new Map(app.staff.map((s) => [s.id, s.name]));

  const handlePublish = async () => {
    if (!ent.canPublishTeam) {
      ent.openPaywall('team_publish');
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      const info = await app.publishPlanToTeam();
      setMsg({ tone: 'success', text: tr('team.publishedSuccess', { code: info.inviteCode }) });
    } catch (e) {
      setMsg({ tone: 'danger', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!pub) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(pub.inviteCode).catch(() => {});
      setMsg({ tone: 'success', text: tr('team.codeCopied') });
    }
  };

  const leaveTypeLabel = (type: string) => {
    if (type === 'annual_leave') return tr('team.leaveReqTypeAnnual');
    if (type === 'must_work') return tr('team.leaveReqTypeMust');
    return tr('team.leaveReqTypeOff');
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={tr('team.publishTitle')}
      footer={
        <>
          <Button title={tr('individual.cancel')} variant="ghost" onPress={onClose} />
          <Button
            title={tr('team.publishBtn')}
            icon={<Send size={15} color={t.onPrimary} />}
            loading={busy}
            disabled={!app.plan.cells || busy}
            onPress={() => void handlePublish()}
          />
        </>
      }
    >
      <T size={12.5} muted>
        {tr('team.publishSub')}
      </T>

      {msg ? (
        <Notice tone={msg.tone}>
          <T size={12.5}>{msg.text}</T>
        </Notice>
      ) : null}

      {/* 6 Haneli Davet Kodu + QR */}
      {pub ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 14,
            padding: 14,
            borderRadius: radius.md,
            backgroundColor: t.surfaceAlt,
            borderWidth: 1,
            borderColor: t.primary,
          }}
        >
          <QrCodeSvg value={`vardiyapro://join/${pub.inviteCode}`} size={118} />
          <View style={{ flex: 1, minWidth: 160, gap: 6 }}>
            <T size={11.5} weight="700" muted>
              {tr('team.inviteCode')}
            </T>
            <T size={28} weight="900" color={t.primary} style={{ letterSpacing: 4 }}>
              {pub.inviteCode}
            </T>
            <T size={11.5} muted>
              {pub.name} · {pub.publishedMonthId}
            </T>
            <View style={{ flexDirection: 'row', marginTop: 4 }}>
              <Button
                title={tr('team.copyCode')}
                size="sm"
                variant="secondary"
                icon={<Copy size={13} color={t.text} />}
                onPress={() => void handleCopy()}
              />
            </View>
          </View>
        </View>
      ) : null}

      {/* Gelen Mazeret & İzin Talepleri (OR-Tools Kısıt Onayı) */}
      <View style={{ gap: 8 }}>
        <T size={14} weight="800">
          {tr('team.managerLeavesTitle')} ({app.teamLeaveRequests.length})
        </T>
        {app.teamLeaveRequests.length === 0 ? (
          <T size={12} muted>
            {tr('team.managerLeavesEmpty')}
          </T>
        ) : (
          <View style={{ gap: 6 }}>
            {app.teamLeaveRequests.map((req) => (
              <View
                key={req.id}
                style={{
                  padding: 10,
                  borderRadius: radius.sm,
                  backgroundColor: t.surfaceAlt,
                  borderWidth: 1,
                  borderColor: t.border,
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <T size={13} weight="800">
                    {staffMap.get(req.member_id) ?? req.member_id} · {req.request_date}
                  </T>
                  <Badge
                    text={
                      req.status === 'approved'
                        ? tr('team.statusApproved')
                        : req.status === 'rejected'
                          ? tr('team.statusRejected')
                          : tr('team.statusPending')
                    }
                    color={req.status === 'approved' ? t.success : req.status === 'rejected' ? t.danger : t.warning}
                    bg={t.surface}
                  />
                </View>
                <T size={12} muted>
                  {leaveTypeLabel(req.request_type)}
                  {req.reason ? ` · ${req.reason}` : ''}
                </T>
                {req.status === 'pending' ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Button
                      title={tr('team.approve')}
                      size="sm"
                      icon={<Check size={13} color={t.onPrimary} />}
                      onPress={() => void app.reviewLeaveRequest(req.id, 'approved')}
                    />
                    <Button
                      title={tr('team.reject')}
                      size="sm"
                      variant="ghost"
                      icon={<X size={13} color={t.danger} />}
                      onPress={() => void app.reviewLeaveRequest(req.id, 'rejected')}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Nöbet Değişim Onayları (Atomik Güncelleme) */}
      <View style={{ gap: 8 }}>
        <T size={14} weight="800">
          {tr('team.swapManagerTitle')} ({app.teamSwapRequests.length})
        </T>
        {app.teamSwapRequests.length === 0 ? (
          <T size={12} muted>
            {tr('team.swapManagerEmpty')}
          </T>
        ) : (
          <View style={{ gap: 6 }}>
            {app.teamSwapRequests.map((sw) => (
              <View
                key={sw.id}
                style={{
                  padding: 10,
                  borderRadius: radius.sm,
                  backgroundColor: t.surfaceAlt,
                  borderWidth: 1,
                  borderColor: t.border,
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                  <T size={13} weight="800">
                    {sw.shiftDate}: {sw.requesterName} ↔ {sw.targetName}
                  </T>
                  <Badge
                    text={
                      sw.status === 'approved'
                        ? tr('team.statusApproved')
                        : sw.status === 'rejected'
                          ? tr('team.statusRejected')
                          : sw.counterpartyAccepted
                            ? tr('team.swapReadyForManager')
                            : tr('team.swapWaitingPartner')
                    }
                    color={sw.status === 'approved' ? t.success : sw.status === 'rejected' ? t.danger : t.primary}
                    bg={t.surface}
                  />
                </View>
                {sw.note ? (
                  <T size={12} muted>
                    {sw.note}
                  </T>
                ) : null}
                {sw.status === 'pending' ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {!sw.counterpartyAccepted ? (
                      <Button
                        title={tr('team.swapAccept')}
                        size="sm"
                        variant="secondary"
                        onPress={() => void app.acceptSmartSwap(sw.id)}
                      />
                    ) : null}
                    <Button
                      title={tr('team.swapManagerApprove')}
                      size="sm"
                      icon={<Check size={13} color={t.onPrimary} />}
                      onPress={async () => {
                        const err = await app.approveSmartSwap(sw.id);
                        if (err) setMsg({ tone: 'danger', text: err });
                        else setMsg({ tone: 'success', text: tr('team.swapApprovedMsg') });
                      }}
                    />
                    <Button
                      title={tr('team.reject')}
                      size="sm"
                      variant="ghost"
                      icon={<X size={13} color={t.danger} />}
                      onPress={() => void app.rejectSmartSwap(sw.id)}
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        )}
      </View>
    </Sheet>
  );
}
