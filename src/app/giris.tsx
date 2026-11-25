/**
 * İsteğe bağlı giriş — uygulama girişsiz tam çalışır; giriş yalnızca ekiple eşitleme ve paylaşım içindir.
 * Kurallar (global CLAUDE.md "Giriş ekranı"): Giriş/Kayıt sekmesi yok (hesap yoksa oluşur), Apple ve
 * Google birincil, e-posta ikincil düğme ve form tıklanınca açılır, klişe başlık ve kart yok, ürüne
 * özgü görsel, gizlilik/koşullar altta küçük, son kullanılan yöntemde rozet (yalnızca bu cihazda).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { ChevronLeft, Mail } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useI18n } from '../i18n';
import { useCloud } from '../store/cloudStore';
import { Alert, Button, Header, ICON, IconButton, LogoMark, Muted, Pill, Reveal, Screen, T, TextField } from '../ui/kit';
import { SamplePreview } from '../ui/SamplePreview';
import { useTheme } from '../ui/theme';

type Method = 'apple' | 'google' | 'email';
const LAST_KEY = 'vardiyapro:v3:device:lastSignIn';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const APPLE =
  'M16.37 12.62c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.71-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.75 2.21 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.67-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.35-3.53zM14.18 6.15c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23z';
const GOOGLE =
  'M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z';

const glyph = (d: string) =>
  function Glyph(c: string) {
    return (
      <Svg width={18} height={18} viewBox="0 0 24 24">
        <Path d={d} fill={c} />
      </Svg>
    );
  };

/** Düğme + (son kullanılan ise) sağ üstte küçük rozet */
function WithBadge({ on, label, children }: { on: boolean; label: string; children: React.ReactNode }) {
  return (
    <View>
      {children}
      {on ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: -9, right: 12 }}>
          <Pill tone="accent">{label}</Pill>
        </View>
      ) : null}
    </View>
  );
}

export default function SignInScreen() {
  const { t: tr } = useI18n();
  const th = useTheme();
  const router = useRouter();
  const configured = useCloud((s) => s.configured);
  const status = useCloud((s) => s.status);
  const [last, setLast] = useState<Method | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(LAST_KEY).then(
      (v) => setLast(v === 'apple' || v === 'google' || v === 'email' ? v : null),
      () => {},
    );
  }, []);

  // Oturum açıldıysa (OAuth dönüşü) Ayarlar'a geç
  const signedIn = configured && status !== 'signedOut' && status !== 'off';
  useEffect(() => {
    if (signedIn) router.replace('/ayarlar');
  }, [signedIn, router]);

  const remember = (m: Method) => {
    setLast(m);
    AsyncStorage.setItem(LAST_KEY, m).catch(() => {});
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/ayarlar'));

  const oauth = (p: 'apple' | 'google') => {
    remember(p);
    void useCloud.getState().signIn(p);
  };
  const sendLink = async () => {
    if (!EMAIL_RE.test(email.trim())) {
      setError(tr('v3.auth.emailInvalid'));
      setShake((n) => n + 1);
      return;
    }
    setError(null);
    setBusy(true);
    const r = await useCloud.getState().signInWithEmail(email);
    setBusy(false);
    if (r === 'sent') {
      remember('email');
      setSent(true);
    } else {
      setError(tr('v3.auth.emailFailed'));
      setShake((n) => n + 1);
    }
  };

  const lastLabel = tr('v3.auth.lastUsed');

  return (
    <Screen>
      <Header
        left={
          <IconButton label={tr('v3.common.back')} onPress={back}>
            <ChevronLeft size={24} strokeWidth={ICON} color={th.text} />
          </IconButton>
        }
      />
      {/* Üst yarı: logo + ürüne özgü görsel; klişe başlık ve kart yok */}
      <View style={{ alignItems: 'center', marginTop: 8, marginBottom: 28, gap: 16 }}>
        <LogoMark size={44} />
        <View style={{ width: '100%', maxWidth: 360 }}>
          <SamplePreview />
        </View>
        <Muted style={{ textAlign: 'center', maxWidth: 320 }}>{tr('v3.auth.lead')}</Muted>
      </View>

      {!configured ? (
        <Alert tone="info">{tr('v3.cloud.off')}</Alert>
      ) : (
        <View style={{ gap: 12 }}>
          <WithBadge on={last === 'apple'} label={lastLabel}>
            <Button
              title={tr('v3.auth.apple')}
              icon={glyph(APPLE)}
              onPress={() => oauth('apple')}
              style={{ backgroundColor: th.text }}
              variant="secondary"
              textColor={th.bg}
            />
          </WithBadge>
          <WithBadge on={last === 'google'} label={lastLabel}>
            <Button title={tr('v3.auth.google')} icon={glyph(GOOGLE)} variant="secondary" onPress={() => oauth('google')} />
          </WithBadge>
          <WithBadge on={last === 'email'} label={lastLabel}>
            <Button
              title={tr('v3.auth.email')}
              variant="ghost"
              icon={(c) => <Mail size={18} strokeWidth={ICON} color={c} />}
              onPress={() => setEmailOpen((v) => !v)}
            />
          </WithBadge>
          <Reveal open={emailOpen}>
            <View style={{ marginTop: 4 }}>
              {sent ? (
                <Alert tone="ok">{tr('v3.auth.sent', { email: email.trim() })}</Alert>
              ) : (
                <>
                  <TextField
                    label={tr('v3.auth.emailLabel')}
                    placeholder="ornek@hastane.gov.tr"
                    value={email}
                    onChangeText={(v) => {
                      setEmail(v);
                      if (error) setError(null);
                    }}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    error={error}
                    shakeKey={shake}
                    onSubmitEditing={() => void sendLink()}
                    autoFocus
                  />
                  <Button title={busy ? tr('v3.paywall.busy') : tr('v3.auth.sendLink')} disabled={busy} onPress={() => void sendLink()} />
                  <Muted style={{ marginTop: 8 }}>{tr('v3.auth.emailHint')}</Muted>
                </>
              )}
            </View>
          </Reveal>
          {status === 'error' ? <Alert tone="bad">{tr('v3.auth.oauthFailed')}</Alert> : null}
        </View>
      )}

      <Muted style={{ textAlign: 'center', marginTop: 24 }}>{tr('v3.auth.optional')}</Muted>
      {/* Altta küçük: gizlilik ve koşullar */}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 8, marginBottom: 8 }}>
        {(['privacy', 'terms'] as const).map((k) => (
          <Pressable key={k} accessibilityRole="link" onPress={() => router.push({ pathname: '/yasal', params: { s: k } })} hitSlop={12}>
            <T size={12} muted style={{ textDecorationLine: 'underline' }}>
              {tr(`v3.auth.${k}`)}
            </T>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
