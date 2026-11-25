/**
 * Tarih aralığı seçici: yazmak yerine takvimden seçilir. İlk dokunuş başlangıç, ikinci dokunuş bitiş
 * (tek gün için aynı güne iki kez dokun ya da yalnız başlangıcı seç). Ay okla değiştirilir.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { iso } from '../core/dates';
import { useI18n } from '../i18n';
import { fmtDayLong, fmtMonth } from './format';
import { ICON, MonthGrid, T } from './kit';
import { useTheme } from './theme';

export interface DateRangeValue {
  start: string | null;
  end: string | null;
}

export function DateRangePicker({
  value,
  onChange,
  color,
  initialYear,
  initialMonth,
}: {
  value: DateRangeValue;
  onChange: (v: DateRangeValue) => void;
  color?: string;
  initialYear?: number;
  initialMonth?: number;
}) {
  const th = useTheme();
  const { t: tr, locale } = useI18n();
  const now = new Date();
  const [ym, setYm] = useState({ y: initialYear ?? now.getFullYear(), m: initialMonth ?? now.getMonth() + 1 });
  const dim = new Date(ym.y, ym.m, 0).getDate();
  const firstDow = new Date(ym.y, ym.m - 1, 1).getDay();
  const lo = value.start;
  const hi = value.end ?? value.start;
  const selected: number[] = [];
  for (let d = 1; d <= dim; d++) {
    const s = iso(ym.y, ym.m, d);
    if (lo && hi && s >= lo && s <= hi) selected.push(d);
  }
  const go = (n: number) =>
    setYm((c) => {
      const t = c.m - 1 + n;
      return { y: c.y + Math.floor(t / 12), m: ((t % 12) + 12) % 12 + 1 };
    });
  const tap = (d: number) => {
    const s = iso(ym.y, ym.m, d);
    if (!value.start || value.end) onChange({ start: s, end: null });
    else if (s < value.start) onChange({ start: s, end: value.start });
    else onChange({ start: value.start, end: s });
  };
  const arrow = (dir: -1 | 1, label: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => go(dir)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      {dir < 0 ? <ChevronLeft size={22} strokeWidth={ICON} color={th.text} /> : <ChevronRight size={22} strokeWidth={ICON} color={th.text} />}
    </Pressable>
  );
  const sp = lo ? lo.split('-').map(Number) : null;
  const ep = hi ? hi.split('-').map(Number) : null;
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {arrow(-1, tr('v3.team.prevMonth'))}
        <T size={16} weight="600">
          {fmtMonth(ym.y, ym.m, locale)}
        </T>
        {arrow(1, tr('v3.team.nextMonth'))}
      </View>
      <MonthGrid
        firstDow={firstDow}
        daysInMonth={dim}
        selected={selected}
        selectedColor={color}
        onToggle={tap}
        dayLabel={(d) => fmtDayLong(ym.y, ym.m, d, locale)}
        weekdayLabels={tr('v3.build.weekdaysShort').split(' ')}
      />
      <T size={14} muted tabular style={{ marginTop: 6, minHeight: 20 }}>
        {!sp
          ? tr('v3.team.pickRangeHint')
          : !value.end || (lo === hi)
            ? fmtDayLong(sp[0], sp[1], sp[2], locale)
            : `${fmtDayLong(sp[0], sp[1], sp[2], locale)} – ${fmtDayLong(ep![0], ep![1], ep![2], locale)}`}
      </T>
    </View>
  );
}
