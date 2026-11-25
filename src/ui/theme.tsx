import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';
import type { CellType } from '../core/types';
import type { ShiftType } from '../db/localDb';

export interface ShiftSemanticStyle {
  fg: string;
  bg: string;
  dot: string;
}

export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  onPrimary: string;
  success: string;
  warning: string;
  danger: string;
  dangerSoft: string;
  weekendCol: string;
  halfCol: string;
  cell: Record<CellType, { bg: string; fg: string }>;
  shift: Record<ShiftType, ShiftSemanticStyle>;
}

/** Calm Light — Apple HIG */
const light: Theme = {
  dark: false,
  bg: '#F5F5F7',
  surface: '#FFFFFF',
  surfaceAlt: '#F0F0F3',
  border: 'rgba(0, 0, 0, 0.08)',
  text: '#111113',
  textMuted: '#6E6E73',
  primary: '#0A84FF',
  primarySoft: 'rgba(10, 132, 255, 0.12)',
  onPrimary: '#FFFFFF',
  success: '#15803D',
  warning: '#B45309',
  danger: '#BE123C',
  dangerSoft: 'rgba(190, 18, 60, 0.10)',
  weekendCol: '#F2F2F5',
  halfCol: '#F7F5F0',
  cell: {
    NOBET: { bg: 'rgba(190, 18, 60, 0.12)', fg: '#BE123C' },
    MESAI: { bg: 'rgba(180, 83, 9, 0.12)', fg: '#B45309' },
    IZIN: { bg: 'rgba(21, 128, 61, 0.12)', fg: '#15803D' },
    DINLENME: { bg: 'rgba(21, 128, 61, 0.10)', fg: '#15803D' },
    ISTEK: { bg: 'rgba(109, 40, 217, 0.12)', fg: '#6D28D9' },
    TATIL: { bg: 'rgba(180, 83, 9, 0.10)', fg: '#B45309' },
    BOS: { bg: 'transparent', fg: '#6E6E73' },
  },
  shift: {
    '24h': { fg: '#BE123C', bg: 'rgba(190, 18, 60, 0.12)', dot: '#BE123C' },
    day: { fg: '#B45309', bg: 'rgba(180, 83, 9, 0.12)', dot: '#B45309' },
    evening: { fg: '#4338CA', bg: 'rgba(67, 56, 202, 0.12)', dot: '#4338CA' },
    night: { fg: '#1D4ED8', bg: 'rgba(29, 78, 216, 0.12)', dot: '#1D4ED8' },
    on_call: { fg: '#6D28D9', bg: 'rgba(109, 40, 217, 0.12)', dot: '#6D28D9' },
    leave: { fg: '#15803D', bg: 'rgba(21, 128, 61, 0.12)', dot: '#15803D' },
    off: { fg: '#6E6E73', bg: 'transparent', dot: '#6E6E73' },
  },
};

/** OLED-Calm Dark — 03:00 AM nöbet göz ergonomisi */
const dark: Theme = {
  dark: true,
  bg: '#0B0B0D',
  surface: '#141417',
  surfaceAlt: '#1C1C21',
  border: 'rgba(255, 255, 255, 0.08)',
  text: '#F5F5F7',
  textMuted: '#8E8E93',
  primary: '#0A84FF',
  primarySoft: 'rgba(10, 132, 255, 0.16)',
  onPrimary: '#FFFFFF',
  success: '#4ADE80',
  warning: '#F59E0B',
  danger: '#FB7185',
  dangerSoft: 'rgba(190, 18, 60, 0.18)',
  weekendCol: '#111115',
  halfCol: '#141310',
  cell: {
    NOBET: { bg: 'rgba(190, 18, 60, 0.20)', fg: '#FB7185' },
    MESAI: { bg: 'rgba(180, 83, 9, 0.18)', fg: '#F59E0B' },
    IZIN: { bg: 'rgba(21, 128, 61, 0.18)', fg: '#4ADE80' },
    DINLENME: { bg: 'rgba(21, 128, 61, 0.14)', fg: '#4ADE80' },
    ISTEK: { bg: 'rgba(109, 40, 217, 0.20)', fg: '#A78BFA' },
    TATIL: { bg: 'rgba(180, 83, 9, 0.16)', fg: '#F59E0B' },
    BOS: { bg: 'transparent', fg: '#8E8E93' },
  },
  shift: {
    '24h': { fg: '#FB7185', bg: 'rgba(190, 18, 60, 0.20)', dot: '#FB7185' },
    day: { fg: '#F59E0B', bg: 'rgba(180, 83, 9, 0.18)', dot: '#F59E0B' },
    evening: { fg: '#818CF8', bg: 'rgba(67, 56, 202, 0.20)', dot: '#818CF8' },
    night: { fg: '#60A5FA', bg: 'rgba(29, 78, 216, 0.20)', dot: '#60A5FA' },
    on_call: { fg: '#A78BFA', bg: 'rgba(109, 40, 217, 0.20)', dot: '#A78BFA' },
    leave: { fg: '#4ADE80', bg: 'rgba(21, 128, 61, 0.18)', dot: '#4ADE80' },
    off: { fg: '#8E8E93', bg: 'transparent', dot: '#8E8E93' },
  },
};

