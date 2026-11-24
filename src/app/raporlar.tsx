import { useFocusEffect } from 'expo-router';
import { ChevronDown, ChevronRight, FileSpreadsheet, FileText } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { MONTHS_TR, PersonStats } from '../core/types';
import { exportExcel, exportPdf } from '../export/actions';
import { repository } from '../data';
import type { MonthPlanSummary } from '../data';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, Empty, Notice, Screen, Segmented, StatTile, T } from '../ui/kit';
import { MonthSwitcher } from '../ui/MonthSwitcher';
import { PayrollCalculatorView } from '../ui/PayrollCalculatorView';
import { OvertimeChart } from '../ui/ScheduleParts';
import { radius, space, useLayout, useTheme } from '../ui/theme';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (n: number) => (Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',')) : '0');

interface Col {
  key: string;
  label: string;
  width: number;
  num: boolean;
  get: (p: PersonStats) => number | string;
}

const COLS: Col[] = [
  { key: 'name', label: 'Personel', width: 160, num: false, get: (p) => p.name },
  { key: 'nobetCount', label: 'Nöbet sayısı', width: 92, num: true, get: (p) => p.nobetCount },
  { key: 'nobetHours', label: 'Nöbet saati', width: 92, num: true, get: (p) => p.nobetHours },
  { key: 'mesaiCount', label: 'Mesai sayısı', width: 92, num: true, get: (p) => p.mesaiCount },
  { key: 'mesaiHours', label: 'Mesai saati', width: 92, num: true, get: (p) => p.mesaiHours },
  { key: 'overtime', label: 'Fazla mesai', width: 92, num: true, get: (p) => p.overtime },
  { key: 'deficit', label: 'Çalışma eksiği', width: 100, num: true, get: (p) => p.deficit },
  { key: 'weekendHours', label: 'Hafta sonu çalışma (saat)', width: 120, num: true, get: (p) => p.weekendHours },
  { key: 'holidayHours', label: 'Resmî tatil çalışma (saat)', width: 120, num: true, get: (p) => p.holidayHours },
  { key: 'totalHours', label: 'Toplam fiilî çalışma', width: 110, num: true, get: (p) => p.totalHours },
  { key: 'baseTarget', label: 'Normal hedef', width: 92, num: true, get: (p) => p.baseTarget },
  { key: 'leaveDays', label: 'Yıllık izin (gün)', width: 100, num: true, get: (p) => p.leaveDays },
  { key: 'target', label: 'Düzeltilmiş hedef', width: 110, num: true, get: (p) => p.target },
  { key: 'freeDays', label: 'Boş gün', width: 80, num: true, get: (p) => p.freeDays },
  { key: 'gunAsiriCount', label: 'Gün aşırı nöbet', width: 100, num: true, get: (p) => p.gunAsiriCount },
  { key: 'restThenMesaiCount', label: 'Nöbet-boş-mesai', width: 110, num: true, get: (p) => p.restThenMesaiCount ?? 0 },
];

const STATUS_TR: Record<MonthPlanSummary['status'], string> = {
  empty: 'Boş',
  generated: 'Oluşturuldu',
  edited: 'Düzenlendi',
  infeasible: 'Oluşturulamadı',
};

function fmtDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function RaporlarScreen() {
  const app = useApp();
  if (app.roleMode === 'individual') {
    return <PayrollCalculatorView />;
  }
  return <ManagerRaporlarScreen />;
}

