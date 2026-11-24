import { useRouter } from 'expo-router';
import { ChevronRight, QrCode, X } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import type { DateRange, Staff } from '../core/types';
import { useI18n } from '../i18n';
import { newStaff, useApp } from '../store/appStore';
import { useReadOnly } from '../store/cloudStore';
import { initials } from '../store/planning';
import { fmtDayShort } from '../ui/format';
import {
  Alert,
  Avatar,
  Button,
  Gap,
  Header,
  ICON,
  LinkButton,
  List,
  Muted,
  Pill,
  Row,
  RowText,
  Screen,
  SectionLabel,
  Segmented,
  Sheet,
  Switch,
  T,
  TextField,
  Title,
  useSheetInput,
} from '../ui/kit';
import { useTheme } from '../ui/theme';

type Role = 'both' | 'mesai';
type SheetState = { kind: 'add' } | { kind: 'bulk' } | { kind: 'edit'; id: string } | null;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
function parseIso(s: string): { y: number; m: number; d: number } | null {
  const mt = ISO.exec(s.trim());
  if (!mt) return null;
  const y = Number(mt[1]);
  const m = Number(mt[2]);
  const d = Number(mt[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d };
}

export default function TeamScreen() {
  const { t: tr } = useI18n();
  const router = useRouter();
  const readOnly = useReadOnly();
  const th = useTheme();
  const staff = useApp((s) => s.staff);
  const [sheet, setSheet] = useState<SheetState>(null);

  const active = useMemo(() => staff.filter((s) => s.active), [staff]);
  const nobetCount = active.filter((s) => s.canNobet).length;
  const editing = sheet?.kind === 'edit' ? staff.find((s) => s.id === sheet.id) ?? null : null;
  const close = () => setSheet(null);

  return (
    <Screen>
      <Header
        left={
          <T size={17} weight="700">
            {tr('v3.tabs.team')}
          </T>
        }
        right={readOnly ? null : <LinkButton title={tr('v3.common.add')} onPress={() => setSheet({ kind: 'add' })} />}
      />
      <Title style={{ marginBottom: 8 }}>{tr('v3.common.people', { count: active.length })}</Title>
      <Muted style={{ marginBottom: 16 }}>{tr('v3.team.summary', { nobet: nobetCount, mesai: active.length - nobetCount })}</Muted>

      {staff.length > 0 ? (
        <List>
          {staff.map((s) => (
            <Row key={s.id} onPress={readOnly ? undefined : () => setSheet({ kind: 'edit', id: s.id })} label={s.name}>
              <Avatar text={initials(s.name)} />
              <RowText
                title={s.name}
                sub={tr(s.canNobet ? 'v3.team.roleBoth' : 'v3.team.roleMesai') + (s.active ? '' : ` · ${tr('v3.team.inactive')}`)}
              />
              {readOnly ? null : <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />}
            </Row>
          ))}
        </List>
      ) : (
        <Muted>{tr('v3.team.empty')}</Muted>
      )}

      {readOnly ? null : (
        <>
        <SectionLabel>{tr('v3.team.invite')}</SectionLabel>
        <List>
          <Row onPress={() => router.push('/paylas')} label={tr('v3.team.shareTitle')}>
            <Avatar>
              <QrCode size={18} strokeWidth={ICON} color={th.textMuted} />
            </Avatar>
            <RowText title={tr('v3.team.shareTitle')} sub={tr('v3.team.shareSub')} titleSize={15} />
            <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
          </Row>
        </List>
        </>
      )}

      <Sheet visible={sheet?.kind === 'add' || sheet?.kind === 'bulk'} onClose={close} closeLabel={tr('v3.common.close')}>
        <AddSheet bulk={sheet?.kind === 'bulk'} onBulk={() => setSheet({ kind: 'bulk' })} onDone={close} />
      </Sheet>
      <Sheet visible={!!editing} onClose={close} closeLabel={tr('v3.common.close')}>
        {editing ? <EditSheet key={editing.id} staff={editing} onDone={close} /> : null}
      </Sheet>
    </Screen>
  );
}

function RoleSegment({ value, onChange }: { value: Role; onChange: (r: Role) => void }) {
  const { t: tr } = useI18n();
  return (
    <Segmented<Role>
      value={value}
      onChange={onChange}
      options={[
        { value: 'both', label: tr('v3.team.roleBoth') },
        { value: 'mesai', label: tr('v3.team.roleMesai') },
      ]}
    />
  );
}

function AddSheet({ bulk, onBulk, onDone }: { bulk: boolean; onBulk: () => void; onDone: () => void }) {
  const { t: tr } = useI18n();
  const th = useTheme();
  const sheetInput = useSheetInput();
  const [name, setName] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [role, setRole] = useState<Role>('both');

  const addOne = async () => {
    const n = name.trim();
    if (!n) return;
    await useApp.getState().saveStaff(newStaff(n, role === 'both'));
    useApp.getState().showToast(tr('v3.team.added', { name: n }));
    setName('');
    onDone();
  };
  const addAll = async () => {
    const names = bulkText
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (!names.length) return;
    for (const n of names) await useApp.getState().saveStaff(newStaff(n, role === 'both'));
    useApp.getState().showToast(tr('v3.team.addedMany', { count: names.length }));
    setBulkText('');
    onDone();
  };

  return (
    <View>
      <T size={20} weight="700" style={{ marginBottom: 12 }}>
        {tr(bulk ? 'v3.team.bulkTitle' : 'v3.team.addTitle')}
      </T>
      {bulk ? (
        <>
          <T size={13} muted>
            {tr('v3.team.bulkLabel')}
          </T>
          <TextInput
            accessibilityLabel={tr('v3.team.bulkLabel')}
            value={bulkText}
            onChangeText={setBulkText}
            multiline
            autoFocus
            {...sheetInput}
            placeholder={tr('v3.team.bulkPlaceholder')}
            placeholderTextColor={th.textMuted}
            style={{
              minHeight: 140,
              textAlignVertical: 'top',
              borderRadius: 12,
              borderWidth: 1,
              borderColor: th.border,
              backgroundColor: th.surfaceAlt,
              color: th.text,
              fontSize: 16,
              padding: 14,
              marginTop: 6,
              marginBottom: 14,
            }}
          />
        </>
      ) : (
        <TextField label={tr('v3.team.nameLabel')} placeholder={tr('v3.team.namePlaceholder')} value={name} onChangeText={setName} onSubmitEditing={addOne} autoFocus />
      )}
      <T size={13} muted>
        {tr('v3.team.roleLabel')}
      </T>
      <View style={{ height: 6 }} />
      <RoleSegment value={role} onChange={setRole} />
      {bulk ? (
        <Button title={tr('v3.team.addAll')} onPress={addAll} disabled={!bulkText.trim()} />
      ) : (
        <>
          <Button title={tr('v3.common.add')} onPress={addOne} disabled={!name.trim()} />
          <Gap h={4} />
          <Button variant="ghost" title={tr('v3.team.bulkCta')} onPress={onBulk} />
        </>
      )}
    </View>
  );
}

function EditSheet({ staff, onDone }: { staff: Staff; onDone: () => void }) {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const [name, setName] = useState(staff.name);
  const [role, setRole] = useState<Role>(staff.canNobet ? 'both' : 'mesai');
  const [isActive, setIsActive] = useState(staff.active);
  const [leaves, setLeaves] = useState<DateRange[]>(staff.leaves);
  // Boş gün istekleri tercihtir (gevşetilebilir); yıllık izin yasaldır
  const [requests, setRequests] = useState<DateRange[]>(staff.requestsEnabled ? staff.requests : []);
  const [kind, setKind] = useState<'leave' | 'request'>('leave');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState(false);

  const addLeave = () => {
    const a = parseIso(from);
    const b = parseIso(to);
    if (!a || !b || from.trim() > to.trim()) {
      setError(true);
      return;
    }
    setError(false);
    const add = (l: DateRange[]) => [...l, { start: from.trim(), end: to.trim() }].sort((x, y) => x.start.localeCompare(y.start));
    if (kind === 'leave') setLeaves(add);
    else setRequests(add);
    setFrom('');
    setTo('');
  };

  const save = async () => {
    const n = name.trim();
    if (!n) return;
    await useApp.getState().saveStaff({ ...staff, name: n, canNobet: role === 'both', active: isActive, leaves, requests, requestsEnabled: requests.length > 0 });
    onDone();
  };
  const remove = async () => {
    const old = staff;
    await useApp.getState().deleteStaff(staff.id);
    useApp.getState().showToast(tr('v3.team.deleted', { name: staff.name }), () => useApp.getState().saveStaff(old));
    onDone();
  };

  const fmt = (iso: string) => {
    const p = parseIso(iso);
    return p ? fmtDayShort(p.y, p.m, p.d, locale) : iso;
  };

  return (
    <View>
      <T size={20} weight="700" style={{ marginBottom: 12 }}>
        {tr('v3.team.editTitle')}
      </T>
      <TextField label={tr('v3.team.nameLabel')} value={name} onChangeText={setName} />
      <T size={13} muted>
        {tr('v3.team.roleLabel')}
      </T>
      <View style={{ height: 6 }} />
      <RoleSegment value={role} onChange={setRole} />
      <List style={{ marginBottom: 16 }}>
        <Row>
          <RowText title={tr('v3.team.activeLabel')} titleSize={15} />
          <Switch value={isActive} onChange={setIsActive} label={tr('v3.team.activeLabel')} />
        </Row>
      </List>

      <SectionLabel first>{tr('v3.team.leaves')}</SectionLabel>
      {leaves.length + requests.length > 0 ? (
        <List style={{ marginBottom: 12 }}>
          {[...leaves.map((r, i) => ({ r, i, k: 'leave' as const })), ...requests.map((r, i) => ({ r, i, k: 'request' as const }))].map(({ r, i, k }) => (
            <Row key={`${k}-${r.start}-${r.end}-${i}`}>
              <RowText title={`${fmt(r.start)} – ${fmt(r.end)}`} titleSize={15} />
              <Pill tone={k === 'leave' ? 'neutral' : 'mesai'}>{tr(k === 'leave' ? 'v3.common.leave' : 'v3.common.preference')}</Pill>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr('v3.team.removeLeave')}
                onPress={() => (k === 'leave' ? setLeaves : setRequests)((arr) => arr.filter((_, j) => j !== i))}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={18} strokeWidth={ICON} color={th.textMuted} />
              </Pressable>
            </Row>
          ))}
        </List>
      ) : (
        <Muted style={{ marginBottom: 12 }}>{tr('v3.team.noLeaves')}</Muted>
      )}
      <Segmented
        options={[
          { value: 'leave', label: tr('v3.team.kindLeave') },
          { value: 'request', label: tr('v3.team.kindRequest') },
        ]}
        value={kind}
        onChange={setKind}
      />
      <TextField label={tr('v3.team.leaveFrom')} placeholder={tr('v3.team.datePlaceholder')} value={from} onChangeText={setFrom} />
      <TextField label={tr('v3.team.leaveTo')} placeholder={tr('v3.team.datePlaceholder')} value={to} onChangeText={setTo} />
      {error ? (
        <View style={{ marginBottom: 12 }}>
          <Alert tone="bad">{tr('v3.team.leaveError')}</Alert>
        </View>
      ) : null}
      <Button variant="secondary" title={tr('v3.team.addLeave')} onPress={addLeave} disabled={!from.trim() || !to.trim()} />

      <Gap h={20} />
      <Button title={tr('v3.common.save')} onPress={save} disabled={!name.trim()} />
      <Gap h={4} />
      <Button variant="dangerGhost" title={tr('v3.common.delete')} onPress={remove} />
    </View>
  );
}
