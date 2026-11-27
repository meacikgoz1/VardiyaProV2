import { useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { hasRates } from '../features/pay/earnings';
import { usePayRates } from '../features/pay/hooks';
import { parseMoney, usePay } from '../features/pay/payStore';
import { useBilling } from '../features/billing/billingStore';
import { fmtMonthYear } from '../ui/format';
import React, { useEffect, useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { inviteCode } from '../cloud/requests';
import { getSupabaseClient } from '../lib/supabase';
import { useI18n, type Locale } from '../i18n';
import { useApp } from '../store/appStore';
import { useCloud, useReadOnly } from '../store/cloudStore';
import { SolverSection } from '../features/schedule/SolverSection';
import { Alert, Button, Header, ICON, IconButton, LinkButton, List, Muted, Row, RowText, Screen, SectionLabel, Segmented, Sheet, T, TextField } from '../ui/kit';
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
      <SectionLabel>{tr('v3.pay.section')}</SectionLabel>
      <PaySection />
      {readOnly ? null : (
        <>
          <SectionLabel>{tr('v3.settings.unit')}</SectionLabel>
          <TextField label={tr('v3.settings.unitLabel')} placeholder={tr('v3.today.unitFallback')} value={unit} onChangeText={setUnit} onSubmitEditing={saveUnit} />
          <UnitBlur onBlurSave={saveUnit} />
          <SectionLabel>{tr('v3.rules.title')}</SectionLabel>
          <List>
            <Row label={tr('v3.rules.title')} onPress={() => router.push('/kurallar')}>
              <RowText title={tr('v3.rules.settingsSub')} titleSize={15} />
              <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
            </Row>
          </List>
          <SectionLabel>{tr('v3.signs.section')}</SectionLabel>
          <SignSection />
          <SectionLabel>{tr('v3.paywall.section')}</SectionLabel>
          <SubscriptionSection />
        </>
      )}
      <SolverSection />
      <SectionLabel>{tr('v3.cloud.section')}</SectionLabel>
      <CloudSection />
      <Muted style={{ marginTop: 8 }}>{tr('v3.settings.footer')}</Muted>
    </Screen>
  );
}

