import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import React, { useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleProp, View, ViewStyle } from 'react-native';
import { nextMonth, prevMonth } from '../core/dates';
import { MONTHS_TR } from '../core/types';
import { useI18n } from '../i18n';
import { triggerHaptic } from '../lib/haptics';
import { useApp } from '../store/AppContext';
import { IconBtn, T } from './kit';
import { radius, useTheme } from './theme';

const useNative = Platform.OS !== 'web';
const EASE_OPEN = Easing.bezier(0.16, 1, 0.3, 1);
const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Basınca hafif ölçek + opaklık veren Pressable sarmalayıcısı. `style` dış (yerleşim), `innerStyle` iç görünüm içindir. */
export function PressScale({
  children,
  onPress,
  disabled,
  style,
  innerStyle,
  label,
  to = 0.97,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  innerStyle?: StyleProp<ViewStyle>;
  label?: string;
  to?: number;
}) {
  const [scale] = useState(() => new Animated.Value(1));
  const go = (v: number) =>
    Animated.timing(scale, { toValue: v, duration: 100, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  return (
    <Animated.View style={[style, { transform: [{ scale }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={onPress}
        onPressIn={() => go(to)}
        onPressOut={() => go(1)}
        style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }, innerStyle]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** Geçmiş/gelecek ay seçici. Ay adına basınca içinde bulunulan aya döner. */
export function MonthSwitcher() {
  const t = useTheme();
  const { locale } = useI18n();
  const { year, month, setMonth } = useApp();
  const p = prevMonth(year, month);
  const n = nextMonth(year, month);
  const now = new Date();
  const monthLabel = locale === 'en' ? MONTHS_EN[month - 1] : MONTHS_TR[month - 1];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <IconBtn
        label={locale === 'en' ? 'Previous month' : 'Önceki ay'}
        onPress={() => {
          triggerHaptic('selection');
          setMonth(p.year, p.month);
        }}
      >
        <ChevronLeft size={18} strokeWidth={1.5} color={t.text} />
      </IconBtn>
      <PressScale
        label={locale === 'en' ? 'Jump to current month' : 'Bu aya dön'}
        onPress={() => {
          triggerHaptic('selection');
          setMonth(now.getFullYear(), now.getMonth() + 1);
        }}
        innerStyle={{
          minWidth: 132,
          minHeight: 44,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 14,
          borderRadius: radius.md,
          backgroundColor: t.surface,
          borderWidth: 1,
          borderColor: t.border,
        }}
      >
        <T weight="700" size={14} tabular>
          {monthLabel} {year}
        </T>
      </PressScale>
      <IconBtn
        label={locale === 'en' ? 'Next month' : 'Sonraki ay'}
        onPress={() => {
          triggerHaptic('selection');
          setMonth(n.year, n.month);
        }}
      >
        <ChevronRight size={18} strokeWidth={1.5} color={t.text} />
      </IconBtn>
    </View>
  );
}
