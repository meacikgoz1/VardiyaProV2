/**
 * Sunucudaki talepler (Faz 4). Yönetici: değişim onayı, izin/boş gün istekleri, katılma istekleri.
 * Personel: kendisine gelen değişim talebine yanıt, kendi açık taleplerini iptal, yeni talep.
 * Onaylanan değişim hücreleri sunucuda atomik değiştirir (approve_swap); yerel plan eşitlemeyle gelir.
 */
import { ArrowLeftRight, Check, TriangleAlert } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Staff } from '../../core/types';
import { monthId } from '../../core/dates';
import { useBilling } from '../billing/billingStore';
import { invert } from '../../cloud/mapping';
import * as req from '../../cloud/requests';
import type { JoinRequest, RemoteLeave, RemoteSwap } from '../../cloud/requests';
import { useI18n } from '../../i18n';
import { useApp } from '../../store/appStore';
import { useCloud } from '../../store/cloudStore';
import { usePlanContext } from '../../store/hooks';
import { previewExchange, previewLeave, type EditPreview, type LeavePreview } from '../../store/planning';
import { fmtDayShort } from '../../ui/format';
import { Alert, Button, ICON, List, Muted, Pill, Segmented, Sheet, T, Title } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

const parseDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return { y, m, day };
};

/** Üye kimliği → yerel personel */
function useMemberLookup(): (memberId: string) => Staff | undefined {
  const link = useCloud((s) => s.link);
  const staff = useApp((s) => s.staff);
  return useMemo(() => {
    const rev = invert(link?.members ?? {});
    return (id: string) => staff.find((s) => s.id === (rev[id] ?? id));
  }, [link, staff]);
}

export function useCloudPendingCount(): number {
  const inbox = useCloud((s) => s.inbox);
  const link = useCloud((s) => s.link);
  if (!link) return 0;
  if (link.role === 'manager') return inbox.swaps.filter((x) => x.status === 'pending_manager').length + inbox.leaves.length + inbox.joins.length;
  return inbox.swaps.filter((x) => x.status === 'pending_counterpart' && x.counterpart_member_id === link.memberId).length;
}

function Verdict({ p, leave }: { p: EditPreview | null; leave?: boolean }) {
  const { t: tr } = useI18n();
  const th = useTheme();
  if (!p) return <Muted>{tr('v3.requests.openMonth')}</Muted>;
  if (p.level === 'ok')
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Check size={14} strokeWidth={ICON} color={th.cell.DINLENME.fg} />
        <T size={13} color={th.cell.DINLENME.fg}>
          {tr('v3.requests.ok')}
        </T>
      </View>
    );
  return (
    <Alert tone={p.level === 'legal' ? 'bad' : 'soft'} icon={(c) => <TriangleAlert size={16} strokeWidth={ICON} color={c} />}>
      {tr(p.level === 'legal' ? (leave ? 'v3.requests.leaveLegal' : 'v3.requests.legal') : leave ? 'v3.requests.leavePreference' : 'v3.requests.preference')}
    </Alert>
  );
}

