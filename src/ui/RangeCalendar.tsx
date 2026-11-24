import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react-native';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { daysInMonth, dow, iso, nextMonth, prevMonth } from '../core/dates';
import { DateRange, ISODate, MONTHS_TR } from '../core/types';
import { IconBtn, T } from './kit';
import { useTheme } from './theme';

export function formatRange(r: DateRange): string {
  const f = (d: ISODate) => {
    const [y, m, dd] = d.split('-').map(Number);
    return `${dd} ${MONTHS_TR[m - 1].charAt(0)}${MONTHS_TR[m - 1].slice(1).toLocaleLowerCase('tr')} ${y}`;
  };
  return r.start === r.end ? f(r.start) : `${f(r.start)} – ${f(r.end)}`;
}

/**
 * Tarih aralığı seçici: bir güne basınca başlangıç, ikinci basışta bitiş seçilir ve
 * aralık listeye eklenir. Aynı güne iki kez basmak tek günlük aralık ekler.
 */
export function RangeCalendar({
  ranges,
  onChange,
  initialYear,
  initialMonth,
  color,
  disabled,
}: {
  ranges: DateRange[];
  onChange: (r: DateRange[]) => void;
  initialYear: number;
  initialMonth: number;
  color?: string;
  disabled?: boolean;
}) {
  const t = useTheme();
  const c = color ?? t.primary;
  const [ym, setYm] = useState({ year: initialYear, month: initialMonth });
  const [pending, setPending] = useState<ISODate | null>(null);
  const n = daysInMonth(ym.year, ym.month);
  const lead = (dow(iso(ym.year, ym.month, 1)) + 6) % 7; // Pazartesi başlangıç
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const selected = (d: ISODate) => ranges.some((r) => d >= r.start && d <= r.end);

  const tap = (d: ISODate) => {
    if (disabled) return;
    if (!pending) return setPending(d);
    const start = d < pending ? d : pending;
    const end = d < pending ? pending : d;
    onChange([...ranges, { start, end }].sort((a, b) => (a.start < b.start ? -1 : 1)));
    setPending(null);
  };

  return (
    <View style={{ gap: 10, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <IconBtn label="Önceki ay" onPress={() => setYm(prevMonth(ym.year, ym.month))}>
          <ChevronLeft size={16} color={t.text} />
        </IconBtn>
        <T weight="800">
          {MONTHS_TR[ym.month - 1]} {ym.year}
        </T>
        <IconBtn label="Sonraki ay" onPress={() => setYm(nextMonth(ym.year, ym.month))}>
          <ChevronRight size={16} color={t.text} />
        </IconBtn>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map((x) => (
          <Text key={x} style={{ flex: 1, textAlign: 'center', color: t.textMuted, fontSize: 11, fontWeight: '700' }}>
            {x}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((d, i) => {
          if (d === null) return <View key={i} style={{ width: `${100 / 7}%`, height: 38 }} />;
          const date = iso(ym.year, ym.month, d);
          const on = selected(date);
          const pend = pending === date;
          const we = i % 7 >= 5;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${d} ${MONTHS_TR[ym.month - 1]}`}
              accessibilityState={{ selected: on }}
              onPress={() => tap(date)}
              style={{ width: `${100 / 7}%`, height: 38, padding: 2 }}
            >
              <View
                style={{
                  flex: 1,
                  borderRadius: 9,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: on ? c : we ? t.weekendCol : 'transparent',
                  borderWidth: pend ? 2 : 0,
                  borderColor: c,
                }}
              >
                <Text style={{ color: on ? '#FFFFFF' : t.text, fontWeight: on || pend ? '800' : '500', fontSize: 13 }}>{d}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <T size={11.5} muted>
        {pending ? 'Bitiş gününü seçin (tek gün için aynı güne tekrar basın).' : 'Başlangıç gününe basın, sonra bitiş gününü seçin.'}
      </T>
      {ranges.map((r, i) => (
        <View key={r.start + r.end + i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.surfaceAlt, borderRadius: 10, paddingLeft: 12, paddingRight: 4, paddingVertical: 4 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c }} />
          <T style={{ flex: 1 }} size={13} weight="600">
            {formatRange(r)}
          </T>
          <Pressable accessibilityRole="button" accessibilityLabel={`${formatRange(r)} sil`} disabled={disabled} onPress={() => onChange(ranges.filter((_, j) => j !== i))} style={{ padding: 8 }}>
            <Trash2 size={16} color={t.danger} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}
