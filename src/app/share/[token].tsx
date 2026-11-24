import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, Lock } from 'lucide-react-native';
import React, { useMemo } from 'react';
import { View } from 'react-native';
import { findShiftPreset, getSectorTemplate } from '../../config/sectorTemplates';
import { buildMonthCalendar } from '../../core/calendar';
import { getHolidays } from '../../core/holidays';
import { DEFAULT_SETTINGS, MONTHS_TR } from '../../core/types';
import { decodeShareToken } from '../../features/social/shareCodec';
import { useI18n } from '../../i18n';
import { Alert, Header, LinkButton, List, Pill, Screen, T, Title } from '../../ui/kit';
import { radius, useTheme } from '../../ui/theme';

const DOW_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const DOW_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function ShareCalendarScreen() {
  const t = useTheme();
  const router = useRouter();
  const { locale, t: tr } = useI18n();
  const params = useLocalSearchParams<{ token?: string }>();
  const rawToken = typeof params.token === 'string' ? params.token : '';

  const snapshot = useMemo(() => decodeShareToken(rawToken), [rawToken]);
  const template = useMemo(() => getSectorTemplate(snapshot?.templateId), [snapshot?.templateId]);

  const calendar = useMemo(() => {
    if (!snapshot) return null;
    const holidays = getHolidays(snapshot.year, { added: [], removed: [] });
    return buildMonthCalendar(snapshot.year, snapshot.month, holidays, DEFAULT_SETTINGS, {});
  }, [snapshot]);

  const gridCells = useMemo(() => {
    if (!calendar) return [];
    const firstDow = calendar.days[0]?.dow ?? 1;
    const leadingBlanks = (firstDow + 6) % 7;
    const cells: (typeof calendar.days[number] | null)[] = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push(null);
    for (const d of calendar.days) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calendar]);

  const dowHeaders = locale === 'en' ? DOW_EN : DOW_TR;

  return (
    <Screen>
      <Header
        left={<LinkButton title="VardiyaPro" icon={<ArrowLeft size={16} strokeWidth={1.5} color={t.primary} />} onPress={() => router.navigate('/')} />}
      />
      <Title size={26}>{snapshot ? snapshot.label : tr('social.shareReadOnlyTitle')}</Title>
      {!snapshot || !calendar ? (
        <Alert tone="bad">{tr('social.shareInvalid')}</Alert>
      ) : (
        <List padded style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <T size={17} weight="900">
              {MONTHS_TR[snapshot.month - 1]} {snapshot.year}
            </T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Lock size={13} color={t.textMuted} />
              <Pill tone="accent">{tr('social.shareReadOnlyTitle')}</Pill>
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: 4 }}>
            {dowHeaders.map((label, idx) => (
              <View key={label} style={{ flex: 1, alignItems: 'center', paddingVertical: 4 }}>
                <T size={11.5} weight="800" color={idx >= 5 ? t.primary : t.textMuted}>
                  {label}
                </T>
              </View>
            ))}
          </View>

          <View style={{ gap: 5 }}>
            {Array.from({ length: gridCells.length / 7 }).map((_, rowIdx) => (
              <View key={rowIdx} style={{ flexDirection: 'row', gap: 5 }}>
                {gridCells.slice(rowIdx * 7, rowIdx * 7 + 7).map((dayInfo, colIdx) => {
                  if (!dayInfo) {
                    return <View key={`e-${rowIdx}-${colIdx}`} style={{ flex: 1, minHeight: 54 }} />;
                  }
                  const entry = snapshot.days[String(dayInfo.day)];
                  const preset = entry ? findShiftPreset(template, entry[0]) : null;
                  const note = snapshot.showNotes ? entry?.[1] : undefined;
                  const isWeekend = dayInfo.dow === 0 || dayInfo.dow === 6;

                  return (
                    <View
                      key={dayInfo.date}
                      style={{
                        flex: 1,
                        minHeight: 54,
                        borderRadius: radius.sm,
                        padding: 5,
                        borderWidth: 1,
                        borderColor: preset ? preset.color : t.border,
                        backgroundColor: preset ? preset.color : isWeekend ? t.weekendCol : t.surfaceAlt,
                        justifyContent: 'space-between',
                      }}
                    >
                      <T size={12} weight="800" color={preset ? preset.textColor : t.text}>
                        {dayInfo.day}
                      </T>
                      {preset ? (
                        <View style={{ alignItems: 'center' }}>
                          <T size={11.5} weight="900" color={preset.textColor} numberOfLines={1}>
                            {tr(preset.shortLabelKey)}
                          </T>
                          {note ? (
                            <T size={9} color={preset.textColor} numberOfLines={1}>
                              {note}
                            </T>
                          ) : null}
                        </View>
                      ) : (
                        <T size={10} color={t.textMuted} style={{ textAlign: 'center', opacity: 0.4 }}>
                          ·
                        </T>
                      )}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </List>
      )}
    </Screen>
  );
}
