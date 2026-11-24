import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { inviteCode } from '../cloud/requests';
import { getSupabaseClient } from '../lib/supabase';
import { useI18n, type Locale } from '../i18n';
import { useApp } from '../store/appStore';
import { useCloud, useReadOnly } from '../store/cloudStore';
import { Alert, Button, Header, ICON, IconButton, LinkButton, Muted, Screen, SectionLabel, Segmented, T, TextField } from '../ui/kit';
import { useTheme, useThemeControl } from '../ui/theme';

export default function SettingsScreen() {
  const { t: tr, locale, setLocale } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const { mode, setMode } = useThemeControl();
  const settings = useApp((s) => s.settings);
  const [unit, setUnit] = useState(settings.unitName);
  const readOnly = useReadOnly();

  useEffect(() => setUnit(settings.unitName), [settings.unitName]);

  const saveUnit = () => {
    if (useCloud.getState().link && useCloud.getState().link?.role !== 'manager') return;
    const v = unit.trim();
    if (v === settings.unitName) return;
    void useApp.getState().saveSettings({ ...useApp.getState().settings, unitName: v });
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen>
      <Header
        left={
          <>
            <IconButton label={tr('v3.common.back')} onPress={back}>
              <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
            </IconButton>
            <T size={17} weight="700">
              {tr('v3.common.settings')}
            </T>
          </>
        }
      />
      <SectionLabel first>{tr('v3.settings.appearance')}</SectionLabel>
      <Segmented<'system' | 'light' | 'dark'>
        value={mode}
        onChange={setMode}
        options={[
          { value: 'system', label: tr('v3.settings.system') },
          { value: 'light', label: tr('v3.settings.light') },
          { value: 'dark', label: tr('v3.settings.dark') },
        ]}
      />
      <SectionLabel>{tr('v3.settings.language')}</SectionLabel>
      <Segmented<Locale>
        value={locale}
        onChange={setLocale}
        options={[
          { value: 'tr', label: 'Türkçe' },
          { value: 'en', label: 'English' },
        ]}
      />
      {readOnly ? null : (
        <>
          <SectionLabel>{tr('v3.settings.unit')}</SectionLabel>
          <TextField label={tr('v3.settings.unitLabel')} placeholder={tr('v3.today.unitFallback')} value={unit} onChangeText={setUnit} onSubmitEditing={saveUnit} />
          <UnitBlur onBlurSave={saveUnit} />
        </>
      )}
      <SectionLabel>{tr('v3.cloud.section')}</SectionLabel>
      <CloudSection />
      <Muted style={{ marginTop: 8 }}>{tr('v3.settings.footer')}</Muted>
    </Screen>
  );
}

/** TextField kit'te onBlur sunmadığı için: ekrandan ayrılırken de kaydet. */
function UnitBlur({ onBlurSave }: { onBlurSave: () => void }) {
  const ref = React.useRef(onBlurSave);
  ref.current = onBlurSave;
  useEffect(() => () => ref.current(), []);
  return null;
}

