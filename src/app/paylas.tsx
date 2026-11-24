import { useRouter } from 'expo-router';
import { ChevronLeft, Link2, LogIn, Share2 } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Share, View } from 'react-native';
import { monthId } from '../core/dates';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { shareUrl, useCloud, type ShareLink } from '../store/cloudStore';
import { fmtMonth } from '../ui/format';
import { QrCode } from '../ui/QrCode';
import { Alert, Button, Header, ICON, IconButton, LinkButton, List, Muted, Pill, Screen, SectionLabel, T, Title } from '../ui/kit';
import { useTheme } from '../ui/theme';

export default function ShareScreen() {
  const { t: tr, locale } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const year = useApp((s) => s.year);
  const month = useApp((s) => s.month);
  const hasCells = useApp((s) => !!s.plan.cells);
  const configured = useCloud((s) => s.configured);
  const status = useCloud((s) => s.status);
  const link = useCloud((s) => s.link);
  const lastError = useCloud((s) => s.lastError);
  const mid = monthId(year, month);
  const sched = link?.schedules[mid];
  const published = sched?.status === 'published';
  const monthName = fmtMonth(year, month, locale);

  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/cizelge'));
  const toast = (m: string) => useApp.getState().showToast(m);

  const refresh = useCallback(async () => {
    if (!sched) return setLinks([]);
    setLinks(await useCloud.getState().listShareLinks(mid));
  }, [mid, sched]);

  useEffect(() => {
    if (link && link.role === 'manager') void refresh();
  }, [link, refresh]);

  const fail = (message?: string | null) => setError(tr('v3.share.error', { message: message ?? lastError ?? '' }));

  const togglePublish = async () => {
    setBusy(true);
    setError(null);
    const r = await useCloud.getState().setMonthPublished(mid, !published);
    setBusy(false);
    if (r === 'ok') toast(tr(published ? 'v3.share.unpublished' : 'v3.share.published', { month: monthName }));
    else if (r === 'conflict') setError(tr('v3.share.conflict'));
    else fail(useCloud.getState().lastError);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    const l = await useCloud.getState().createShareLink(mid);
    setBusy(false);
    if (!l) return fail(useCloud.getState().lastError);
    await refresh();
  };

  const revoke = async (id: string) => {
    setConfirmId(null);
    if (await useCloud.getState().revokeShareLink(id)) {
      toast(tr('v3.share.revoked'));
      await refresh();
    } else fail(useCloud.getState().lastError);
  };

  const shareOut = async (url: string) => {
    if (Platform.OS !== 'web') {
      await Share.share({ message: url });
      return;
    }
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    try {
      if (nav?.share) await nav.share({ url, title: monthName });
      else if (nav?.clipboard) {
        await nav.clipboard.writeText(url);
        toast(tr('v3.share.copied'));
      }
    } catch {
      /* kullanıcı paylaşım penceresini kapattı */
    }
  };

  const header = (
    <Header
      left={
        <>
          <IconButton label={tr('v3.common.back')} onPress={back}>
            <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
          </IconButton>
          <T size={17} weight="700">
            {tr('v3.share.title')}
          </T>
        </>
      }
    />
  );

  let body: React.ReactNode;
  if (!configured) {
    body = <Alert tone="info">{tr('v3.share.notConfigured')}</Alert>;
  } else if (status === 'noUnit') {
    body = (
      <>
        <Title size={24}>{tr('v3.share.noUnitTitle')}</Title>
        <Muted style={{ marginTop: -12, marginBottom: 20 }}>{tr('v3.share.noUnitText')}</Muted>
        <Button title={tr('v3.cloud.createUnit')} onPress={() => void useCloud.getState().createUnit()} />
        <View style={{ marginTop: 4 }}>
          <LinkButton title={tr('v3.share.joinInstead')} onPress={() => router.push('/ayarlar')} />
        </View>
      </>
    );
  } else if (status === 'error' && !link) {
    body = (
      <>
        <Alert tone="bad">{tr('v3.cloud.error', { message: lastError ?? '' })}</Alert>
        <View style={{ marginTop: 12 }}>
          <Button title={tr('v3.share.retry')} variant="secondary" onPress={() => void useCloud.getState().syncNow()} />
        </View>
      </>
    );
  } else if (status === 'signedOut' || (!link && status !== 'syncing')) {
    body = (
      <>
        <Title size={24}>{tr('v3.share.signInTitle')}</Title>
        <Muted style={{ marginTop: -12, marginBottom: 20 }}>{tr('v3.share.signInText')}</Muted>
        <Button title={tr('v3.share.signIn')} icon={(c) => <LogIn size={18} strokeWidth={ICON} color={c} />} onPress={() => void useCloud.getState().signIn()} />
      </>
    );
  } else if (!link) {
    body = (
      <View style={{ paddingVertical: 32, alignItems: 'center', gap: 12 }}>
        <ActivityIndicator color={th.textMuted} />
        <Muted>{tr('v3.share.syncing')}</Muted>
      </View>
    );
  } else if (link.role !== 'manager') {
    body = <Alert tone="info">{tr('v3.share.notManager')}</Alert>;
  } else {
    body = (
      <>
        <Title size={24}>{monthName}</Title>
        <View style={{ flexDirection: 'row', marginTop: -12, marginBottom: 16 }}>
          <Pill tone={published ? 'rest' : 'neutral'}>{tr(published ? 'v3.share.statusPublished' : 'v3.share.statusDraft')}</Pill>
        </View>
        {!hasCells ? (
          <Muted>{tr('v3.share.noSchedule')}</Muted>
        ) : (
          <Button
            title={published ? tr('v3.share.unpublish') : tr('v3.share.publish', { month: monthName })}
            variant={published ? 'secondary' : 'primary'}
            disabled={busy}
            onPress={() => void togglePublish()}
          />
        )}
        {error ? (
          <View style={{ marginTop: 12 }}>
            <Alert tone="bad">{error}</Alert>
          </View>
        ) : null}

        <SectionLabel>{tr('v3.share.links')}</SectionLabel>
        <Muted style={{ marginBottom: 12 }}>{tr('v3.share.linksHint')}</Muted>
        {!published ? (
          <Muted>{tr('v3.share.needPublish')}</Muted>
        ) : links === null ? (
          <ActivityIndicator color={th.textMuted} />
        ) : (
          <>
            {links.length === 0 ? <Muted style={{ marginBottom: 12 }}>{tr('v3.share.noLinks')}</Muted> : null}
            {links.map((l) => {
              const url = shareUrl(l.token);
              if (!url)
                return (
                  <Alert key={l.id} tone="info">
                    {tr('v3.share.noSiteUrl')}
                  </Alert>
                );
              return (
                <List key={l.id} padded style={{ marginBottom: 12, alignItems: 'center', gap: 12 }}>
                  <QrCode value={url} label={tr('v3.share.qrLabel')} />
                  <T size={12} muted numberOfLines={1} style={{ alignSelf: 'stretch', textAlign: 'center' }}>
                    {url}
                  </T>
                  <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
                    <Button
                      title={tr('v3.share.share')}
                      variant="secondary"
                      icon={(c) => <Share2 size={18} strokeWidth={ICON} color={c} />}
                      onPress={() => void shareOut(url)}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title={confirmId === l.id ? tr('v3.share.revokeSure') : tr('v3.share.revoke')}
                      variant={confirmId === l.id ? 'dangerGhost' : 'ghost'}
                      onPress={() => (confirmId === l.id ? void revoke(l.id) : setConfirmId(l.id))}
                      style={{ flex: 1 }}
                    />
                  </View>
                  {confirmId === l.id ? <Muted>{tr('v3.share.revokeConfirm')}</Muted> : null}
                </List>
              );
            })}
            <LinkButton title={tr('v3.share.create')} icon={<Link2 size={16} strokeWidth={ICON} color={th.primary} />} onPress={() => !busy && void create()} />
          </>
        )}
      </>
    );
  }

  return (
    <Screen>
      {header}
      {body}
    </Screen>
  );
}