function SwapCard({ swap }: { swap: RemoteSwap }) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const link = useCloud((s) => s.link)!;
  const plan = useApp((s) => s.plan);
  const ctx = usePlanContext();
  const who = useMemberLookup();
  const [busy, setBusy] = useState(false);
  const a = who(swap.requester_member_id);
  const b = who(swap.counterpart_member_id);
  const d1 = parseDate(swap.requester_date);
  const d2 = parseDate(swap.counterpart_date ?? swap.requester_date);
  const typeOf = (s: Staff | undefined, day: number) => {
    const c = s ? plan.cells?.[s.id]?.[day]?.t : undefined;
    return c === 'NOBET' || c === 'MESAI' ? tr(`v3.cell.${c}`) : '';
  };
  const label = (s: Staff | undefined, y: number, m: number, day: number) =>
    tr('v3.requests.gives', { date: fmtDayShort(y, m, day, locale), type: typeOf(s, day) }).replace(/\s+/g, ' ').trim();
  const loaded = plan.year === d1.y && plan.month === d1.m && !!plan.cells && !!a && !!b;
  const preview = loaded ? previewExchange(ctx, plan.cells!, a!.id, d1.day, b!.id, d2.day) : null;

  const manager = link.role === 'manager';
  const mine = swap.requester_member_id === link.memberId;
  const toMe = swap.counterpart_member_id === link.memberId && swap.status === 'pending_counterpart';
  const run = async (fn: Parameters<ReturnType<typeof useCloud.getState>['act']>[0], done: string) => {
    setBusy(true);
    const ok = await useCloud.getState().act(fn);
    setBusy(false);
    useApp.getState().showToast(ok ? tr(done) : tr('v3.requests.failed', { message: useCloud.getState().lastError ?? '' }));
  };

  return (
    <List padded style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          <T size={15} weight="500" numberOfLines={1}>
            {a?.name ?? '?'}
          </T>
          <T size={13} muted tabular style={{ marginTop: 2 }}>
            {label(a, d1.y, d1.m, d1.day)}
          </T>
        </View>
        <ArrowLeftRight size={18} strokeWidth={ICON} color={th.textMuted} />
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          <T size={15} weight="500" numberOfLines={1}>
            {b?.name ?? '?'}
          </T>
          <T size={13} muted tabular style={{ marginTop: 2, textAlign: 'right' }}>
            {label(b, d2.y, d2.m, d2.day)}
          </T>
        </View>
      </View>
      {swap.note ? (
        <T size={13} muted style={{ marginBottom: 8 }}>
          “{swap.note}”
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Pill tone="neutral">{tr(`v3.requests.status.${swap.status}`)}</Pill>
      </View>
      {manager && swap.status === 'pending_manager' ? (
        <>
          <View style={{ marginBottom: 12 }}>
            <Verdict p={preview} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button flex variant="secondary" title={tr('v3.requests.reject')} disabled={busy} onPress={() => void run((db) => req.closeSwap(db, swap.id, 'rejected'), 'v3.requests.rejected')} />
            <Button
              flex
              title={tr('v3.requests.approve')}
              disabled={busy || !preview || preview.level === 'legal'}
              onPress={() =>
                void (async () => {
                  if (!(await useBilling.getState().requestAccess('swapApproval', monthId(d1.y, d1.m)))) return;
                  await run((db) => req.approveSwap(db, swap.id), 'v3.requests.approved');
                })()
              }
            />
          </View>
        </>
      ) : toMe ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button flex variant="secondary" title={tr('v3.requests.decline')} disabled={busy} onPress={() => void run((db) => req.respondSwap(db, swap.id, false), 'v3.requests.declined')} />
          <Button flex title={tr('v3.requests.accept')} disabled={busy} onPress={() => void run((db) => req.respondSwap(db, swap.id, true), 'v3.requests.accepted')} />
        </View>
      ) : mine || manager ? (
        <Button variant="ghost" title={tr('v3.requests.cancel')} disabled={busy} onPress={() => void run((db) => req.closeSwap(db, swap.id, 'cancelled'), 'v3.requests.cancelled')} />
      ) : null}
    </List>
  );
}

