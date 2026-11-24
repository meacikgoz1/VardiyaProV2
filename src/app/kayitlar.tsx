import { useFocusEffect } from 'expo-router';
import { ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { aggregateAll, aggregateYear, buildHistory, historyYears } from '../core/history';
import type { HistoryRow, MonthHistory } from '../core/history';
import { MONTHS_TR } from '../core/types';
import type { MonthPlan } from '../core/types';
import { repository } from '../data';
import { exportHistoryExcel } from '../export/historyExcel';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, Empty, IconBtn, Notice, Screen, StatTile, T } from '../ui/kit';
import { radius, space, useTheme } from '../ui/theme';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (n: number) => (Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',')) : '0');
const fmtNet = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));

const METRICS: { label: string; get: (r: HistoryRow) => string }[] = [
  { label: 'Nöbet sayısı', get: (r) => fmt(r.nobetCount) },
  { label: 'Nöbet saati', get: (r) => fmt(r.nobetHours) },
  { label: 'Mesai sayısı', get: (r) => fmt(r.mesaiCount) },
  { label: 'Mesai saati', get: (r) => fmt(r.mesaiHours) },
  { label: 'Toplam fiilî saat', get: (r) => fmt(r.totalHours) },
  { label: 'Hedef (saat)', get: (r) => fmt(r.target) },
  { label: 'Fazla mesai / eksik (net)', get: (r) => fmtNet(r.net) },
  { label: 'Yıllık izin (gün)', get: (r) => fmt(r.leaveDays) },
  { label: 'Hafta sonu nöbeti', get: (r) => fmt(r.weekendNobetCount) },
  { label: 'Resmî/özel gün görevi', get: (r) => fmt(r.holidayDutyCount) },
  { label: 'Hafta sonu saati', get: (r) => fmt(r.weekendHours) },
  { label: 'Resmî tatil saati', get: (r) => fmt(r.holidayHours) },
  { label: 'Gün aşırı nöbet', get: (r) => fmt(r.gunAsiriCount) },
];

