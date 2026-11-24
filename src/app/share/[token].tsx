/**
 * Herkese açık, salt-okunur çizelge (giriş gerekmez). Veri yalnızca `get_shared_schedule(token)`
 * RPC'sinden gelir: görünen isimler + opak anahtarlarla hücreler; iç kimlik veya ayar sızmaz.
 * İptal edilmiş / süresi dolmuş / yayından kaldırılmış linkte boş döner.
 */
import { useLocalSearchParams } from 'expo-router';
import { Lock } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { daysInMonth } from '../../core/dates';
import type { CellType, Cells } from '../../core/types';
import { useI18n } from '../../i18n';
import { getSupabaseClient } from '../../lib/supabase';
import { fmtMonthYear, fmtWeekdayShort } from '../../ui/format';
import { Alert, ICON, List, LogoMark, Muted, Pill, Screen, T, Title } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

interface Shared {
  unit_name: string;
  year: number;
  month: number;
  published_at: string | null;
  cells: Cells;
  members: { key: string; display_name: string; short_code: string | null }[];
}

const TOKEN_RE = /^[0-9a-f]{32,128}$/i;
const NAME_W = 104;
const COL = 34;
const ROW_H = 40;
const SHOWN: CellType[] = ['NOBET', 'MESAI', 'DINLENME', 'IZIN'];

export default function SharedScheduleScreen() {
  const th = useTheme();
  const { t: tr } = useI18n();
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === 'string' ? params.token : '';
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'invalid' } | { kind: 'ok'; data: Shared }>({ kind: 'loading' });

  useEffect(() => {
    const db = getSupabaseClient();
    if (!db || !TOKEN_RE.test(token)) {
      setState({ kind: 'invalid' });
      return;
    }
    let alive = true;
    setState({ kind: 'loading' });
    void db.rpc('get_shared_schedule', { p_token: token }).then(({ data, error }) => {
      if (!alive) return;
      const row = Array.isArray(data) ? (data[0] as Shared | undefined) : undefined;
      setState(error || !row ? { kind: 'invalid' } : { kind: 'ok', data: row });
    });
    return () => {
      alive = false;
    };
  }, [token]);

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, marginBottom: 20 }}>
        <LogoMark size={28} />
        <T size={15} weight="700">
          VardiyaPro
        </T>
      </View>
      {state.kind === 'loading' ? (
        <ActivityIndicator color={th.textMuted} />
      ) : state.kind === 'invalid' ? (
        <>
          <Title size={24}>{tr('v3.shared.invalidTitle')}</Title>
          <Alert tone="info">{tr('v3.shared.invalidText')}</Alert>
        </>
      ) : (
        <SharedGrid data={state.data} />
      )}
    </Screen>
  );

}

function SharedGrid({ data }: { data: Shared }) {
  const th = useTheme();
  const { t: tr, locale: l } = useI18n();
  const n = daysInMonth(data.year, data.month);
  const days = Array.from({ length: n }, (_, i) => i + 1);
  return (
    <>
      <Title size={26}>{data.unit_name}</Title>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: -12, marginBottom: 16, flexWrap: 'wrap' }}>
        <T size={15} weight="600" tabular>
          {fmtMonthYear(data.year, data.month, l)}
        </T>
        <Pill tone="neutral" icon={<Lock size={12} strokeWidth={ICON} color={th.textMuted} />}>
          {tr('v3.shared.readOnly')}
        </Pill>
      </View>
      <List style={{ flexDirection: 'row', overflow: 'hidden' }}>
        <View style={{ width: NAME_W, borderRightWidth: 1, borderRightColor: th.border }}>
          <View style={{ height: ROW_H, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: th.border }} />
          {data.members.map((m) => (
            <View key={m.key} style={{ height: ROW_H, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: th.border }}>
              <T size={13} weight="600" numberOfLines={1}>
                {m.display_name}
              </T>
            </View>
          ))}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View>
            <View style={{ flexDirection: 'row', height: ROW_H, borderBottomWidth: 1, borderBottomColor: th.border }}>
              {days.map((d) => (
                <View key={d} style={{ width: COL, alignItems: 'center', justifyContent: 'center' }}>
                  <T size={10} muted>
                    {fmtWeekdayShort(data.year, data.month, d, l)}
                  </T>
                  <T size={12} weight="600" tabular>
                    {d}
                  </T>
                </View>
              ))}
            </View>
            {data.members.map((m) => (
              <View key={m.key} style={{ flexDirection: 'row', height: ROW_H, borderBottomWidth: 1, borderBottomColor: th.border }}>
                {days.map((d) => {
                  const type = data.cells[m.key]?.[d]?.t;
                  const c = type && SHOWN.includes(type) ? th.cell[type] : null;
                  return (
                    <View key={d} style={{ width: COL, alignItems: 'center', justifyContent: 'center' }}>
                      {c && type ? (
                        <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
                          <T size={12} weight="700" color={c.fg}>
                            {tr(`v3.letter.${type}`)}
                          </T>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      </List>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Pill tone="nobet">{`${tr('v3.letter.NOBET')} · ${tr('v3.cell.NOBET')}`}</Pill>
        <Pill tone="mesai">{`${tr('v3.letter.MESAI')} · ${tr('v3.cell.MESAI')}`}</Pill>
        <Pill tone="rest">{`${tr('v3.letter.DINLENME')} · ${tr('v3.cell.DINLENME')}`}</Pill>
        <Pill tone="neutral">{`${tr('v3.letter.IZIN')} · ${tr('v3.cell.IZIN')}`}</Pill>
      </View>
      <Muted style={{ marginTop: 14 }}>{tr('v3.shared.footer')}</Muted>
    </>
  );
}