function CloudSection() {
  const { t: tr, locale } = useI18n();
  const configured = useCloud((s) => s.configured);
  const status = useCloud((s) => s.status);
  const email = useCloud((s) => s.email);
  const link = useCloud((s) => s.link);
  const lastError = useCloud((s) => s.lastError);
  const conflicts = useCloud((s) => s.conflicts);
  const joinPending = useCloud((s) => s.joinPending);

  if (!configured) return <Muted>{tr('v3.cloud.off')}</Muted>;
  if (status === 'signedOut')
    return (
      <>
        <Muted style={{ marginBottom: 12 }}>{tr('v3.cloud.signedOut')}</Muted>
        <Button title={tr('v3.cloud.signIn')} variant="secondary" onPress={() => void useCloud.getState().signIn()} />
      </>
    );
  if (status === 'noUnit')
    return joinPending ? (
      <>
        <Alert tone="info">{tr('v3.cloud.joinPending')}</Alert>
        <View style={{ marginTop: 8 }}>
          <LinkButton title={tr('v3.cloud.refresh')} onPress={() => void useCloud.getState().syncNow()} />
        </View>
      </>
    ) : (
      <JoinOrCreate />
    );
  const time = link?.syncedAt
    ? new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'tr-TR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(link.syncedAt))
    : null;
  return (
    <>
      <T size={15} weight="600">
        {tr('v3.cloud.signedIn', { email: email ?? '' })}
        {link ? ` · ${tr(`v3.cloud.role_${link.role}`)}` : ''}
      </T>
      <Muted style={{ marginTop: 2, marginBottom: 12 }}>
        {status === 'syncing' ? tr('v3.cloud.syncing') : time ? tr('v3.cloud.syncedAt', { time }) : tr('v3.cloud.never')}
      </Muted>
      {status === 'error' ? (
        <View style={{ marginBottom: 12 }}>
          <Alert tone="bad">{tr('v3.cloud.error', { message: lastError ?? '' })}</Alert>
        </View>
      ) : null}
      {conflicts.length ? (
        <View style={{ marginBottom: 12 }}>
          <Alert tone="soft">{tr('v3.cloud.conflict', { count: conflicts.length })}</Alert>
        </View>
      ) : null}
      {link?.role === 'manager' ? <InviteCode unitId={link.unitId} /> : null}
      <Button title={tr('v3.cloud.syncNow')} variant="secondary" disabled={status === 'syncing'} onPress={() => void useCloud.getState().syncNow()} />
      <View style={{ marginTop: 4 }}>
        <LinkButton title={tr('v3.cloud.signOut')} onPress={() => void useCloud.getState().signOut()} />
      </View>
      <Muted>{tr('v3.cloud.signOutNote')}</Muted>
    </>
  );
}

function JoinOrCreate() {
  const { t: tr } = useI18n();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<{ tone: 'bad' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    const r = await useCloud.getState().joinUnit(code, name);
    setBusy(false);
    if (r === 'invalid') setMsg({ tone: 'bad', text: tr('v3.cloud.joinInvalid') });
    else if (r === 'error') setMsg({ tone: 'bad', text: tr('v3.cloud.error', { message: useCloud.getState().lastError ?? '' }) });
  };
  return (
    <>
      <Muted style={{ marginBottom: 12 }}>{tr('v3.cloud.noUnit')}</Muted>
      <TextField label={tr('v3.cloud.joinCode')} placeholder="ABCD1234" value={code} onChangeText={setCode} />
      <TextField label={tr('v3.cloud.joinName')} placeholder={tr('v3.cloud.joinNamePh')} value={name} onChangeText={setName} onSubmitEditing={() => void join()} />
      {msg ? (
        <View style={{ marginBottom: 8 }}>
          <Alert tone={msg.tone}>{msg.text}</Alert>
        </View>
      ) : null}
      <Button title={tr('v3.cloud.join')} variant="secondary" disabled={busy || code.trim().length < 6 || !name.trim()} onPress={() => void join()} />
      <View style={{ marginTop: 4 }}>
        <LinkButton title={tr('v3.cloud.createUnit')} onPress={() => void useCloud.getState().createUnit()} />
      </View>
      <Muted>{tr('v3.cloud.createUnitNote')}</Muted>
    </>
  );
}

function InviteCode({ unitId }: { unitId: string }) {
  const { t: tr } = useI18n();
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    const db = getSupabaseClient();
    if (db) void inviteCode(db, unitId).then(setCode, () => setCode(null));
  }, [unitId]);
  if (!code) return null;
  const share = async () => {
    const text = tr('v3.cloud.inviteMessage', { code });
    if (Platform.OS !== 'web') await Share.share({ message: text });
    else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(code).catch(() => {});
      useApp.getState().showToast(tr('v3.cloud.inviteCopied'));
    }
  };
  return (
    <View style={{ marginBottom: 12 }}>
      <T size={13} muted>
        {tr('v3.cloud.inviteLabel')}
      </T>
      <T size={20} weight="700" tabular style={{ letterSpacing: 2, marginTop: 2 }}>
        {code}
      </T>
      <Muted style={{ marginTop: 2 }}>{tr('v3.cloud.inviteHint')}</Muted>
      <LinkButton title={tr('v3.cloud.inviteShare')} onPress={() => void share()} />
    </View>
  );
}