function ManagerRaporlarScreen() {
  const t = useTheme();
  const app = useApp();
  const { isWide } = useLayout();
  const stats = app.stats;
  const hasSchedule = !!app.plan.cells && !!stats;

  const [view, setView] = useState<'table' | 'cards'>(isWide ? 'table' : 'cards');
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'name', dir: 'asc' });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [archive, setArchive] = useState<MonthPlanSummary[]>([]);
  const [archiveErr, setArchiveErr] = useState<string | null>(null);

  const planStatus = app.plan.status;
  const planStamp = app.plan.generatedAt;
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      repository
        .listMonthPlans()
        .then((l) => {
          if (!alive) return;
          setArchive(l.slice().sort((a, b) => (a.id < b.id ? 1 : -1)));
          setArchiveErr(null);
        })
        .catch((e) => {
          if (alive) setArchiveErr(errMsg(e));
        });
      return () => {
        alive = false;
      };
      // planStatus/planStamp: çizelge değişince arşivi yenile
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [planStatus, planStamp]),
  );

  const rows = useMemo(() => {
    const list = (stats?.persons ?? []).slice();
    const col = COLS.find((c) => c.key === sort.key) ?? COLS[0];
    list.sort((a, b) => {
      const x = col.get(a);
      const y = col.get(b);
      const r = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y), 'tr') : x - y;
      return sort.dir === 'asc' ? r : -r;
    });
    return list;
  }, [stats, sort]);

  const doExport = async (kind: 'xlsx' | 'pdf') => {
    if (!app.plan.cells || !stats) return;
    setMsg(null);
    setBusy(kind);
    try {
      const args = { cal: app.calendar, staff: app.planStaff, cells: app.plan.cells, stats, settings: app.settings };
      if (kind === 'xlsx') {
        const name = await exportExcel(args);
        setMsg({ tone: 'success', text: `Excel dosyası hazırlandı: ${name}` });
      } else {
        await exportPdf(args);
        setMsg({ tone: 'success', text: 'PDF raporu hazırlandı. Açılan pencerede "PDF olarak kaydet" seçeneğini kullanın.' });
      }
    } catch (e) {
      setMsg({ tone: 'danger', text: errMsg(e) });
    } finally {
      setBusy(null);
    }
  };

  const sortBy = (key: string) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));

  const tableWidth = COLS.reduce((n, c) => n + c.width, 0);

  return (
    <Screen
      title="Raporlar"
      subtitle="Fazla mesai, çalışma saatleri ve geçmiş aylar"
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <MonthSwitcher />
          <Button
            title="Excel'e Aktar"
            variant="secondary"
            icon={<FileSpreadsheet size={16} color={t.text} />}
            disabled={!hasSchedule || busy !== null}
            loading={busy === 'xlsx'}
            onPress={() => doExport('xlsx')}
          />
          <Button
            title="PDF'e Aktar"
            variant="secondary"
            icon={<FileText size={16} color={t.text} />}
            disabled={!hasSchedule || busy !== null}
            loading={busy === 'pdf'}
            onPress={() => doExport('pdf')}
          />
        </View>
      }
    >
      {!hasSchedule ? (
        <Notice tone="info" title="Çizelge yok">
          <T size={13}>Dışa aktarma ve raporlar için bu ay önce Ana Ekran veya Çizelge sayfasından çizelge oluşturun.</T>
        </Notice>
      ) : null}
      {msg ? (
        <Notice tone={msg.tone}>
          <T size={13}>{msg.text}</T>
        </Notice>
      ) : null}

      <OvertimeChart />

      {stats ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <StatTile label="Fazla mesai — en az" value={`${fmt(stats.overtimeMin)} sa`} />
          <StatTile label="Fazla mesai — en çok" value={`${fmt(stats.overtimeMax)} sa`} />
          <StatTile label="Fazla mesai — fark" value={`${fmt(stats.overtimeRange)} sa`} tone={stats.overtimeRange > 8 ? t.warning : undefined} />
          <StatTile label="Fazla mesai — ortalama" value={`${fmt(stats.overtimeMean)} sa`} />
          <StatTile label="Standart sapma" value={fmt(stats.overtimeStd)} />
          <StatTile label="Toplam nöbet" value={stats.totalNobet} />
          <StatTile label="Toplam mesai" value={stats.totalMesai} />
          <StatTile label="Gün aşırı nöbet" value={stats.gunAsiriTotal} tone={stats.gunAsiriTotal > 0 ? t.danger : undefined} />
        </View>
      ) : null}

      {!stats ? (
        <Empty title="Rapor yok" text="Bu ay için çizelge oluşturulunca personel bazlı rapor burada görünür." />
      ) : (
        <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <T size={16} weight="800">
              Personel bazlı ayrıntı
            </T>
            <Segmented<'table' | 'cards'>
              value={view}
              onChange={setView}
              options={[
                { value: 'table', label: 'Tablo' },
                { value: 'cards', label: 'Kartlar' },
              ]}
            />
          </View>

          {view === 'table' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator>
              <View style={{ width: tableWidth, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, overflow: 'hidden' }}>
                <View style={{ flexDirection: 'row', backgroundColor: t.primarySoft }}>
                  {COLS.map((c) => {
                    const on = sort.key === c.key;
                    return (
                      <Pressable
                        key={c.key}
                        accessibilityRole="button"
                        accessibilityLabel={`${c.label} sütununa göre sırala`}
                        onPress={() => sortBy(c.key)}
                        style={{ width: c.width, padding: 8, justifyContent: 'center' }}
                      >
                        <Text style={{ color: t.primary, fontWeight: '800', fontSize: 11.5, textAlign: c.num ? 'right' : 'left' }}>
                          {c.label}
                          {on ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {rows.map((p, i) => (
                  <View key={p.staffId} style={{ flexDirection: 'row', backgroundColor: i % 2 ? t.surfaceAlt : t.surface }}>
                    {COLS.map((c) => {
                      const v = c.get(p);
                      return (
                        <View key={c.key} style={{ width: c.width, padding: 8, justifyContent: 'center' }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              color: c.key === 'overtime' && p.overtime > 0 ? t.warning : c.key === 'deficit' && p.deficit > 0 ? t.danger : t.text,
                              fontSize: 13,
                              fontWeight: c.key === 'name' ? '700' : '500',
                              textAlign: c.num ? 'right' : 'left',
                            }}
                          >
                            {typeof v === 'number' ? fmt(v) : v}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </ScrollView>
          ) : (
            <View style={{ gap: 8 }}>
              {rows.map((p) => {
                const isOpen = !!open[p.staffId];
                return (
                  <View key={p.staffId} style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.md, overflow: 'hidden' }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${p.name} ayrıntılarını ${isOpen ? 'gizle' : 'göster'}`}
                      accessibilityState={{ expanded: isOpen }}
                      onPress={() => setOpen((o) => ({ ...o, [p.staffId]: !o[p.staffId] }))}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: space.md, backgroundColor: t.surfaceAlt }}
                    >
                      {isOpen ? <ChevronDown size={18} color={t.text} /> : <ChevronRight size={18} color={t.text} />}
                      <View style={{ flex: 1, gap: 2 }}>
                        <T weight="800">{p.name}</T>
                        <T size={12} muted>
                          Nöbet {p.nobetCount} · Mesai {p.mesaiCount} · Toplam {fmt(p.totalHours)} sa
                        </T>
                      </View>
                      {p.overtime > 0 ? (
                        <Badge text={`+${fmt(p.overtime)} sa`} color={t.warning} bg={t.surface} />
                      ) : p.deficit > 0 ? (
                        <Badge text={`−${fmt(p.deficit)} sa`} color={t.danger} bg={t.surface} />
                      ) : null}
                    </Pressable>
                    {isOpen ? (
                      <View style={{ padding: space.md, gap: 6 }}>
                        {COLS.slice(1).map((c) => (
                          <View key={c.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                            <T size={12.5} muted style={{ flex: 1 }}>
                              {c.label}
                            </T>
                            <T size={12.5} weight="800">
                              {fmt(Number(c.get(p)))}
                            </T>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </Card>
      )}

      <Card style={{ gap: 10 }}>
        <T size={16} weight="800">
          Geçmiş aylar arşivi
        </T>
        {archiveErr ? (
          <Notice tone="danger">
            <T size={12.5}>{archiveErr}</T>
          </Notice>
        ) : null}
        {archive.length === 0 && !archiveErr ? (
          <T muted size={13}>
            Henüz kayıtlı ay yok.
          </T>
        ) : (
          archive.map((a) => {
            const [y, m] = a.id.split('-').map(Number);
            const current = y === app.year && m === app.month;
            return (
              <Pressable
                key={a.id}
                accessibilityRole="button"
                accessibilityLabel={`${MONTHS_TR[m - 1]} ${y} ayına git`}
                onPress={() => app.setMonth(y, m)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 11,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: current ? t.primary : t.border,
                  backgroundColor: pressed || current ? t.primarySoft : t.surface,
                })}
              >
                <T weight="800" style={{ minWidth: 120 }}>
                  {MONTHS_TR[m - 1]} {y}
                </T>
                <Badge
                  text={STATUS_TR[a.status]}
                  color={a.status === 'infeasible' ? t.danger : a.status === 'empty' ? t.textMuted : t.success}
                  bg={t.surfaceAlt}
                />
                <T size={12} muted style={{ flex: 1, textAlign: 'right' }}>
                  {fmtDateTime(a.generatedAt)}
                </T>
              </Pressable>
            );
          })
        )}
      </Card>
    </Screen>
  );
}
