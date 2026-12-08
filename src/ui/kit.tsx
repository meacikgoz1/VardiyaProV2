/**
 * v3 arayüz kiti — docs/design/v3-maket.html ile birebir.
 * Yalnızca transform/opacity animasyonu; azaltılmış hareket desteklenir; dokunma hedefleri ≥ 44px.
 */
import { Minus, Plus } from 'lucide-react-native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  LayoutAnimation,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { getLocale } from '../i18n';
import { triggerHaptic } from '../lib/haptics';
import { fontSans, useLayout, useTheme } from './theme';

export const useNative = Platform.OS !== 'web';
export const EASE_OPEN = Easing.bezier(0.16, 1, 0.3, 1);
export const EASE_CLOSE = Easing.bezier(0.7, 0, 0.84, 0);
export const DUR_OPEN = 300;
export const DUR_CLOSE = 170;
export const ICON = 1.5;

export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduced);
    return () => sub?.remove?.();
  }, []);
  return reduced;
}

/** Basma geri bildirimi (~130ms ölçek) */
function pressStyle(pressed: boolean, reduced: boolean): ViewStyle {
  return pressed && !reduced ? { transform: [{ scale: 0.98 }], opacity: 0.92 } : {};
}

/** Diyalog / sheet açılış eğrisi (mikro-animasyon kuralı 1) */
export const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);
/** Anlık geri bildirim (Doherty): basışta 130ms'de 0.97 */
export const DUR_PRESS = 150;

export const APressable = Animated.createAnimatedComponent(Pressable);

/** Basma geri bildirimi: 150ms içinde 0.94'e iner (belirgin hissedilsin), bırakınca 170ms'de geri döner. */
export function usePressScale(to = 0.94) {
  const reduced = useReduceMotion();
  const [s] = useState(() => new Animated.Value(1));
  const go = (v: number, d: number) => {
    if (reduced) return s.setValue(1);
    Animated.timing(s, { toValue: v, duration: d, easing: Easing.out(Easing.quad), useNativeDriver: useNative }).start();
  };
  return { scale: s, onPressIn: () => go(to, DUR_PRESS), onPressOut: () => go(1, DUR_CLOSE) };
}

/**
 * Bir sonraki yerleşim değişimini (liste öğesi eklendi/silindi, bölüm açıldı) yumuşatır.
 * Yerel cihazda LayoutAnimation; webde etkisiz. Azaltılmış harekette çağrılmaz.
 */
let reducedGlobal = false;
AccessibilityInfo.isReduceMotionEnabled().then(
  (v) => (reducedGlobal = v),
  () => {},
);
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => (reducedGlobal = v));

export function animateNextLayout(reduced = reducedGlobal) {
  if (!useNative || reduced) return;
  LayoutAnimation.configureNext({
    duration: 220,
    create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
    update: { type: LayoutAnimation.Types.easeInEaseOut },
    delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
  });
}

// ---------------------------------------------------------------------------
// Metin
// ---------------------------------------------------------------------------