function LeaveCard({ leave }: { leave: RemoteLeave }) {
  const { t: tr, locale } = useI18n();
  const link = useCloud((s) => s.link)!;
  const plan = useApp((s) => s.plan);
  const ctx = usePlanContext();
  const who = useMemberLookup();
  const [busy, setBusy] = useState(false);
  const s = who(leave.member_id);
  const d = parseDate(leave.request_date);
  const loaded = plan.year === d.y && plan.month === d.m && !!plan.cells && !!s;
  // Yalnızca yıllık izin hücreyi değiştirir; boş gün isteği bir sonraki oluşturmada uygulanır
  const preview = loaded && leave.request_type === 'annual_leave' ? previewLeave(ctx, plan.cells!, s!.id, d.day) : null;
  const manager = link.role === 'manager';

  const decide = async (approve: boolean) => {
    setBusy(true);
    const ok = await useCloud.getState().act(async (db) => {
      await req.decideLeave(db, leave.id, approve);
      // Onaylanan yıllık izin o günün görevini siler ve personelin izinlerine yazılır; eşitlemeyle gönderilir
      if (approve && preview && preview.level !== 'legal' && s) {
        const st = useApp.getState();
        const updated = (preview as LeavePreview).staff.find((x) => x.id === s.id);
        if (updated) await st.saveStaff(updated);
        if (st.plan.year === d.y && st.plan.month === d.m) await st.savePlan({ ...st.plan, cells: preview.cells, status: 'edited', diagnoses: [] });
      }
    });
    setBusy(false);
    useApp.getState().showToast(ok ? tr(approve ? 'v3.requests.approved' : 'v3.requests.rejected') : tr('v3.requests.failed', { message: useCloud.getState().lastError ?? '' }));
  };

  return (
    <List padded style={{ marginBottom: 12 }}>
      <T size={15} weight="500">
        {s?.name ?? '?'}
      </T>
      <T size={13} muted tabular style={{ marginTop: 2, marginBottom: 8 }}>
        {tr(`v3.requests.leave.${leave.request_type === 'annual_leave' ? 'annual' : 'off'}`, { date: fmtDayShort(d.y, d.m, d.day, locale) })}
      </T>
      {leave.reason ? (
        <T size={13} muted style={{ marginBottom: 8 }}>
          “{leave.reason}”
        </T>
      ) : null}
      {manager ? (
        <>
          {leave.request_type === 'annual_leave' && (!preview || preview.level !== 'ok') ? (
            <View style={{ marginBottom: 12 }}>
              <Verdict p={preview} leave />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button flex variant="secondary" title={tr('v3.requests.reject')} disabled={busy} onPress={() => void decide(false)} />
            <Button
              flex
              title={tr('v3.requests.approve')}
              disabled={busy || (leave.request_type === 'annual_leave' && (!preview || preview.level === 'legal'))}
              onPress={() => void decide(true)}
            />
          </View>
        </>
      ) : (
        <Pill tone="neutral">{tr('v3.requests.status.pending_manager')}</Pill>
      )}
    </List>
  );
}

function JoinCard({ join }: { join: JoinRequest }) {
  const { t: tr } = useI18n();
  const who = useMemberLookup();
  const [busy, setBusy] = useState(false);
  const claimed = join.member_id ? who(join.member_id) : undefined;
  const run = async (approve: boolean) => {
    setBusy(true);
    const ok = await useCloud.getState().act((db) => (approve ? req.approveJoin(db, join.id) : req.rejectJoin(db, join.id)));
    setBusy(false);
    useApp.getState().showToast(ok ? tr(approve ? 'v3.requests.joinApproved' : 'v3.requests.rejected') : tr('v3.requests.failed', { message: useCloud.getState().lastError ?? '' }));
  };
  return (
    <List padded style={{ marginBottom: 12 }}>
      <T size={15} weight="500">
        {join.display_name || '?'}
      </T>
      <T size={13} muted style={{ marginTop: 2, marginBottom: 12 }}>
        {claimed ? tr('v3.requests.joinClaims', { name: claimed.name }) : tr('v3.requests.joinNew')}
      </T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button flex variant="secondary" title={tr('v3.requests.reject')} disabled={busy} onPress={() => void run(false)} />
        <Button flex title={tr('v3.requests.approve')} disabled={busy} onPress={() => void run(true)} />
      </View>
    </List>
  );
}

export function CloudRequestsList() {
  const { t: tr } = useI18n();
  const inbox = useCloud((s) => s.inbox);
  const link = useCloud((s) => s.link)!;
  const manager = link.role === 'manager';
  const [sheet, setSheet] = useState(false);
  const count = useCloudPendingCount();
  const total = inbox.swaps.length + inbox.leaves.length + inbox.joins.length;

  return (
    <>
      {total === 0 ? (
        <>
          <Title style={{ marginBottom: 8 }}>{tr('v3.requests.noneTitle')}</Title>
          <Muted>{tr(manager ? 'v3.requests.noneHint' : 'v3.requests.noneStaff')}</Muted>
        </>
      ) : (
        <Title>{tr('v3.requests.waiting', { count })}</Title>
      )}
      {inbox.joins.map((j) => (
        <JoinCard key={j.id} join={j} />
      ))}
      {inbox.swaps.map((s) => (
        <SwapCard key={s.id} swap={s} />
      ))}
      {inbox.leaves.map((l) => (
        <LeaveCard key={l.id} leave={l} />
      ))}
      {link.role === 'staff' && link.memberId ? (
        <View style={{ marginTop: 8 }}>
          <Button variant="secondary" title={tr('v3.requests.new')} onPress={() => setSheet(true)} />
        </View>
      ) : null}
      <NewRequestSheet visible={sheet} onClose={() => setSheet(false)} />
    </>
  );
}

type Kind = 'swap' | 'annual_leave' | 'off_request';

/** Personel: yeni değişim / izin / boş gün talebi (yayınlanmış, ekranda açık ay için). */
function NewRequestSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const link = useCloud((s) => s.link);
  const plan = useApp((s) => s.plan);
  const staff = useApp((s) => s.staff);
  const [kind, setKind] = useState<Kind>('swap');
  const [myDay, setMyDay] = useState<number | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [otherDay, setOtherDay] = useState<number | null>(null);
  const [days, setDays] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);

  const me = link?.memberId ?? null;
  const sched = link?.schedules[plan.id];
  const n = plan.cells ? Object.keys(plan.cells[me ?? ''] ?? {}).length : 0;
  const allDays = useMemo(() => Array.from({ length: new Date(plan.year, plan.month, 0).getDate() }, (_, i) => i + 1), [plan.year, plan.month]);
  const works = (id: string, d: number) => {
    const t = plan.cells?.[id]?.[d]?.t;
    return t === 'NOBET' || t === 'MESAI';
  };
  const reset = () => {
    setMyDay(null);
    setOther(null);
    setOtherDay(null);
    setDays([]);
  };
  const close = () => {
    reset();
    onClose();
  };

  if (!link || !me) return null;
  const iso = (d: number) => `${plan.year}-${String(plan.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const canSend = kind === 'swap' ? myDay !== null && other !== null && !!sched && sched.status === 'published' : days.length > 0;

  const send = async () => {
    setBusy(true);
    const ok = await useCloud.getState().act(async (db) => {
      if (kind === 'swap') {
        await req.createSwap(db, {
          unit_id: link.unitId,
          schedule_id: sched!.id,
          requester_member_id: me,
          counterpart_member_id: other!,
          requester_date: iso(myDay!),
          counterpart_date: otherDay !== null && otherDay !== myDay ? iso(otherDay) : null,
        });
      } else {
        await req.createLeaveRequests(db, days.map((d) => ({ unit_id: link.unitId, member_id: me, request_date: iso(d), request_type: kind })));
      }
    });
    setBusy(false);
    useApp.getState().showToast(ok ? tr('v3.requests.sent') : tr('v3.requests.failed', { message: useCloud.getState().lastError ?? '' }));
    if (ok) close();
  };

  const Chips = ({ items, isOn, onPress, label }: { items: number[]; isOn: (d: number) => boolean; onPress: (d: number) => void; label: (d: number) => string }) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
      {items.map((d) => (
        <Button key={d} title={label(d)} variant={isOn(d) ? 'secondary' : 'ghost'} icon={isOn(d) ? (c) => <Check size={16} strokeWidth={ICON} color={c} /> : undefined} onPress={() => onPress(d)} />
      ))}
    </ScrollView>
  );

  return (
    <Sheet visible={visible} onClose={close} closeLabel={tr('v3.common.close')}>
      <T size={16} weight="600" style={{ marginBottom: 12 }}>
        {tr('v3.requests.new')}
      </T>
      <Segmented<Kind>
        value={kind}
        onChange={(k) => {
          setKind(k);
          reset();
        }}
        options={[
          { value: 'swap', label: tr('v3.requests.kind.swap') },
          { value: 'annual_leave', label: tr('v3.requests.kind.annual') },
          { value: 'off_request', label: tr('v3.requests.kind.off') },
        ]}
      />
      {kind === 'swap' ? (
        !sched || sched.status !== 'published' || n === 0 ? (
          <Muted style={{ marginTop: 12 }}>{tr('v3.requests.swapNeedsPublished')}</Muted>
        ) : (
          <>
            <T size={13} muted style={{ marginTop: 12 }}>
              {tr('v3.requests.pickMyDay')}
            </T>
            <Chips items={allDays.filter((d) => works(me, d))} isOn={(d) => d === myDay} onPress={setMyDay} label={(d) => fmtDayShort(plan.year, plan.month, d, locale)} />
            <T size={13} muted>
              {tr('v3.requests.pickWho')}
            </T>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
              {staff
                .filter((s) => s.id !== me && s.active && (link.accounts ?? []).includes(s.id))
                .map((s) => (
                  <Button
                    key={s.id}
                    title={s.name}
                    variant={other === s.id ? 'secondary' : 'ghost'}
                    icon={other === s.id ? (c) => <Check size={16} strokeWidth={ICON} color={c} /> : undefined}
                    onPress={() => setOther(s.id)}
                  />
                ))}
            </ScrollView>
            {other ? (
              <>
                <T size={13} muted>
                  {tr('v3.requests.pickTheirDay')}
                </T>
                <Chips
                  items={allDays.filter((d) => works(other, d) && d !== myDay)}
                  isOn={(d) => d === otherDay}
                  onPress={(d) => setOtherDay(d === otherDay ? null : d)}
                  label={(d) => fmtDayShort(plan.year, plan.month, d, locale)}
                />
                <Muted>{tr('v3.requests.sameDayHint')}</Muted>
              </>
            ) : (
              <Muted>{tr('v3.requests.onlyJoined')}</Muted>
            )}
          </>
        )
      ) : (
        <>
          <T size={13} muted style={{ marginTop: 12 }}>
            {tr('v3.requests.pickDays')}
          </T>
          <Chips
            items={allDays}
            isOn={(d) => days.includes(d)}
            onPress={(d) => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort((a, b) => a - b)))}
            label={(d) => fmtDayShort(plan.year, plan.month, d, locale)}
          />
        </>
      )}
      <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: th.border, paddingTop: 12 }}>
        <Button title={tr('v3.requests.send')} disabled={!canSend || busy} onPress={() => void send()} />
      </View>
    </Sheet>
  );
}
