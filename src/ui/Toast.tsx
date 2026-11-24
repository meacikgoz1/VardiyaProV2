import { Check } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Animated, Pressable, View } from 'react-native';
import { useI18n } from '../i18n';
import { useApp } from '../store/appStore';
import { DUR_CLOSE, DUR_OPEN, EASE_CLOSE, EASE_OPEN, ICON, T, useNative, useReduceMotion } from './kit';
import { useTheme } from './theme';

/** Geri alınabilir bildirim (maketteki koyu toast). Store: useApp().showToast(message, undo?) */
export function ToastHost({ bottom }: { bottom: number }) {
  const t = useTheme();
  const { t: tr } = useI18n();
  const toast = useApp((s) => s.toast);
  const dismiss = useApp((s) => s.dismissToast);
  const reduced = useReduceMotion();
  const [p] = useState(() => new Animated.Value(0));
  const [shown, setShown] = useState(toast);

  useEffect(() => {
    if (toast) {
      setShown(toast);
      if (reduced) p.setValue(1);
      else Animated.timing(p, { toValue: 1, duration: DUR_OPEN, easing: EASE_OPEN, useNativeDriver: useNative }).start();
      const id = setTimeout(() => {
        if (useApp.getState().toast?.id === toast.id) dismiss();
      }, toast.undo ? 5000 : 2400);
      return () => clearTimeout(id);
    }
    if (reduced) {
      p.setValue(0);
      setShown(null);
      return;
    }
    Animated.timing(p, { toValue: 0, duration: DUR_CLOSE, easing: EASE_CLOSE, useNativeDriver: useNative }).start(({ finished }) => {
      if (finished) setShown(null);
    });
  }, [toast, reduced, p, dismiss]);

  if (!shown) return null;
  return (
    <Animated.View
      pointerEvents={toast ? 'auto' : 'none'}
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        left: 20,
        right: 20,
        bottom,
        alignItems: 'center',
        opacity: p,
        transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
      }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 480,
          backgroundColor: t.text,
          borderRadius: 14,
          paddingVertical: 10,
          paddingLeft: 16,
          paddingRight: 8,
          minHeight: 52,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}
      >
        {!shown.undo ? <Check size={18} strokeWidth={ICON} color={t.bg} /> : null}
        <T size={14} color={t.bg} style={{ flex: 1 }}>
          {shown.message}
        </T>
        {shown.undo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr('v3.common.undo')}
            onPress={async () => {
              const u = shown.undo;
              dismiss();
              await u?.();
            }}
            style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
          >
            <T size={15} weight="600" color={t.primary}>
              {tr('v3.common.undo')}
            </T>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}
