import { RotateCcw, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, View } from 'react-native';
import { useI18n } from '../i18n';
import { T } from './kit';
import { radius, space, useTheme } from './theme';

export interface UndoToastItem {
  id: number;
  message: string;
  onUndo?: () => void | Promise<void>;
}

let activeToast: UndoToastItem | null = null;
let toastSeq = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;
const toastListeners = new Set<() => void>();

function notifyToast() {
  for (const l of toastListeners) l();
}

export function showUndoToast(params: { message: string; onUndo?: () => void | Promise<void>; durationMs?: number }): void {
  if (dismissTimer) clearTimeout(dismissTimer);
  activeToast = {
    id: ++toastSeq,
    message: params.message,
    onUndo: params.onUndo,
  };
  notifyToast();
  dismissTimer = setTimeout(() => {
    activeToast = null;
    dismissTimer = null;
    notifyToast();
  }, params.durationMs ?? 5000);
}

export function dismissUndoToast(): void {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  activeToast = null;
  notifyToast();
}

export function UndoToastHost() {
  const t = useTheme();
  const { t: tr } = useI18n();
  const [, setTick] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [anim] = useState(() => new Animated.Value(0));
  const useNative = Platform.OS !== 'web';

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const onChange = () => setTick((n) => n + 1);
    toastListeners.add(onChange);
    return () => {
      toastListeners.delete(onChange);
    };
  }, []);

  const toast = activeToast;

  useEffect(() => {
    if (!toast) return;
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    Animated.timing(anim, {
      toValue: 1,
      duration: 220,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: useNative,
    }).start();
  }, [toast, reduceMotion, anim, useNative]);

  if (!toast) return null;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: space.lg,
        right: space.lg,
        bottom: 76,
        alignItems: 'center',
        zIndex: 999,
      }}
    >
      <Animated.View
        style={{
          width: '100%',
          maxWidth: 480,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.sm,
          paddingVertical: 10,
          paddingHorizontal: 14,
          borderRadius: radius.md,
          backgroundColor: t.dark ? '#1C1C21' : '#111113',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.12)',
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [12, 0],
              }),
            },
          ],
        }}
      >
        <T size={13} weight="600" color="#F5F5F7" style={{ flex: 1 }}>
          {toast.message}
        </T>
        {toast.onUndo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr('ui.undo')}
            onPress={() => {
              const fn = toast.onUndo;
              dismissUndoToast();
              if (fn) void fn();
            }}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              borderRadius: radius.sm,
              backgroundColor: t.primary,
            }}
          >
            <RotateCcw size={14} strokeWidth={1.5} color={t.onPrimary} />
            <T size={12.5} weight="700" color={t.onPrimary}>
              {tr('ui.undo')}
            </T>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr('ui.close')}
          onPress={dismissUndoToast}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <X size={16} strokeWidth={1.5} color="#8E8E93" />
        </Pressable>
      </Animated.View>
    </View>
  );
}
