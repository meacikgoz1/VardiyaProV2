import '../styles/tokens.css';
import { Slot, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { CalendarDays, House, Inbox, Users } from 'lucide-react-native';
import React, { useEffect } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { useCloudPendingCount } from '../features/requests/CloudRequests';
import { useApp } from '../store/appStore';
import { useCloud } from '../store/cloudStore';
import { ICON, RouteTransition, T } from '../ui/kit';
import { ThemeProvider, useTheme, useThemeControl } from '../ui/theme';
import { ToastHost } from '../ui/Toast';
import { PaywallHost } from '../features/billing/Paywall';

/** Yönetici navigasyonu: Bugün / Çizelge / Ekip / Talepler (Ayarlar sağ üstte) */
const TABS = [
  { path: '/', key: 'v3.tabs.today', Icon: House },
  { path: '/cizelge', key: 'v3.tabs.schedule', Icon: CalendarDays },
  { path: '/ekip', key: 'v3.tabs.team', Icon: Users },
  { path: '/talepler', key: 'v3.tabs.requests', Icon: Inbox },
] as const;

const TAB_BAR_H = 60;

function TabBar() {
  const t = useTheme();
  const { t: tr } = useI18n();
  const path = usePathname();
  const router = useRouter();
  const local = useApp((s) => s.swaps.length);
  const cloud = useCloudPendingCount();
  const linked = useCloud((s) => !!s.link);
  const pending = linked ? cloud : local;
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.surface, paddingHorizontal: 8, paddingTop: 6, paddingBottom: 6 }}
    >
      {TABS.map(({ path: p, key, Icon }) => {
        const on = path === p;
        const color = on ? t.primary : t.textMuted;
        return (
          <Pressable
            key={p}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={tr(key)}
            onPress={() => router.replace(p)}
            style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 3 }}
          >
            <Icon size={24} strokeWidth={ICON} color={color} />
            <T size={11} color={color}>
              {tr(key)}
            </T>
            {p === '/talepler' && pending > 0 ? (
              <View
                style={{
                  position: 'absolute',
                  top: 2,
                  left: '50%',
                  marginLeft: 6,
                  minWidth: 16,
                  height: 16,
                  borderRadius: 8,
                  backgroundColor: t.danger,
                  paddingHorizontal: 4,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <T size={10} color="#FFFFFF" tabular>
                  {pending}
                </T>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function Shell() {
  const t = useTheme();
  const path = usePathname();
  const ready = useApp((s) => s.ready);
  const init = useApp((s) => s.init);
  const accent = useApp((s) => s.settings.accentColor);
  const { setAccent } = useThemeControl();
  useEffect(() => init(), [init]);
  useEffect(() => setAccent(accent), [accent, setAccent]);

  const isTab = TABS.some((x) => x.path === path);
  const isShare = path.startsWith('/share');

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: isTab ? t.surface : t.bg }} edges={['top', 'bottom']}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        {ready || isShare ? (
          // Sayfa değişince yeni ekran yumuşakça gelir (sekme: kısa ve aşağıdan; diğer sayfalar: sağdan)
          <RouteTransition routeKey={path} tab={isTab}>
            <Slot />
          </RouteTransition>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={t.textMuted} />
          </View>
        )}
      </View>
      {isTab && ready ? <TabBar /> : null}
      {ready ? <PaywallHost /> : null}
      <ToastHost bottom={isTab ? TAB_BAR_H + 16 : 24} />
    </SafeAreaView>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Shell />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