export function T({
  children,
  size = 15,
  weight = '400',
  muted,
  color,
  tabular,
  center,
  style,
  numberOfLines,
}: {
  children: React.ReactNode;
  size?: number;
  weight?: TextStyle['fontWeight'];
  muted?: boolean;
  color?: string;
  tabular?: boolean;
  center?: boolean;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  const t = useTheme();
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        {
          color: color ?? (muted ? t.textMuted : t.text),
          fontSize: size,
          // Üç ağırlık yeter: 400 / 600 / 700 (500 → 600)
          fontWeight: weight === '500' ? '600' : weight,
          ...(fontSans ? { fontFamily: fontSans } : {}),
          ...(tabular ? { fontVariant: ['tabular-nums'] as 'tabular-nums'[] } : {}),
          ...(center ? { textAlign: 'center' as const } : {}),
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Büyük ekran başlığı (30px) */
export function Title({ children, size = 30, style }: { children: React.ReactNode; size?: number; style?: StyleProp<TextStyle> }) {
  return (
    <T size={size} weight="700" tabular style={[{ letterSpacing: -0.6, marginTop: 2, marginBottom: 20 }, style]}>
      {children}
    </T>
  );
}

/** Küçük bölüm etiketi — büyük harf yerine sakin cümle düzeni */
export function SectionLabel({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <T size={13} weight="600" muted style={{ marginTop: first ? 0 : 28, marginBottom: 10 }}>
      {children}
    </T>
  );
}

export function Muted({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return (
    <T size={13} muted tabular style={[{ lineHeight: 19 }, style]}>
      {children}
    </T>
  );
}

// ---------------------------------------------------------------------------
// Logo: döngü yayı = vardiya rotasyonu, mavi nokta = "şimdi"
// ---------------------------------------------------------------------------

export function LogoMark({ size = 30 }: { size?: number }) {
  const t = useTheme();
  return (
    <View
      accessibilityLabel="VardiyaPro"
      style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: t.text, alignItems: 'center', justifyContent: 'center' }}
    >
      <Svg width={size * 0.67} height={size * 0.67} viewBox="0 0 24 24" fill="none">
        <Path d="M12 4a8 8 0 0 1 8 8" stroke={t.bg} strokeWidth={2.6} strokeLinecap="round" />
        <Path d="M20 12a8 8 0 1 1-8-8" stroke={t.bg} strokeWidth={2.6} strokeLinecap="round" opacity={0.45} />
        <Circle cx={20} cy={12} r={2.4} fill={t.primary} />
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Ekran: kaydırınca beliren bulanık başlık
// ---------------------------------------------------------------------------

export function Screen({
  children,
  scrollRef,
  footer,
}: {
  children: React.ReactNode;
  scrollRef?: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  /** Kaydırmanın dışında, altta sabit alan (örn. ana buton) */
  footer?: React.ReactNode;
}) {
  const t = useTheme();
  const { isMedium } = useLayout();
  const [blur] = useState(() => new Animated.Value(0));
  const shown = useRef(false);
  const blurRef = useRef<React.ComponentRef<typeof View>>(null);
  const reduced = useReduceMotion();

  useEffect(() => {
    // Web: gerçek arka plan bulanıklığı + yumuşak maske (RN stil sistemi desteklemediği için DOM üzerinden)
    if (Platform.OS !== 'web') return;
    const el = blurRef.current as unknown as HTMLElement | null;
    if (!el || !el.style) return;
    el.style.setProperty('backdrop-filter', 'blur(14px)');
    el.style.setProperty('-webkit-backdrop-filter', 'blur(14px)');
    el.style.setProperty('mask-image', 'linear-gradient(to bottom, #000 35%, transparent)');
    el.style.setProperty('-webkit-mask-image', 'linear-gradient(to bottom, #000 35%, transparent)');
    el.style.setProperty('background', `linear-gradient(to bottom, ${t.bg}, transparent)`);
  }, [t.bg]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const on = e.nativeEvent.contentOffset.y > 8;
    if (on === shown.current) return;
    shown.current = on;
    if (reduced) {
      blur.setValue(on ? 1 : 0);
      return;
    }
    Animated.timing(blur, { toValue: on ? 1 : 0, duration: 160, useNativeDriver: useNative }).start();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: isMedium ? 720 : undefined, alignSelf: 'center' }}
      >
        {children}
      </ScrollView>
      <Animated.View
        ref={blurRef}
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 56,
          opacity: blur,
          ...(Platform.OS === 'web' ? {} : { backgroundColor: t.bg }),
        }}
      />
      {footer ? <View style={{ paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8, backgroundColor: t.bg }}>{footer}</View> : null}
    </View>
  );
}

export function Header({ left, right, center }: { left?: React.ReactNode; right?: React.ReactNode; center?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>{left}</View>
      {center ? <View style={{ flexShrink: 1 }}>{center}</View> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', minWidth: 44, justifyContent: 'flex-end' }}>{right}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

/** İki yumuşak katman (tek sert gölge yerine): çok düşük opaklık, küçük yarıçap */
const SOFT_SHADOW: ViewStyle =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 1px 2px rgba(17,17,19,0.04), 0 4px 12px rgba(17,17,19,0.04)' } as ViewStyle)
    : { shadowColor: '#111113', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 };

export function List({ children, padded, style }: { children: React.ReactNode; padded?: boolean; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View
      style={[
        { backgroundColor: t.surface, borderRadius: 16, borderWidth: 1, borderColor: t.border, paddingHorizontal: 20 },
        t.dark ? null : SOFT_SHADOW,
        padded ? { paddingVertical: 20 } : null,
        style,
      ]}
    >
      {padded
        ? children
        : items.map((c, i) => (
            <View key={i} style={i < items.length - 1 ? { borderBottomWidth: 1, borderBottomColor: t.border } : null}>
              {c}
            </View>
          ))}
    </View>
  );
}

export function Row({
  children,
  onPress,
  label,
  style,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  // Tam genişlik satırda 0.94 fazla oynar; satırlar 0.965'e iner (150ms, yalnızca transform)
  const press = usePressScale(0.965);
  const base: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <APressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        triggerHaptic('selection');
        onPress();
      }}
      style={[base, { transform: [{ scale: press.scale }] }, style]}
    >
      {children}
    </APressable>
  );
}

/** Satırdaki ad + alt satır bloğu */
export function RowText({ title, sub, titleSize = 16 }: { title: React.ReactNode; sub?: React.ReactNode; titleSize?: number }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <T size={titleSize} weight="500" numberOfLines={1} tabular>
        {title}
      </T>
      {sub ? (
        <T size={13} muted tabular style={{ marginTop: 2 }}>
          {sub}
        </T>
      ) : null}
    </View>
  );
}

