/** Katlanır bölüm: başlığa dokununca açılır; kapalıyken ekranı sade tutar. */
import { ChevronDown } from 'lucide-react-native';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ICON, Muted, Reveal, T } from './kit';
import { useTheme } from './theme';

export function Collapsible({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginTop: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 6, opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flex: 1 }}>
          <T size={15} weight="600">
            {title}
          </T>
          {sub ? <Muted style={{ marginTop: 2 }}>{sub}</Muted> : null}
        </View>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <ChevronDown size={18} strokeWidth={ICON} color={th.textMuted} />
        </View>
      </Pressable>
      <Reveal open={open}>{children}</Reveal>
    </View>
  );
}
