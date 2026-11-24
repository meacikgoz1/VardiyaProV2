import '../styles/tokens.css';
import { Slot, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  BarChart3,
  CalendarDays,
  History,
  LogOut,
  Moon,
  Settings as SettingsIcon,
  Sun,
  Users,
} from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '../store/AppContext';
import { useI18n } from '../i18n';
import type { RoleMode } from '../db/localDb';
import { Button, Card, Field, IconBtn, Notice, Sheet, T } from '../ui/kit';
import { OnboardingWizard } from '../features/onboarding/OnboardingWizard';
import { PaywallSheet } from '../ui/PaywallSheet';
import { ThemeProvider, useLayout, useTheme, useThemeControl } from '../ui/theme';
import { UndoToastHost } from '../ui/UndoToast';

/** Hick Yasası: en fazla 4 ana sekme (Takvim, Gelir/Özet, Ekip/Planla, Ayarlar) */
const PRIMARY_NAV = [
  { path: '/', labelKey: 'ui.navCalendar', Icon: CalendarDays },
  { path: '/raporlar', labelKey: 'ui.navSummary', Icon: BarChart3 },
  { path: '/cizelge', labelKey: 'ui.navTeam', Icon: Users },
  { path: '/ayarlar', labelKey: 'ui.navSettings', Icon: SettingsIcon },
] as const;

const MANAGER_EXTRA_NAV = [
  { path: '/personel', label: 'Personel', Icon: Users },
  { path: '/takvim', label: 'İhtiyaç Takvimi', Icon: CalendarDays },
  { path: '/kayitlar', label: 'Kayıtlar', Icon: History },
] as const;

function Logo({ compact }: { compact?: boolean }) {
  const t = useTheme();
  const brand = useApp().settings.brandName?.trim() || 'VardiyaPro';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: t.onPrimary, fontWeight: '900', fontSize: 17 }}>{brand.charAt(0).toUpperCase()}</Text>
      </View>
      {compact ? null : (
        <View>
          <T size={17} weight="900" numberOfLines={1}>
            {brand}
          </T>
          <T size={11} muted>
            Nöbet ve Mesai Planlama
          </T>
        </View>
      )}
    </View>
  );
}

function Login() {
  const t = useTheme();
  const app = useApp();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: (e: string, p: string) => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn(email.trim(), pw);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <Card style={{ width: '100%', maxWidth: 400, gap: 14 }}>
        <Logo />
        <T muted>Devam etmek için giriş yapın. İlk kayıt olan kullanıcı yönetici olur; sonrakiler yalnızca görüntüler.</T>
        <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
        <Field label="Şifre" value={pw} onChangeText={setPw} secureTextEntry />
        {err ? <Notice tone="danger">{<T>{err}</T>}</Notice> : null}
        <Button title="Giriş Yap" loading={busy} onPress={() => run(app.signIn)} />
        <Button title="Kayıt Ol" variant="ghost" disabled={busy} onPress={() => run(app.signUp)} />
      </Card>
    </View>
  );
}