function PersonCard({ row, showMonths }: { row: HistoryRow; showMonths: boolean }) {
  const t = useTheme();
  return (
    <Card style={{ flexGrow: 1, flexBasis: 280, minWidth: 0, maxWidth: '100%', gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T weight="800" numberOfLines={1}>
            {row.name}
          </T>
          {showMonths ? (
            <T size={11.5} muted>
              {row.months} ay
            </T>
          ) : null}
        </View>
        <Badge
          text={`${fmtNet(row.net)} sa`}
          color={row.net > 0 ? t.warning : row.net < 0 ? t.danger : t.textMuted}
          bg={t.surfaceAlt}
        />
      </View>
      {METRICS.map((m) => (
        <View key={m.label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T size={12.5} muted style={{ flex: 1 }}>
            {m.label}
          </T>
          <T size={12.5} weight="800">
            {m.get(row)}
          </T>
        </View>
      ))}
    </Card>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: on ? t.primary : t.border,
        backgroundColor: on ? t.primarySoft : t.surface,
      }}
    >
      <Text style={{ color: on ? t.primary : t.text, fontWeight: '700', fontSize: 12.5 }}>{label}</Text>
    </Pressable>
  );
}

export default function KayitlarScreen() {
  const t = useTheme();
  const app = useApp();
  const [plans, setPlans] = useState<MonthPlan[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [year, setYear] = useState<number | 'all' | null>(null); // null: henüz seçilmedi → en son yıl
  const [monthId, setMonthId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  // Güncel plan değişince (üretim/düzenleme) yeniden yükle
  const stamp = `${app.plan.id}|${app.plan.status}|${app.plan.generatedAt ?? ''}`;
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        try {
          const list = await repository.listMonthPlans();
          const loaded = await Promise.all(list.map((s) => repository.getMonthPlan(s.id)));
          if (!alive) return;
          setPlans(loaded.filter((p): p is MonthPlan => !!p && !!p.cells));
          setErr(null);
        } catch (e) {
          if (alive) setErr(errMsg(e));
        }
      })();
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stamp]),
  );

  const history = useMemo<MonthHistory[]>(
    () => (plans ? buildHistory(plans, app.settings, app.holidayEdits) : []),
    [plans, app.settings, app.holidayEdits],
  );
  const years = useMemo(() => historyYears(history), [history]);
  const sel: number | 'all' = year ?? (years.length ? years[years.length - 1] : 'all');

  const rows = useMemo(() => (sel === 'all' ? aggregateAll(history) : aggregateYear(history, sel)), [history, sel]);
  const scopeMonths = useMemo(() => (sel === 'all' ? history : history.filter((m) => m.year === sel)), [history, sel]);
  const chosen = scopeMonths.find((m) => m.id === monthId) ?? null;

  const idx = sel === 'all' ? -1 : years.indexOf(sel);
  const stepYear = (dir: -1 | 1) => {
    if (sel === 'all') return;
    const next = years[idx + dir];
    if (next !== undefined) {
      setYear(next);
      setMonthId(null);
    }
  };

  const totals = useMemo(
    () => ({
      nobet: rows.reduce((a, r) => a + r.nobetCount, 0),
      mesai: rows.reduce((a, r) => a + r.mesaiCount, 0),
      hours: rows.reduce((a, r) => a + r.totalHours, 0),
    }),
    [rows],
  );

  const doExport = async () => {
    setMsg(null);
    setBusy(true);
    try {
      const name = await exportHistoryExcel(history, sel === 'all' ? 'TUM_ZAMANLAR' : String(sel));
      setMsg({ tone: 'success', text: `Excel dosyası hazırlandı: ${name}` });
    } catch (e) {
      setMsg({ tone: 'danger', text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title="Kayıtlar"
      subtitle="Yıllara göre personel nöbet, mesai ve izin geçmişi"
      right={
        <Button
          title="Excel'e aktar"
          variant="secondary"
          icon={<FileSpreadsheet size={16} color={t.text} />}
          disabled={history.length === 0 || busy}
          loading={busy}
          onPress={doExport}
        />
      }
    >
      {err ? (
        <Notice tone="danger">
          <T size={12.5}>{err}</T>
        </Notice>
      ) : null}
      {msg ? (
        <Notice tone={msg.tone}>
          <T size={13}>{msg.text}</T>
        </Notice>
      ) : null}

      {plans === null && !err ? (
        <T muted>Kayıtlar yükleniyor…</T>
      ) : history.length === 0 ? (
        <Empty title="Henüz kayıt yok" text="Çizelge oluşturulan aylar burada yıllara göre toplanır. İlk çizelgeyi oluşturunca kayıtlar görünür." />
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <IconBtn label="Önceki yıl" onPress={() => stepYear(-1)} active={false}>
              <ChevronLeft size={18} color={t.text} />
            </IconBtn>
            <T size={18} weight="800" style={{ minWidth: 64, textAlign: 'center' }}>
              {sel === 'all' ? '—' : sel}
            </T>
            <IconBtn label="Sonraki yıl" onPress={() => stepYear(1)} active={false}>
              <ChevronRight size={18} color={t.text} />
            </IconBtn>
            <Chip
              label="Tüm zamanlar"
              on={sel === 'all'}
              onPress={() => {
                setYear(sel === 'all' ? years[years.length - 1] : 'all');
                setMonthId(null);
              }}
            />
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <StatTile label="Kayıtlı ay" value={scopeMonths.length} />
            <StatTile label="Toplam nöbet" value={totals.nobet} />
            <StatTile label="Toplam mesai" value={totals.mesai} />
            <StatTile label="Toplam fiilî saat" value={fmt(totals.hours)} />
          </View>

          <T size={16} weight="800">
            {sel === 'all' ? 'Tüm zamanlar — personel toplamları' : `${sel} — personel toplamları`}
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {rows.map((r) => (
              <PersonCard key={r.staffId} row={r} showMonths />
            ))}
          </View>

          <Card style={{ gap: 10 }}>
            <T size={16} weight="800">
              Aylık döküm
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {scopeMonths.map((m) => (
                <Chip
                  key={m.id}
                  label={`${MONTHS_TR[m.month - 1].slice(0, 3)}${sel === 'all' ? ` ${m.year}` : ''}`}
                  on={chosen?.id === m.id}
                  onPress={() => setMonthId(chosen?.id === m.id ? null : m.id)}
                />
              ))}
            </View>
            {!chosen ? (
              <T size={12.5} muted>
                Bir ay seçince o ayın personel değerleri görünür.
              </T>
            ) : null}
          </Card>

          {chosen ? (
            <>
              <T size={16} weight="800">
                {MONTHS_TR[chosen.month - 1]} {chosen.year}
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
                {chosen.rows.map((r) => (
                  <PersonCard key={r.staffId} row={r} showMonths={false} />
                ))}
              </View>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}
