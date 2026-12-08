import '../styles/tokens.css';
import { Slot, usePathname, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { CalendarDays, House, Inbox, Users } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Animated, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../i18n';
import { useCloudPendingCount } from '../features/requests/CloudRequests';
import { useApp } from '../store/appStore';
import { useCloud } from '../store/cloudStore';
import { triggerHaptic } from '../lib/haptics';
import { APressable, DUR_CLOSE, DUR_OPEN, EASE_SHEET, ICON, RouteTransition, SkeletonList, Skeleton, T, usePressScale, useNative, useReduceMotion } from '../ui/kit';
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

/** Tek sekme: basınca küçülür, seçilince ikon yukarı yükselip büyür, titreşimle onaylar. */
function TabButton({ on, label, Icon, badge, onPress }: { on: boolean; label: string; Icon: (typeof TABS)[number]['Icon']; badge: number; onPress: () => void }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const press = usePressScale(0.9);
  const [a] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    if (reduced) a.setValue(on ? 1 : 0);
    else Animated.timing(a, { toValue: on ? 1 : 0, duration: on ? DUR_OPEN : DUR_CLOSE, easing: EASE_SHEET, useNativeDriver: useNative }).start();
  }, [on, reduced, a]);
  const color = on ? t.primary : t.textMuted;
  return (
    <APressable
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        triggerHaptic('selection');
        onPress();
      }}
      style={{ flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 3, transform: [{ scale: press.scale }] }}
    >
      <Animated.View style={{ transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [0, -2] }) }, { scale: a.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] }}>
        <Icon size={24} strokeWidth={ICON} color={color} />
      </Animated.View>
      <T size={11} weight={on ? '600' : '400'} color={color}>
        {label}
      </T>
      {badge > 0 ? (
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
            {badge}
          </T>
        </View>
      ) : null}
    </APressable>
  );
}

function TabBar() {
  const t = useTheme();
  const { t: tr } = useI18n();
  const path = usePathname();
  const router = useRouter();
  const reduced = useReduceMotion();
  const local = useApp((s) => s.swaps.length);
  const cloud = useCloudPendingCount();
  const linked = useCloud((s) => !!s.link);
  const pending = linked ? cloud : local;
  const idx = Math.max(0, TABS.findIndex((x) => x.path === path));
  const [w, setW] = useState(0);
  const [x] = useState(() => new Animated.Value(idx));
  useEffect(() => {
    if (reduced) x.setValue(idx);
    else Animated.timing(x, { toValue: idx, duration: DUR_OPEN, easing: EASE_SHEET, useNativeDriver: useNative }).start();
  }, [idx, reduced, x]);
  const tabW = w / TABS.length;
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setW(e.nativeEvent.layout.width - 16)}
      style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.surface, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 4 }}
    >
      {/* Seçili sekmeyi gösteren ve sekmeler arasında kayan çizgi (yalnızca transform) */}
      {w > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -1,
            left: 8,
            width: tabW,
            alignItems: 'center',
            transform: [{ translateX: x.interpolate({ inputRange: TABS.map((_, i) => i), outputRange: TABS.map((_, i) => i * tabW) }) }],
          }}
        >
          <View style={{ width: 30, height: 3, borderRadius: 2, backgroundColor: t.primary }} />
        </Animated.View>
      ) : null}
      {TABS.map(({ path: p, key, Icon }) => (
        <TabButton key={p} on={path === p} label={tr(key)} Icon={Icon} badge={p === '/talepler' ? pending : 0} onPress={() => router.replace(p)} />
      ))}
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
          <View style={{ flex: 1, padding: 20, gap: 20 }}>
            <Skeleton w="45%" h={30} r={10} style={{ marginTop: 8 }} />
            <SkeletonList rows={4} />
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