function ModeSwitch({ compact }: { compact?: boolean }) {
  const t = useTheme();
  const app = useApp();
  const router = useRouter();
  const { t: tr } = useI18n();
  const opts: { id: RoleMode; label: string }[] = [
    { id: 'individual', label: compact ? tr('mode.individualShort') : tr('mode.individual') },
    { id: 'manager', label: compact ? tr('mode.managerShort') : tr('mode.manager') },
  ];
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: t.surfaceAlt,
        borderRadius: 10,
        padding: 3,
        borderWidth: 1,
        borderColor: t.border,
      }}
    >
      {opts.map((o) => {
        const active = app.roleMode === o.id;
        return (
          <Pressable
            key={o.id}
            onPress={() => {
              app.setRoleMode(o.id);
              if (o.id === 'individual') router.navigate('/');
            }}
            style={{
              flex: compact ? undefined : 1,
              paddingVertical: compact ? 5 : 6,
              paddingHorizontal: compact ? 8 : 10,
              borderRadius: 7,
              backgroundColor: active ? t.primary : 'transparent',
              alignItems: 'center',
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? t.onPrimary : t.textMuted,
                fontSize: compact ? 11 : 12,
                fontWeight: active ? '800' : '600',
              }}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Shell() {
  const t = useTheme();
  const { toggle } = useThemeControl();
  const { isWide } = useLayout();
  const app = useApp();
  const { t: tr } = useI18n();
  const path = usePathname();
  const router = useRouter();
  const { setAccent } = useThemeControl();
  React.useEffect(() => setAccent(app.settings.accentColor), [app.settings.accentColor, setAccent]);

  // Salt-okunur paylaşım bağlantıları (/share/:token) giriş gerektirmeden doğrudan açılır
  if (path.startsWith('/share')) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top', 'bottom']}>
        <Slot />
      </SafeAreaView>
    );
  }

  if (!app.authChecked || (app.user && !app.ready)) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <ActivityIndicator color={t.primary} size="large" />
        <T muted>Veriler yükleniyor…</T>
      </View>
    );
  }
  if (!app.user) return <Login />;

  const isActive = (p: string) => (p === '/' ? path === '/' : path.startsWith(p));
  const themeBtn = (
    <IconBtn label="Temayı değiştir" onPress={toggle}>
      {t.dark ? <Sun size={18} strokeWidth={1.5} color={t.text} /> : <Moon size={18} strokeWidth={1.5} color={t.text} />}
    </IconBtn>
  );

  // Masaüstü: Sakin 220px sol kenar çubuğu (Apple HIG)
  if (isWide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: t.bg }}>
        <View style={{ width: 220, backgroundColor: t.surface, borderRightWidth: 1, borderRightColor: t.border, padding: 14, gap: 6 }}>
          <View style={{ marginBottom: 12 }}>
            <Logo />
          </View>
          <View style={{ marginBottom: 12 }}>
            <ModeSwitch />
          </View>
          {PRIMARY_NAV.map(({ path: p, labelKey, Icon }) => {
            const on = isActive(p);
            const label = tr(labelKey);
            return (
              <Pressable
                key={p}
                accessibilityRole="link"
                accessibilityLabel={label}
                onPress={() => router.navigate(p)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: 44,
                  paddingVertical: 10,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  backgroundColor: on ? t.primarySoft : pressed ? t.surfaceAlt : 'transparent',
                })}
              >
                <Icon size={18} strokeWidth={1.5} color={on ? t.primary : t.textMuted} />
                <Text style={{ color: on ? t.primary : t.text, fontWeight: on ? '700' : '500', fontSize: 13.5 }}>{label}</Text>
              </Pressable>
            );
          })}

          {app.roleMode === 'manager' ? (
            <View style={{ marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: t.border, gap: 4 }}>
              {MANAGER_EXTRA_NAV.map(({ path: p, label, Icon }) => {
                const on = isActive(p);
                return (
                  <Pressable
                    key={p}
                    accessibilityRole="link"
                    accessibilityLabel={label}
                    onPress={() => router.navigate(p)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      minHeight: 40,
                      paddingVertical: 8,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      backgroundColor: on ? t.primarySoft : pressed ? t.surfaceAlt : 'transparent',
                    })}
                  >
                    <Icon size={16} strokeWidth={1.5} color={on ? t.primary : t.textMuted} />
                    <Text style={{ color: on ? t.primary : t.textMuted, fontWeight: on ? '700' : '500', fontSize: 13 }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={{ flex: 1 }} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {themeBtn}
            {app.repoKind === 'firebase' ? (
              <IconBtn label="Çıkış yap" onPress={() => app.signOut()}>
                <LogOut size={18} strokeWidth={1.5} color={t.text} />
              </IconBtn>
            ) : null}
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <Slot />
        </View>
      </View>
    );
  }

  // Mobil & Tablet: En fazla 4 temiz sekme (Bottom Tab Bar, min 48px dokunma alanı)
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.surface }} edges={['top', 'bottom']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.border, gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Logo compact />
        </View>
        <ModeSwitch compact />
        {themeBtn}
      </View>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <Slot />
      </View>
      <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border, paddingTop: 4, paddingBottom: 4 }}>
        {PRIMARY_NAV.map(({ path: p, labelKey, Icon }) => {
          const on = isActive(p);
          const label = tr(labelKey);
          return (
            <Pressable
              key={p}
              accessibilityRole="link"
              accessibilityLabel={label}
              onPress={() => router.navigate(p)}
              style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 4 }}
            >
              <Icon size={20} strokeWidth={1.5} color={on ? t.primary : t.textMuted} />
              <Text numberOfLines={1} style={{ color: on ? t.primary : t.textMuted, fontSize: 10.5, fontWeight: on ? '700' : '500' }}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

function GunAsiriPrompt() {
  const app = useApp();
  const p = app.gunAsiriPrompt;
  return (
    <Sheet
      visible={!!p}
      onClose={app.dismissGunAsiriPrompt}
      title="Gün aşırı nöbet gerekiyor"
      footer={
        <>
          <Button title="Vazgeç" variant="ghost" onPress={app.dismissGunAsiriPrompt} />
          <Button title="Evet, yaz" onPress={() => { app.confirmGunAsiri().catch(() => {}); }} />
        </>
      }
    >
      <T>
        Mevcut personel ve ihtiyaçlarla gün aşırı nöbet (nöbet – boş – nöbet) olmadan çizelge çıkmıyor. Zorunlu olarak
        {p ? ` ${p.count} adet` : ''} gün aşırı nöbet yazılsın mı? Motor bunları olabildiğince az tutar.
      </T>
      <T size={13} muted>
        Vazgeçerseniz çizelge oluşturulmaz; personel sayısını artırabilir, günlük nöbet/mesai ihtiyacını düşürebilir veya izinleri değiştirebilirsiniz.
      </T>
    </Sheet>
  );
}

const MONTHS_TITLE = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** "AHMET YILMAZ" → "AHMET Y." */
function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name.trim();
  const last = parts[parts.length - 1];
  return `${parts.slice(0, -1).join(' ')} ${last.charAt(0)}.`;
}

function GapPrompt() {
  const app = useApp();
  const p = app.gapPrompt;
  const mName = p ? MONTHS_TITLE[p.month - 1] : '';
  return (
    <Sheet
      visible={!!p}
      onClose={app.dismissGapPrompt}
      title={`${p?.maxGap ?? 4} günden uzun boşluk gerekiyor`}
      footer={
        <>
          <Button title="Vazgeç" variant="ghost" onPress={app.dismissGapPrompt} />
          <Button title="Evet, yaz" onPress={() => { app.confirmGap().catch(() => {}); }} />
        </>
      }
    >
      <T>
        Mevcut personel ve ihtiyaçlarla aşağıdaki yerlerde {p?.maxGap ?? 4} günden uzun ardışık boşluk kalmadan çizelge
        çıkmıyor. Bu boşluklar yazılsın mı? Motor bunları olabildiğince kısa ve eşit tutar.
      </T>
      <View style={{ gap: 4 }}>
        {(p?.items ?? []).map((g, i) => (
          <T key={`${g.staffId}-${g.from}-${i}`} weight="600">
            {shortName(g.name)} · {g.from === g.to ? `${g.from}` : `${g.from}–${g.to}`} {mName} · {g.length} gün
          </T>
        ))}
      </View>
      <T size={13} muted>
        {'Vazgeçerseniz çizelge oluşturulmaz; mesai ihtiyacını "en az" moduna alabilir, izinleri değiştirebilir veya ' +
          "Ayarlar'da en uzun boşluk sınırını artırabilirsiniz."}
      </T>
    </Sheet>
  );
}

function ThemedStatusBar() {
  const t = useTheme();
  return <StatusBar style={t.dark ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppProvider>
          <ThemedStatusBar />
          <Shell />
          <UndoToastHost />
          <OnboardingWizard />
          <PaywallSheet />
          <GunAsiriPrompt />
          <GapPrompt />
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