/** Saatlik ücret: yalnızca bu cihazda saklanır (bkz. features/pay/payStore). Düzenleme sheet'te (klavye için). */
function PaySection() {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const rates = usePayRates();
  const [edit, setEdit] = useState<{ nobet: string; ot: string } | null>(null);
  const fmt = (v: number | null) => (v == null ? '' : new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: 2 }).format(v));
  const summary = hasRates(rates)
    ? [
        rates.nobetHourly ? tr('v3.pay.nobetShort', { v: fmt(rates.nobetHourly) }) : null,
        rates.overtimeHourly ? tr('v3.pay.otShort', { v: fmt(rates.overtimeHourly) }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : tr('v3.pay.none');
  return (
    <>
      <List>
        <Row label={tr('v3.pay.rowTitle')} onPress={() => setEdit({ nobet: fmt(rates.nobetHourly), ot: fmt(rates.overtimeHourly) })}>
          <RowText title={tr('v3.pay.rowTitle')} sub={summary} titleSize={15} />
          <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
        </Row>
      </List>
      <Muted style={{ marginTop: 6 }}>{tr('v3.pay.privacy')}</Muted>
      <Sheet visible={!!edit} onClose={() => setEdit(null)} closeLabel={tr('v3.common.close')}>
        {edit ? (
          <View>
            <T size={20} weight="700" style={{ marginBottom: 12 }}>
              {tr('v3.pay.rowTitle')}
            </T>
            <TextField label={tr('v3.pay.nobetLabel')} placeholder="0" keyboardType="decimal-pad" value={edit.nobet} onChangeText={(v) => setEdit({ ...edit, nobet: v })} autoFocus />
            <TextField label={tr('v3.pay.otLabel')} placeholder="0" keyboardType="decimal-pad" value={edit.ot} onChangeText={(v) => setEdit({ ...edit, ot: v })} />
            <Muted style={{ marginBottom: 14 }}>{tr('v3.pay.formula')}</Muted>
            <Button
              title={tr('v3.common.save')}
              onPress={() => {
                void usePay.getState().save({ nobetHourly: parseMoney(edit.nobet), overtimeHourly: parseMoney(edit.ot) });
                setEdit(null);
              }}
            />
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

/** Resmî çıktıdaki imza blokları (en çok 3: unvan + ad soyad). Birim ayarıdır, ekiple eşitlenir. */
function SignSection() {
  const { t: tr } = useI18n();
  const th = useTheme();
  const settings = useApp((s) => s.settings);
  const signs = settings.signatures ?? [];
  const [edit, setEdit] = useState<{ i: number; title: string; name: string } | null>(null);
  const save = (list: { title: string; name: string }[]) =>
    void useApp.getState().saveSettings({ ...useApp.getState().settings, signatures: list.filter((x) => x.title.trim() || x.name.trim()).slice(0, 3) });
  return (
    <>
      <List>
        {signs.map((sg, i) => (
          <Row key={i} label={sg.title || sg.name} onPress={() => setEdit({ i, title: sg.title, name: sg.name })}>
            <RowText title={sg.title || '—'} sub={sg.name || undefined} titleSize={15} />
            <ChevronRight size={18} strokeWidth={ICON} color={th.textMuted} />
          </Row>
        ))}
        {signs.length < 3 ? (
          <Row>
            <LinkButton title={tr('v3.signs.add')} onPress={() => setEdit({ i: signs.length, title: '', name: '' })} />
          </Row>
        ) : null}
      </List>
      <Muted style={{ marginTop: 6 }}>{tr('v3.signs.hint')}</Muted>
      <Sheet visible={!!edit} onClose={() => setEdit(null)} closeLabel={tr('v3.common.close')}>
        {edit ? (
          <View>
            <T size={20} weight="700" style={{ marginBottom: 12 }}>
              {tr('v3.signs.title')}
            </T>
            <TextField label={tr('v3.signs.role')} placeholder={tr('v3.signs.rolePh')} value={edit.title} onChangeText={(v) => setEdit({ ...edit, title: v })} autoFocus />
            <TextField label={tr('v3.signs.name')} placeholder={tr('v3.signs.namePh')} value={edit.name} onChangeText={(v) => setEdit({ ...edit, name: v })} />
            <Button
              title={tr('v3.common.save')}
              disabled={!edit.title.trim() && !edit.name.trim()}
              onPress={() => {
                const list = [...signs];
                list[edit.i] = { title: edit.title.trim(), name: edit.name.trim() };
                save(list);
                setEdit(null);
              }}
            />
            {edit.i < signs.length ? (
              <View style={{ marginTop: 4 }}>
                <Button
                  title={tr('v3.build.removeDay')}
                  variant="dangerGhost"
                  onPress={() => {
                    save(signs.filter((_, j) => j !== edit.i));
                    setEdit(null);
                  }}
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

/** Abonelik durumu; paketlere göz atma ve geri yükleme. Personel cihazında gösterilmez (hep ücretsiz). */
function SubscriptionSection() {
  const { t: tr, locale } = useI18n();
  const state = useBilling((s) => s.state);
  const mode = useBilling((s) => s.mode);
  const load = useBilling((s) => s.load);
  useEffect(() => {
    void load();
  }, [load]);
  const [fy, fm] = (state.freeMonthId ?? '').split('-').map(Number);
  const status =
    state.tier === 'small'
      ? tr('v3.paywall.statusSmall')
      : state.tier === 'unit'
        ? tr('v3.paywall.statusUnit')
        : state.freeMonthId
          ? tr('v3.paywall.statusFreeMonth', { month: fmtMonthYear(fy, fm, locale) })
          : tr('v3.paywall.statusFree');
  return (
    <>
      <T size={15} weight="600">
        {status}
      </T>
      <Muted style={{ marginTop: 2, marginBottom: 8 }}>{tr('v3.paywall.staffFree')}</Muted>
      {mode === 'sandbox' ? <Muted style={{ marginBottom: 8 }}>{tr('v3.paywall.sandbox')}</Muted> : null}
      <Button title={tr('v3.paywall.seePlans')} variant="secondary" onPress={() => void useBilling.getState().browse()} />
      {mode === 'store' ? <LinkButton title={tr('v3.paywall.restore')} onPress={() => void useBilling.getState().restore()} /> : null}
    </>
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
  const router = useRouter();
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
        <Button title={tr('v3.cloud.signInOpen')} variant="secondary" onPress={() => router.push('/giris')} />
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