/** Beyaz etiket / isteğe bağlı tek vurgu rengi (örn. #0A84FF veya #D97706). */
function withAccent(base: Theme, accent?: string): Theme {
  if (!accent || !/^#[0-9a-fA-F]{6}$/.test(accent)) return base;
  const n = parseInt(accent.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  const on = lum > 0.65 ? '#111113' : '#FFFFFF';
  return {
    ...base,
    primary: accent,
    primarySoft: accent + (base.dark ? '26' : '1F'),
    onPrimary: on,
  };
}

export const CELL_LABEL: Record<CellType, string> = {
  NOBET: '24s NÖBET',
  MESAI: 'MESAİ',
  IZIN: 'YILLIK İZİN',
  DINLENME: 'DİNLENME',
  ISTEK: 'İSTEK BOŞ',
  TATIL: 'RESMÎ TATİL',
  BOS: 'BOŞ',
};
export const CELL_SHORT: Record<CellType, string> = {
  NOBET: '24s',
  MESAI: 'SBH',
  IZIN: 'İZN',
  DINLENME: 'DİN',
  ISTEK: 'İST',
  TATIL: 'RT',
  BOS: '',
};

type Mode = 'system' | 'light' | 'dark';
interface ThemeCtx {
  theme: Theme;
  mode: Mode;
  setMode: (m: Mode) => void;
  toggle: () => void;
  setAccent: (hex?: string) => void;
}
const Ctx = createContext<ThemeCtx>({
  theme: dark,
  mode: 'system',
  setMode: () => {},
  toggle: () => {},
  setAccent: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const sys = useColorScheme();
  // Anayasa: Varsayılan sistem teması, tek tıkla geçiş
  const [mode, setModeState] = useState<Mode>('system');
  const [accent, setAccent] = useState<string | undefined>(undefined);

  useEffect(() => {
    AsyncStorage.getItem('vardiyapro:theme')
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') setModeState(v);
      })
      .catch(() => {});
  }, []);

  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced, () => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);

  /**
   * Tema geçişi tek parça (mikro-animasyon kuralı 7): öğeler tek tek renk değiştirmez; tüm ekran
   * ~300ms'de çapraz geçer. Web: View Transitions API. Yerel: eski zemin renginde bir katman solar.
   */
  const setMode = useCallback(
    (m: Mode) => {
      AsyncStorage.setItem('vardiyapro:theme', m).catch(() => {});
      const doc = Platform.OS === 'web' && typeof document !== 'undefined' ? (document as Document & { startViewTransition?: (cb: () => void) => unknown }) : null;
      if (doc?.startViewTransition && !reduced) {
        // Yeni görüntü React yeni temayı çizdikten sonra (iki kare) yakalanır
        doc.startViewTransition(
          () =>
            new Promise<void>((done) => {
              setModeState(m);
              requestAnimationFrame(() => requestAnimationFrame(() => done()));
            }),
        );
        return;
      }
      setModeState(m);
    },
    [reduced],
  );

  const isDark = mode === 'system' ? sys !== 'light' : mode === 'dark';

  // Yerel çapraz geçiş katmanı: değişimden önceki zemin rengi, 300ms'de saydamlaşır
  const [prevDark, setPrevDark] = useState(isDark);
  const [fade] = useState(() => new Animated.Value(0));
  const [fadeColor, setFadeColor] = useState<string | null>(null);
  if (prevDark !== isDark) {
    const from = prevDark ? dark.bg : light.bg;
    setPrevDark(isDark);
    if (Platform.OS !== 'web' && !reduced) {
      fade.setValue(1);
      setFadeColor(from);
    }
  }
  useEffect(() => {
    if (!fadeColor) return;
    const a = Animated.timing(fade, { toValue: 0, duration: 300, easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: true });
    a.start(() => setFadeColor(null));
    return () => a.stop();
  }, [fadeColor, fade]);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    }
  }, [isDark]);

  const value = useMemo<ThemeCtx>(
    () => ({
      theme: withAccent(isDark ? dark : light, accent),
      mode,
      setMode,
      toggle: () => setMode(isDark ? 'light' : 'dark'),
      setAccent,
    }),
    [isDark, mode, setMode, accent],
  );
  return (
    <Ctx.Provider value={value}>
      {children}
      {fadeColor ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fadeColor, opacity: fade }]} /> : null}
    </Ctx.Provider>
  );
}

export const useTheme = () => useContext(Ctx).theme;
export const useThemeControl = () => useContext(Ctx);

/** Responsive kırılımlar (375px mobil, 768px tablet, 1024px+ / 1440px masaüstü) */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  return {
    width,
    height,
    isMobile: width < 768,
    isMedium: width >= 768,
    isWide: width >= 1024,
  };
}

export const radius = { sm: 8, md: 12, lg: 16, xl: 20 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const fontSans =
  Platform.OS === 'web'
    ? '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Plus Jakarta Sans", sans-serif'
    : undefined;