export function Avatar({ text, children }: { text?: string; children?: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
      {children ?? (
        <T size={13} weight="600" muted>
          {text}
        </T>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Pill (soft, %12 arka plan) ve ikon karosu
// ---------------------------------------------------------------------------

export type Tone = 'nobet' | 'mesai' | 'rest' | 'danger' | 'neutral' | 'accent';

export function useTone(tone: Tone): { fg: string; bg: string } {
  const t = useTheme();
  switch (tone) {
    case 'nobet':
      return { fg: t.cell.NOBET.fg, bg: t.cell.NOBET.bg };
    case 'mesai':
      return { fg: t.cell.MESAI.fg, bg: t.cell.MESAI.bg };
    case 'rest':
      return { fg: t.cell.DINLENME.fg, bg: t.cell.IZIN.bg };
    case 'danger':
      return { fg: t.danger, bg: t.dangerSoft };
    case 'accent':
      return { fg: t.primary, bg: t.primarySoft };
    default:
      return { fg: t.textMuted, bg: t.surfaceAlt };
  }
}

export function Pill({ tone, icon, children }: { tone: Tone; icon?: React.ReactNode; children: React.ReactNode }) {
  const c = useTone(tone);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: c.bg }}>
      {icon}
      <T size={12} weight="600" color={c.fg} tabular numberOfLines={1}>
        {children}
      </T>
    </View>
  );
}

export function IconTile({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const c = useTone(tone);
  return <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>{children}</View>;
}

// ---------------------------------------------------------------------------
// Düğmeler
// ---------------------------------------------------------------------------

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'dangerGhost';

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  style,
  flex,
  textColor,
}: {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: (color: string) => React.ReactNode;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  flex?: boolean;
  /** Özel zeminli düğmede (ör. Apple ile devam et) metin/ikon rengi */
  textColor?: string;
}) {
  const t = useTheme();
  const bg = variant === 'primary' ? t.primary : variant === 'secondary' ? t.surfaceAlt : 'transparent';
  const fg = textColor ?? (variant === 'primary' ? t.onPrimary : variant === 'secondary' ? t.text : variant === 'dangerGhost' ? t.danger : t.primary);
  const ghost = variant === 'ghost' || variant === 'dangerGhost';
  const press = usePressScale();
  return (
    <APressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        triggerHaptic('light');
        onPress?.();
      }}
      style={[
        {
          minHeight: ghost ? 44 : 52,
          borderRadius: 14,
          backgroundColor: bg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: 16,
          opacity: disabled ? 0.45 : 1,
        },
        flex ? { flex: 1 } : null,
        { transform: [{ scale: press.scale }] },
        style,
      ]}
    >
      {icon?.(fg)}
      <T size={16} weight="600" color={fg} tabular>
        {title}
      </T>
    </APressable>
  );
}

export function IconButton({ label, onPress, children }: { label: string; onPress?: () => void; children: React.ReactNode }) {
  const press = usePressScale();
  return (
    <APressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onPress={() => {
        triggerHaptic('selection');
        onPress?.();
      }}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', transform: [{ scale: press.scale }] }}
    >
      {children}
    </APressable>
  );
}

export function LinkButton({ title, onPress, icon, color }: { title: string; onPress?: () => void; icon?: React.ReactNode; color?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.6 : 1 })}
    >
      {icon}
      <T size={15} color={color ?? t.primary}>
        {title}
      </T>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Kontroller
