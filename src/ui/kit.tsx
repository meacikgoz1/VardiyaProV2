import { ChevronDown, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Switch as RNSwitch,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { triggerHaptic } from '../lib/haptics';
import { fontSans, radius, space, useLayout, useTheme } from './theme';

const useNative = Platform.OS !== 'web';
const EASE_OPEN = Easing.bezier(0.16, 1, 0.3, 1);
const EASE_CLOSE = Easing.bezier(0.7, 0, 0.84, 0);

function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
  }, []);
  return reduced;
}

/** GPU-only giriş animasyonu (220ms ease-open, prefers-reduced-motion uyumlu). */
export function FadeIn({
  children,
  delay = 0,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReduceMotion();
  const [v] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    Animated.timing(v, {
      toValue: 1,
      duration: 220,
      delay,
      easing: EASE_OPEN,
      useNativeDriver: useNative,
    }).start();
  }, [v, delay, reduced]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: v,
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function Card({
  children,
  style,
  pad = true,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  pad?: boolean;
}) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.surface,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: t.border,
          padding: pad ? space.lg : 0,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function T({
  children,
  size = 14,
  weight = '400',
  muted,
  color,
  tabular,
  style,
  numberOfLines,
}: {
  children: React.ReactNode;
  size?: number;
  weight?: TextStyle['fontWeight'];
  muted?: boolean;
  color?: string;
  tabular?: boolean;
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
          fontWeight: weight,
          ...(fontSans ? { fontFamily: fontSans } : {}),
          ...(tabular ? { fontVariant: ['tabular-nums'] as ('tabular-nums')[] } : {}),
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  title,
  onPress,
  icon,
  variant = 'primary',
  disabled,
  loading,
  size = 'md',
  style,
  testID,
}: {
  title?: string;
  onPress?: () => void;
  icon?: React.ReactNode;
  variant?: Variant;
  disabled?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const bg =
    variant === 'primary' ? t.primary : variant === 'danger' ? t.danger : variant === 'secondary' ? t.surfaceAlt : 'transparent';
  const fg = variant === 'primary' ? t.onPrimary : variant === 'danger' ? '#FFFFFF' : t.text;
  const padV = size === 'lg' ? 14 : size === 'sm' ? 8 : 11;
  const padH = size === 'lg' ? 24 : size === 'sm' ? 12 : 16;
  const minH = size === 'lg' ? 48 : size === 'sm' ? 40 : 44;
  const press = (to: number) => {
    if (reduced) return;
    Animated.timing(scale, { toValue: to, duration: 100, easing: EASE_OPEN, useNativeDriver: useNative }).start();
  };
  return (
    <Animated.View style={[{ transform: [{ scale }], opacity: disabled ? 0.45 : 1 }, style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        hitSlop={size === 'sm' ? 4 : 0}
        disabled={disabled || loading}
        onPress={() => {
          triggerHaptic(variant === 'primary' ? 'light' : 'selection');
          onPress?.();
        }}
        onPressIn={() => press(0.98)}
        onPressOut={() => press(1)}
        style={{
          backgroundColor: bg,
          borderRadius: radius.md,
          minHeight: minH,
          paddingVertical: padV,
          paddingHorizontal: padH,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          borderWidth: variant === 'ghost' || variant === 'secondary' ? 1 : 0,
          borderColor: t.border,
        }}
      >
        {loading ? <ActivityIndicator size="small" color={fg} /> : icon}
        {title ? (
          <Text
            style={{
              color: fg,
              fontWeight: '600',
              fontSize: size === 'lg' ? 15.5 : size === 'sm' ? 13 : 14,
              ...(fontSans ? { fontFamily: fontSans } : {}),
            }}
          >
            {title}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

export function IconBtn({
  children,
  onPress,
  label,
  active,
}: {
  children: React.ReactNode;
  onPress?: () => void;
  label: string;
  active?: boolean;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? t.primarySoft : pressed ? t.surfaceAlt : 'transparent',
        borderWidth: 1,
        borderColor: t.border,
      })}
    >
      {children}
    </Pressable>
  );
}

export function Toggle({
  value,
  onChange,
  label,
  disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <RNSwitch
        accessibilityLabel={label}
        disabled={disabled}
        value={value}
        onValueChange={(next) => {
          triggerHaptic('selection');
          onChange(next);
        }}
        trackColor={{ false: t.border, true: t.primary }}
        thumbColor="#FFFFFF"
        {...(Platform.OS === 'web' ? ({ activeThumbColor: '#FFFFFF' } as object) : {})}
      />
      {label ? (
        <T size={12.5} weight="700" color={value ? t.primary : t.textMuted}>
          {label}
        </T>
      ) : null}
    </View>
  );
}

export function Badge({ text, color, bg }: { text: string; color?: string; bg?: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: bg ?? t.primarySoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text style={{ color: color ?? t.primary, fontSize: 11.5, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

export function Field({
  label,
  hint,
  style,
  ...rest
}: TextInputProps & { label?: string; hint?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 5, flexGrow: 1 }}>
      {label ? (
        <T size={12.5} weight="600" muted>
          {label}
        </T>
      ) : null}
      <TextInput
        placeholderTextColor={t.textMuted}
        accessibilityLabel={label}
        {...rest}
        style={[
          {
            backgroundColor: t.surfaceAlt,
            borderWidth: 1,
            borderColor: t.border,
            borderRadius: radius.md,
            paddingHorizontal: 12,
            paddingVertical: Platform.OS === 'web' ? 10 : 8,
            color: t.text,
            fontSize: 14,
            minWidth: 60,
          },
          style,
        ]}
      />
      {hint ? (
        <T size={11.5} muted>
          {hint}
        </T>
      ) : null}
    </View>
  );
}

/** Sayı girişi: − / + düğmeli */
export function Stepper({
  value,
  onChange,
  min = 0,
  max = 99,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  label?: string;
}) {
  const t = useTheme();
  const btn = (txt: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label ?? ''} ${d > 0 ? 'artır' : 'azalt'}`}
      hitSlop={4}
      onPress={() => {
        triggerHaptic('selection');
        onChange(Math.max(min, Math.min(max, value + d)));
      }}
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        borderRadius: radius.sm,
        backgroundColor: pressed ? t.border : t.surfaceAlt,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: t.border,
      })}
    >
      <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>{txt}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {btn('−', -1)}
      <T weight="700" size={14} tabular style={{ minWidth: 26, textAlign: 'center' }}>
        {value}
      </T>
      {btn('+', 1)}
    </View>
  );
}

export function Sheet({
  visible,
  onClose,
  title,
  children,
  footer,
  maxWidth = 520,
  slideOver = false,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: number;
  /** Masaüstünde sağdan açılan bağlam çekmecesi (Desktop Slide-over) */
  slideOver?: boolean;
}) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const { isMedium, height } = useLayout();
  const [shown, setShown] = useState(visible);
  if (visible && !shown) {
    setShown(true);
  }
  const [p] = useState(() => new Animated.Value(visible ? 1 : 0));
  const isSlideOver = slideOver && isMedium;

  useEffect(() => {
    if (visible) {
      if (reduced) {
        p.setValue(1);
      } else {
        Animated.timing(p, { toValue: 1, duration: 220, easing: EASE_OPEN, useNativeDriver: useNative }).start();
      }
    } else if (reduced) {
      p.setValue(0);
      const id = setTimeout(() => setShown(false), 0);
      return () => clearTimeout(id);
    } else {
      Animated.timing(p, { toValue: 0, duration: 120, easing: EASE_CLOSE, useNativeDriver: useNative }).start(
        ({ finished }) => finished && setShown(false),
      );
    }
  }, [visible, p, reduced]);

  return (
    <Modal visible={shown} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: 'rgba(0,0,0,0.52)',
            opacity: p,
            justifyContent: isSlideOver ? 'center' : isMedium ? 'center' : 'flex-end',
            alignItems: isSlideOver ? 'flex-end' : 'center',
          },
        ]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Kapat" />
        <Animated.View
          style={{
            width: '100%',
            maxWidth: isSlideOver ? 420 : maxWidth,
            height: isSlideOver ? '100%' : undefined,
            transform: isSlideOver
              ? [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }) }]
              : [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [isMedium ? 16 : 96, 0] }) }],
          }}
        >
        <View
          style={{
            width: '100%',
            maxWidth: isSlideOver ? 420 : maxWidth,
            height: isSlideOver ? '100%' : undefined,
            maxHeight: isSlideOver ? height : height * 0.9,
            backgroundColor: t.surface,
            borderRadius: isSlideOver ? 0 : radius.xl,
            borderTopLeftRadius: isSlideOver ? radius.lg : radius.xl,
            borderBottomLeftRadius: isSlideOver ? radius.lg : isMedium ? radius.xl : 0,
            borderBottomRightRadius: isSlideOver ? 0 : isMedium ? radius.xl : 0,
            borderWidth: 1,
            borderColor: t.border,
            overflow: 'hidden',
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: space.lg, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <T size={17} weight="800" style={{ flex: 1 }}>
              {title}
            </T>
            <IconBtn label="Kapat" onPress={onClose}>
              <X size={18} strokeWidth={1.5} color={t.text} />
            </IconBtn>
          </View>
          <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? (
            <View style={{ padding: space.lg, borderTopWidth: 1, borderTopColor: t.border, flexDirection: 'row', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
              {footer}
            </View>
          ) : null}
        </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

export function StatTile({
  label,
  value,
  icon,
  tone,
  sub,
}: {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  tone?: string;
  sub?: string;
}) {
  const t = useTheme();
  return (
    <Card style={{ flexGrow: 1, flexBasis: 150, minWidth: 150 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {icon ? (
          <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
            {icon}
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <T size={12} muted weight="600" numberOfLines={1}>
            {label}
          </T>
          <T size={String(value).length > 9 ? 16 : 22} weight="800" color={tone} tabular numberOfLines={1}>
            {value}
          </T>
        </View>
      </View>
      {sub ? (
        <T size={11.5} muted style={{ marginTop: 6 }}>
          {sub}
        </T>
      ) : null}
    </Card>
  );
}

export function ProgressBar({ value, color }: { value: number; color?: string }) {
  const t = useTheme();
  const reduced = useReduceMotion();
  const [anim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const clamped = Math.max(0, Math.min(1, value));
    if (reduced) {
      anim.setValue(clamped);
      return;
    }
    Animated.timing(anim, { toValue: clamped, duration: 220, easing: EASE_OPEN, useNativeDriver: false }).start();
  }, [anim, value, reduced]);
  return (
    <View style={{ height: 10, borderRadius: 999, backgroundColor: t.surfaceAlt, overflow: 'hidden' }}>
      <Animated.View
        style={{
          height: 10,
          borderRadius: 999,
          backgroundColor: color ?? t.primary,
          width: anim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
        }}
      />
    </View>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: React.ReactNode }) {
  return (
    <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 36 }}>
      <T size={16} weight="800">
        {title}
      </T>
      {text ? (
        <T muted style={{ textAlign: 'center', maxWidth: 460 }}>
          {text}
        </T>
      ) : null}
      {action}
    </Card>
  );
}

export function Notice({ tone, title, children }: { tone: 'danger' | 'warning' | 'info' | 'success'; title?: string; children?: React.ReactNode }) {
  const t = useTheme();
  const c = tone === 'danger' ? t.danger : tone === 'warning' ? t.warning : tone === 'success' ? t.success : t.primary;
  return (
    <View style={{ borderLeftWidth: 4, borderLeftColor: c, backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 4 }}>
      {title ? (
        <T weight="800" color={c}>
          {title}
        </T>
      ) : null}
      {children}
    </View>
  );
}

export function Segmented<V extends string>({
  value,
  options,
  onChange,
}: {
  value: V;
  options: { value: V; label: string }[];
  onChange: (v: V) => void;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: 3, alignSelf: 'flex-start', flexWrap: 'wrap' }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (!on) triggerHaptic('selection');
              onChange(o.value);
            }}
            style={{
              minHeight: 38,
              justifyContent: 'center',
              paddingHorizontal: 13,
              paddingVertical: 7,
              borderRadius: radius.sm,
              backgroundColor: on ? t.surface : 'transparent',
            }}
          >
            <Text style={{ color: on ? t.primary : t.textMuted, fontWeight: on ? '700' : '600', fontSize: 12.5 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** İnce 1px Apple HIG ayırıcı (kart içinde kart yerine kullanılır). */
export function Hairline({ style }: { style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ height: 1, backgroundColor: t.border, width: '100%' }, style]} />;
}

/**
 * Tek yüzeyde sakin metrik şeridi (4 ayrı yüzen KPI kartı yerine kullanılır).
 * Mobilde 2x2 veya yatay bölünmüş 1px çizgili Apple Health / Calendar özeti.
 */
export function MetricStrip({
  items,
  bare = false,
}: {
  items: { label: string; value: string | number; tone?: string; sub?: string }[];
  /** true ise dış Card sarmalayıcısı olmadan (mevcut bir kartın içinde) render edilir. */
  bare?: boolean;
}) {
  const t = useTheme();
  const { isMobile } = useLayout();
  const cols = isMobile && items.length >= 4 ? 2 : items.length;
  const rows: typeof items[] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }

  const inner = (
    <View>
      {rows.map((row, rowIdx) => (
        <View
          key={rowIdx}
          style={{
            flexDirection: 'row',
            borderTopWidth: rowIdx > 0 ? 1 : 0,
            borderTopColor: t.border,
          }}
        >
          {row.map((item, colIdx) => (
            <View
              key={`${rowIdx}-${colIdx}-${item.label}`}
              style={{
                flex: 1,
                paddingVertical: space.md,
                paddingHorizontal: space.md,
                borderLeftWidth: colIdx > 0 ? 1 : 0,
                borderLeftColor: t.border,
                gap: 2,
              }}
            >
              <T size={11.5} weight="600" muted numberOfLines={1}>
                {item.label}
              </T>
              <T size={String(item.value).length > 9 ? 16 : 20} weight="700" color={item.tone ?? t.text} tabular numberOfLines={1}>
                {item.value}
              </T>
              {item.sub ? (
                <T size={11} muted numberOfLines={1}>
                  {item.sub}
                </T>
              ) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  );

  if (bare) return inner;
  return <Card pad={false} style={{ overflow: 'hidden' }}>{inner}</Card>;
}

/** Açılır-kapanır ayar / kısıt bölümü (düz form duvarı yerine sakin hiyerarşi). */
export function Accordion({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Card pad={false} style={{ overflow: 'hidden' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          triggerHaptic('selection');
          setOpen((v) => !v);
        }}
        style={({ pressed }) => ({
          minHeight: 52,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.sm,
          backgroundColor: pressed ? t.surfaceAlt : 'transparent',
        })}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <T size={15} weight="700">
            {title}
          </T>
          {subtitle ? (
            <T size={12} muted>
              {subtitle}
            </T>
          ) : null}
        </View>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <ChevronDown size={18} strokeWidth={1.5} color={t.textMuted} />
        </View>
      </Pressable>
      {open ? (
        <View
          style={{
            paddingHorizontal: space.lg,
            paddingBottom: space.lg,
            paddingTop: space.sm,
            borderTopWidth: 1,
            borderTopColor: t.border,
            gap: space.md,
          }}
        >
          {children}
        </View>
      ) : null}
    </Card>
  );
}

/** Sayfa kabuğu: başlık + kaydırılabilir içerik */
export function Screen({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { isWide } = useLayout();
  return (
    <ScrollView contentContainerStyle={{ padding: isWide ? 32 : 14, paddingBottom: 56, alignItems: 'center' }} keyboardShouldPersistTaps="handled">
      <FadeIn style={{ width: '100%', maxWidth: 1180, gap: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 180 }}>
          <T size={isWide ? 26 : 21} weight="800">
            {title}
          </T>
          {subtitle ? (
            <T muted size={13}>
              {subtitle}
            </T>
          ) : null}
        </View>
        {right ? <View style={{ flexShrink: 1, maxWidth: '100%' }}>{right}</View> : null}
      </View>
      {children}
      </FadeIn>
    </ScrollView>
  );
}
