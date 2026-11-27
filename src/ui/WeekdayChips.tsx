/** Haftanın günlerinden çoklu seçim (Pazartesi başlar). Değerler: 0 = Pazar … 6 = Cumartesi. */
import React from 'react';
import { Pressable, View } from 'react-native';
import { useI18n } from '../i18n';
import { T } from './kit';
import { useTheme } from './theme';

/** Pazartesi → Pazar */
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function WeekdayChips({ label, value, onChange }: { label: string; value: number[]; onChange: (v: number[]) => void }) {
  const th = useTheme();
  const { t: tr } = useI18n();
  const names = tr('v3.build.weekdaysShort').split(' ');
  return (
    <View style={{ marginTop: 12 }}>
      <T size={13} muted style={{ marginBottom: 6 }}>
        {label}
      </T>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {ORDER.map((day, i) => {
          const on = value.includes(day);
          return (
            <Pressable
              key={day}
              accessibilityRole="checkbox"
              accessibilityLabel={`${label}: ${names[i]}`}
              accessibilityState={{ checked: on }}
              onPress={() => onChange(on ? value.filter((d) => d !== day) : [...value, day].sort((a, b) => a - b))}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 44,
                borderRadius: 10,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: on ? th.primarySoft : th.surfaceAlt,
                borderWidth: 1,
                borderColor: on ? th.primary : th.border,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <T size={12} weight={on ? '700' : '500'} color={on ? th.primary : undefined}>
                {names[i]}
              </T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