// ---------------------------------------------------------------------------

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
  disabled,
  step = 1,
  format,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label: string;
  disabled?: boolean;
  step?: number;
  /** Görünen metin (ör. saat) */
  format?: (v: number) => string;
}) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const btn = (dir: -1 | 1) => {
    const next = Math.max(min, Math.min(max, value + dir * step));
    const off = disabled || next === value;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${dir < 0 ? '−' : '+'}`}
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={() => {
          triggerHaptic('selection');
          onChange(next);
        }}
        style={({ pressed }) => [
          {
            width: 44,
            height: 44,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: t.border,
            backgroundColor: t.surface,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: off ? 0.4 : 1,
          },
          pressStyle(pressed, reduced),
        ]}
      >
        {dir < 0 ? <Minus size={16} strokeWidth={ICON} color={t.text} /> : <Plus size={16} strokeWidth={ICON} color={t.text} />}
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: disabled ? 0.4 : 1 }} accessibilityLabel={`${label}: ${format ? format(value) : value}`}>
      {btn(-1)}
      <T size={17} weight="600" tabular center style={{ minWidth: format ? 56 : 28 }}>
        {format ? format(value) : value}
      </T>
      {btn(1)}
    </View>
  );
}

export function Switch({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [x] = useState(() => new Animated.Value(value ? 1 : 0));
  useEffect(() => {
    if (reduced) x.setValue(value ? 1 : 0);
    else Animated.timing(x, { toValue: value ? 1 : 0, duration: 150, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  }, [value, reduced, x]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => {
        triggerHaptic('selection');
        onChange(!value);
      }}
      hitSlop={8}
      style={{
        width: 51,
        height: 31,
        borderRadius: 16,
        backgroundColor: value ? '#34C759' : t.surfaceAlt,
        borderWidth: 1,
        borderColor: value ? 'transparent' : t.border,
        justifyContent: 'center',
      }}
    >
      <Animated.View
        style={{
          width: 25,
          height: 25,
          borderRadius: 13,
          marginLeft: 2,
          backgroundColor: '#FFFFFF',
          shadowColor: '#000',
          shadowOpacity: 0.2,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
          elevation: 2,
          transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }],
        }}
      />
    </Pressable>
  );
}

export function Segmented<V extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { value: V; label: string }[];
  value: V;
  onChange: (v: V) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    <View style={[{ flexDirection: 'row', backgroundColor: t.surfaceAlt, borderRadius: 10, padding: 2, marginBottom: 16 }, style]} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              triggerHaptic('selection');
              onChange(o.value);
            }}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 8,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: on ? t.surface : 'transparent',
              ...(on ? { shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 } : {}),
            }}
          >
            <T size={14} weight={on ? '600' : '400'}>
              {o.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function TextField({
  value,
  onChangeText,
  placeholder,
  label,
  autoFocus,
  onSubmitEditing,
  keyboardType,
  error,
  shakeKey = 0,
  autoCapitalize,
}: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  label: string;
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
  keyboardType?: 'default' | 'decimal-pad' | 'email-address' | 'url';
  /** Hatalı giriş: kırmızı kenarlık + altta mesaj */
  error?: string | null;
  /** Her artışta alan kısa bir yatay sallanma yapar (hatalı gönderim) */
  shakeKey?: number;
  autoCapitalize?: 'none' | 'sentences' | 'words';
}) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  const sheetInput = useSheetInput();
  const reduced = useReduceMotion();
  const [shake] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!shakeKey) return;
    triggerHaptic('light');
    if (reduced) return;
    const step = (v: number, d: number) => Animated.timing(shake, { toValue: v, duration: d, easing: Easing.linear, useNativeDriver: useNative });
    Animated.sequence([step(-8, 45), step(8, 60), step(-6, 55), step(5, 50), step(0, 45)]).start();
  }, [shakeKey, reduced, shake]);
  return (
    <Animated.View style={{ transform: [{ translateX: shake }] }}>
      <T size={13} muted>
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={t.textMuted}
        autoFocus={autoFocus}
        onSubmitEditing={onSubmitEditing}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        returnKeyType="done"
        style={{
          minHeight: 52,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: t.border,
          backgroundColor: t.surfaceAlt,
          color: t.text,
          fontSize: 16,
          paddingHorizontal: 14,
          marginTop: 6,
          marginBottom: 14,
          ...(fontSans ? { fontFamily: fontSans } : {}),
          // Web: tarayıcının varsayılan odak çerçevesi yerine vurgu rengi kenarlık
          ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
          ...(focused ? { borderColor: t.primary } : {}),
          ...(error ? { borderColor: t.danger, marginBottom: 4 } : {}),
        }}
        onFocus={() => {
          setFocused(true);
          sheetInput.onFocus();
        }}
        onBlur={() => {
          setFocused(false);
          sheetInput.onBlur();
        }}
      />
      {error ? (
        <T size={13} color={t.danger} style={{ marginBottom: 12 }}>
          {error}
        </T>
      ) : null}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Uyarı kutusu, ilerleme
// ---------------------------------------------------------------------------

export function Alert({ tone, icon, children }: { tone: 'bad' | 'ok' | 'soft' | 'info'; icon?: (color: string) => React.ReactNode; children: React.ReactNode }) {
  const c = useTone(tone === 'bad' ? 'danger' : tone === 'ok' ? 'rest' : tone === 'soft' ? 'mesai' : 'accent');
  return (
    <View style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, backgroundColor: c.bg, alignItems: 'flex-start' }}>
      {icon?.(c.fg)}
      <T size={13} color={c.fg} style={{ flex: 1, lineHeight: 19 }}>
        {children}
      </T>
    </View>
  );
}

/** İlerleme çubuğu: genişlik yerine scaleX (yalnızca GPU özellikleri) */
export function ProgressBar({ value }: { value: number }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [w, setW] = useState(0);
  const [v] = useState(() => new Animated.Value(value));
  useEffect(() => {
    if (reduced) v.setValue(value);
    else Animated.timing(v, { toValue: value, duration: DUR_OPEN, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  }, [value, reduced, v]);
  return (
    <View
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{ height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt, overflow: 'hidden' }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
    >
      <Animated.View
        style={{
          height: 6,
          width: w,
          backgroundColor: t.primary,
          transform: [
            { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-w / 2, 0] }) },
            { scaleX: v },
          ],
        }}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Alt sayfa (sheet)
// ---------------------------------------------------------------------------

/**
 * Sheet içindeki metin alanları odaklandığını bildirir. Android'de uygulama kenardan kenara
 * çizildiği için pencere klavyeyle küçülmez; sheet klavye olayına göre (olay gelmezse odağa göre
 * tahminle) klavyenin üstüne yükseltilir.
 */
const SheetInputContext = React.createContext<((focused: boolean) => void) | null>(null);

/** Metin alanı için onFocus/onBlur; sheet dışında etkisizdir. */
export function useSheetInput() {
  const report = React.useContext(SheetInputContext);
  return {
    onFocus: () => report?.(true),
    onBlur: () => report?.(false),
  };
}

/** Klavye olayları: klavyenin ekranın altından ne kadar yükseldiği (px) ve olayların gelip gelmediği. */
function useKeyboardOverlap(ref: React.RefObject<React.ComponentRef<typeof View> | null>, active: boolean): { overlap: number; seen: boolean } {
  const [st, setSt] = useState({ overlap: 0, seen: false });
  useEffect(() => {
    if (!useNative || !active) return;
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      const top = e.endCoordinates.screenY;
      const node = ref.current;
      if (!node) return setSt({ overlap: e.endCoordinates.height, seen: true });
      // Pencere klavyeyle küçülüyorsa (adjustResize) örtüşme 0 çıkar; çift kaydırma olmaz
      node.measureInWindow((_x: number, y: number, _w: number, h: number) => setSt({ overlap: Math.max(0, Math.round(y + h - top)), seen: true }));
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setSt((v) => ({ ...v, overlap: 0 })));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [ref, active]);
  return active ? st : { overlap: 0, seen: false };
}

/** Sheet açılış süresi: kullanıcı isteğiyle 300ms'den biraz daha yavaş (kapanış 170ms). */
export const DUR_SHEET = 400;

/**
 * Alt sayfa. Her zaman altta açılır; yazmak için bir alana dokunulunca klavyenin hemen üstüne
 * yükselir (yalnızca transform) ve arkadaki sayfa bulanıklaşır. Üstteki tutamaktan sürüklenir.
 */
export function Sheet({ visible, onClose, children, closeLabel }: { visible: boolean; onClose: () => void; children: React.ReactNode; closeLabel: string }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const { height } = useLayout();
  const insets = useSafeAreaInsets();
  const hostRef = useRef<React.ComponentRef<typeof View>>(null);
  const [inputs, setInputs] = useState(0);
  const reportInput = React.useCallback((f: boolean) => setInputs((n) => Math.max(0, n + (f ? 1 : -1))), []);
  const [shown, setShown] = useState(visible);
  if (visible && !shown) setShown(true);
  const [p] = useState(() => new Animated.Value(0));
  // Sürükleme payı (aşağı çekince kapanır; yukarı çekince lastik gibi direnir)
  const [drag] = useState(() => new Animated.Value(0));
  // Klavye için yükselme payı ve arka plan bulanıklığı
  const [lift] = useState(() => new Animated.Value(0));
  const [blurP] = useState(() => new Animated.Value(0));
  const closeRef = useRef(onClose);
  const reducedRef = useRef(reduced);
  useEffect(() => {
    closeRef.current = onClose;
    reducedRef.current = reduced;
  });

  useEffect(() => {
    if (visible) {
      drag.setValue(0);
      if (reduced) p.setValue(1);
      else Animated.timing(p, { toValue: 1, duration: DUR_SHEET, easing: EASE_SHEET, useNativeDriver: useNative }).start();
      return;
    }
    if (reduced) {
      p.setValue(0);
      setShown(false);
      return;
    }
    const a = Animated.timing(p, { toValue: 0, duration: DUR_CLOSE, easing: EASE_CLOSE, useNativeDriver: useNative });
    // Kesilse bile (finished=false) saydam Modal ekranda kalmaz
    a.start(() => {
      setShown(false);
      drag.setValue(0);
    });
    return () => a.stop();
  }, [visible, reduced, p, drag]);

  // Ref'ler yalnızca jest olaylarında okunur (render sırasında değil); derleyici kuralı bunu ayırt edemiyor
  /* eslint-disable react-hooks/refs */
  const pan = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 4 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderMove: (_e, g) => {
          // Yukarı: lastik etkisi (rubber banding) — sınırın ötesine dirençle uzar
          const dim = 120;
          const v = g.dy >= 0 ? g.dy : -(1 - 1 / ((-g.dy * 0.55) / dim + 1)) * dim;
          drag.setValue(v);
        },
        onPanResponderRelease: (_e, g) => {
          if (g.dy > 120 || g.vy > 0.9) {
            closeRef.current();
            return;
          }
          // Parmağın hızını devralan yay ile yerine oturur
          if (reducedRef.current) drag.setValue(0);
          else Animated.spring(drag, { toValue: 0, velocity: g.vy, tension: 170, friction: 20, useNativeDriver: useNative }).start();
        },
        onPanResponderTerminate: () => drag.setValue(0),
      }),
    [drag],
  );
  /* eslint-enable react-hooks/refs */

  const { overlap, seen } = useKeyboardOverlap(hostRef, shown);
  // Klavye olayı bu cihazda hiç gelmiyorsa (bazı Android Modal pencereleri) odak varken tahmini pay kullanılır
  const [guess, setGuess] = useState(0);
  useEffect(() => {
    if (!useNative || inputs === 0 || seen) return;
    const id = setTimeout(() => setGuess(Math.round(height * 0.38)), 380);
    return () => clearTimeout(id);
  }, [inputs, seen, height]);
  const liftTarget = overlap > 0 ? overlap : inputs > 0 && !seen ? guess : 0;
  const typing = inputs > 0;

  useEffect(() => {
    if (reduced) lift.setValue(liftTarget);
    else Animated.timing(lift, { toValue: liftTarget, duration: liftTarget ? DUR_OPEN : DUR_CLOSE, easing: liftTarget ? EASE_SHEET : EASE_CLOSE, useNativeDriver: useNative }).start();
  }, [liftTarget, reduced, lift]);
  useEffect(() => {
    const to = typing ? 1 : 0;
    if (reduced) blurP.setValue(to);
    else Animated.timing(blurP, { toValue: to, duration: to ? DUR_OPEN : DUR_CLOSE, easing: to ? EASE_SHEET : EASE_CLOSE, useNativeDriver: useNative }).start();
  }, [typing, reduced, blurP]);

  // Web: gerçek arka plan bulanıklığı (RN stil sistemi backdrop-filter'ı bilmediği için DOM üzerinden)
  const blurRef = React.useCallback((el: unknown) => {
    const node = el as HTMLElement | null;
    if (Platform.OS !== 'web' || !node?.style) return;
    node.style.setProperty('backdrop-filter', 'blur(10px)');
    node.style.setProperty('-webkit-backdrop-filter', 'blur(10px)');
  }, []);

  // Kapanınca odak sayacı sıfırlanır (bir sonraki açılış temiz başlar)
  if (!shown && inputs) setInputs(0);
  const maxH = Math.min(height * 0.9, height - liftTarget - insets.top - 12);

  return (
    <Modal visible={shown} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View ref={hostRef} style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.28)', opacity: p }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={closeLabel} />
        </Animated.View>
        {/* Yazarken: arkadaki sayfa bulanıklaşır (yerelde ek karartma; gerçek bulanıklık webde) */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: blurP }]}>
          <View ref={blurRef} style={[StyleSheet.absoluteFill, useNative ? { backgroundColor: 'rgba(0,0,0,0.24)' } : null]} />
        </Animated.View>
        <Animated.View
          style={{
            width: '100%',
            maxWidth: 520,
            maxHeight: maxH,
            backgroundColor: t.surface,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingTop: 8,
            paddingBottom: liftTarget > 0 ? 0 : insets.bottom,
            // Açılış: opacity + scale 0.97 + kısa yükselme (scale(0) değil); sürükleme ve klavye payı eklenir
            opacity: p,
            transform: [
              { translateY: Animated.subtract(Animated.add(p.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }), drag), lift) },
              { scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
            ],
          }}
        >
          <View {...pan.panHandlers} style={{ marginTop: -8, paddingTop: 10, paddingBottom: 14 }}>
            <View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: t.border, alignSelf: 'center' }} />
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
            <SheetInputContext.Provider value={reportInput}>{children}</SheetInputContext.Provider>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

/**
 * Ayın küçük takvim ızgarası (Pazartesi başlangıçlı). Gün seçimi için; `marked` günler
 * altlarında küçük bir noktayla işaretlenir (ör. zaten kişi sayısı girilmiş tarihler).
 */
export function MonthGrid({
  firstDow,
  daysInMonth,
  selected,
  marked = [],
  onToggle,
  dayLabel,
  weekdayLabels,
  selectedColor,
  badges,
  disabled = [],
}: {
  /** Seçili günlerin dolgu rengi (varsayılan vurgu rengi); anlam taşıyan seçimlerde hücre rengiyle aynı */
  selectedColor?: string;
  /** Günün köşesinde küçük harf (ör. "N" nöbet, "M" mesai) */
  badges?: Record<number, { text: string; color: string }>;
  /** Seçilemeyen günler: soluk görünür ve dokunulmaz */
  disabled?: number[];
  /** Ayın 1'inin haftanın günü (0 = Pazar) */
  firstDow: number;
  daysInMonth: number;
  selected: number[];
  marked?: number[];
  onToggle: (day: number) => void;
  /** Erişilebilirlik etiketi, ör. "12 Aralık, Cumartesi" */
  dayLabel: (day: number) => string;
  /** Pazartesiden Pazara 7 kısa ad */
  weekdayLabels: string[];
}) {
  const t = useTheme();
  const lead = (firstDow + 6) % 7;
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const cellW = `${100 / 7}%` as const;
  return (
    <View>
      <View style={{ flexDirection: 'row', marginBottom: 4 }}>
        {weekdayLabels.map((w, i) => (
          <View key={i} style={{ width: cellW, alignItems: 'center' }}>
            <T size={12} muted weight="500">
              {w}
            </T>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((d, i) => {
          if (d == null) return <View key={`e${i}`} style={{ width: cellW, height: 46 }} />;
          const on = selected.includes(d);
          const mark = marked.includes(d);
          const off = disabled.includes(d) && !on;
          const fill = selectedColor ?? t.primary;
          const onText = selectedColor ? (t.dark ? '#0B0B0D' : '#FFFFFF') : t.onPrimary;
          const badge = badges?.[d];
          return (
            <Pressable
              key={d}
              onPress={() => {
                triggerHaptic('selection');
                onToggle(d);
              }}
              disabled={off}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: off }}
              accessibilityLabel={dayLabel(d)}
              style={{ width: cellW, height: 46, alignItems: 'center', justifyContent: 'center' }}
            >
              {({ pressed }) => (
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: on ? fill : pressed ? t.surfaceAlt : 'transparent',
                  }}
                >
                  <View style={{ opacity: off ? 0.35 : 1 }}>
                    <T size={15} weight={on ? '600' : '400'} tabular color={on ? onText : undefined}>
                      {d}
                    </T>
                  </View>
                  {badge ? (
                    <View style={{ position: 'absolute', top: -1, right: -1, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center', backgroundColor: badge.color }}>
                      <T size={10} weight="700" color={t.dark ? '#0B0B0D' : '#FFFFFF'}>
                        {badge.text}
                      </T>
                    </View>
                  ) : null}
                  <View style={{ position: 'absolute', bottom: 5, width: 4, height: 4, borderRadius: 2, backgroundColor: mark ? (on ? t.onPrimary : t.primary) : 'transparent' }} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Seçenek ızgarası (hücre düzenleme sheet'i) */
export function OptionGrid<V extends string>({
  options,
  value,
  onSelect,
}: {
  options: { value: V; label: string }[];
  value?: V;
  onSelect: (v: V) => void;
}) {
  const t = useTheme();
  const reduced = useReduceMotion();
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginVertical: 12 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => {
              triggerHaptic('selection');
              onSelect(o.value);
            }}
            style={({ pressed }) => [
              {
                flex: 1,
                minHeight: 52,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: on ? t.primary : t.border,
                backgroundColor: t.surface,
                alignItems: 'center',
                justifyContent: 'center',
              },
              pressStyle(pressed, reduced),
            ]}
          >
            <T size={14} weight="600" color={on ? t.primary : t.text}>
              {o.label}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Skeleton: spinner yerine ekranın gri iskeleti (aynı süre, daha hızlı hissettirir)
// ---------------------------------------------------------------------------

/** Tek gri blok. Yalnızca opacity animasyonu; azaltılmış harekette sabit. */
export function Skeleton({ w, h = 14, r = 8, style }: { w?: number | `${number}%`; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      o.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(o, { toValue: 0.5, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
        Animated.timing(o, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.ease), useNativeDriver: useNative }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, o]);
  return <Animated.View style={[{ width: w ?? '100%', height: h, borderRadius: r, backgroundColor: t.surfaceAlt, opacity: o }, style]} />;
}

/** Liste şeklinde iskelet: avatar + iki satır, `rows` kez */
export function SkeletonList({ rows = 3, label }: { rows?: number; label?: string }) {
  const t = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={{ backgroundColor: t.surface, borderRadius: 16, borderWidth: 1, borderColor: t.border, paddingHorizontal: 20 }}
    >
      {Array.from({ length: rows }, (_, i) => (
        <View
          key={i}
          style={[
            { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingVertical: 12 },
            i < rows - 1 ? { borderBottomWidth: 1, borderBottomColor: t.border } : null,
          ]}
        >
          <Skeleton w={40} h={40} r={20} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton w="55%" h={14} />
            <Skeleton w="35%" h={11} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Boşluk */
export function Gap({ h = 16 }: { h?: number }) {
  return <View style={{ height: h }} />;
}

// ---------------------------------------------------------------------------
// Giriş geçişi (sayfa / sihirbaz adımı)
// ---------------------------------------------------------------------------

/** Sekme geçişi: Doherty eşiği içinde (anlık); itilen sayfa ve adım: açılış süresi. */
export const DUR_TAB = 140;

/**
 * Bağlandığında içeriği opacity + küçük kaydırmayla getirir (yalnızca transform/opacity).
 * `key` değişince yeniden bağlanır; azaltılmış harekette animasyon yoktur. Yarıda kesilirse
 * değer 1'e çekilir — ekran asla saydam kalmaz.
 */
export function EnterTransition({
  children,
  from = 'right',
  duration = DUR_OPEN,
  delay = 0,
  style,
}: {
  children: React.ReactNode;
  from?: 'right' | 'left' | 'below';
  duration?: number;
  /** Sıralı giriş (stagger): bölümler arasında ~60 ms fark */
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReduceMotion();
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, { toValue: 1, duration, delay, easing: EASE_OPEN, useNativeDriver: useNative });
    a.start(({ finished }) => {
      if (!finished) v.setValue(1);
    });
    return () => {
      a.stop();
      v.setValue(1);
    };
  }, [v, reduced, duration, delay]);
  const shift = v.interpolate({ inputRange: [0, 1], outputRange: [from === 'right' ? 28 : from === 'left' ? -28 : 8, 0] });
  return (
    <Animated.View style={[style, { opacity: v, transform: from === 'below' ? [{ translateY: shift }] : [{ translateX: shift }] }]}>{children}</Animated.View>
  );
}

/**
 * Görünür/gizli geçişi: açılırken opacity + küçük kayma ile gelir, çevresindeki yerleşim (yerel
 * cihazda) yükseklik animasyonuyla yer açar; hiçbir şey "tak" diye belirmez. Kapanış 170ms.
 */
export function Reveal({ open, children }: { open: boolean; children: React.ReactNode }) {
  const reduced = useReduceMotion();
  const [mounted, setMounted] = useState(open);
  const [v] = useState(() => new Animated.Value(open ? 1 : 0));
  if (open && !mounted) {
    animateNextLayout(reduced);
    setMounted(true);
  }
  // Azaltılmış harekette kapanış anlıktır
  if (!open && mounted && reduced) setMounted(false);
  useEffect(() => {
    if (!mounted) return;
    if (reduced) {
      v.setValue(open ? 1 : 0);
      return;
    }
    const a = Animated.timing(v, { toValue: open ? 1 : 0, duration: open ? DUR_OPEN : DUR_CLOSE, easing: open ? EASE_SHEET : EASE_CLOSE, useNativeDriver: useNative });
    a.start(({ finished }) => {
      if (finished && !open) {
        animateNextLayout(reduced);
        setMounted(false);
      }
    });
    return () => a.stop();
  }, [open, mounted, reduced, v]);
  if (!mounted) return null;
  return <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }}>{children}</Animated.View>;
}

/**
 * Yol değişiminde içeriği yeniden bağlamadan (gezinme geçmişi korunur) giriş geçişi oynatır.
 * Değer boyamadan önce (layout effect) sıfırlanır; ilk açılışta animasyon yoktur.
 */
export function RouteTransition({ routeKey, tab, children }: { routeKey: string; tab: boolean; children: React.ReactNode }) {
  const reduced = useReduceMotion();
  const [v] = useState(() => new Animated.Value(1));
  const dir: 'right' | 'below' = tab ? 'below' : 'right';
  const first = useRef(true);
  React.useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduced) {
      v.setValue(1);
      return;
    }
    v.setValue(0);
    const a = Animated.timing(v, { toValue: 1, duration: tab ? DUR_TAB : DUR_OPEN, easing: EASE_OPEN, useNativeDriver: useNative });
    a.start(({ finished }) => {
      if (!finished) v.setValue(1);
    });
    return () => {
      a.stop();
      v.setValue(1);
    };
  }, [routeKey, tab, reduced, v]);
  // Dönüşüm yapısı sabit (yerel sürücüde eksen değişince eski kayma takılmasın)
  const tx = useMemo(() => v.interpolate({ inputRange: [0, 1], outputRange: [dir === 'right' ? 24 : 0, 0] }), [v, dir]);
  const ty = useMemo(() => v.interpolate({ inputRange: [0, 1], outputRange: [dir === 'below' ? 8 : 0, 0] }), [v, dir]);
  return <Animated.View style={{ flex: 1, opacity: v, transform: [{ translateX: tx }, { translateY: ty }] }}>{children}</Animated.View>;
}
