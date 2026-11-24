import { useRouter } from 'expo-router';
import { FileSpreadsheet, FileText, Lock, Send, Sparkles, Trash2 } from 'lucide-react-native';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import type { Cell, DayInfo, Staff } from '../core/types';
import { DOW_TR_SHORT, MONTHS_TR } from '../core/types';
import { exportExcel, exportPdf } from '../export/actions';
import { useI18n } from '../i18n';
import { useApp } from '../store/AppContext';
import { Button, Card, Empty, Notice, Screen, Sheet, T } from '../ui/kit';
import { MonthSwitcher } from '../ui/MonthSwitcher';
import { CoachSocialView } from '../ui/CoachSocialView';
import { PublishTeamSheet } from '../ui/PublishTeamSheet';
import { CellEditorSheet, fmtH, fmtSigned, GenerationOverlay, Legend, PlanAlerts } from '../ui/ScheduleParts';
import type { Theme } from '../ui/theme';
import { CELL_LABEL, CELL_SHORT, useLayout, useTheme } from '../ui/theme';

const ROW_H = 44;
const HEAD_H = 52;
const DAY_W = 40;
const STAT_W = 62;
const STAT_HEADS = ['Nöbet', 'Mesai', 'Saat', 'Fazla/Eksik', 'Boş'];

function colBg(d: DayInfo, t: Theme): string | undefined {
  if (d.kind === 'saturday' || d.kind === 'sunday' || d.kind === 'holiday') return t.weekendCol;
  if (d.kind === 'halfHoliday') return t.halfCol;
  return undefined;
}

/* ---------------- Satır bileşenleri (memo) ---------------- */

interface RowProps {
  staff: Staff;
  row: Record<number, Cell> | undefined;
  days: DayInfo[];
  t: Theme;
  monthName: string;
  onOpen: (staffId: string, day: number) => void;
  times: { nobetStart: string; mesaiStart: string; mesaiEnd: string };
}

const StaffRow = React.memo(function StaffRow({ staff, row, days, t, monthName, onOpen, times }: RowProps) {
  return (
    <View style={{ flexDirection: 'row', height: ROW_H }}>
      {days.map((d) => {
        const c = row?.[d.day];
        const type = c?.t ?? 'BOS';
        const prevNobet = d.day > 1 && row?.[d.day - 1]?.t === 'NOBET';
        const isN = type === 'NOBET';
        const colors = t.cell[type];
        return (
          <View
            key={d.day}
            style={{
              width: DAY_W,
              height: ROW_H,
              backgroundColor: colBg(d, t),
              borderRightWidth: 1,
              borderBottomWidth: 1,
              borderColor: t.border,
              justifyContent: 'center',
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${staff.name}, ${d.day} ${monthName}: ${CELL_LABEL[type]}${c?.locked ? ', kilitli' : ''}`}
              onPress={() => onOpen(staff.id, d.day)}
              style={{
                height: 32,
                marginLeft: isN ? 3 : type === 'DINLENME' && prevNobet ? 0 : 3,
                marginRight: isN ? 0 : 3,
                borderRadius: 7,
                borderTopRightRadius: isN ? 0 : 7,
                borderBottomRightRadius: isN ? 0 : 7,
                borderTopLeftRadius: type === 'DINLENME' && prevNobet ? 0 : 7,
                borderBottomLeftRadius: type === 'DINLENME' && prevNobet ? 0 : 7,
                backgroundColor: colors.bg,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
              }}
            >
              {type === 'BOS' ? null : (
                <T size={9} weight="800" color={colors.fg} style={{ textAlign: 'center', lineHeight: 11 }}>
                  {type === 'NOBET'
                    ? `${times.nobetStart}\n${times.nobetStart}`
                    : type === 'MESAI'
                      ? `${times.mesaiStart}\n${times.mesaiEnd}`
                      : CELL_SHORT[type]}
                </T>
              )}
              {c?.locked ? (
                <View style={{ position: 'absolute', top: 1, right: 1 }}>
                  <Lock size={9} color={type === 'BOS' ? t.textMuted : colors.fg} />
                </View>
              ) : null}
            </Pressable>
          </View>
        );
      })}
    </View>
  );
});

const StatsRow = React.memo(function StatsRow({
  vals,
  t,
}: {
  vals: { nobet: number; mesai: number; hours: number; net: number; free: number } | null;
  t: Theme;
}) {
  const cols = vals
    ? [String(vals.nobet), String(vals.mesai), fmtH(vals.hours), fmtSigned(vals.net), String(vals.free)]
    : ['–', '–', '–', '–', '–'];
  return (
    <View style={{ flexDirection: 'row', height: ROW_H }}>
      {cols.map((v, i) => (
        <View
          key={i}
          style={{ width: STAT_W, height: ROW_H, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 1, borderLeftWidth: i === 0 ? 1 : 0, borderColor: t.border }}
        >
          <T size={12.5} weight={i === 3 ? '800' : '600'} color={i === 3 && vals ? (vals.net < 0 ? t.danger : vals.net > 0 ? t.primary : undefined) : undefined}>
            {v}
          </T>
        </View>
      ))}
    </View>
  );
});

function StatsHead({ t }: { t: Theme }) {
  return (
    <View style={{ flexDirection: 'row', height: HEAD_H }}>
      {STAT_HEADS.map((h, i) => (
        <View
          key={h}
          style={{ width: STAT_W, height: HEAD_H, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 1, borderLeftWidth: i === 0 ? 1 : 0, borderColor: t.border, backgroundColor: t.surfaceAlt }}
        >
          <T size={10.5} weight="800" muted style={{ textAlign: 'center' }}>
            {h}
          </T>
        </View>
      ))}
    </View>
  );
}

/* ---------------- Ekran ---------------- */

export default function Cizelge() {
  const app = useApp();
  if (app.roleMode === 'individual') {
    return <CoachSocialView />;
  }
  return <ManagerCizelge />;
}

function ManagerCizelge() {
  const app = useApp();
  const t = useTheme();
  const { t: tr } = useI18n();
  const router = useRouter();
  const [publishOpen, setPublishOpen] = useState(false);
  const { isWide, width } = useLayout();
  const { plan, stats, calendar, settings, planStaff } = app;
  const days = calendar.days;
  const times = useMemo(
    () => ({ nobetStart: settings.nobetStart, mesaiStart: settings.mesaiStart, mesaiEnd: settings.mesaiEnd }),
    [settings.nobetStart, settings.mesaiStart, settings.mesaiEnd],
  );
  const monthName = MONTHS_TR[app.month - 1];
  const nameW = width >= 900 ? 190 : 140;
  const statsFixed = width >= 900;

  const [sel, setSel] = useState<{ staffId: string; day: number } | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const onOpen = useCallback((staffId: string, day: number) => setSel({ staffId, day }), []);
  const closeSheet = useCallback(() => setSel(null), []);

  const statsById = useMemo(() => {
    const m = new Map<string, { nobet: number; mesai: number; hours: number; net: number; free: number }>();
    stats?.persons.forEach((p) => m.set(p.staffId, { nobet: p.nobetCount, mesai: p.mesaiCount, hours: p.totalHours, net: p.net, free: p.freeDays }));
    return m;
  }, [stats]);

  const counts = useMemo(() => {
    const cells = plan.cells;
    return days.map((d) => {
      let n = 0;
      let m = 0;
      if (cells) {
        for (const s of planStaff) {
          const ty = cells[s.id]?.[d.day]?.t;
          if (ty === 'NOBET') n++;
          else if (ty === 'MESAI') m++;
        }
      }
      return { n, m };
    });
  }, [plan.cells, planStaff, days]);

  const runAction = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ tone: 'success', text });
    } catch (e) {
      setMsg({ tone: 'danger', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const exportArgs = () => {
    if (!plan.cells || !stats) throw new Error('Dışa aktarılacak çizelge yok.');
    return { cal: calendar, staff: planStaff, cells: plan.cells, stats, settings };
  };

  const header = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {app.canEdit ? (
        <Button
          title="YENİDEN OPTİMİZE ET"
          size="sm"
          disabled={!plan.cells || app.generation.running || !!busy}
          icon={<Sparkles size={14} color={t.onPrimary} />}
          onPress={() => runAction('reopt', async () => { await app.generate(true); })}
        />
      ) : null}
      <Button
        title="Excel"
        size="sm"
        variant="secondary"
        disabled={!plan.cells || !!busy}
        loading={busy === 'xlsx'}
        icon={<FileSpreadsheet size={14} color={t.text} />}
        onPress={() => runAction('xlsx', async () => `${await exportExcel(exportArgs())} dosyası hazırlandı.`)}
      />
      {app.canEdit ? (
        <Button
          title={tr('team.publishBtn')}
          size="sm"
          variant="secondary"
          disabled={!plan.cells || !!busy}
          icon={<Send size={14} color={t.primary} />}
          onPress={() => setPublishOpen(true)}
        />
      ) : null}
      <Button
        title="PDF"
        size="sm"
        variant="secondary"
        disabled={!plan.cells || !!busy}
        loading={busy === 'pdf'}
        icon={<FileText size={14} color={t.text} />}
        onPress={() => runAction('pdf', async () => { await exportPdf(exportArgs()); return 'PDF raporu hazırlandı.'; })}
      />
      {app.canEdit ? (
        <Button
          title="Temizle"
          size="sm"
          variant="ghost"
          disabled={!plan.cells || !!busy}
          icon={<Trash2 size={14} color={t.danger} />}
          onPress={() => setClearOpen(true)}
        />
      ) : null}
    </View>
  );

  const hardV = app.violations.filter((v) => v.severity === 'hard');
  const softV = app.violations.filter((v) => v.severity !== 'hard');

  return (
    <Screen title="Çizelge" subtitle={`${settings.unitName} · ${monthName} ${app.year}`} right={<MonthSwitcher />}>
      {msg ? (
        <Notice tone={msg.tone} title={msg.tone === 'success' ? 'Tamamlandı' : 'İşlem başarısız'}>
          <T size={13}>{msg.text}</T>
        </Notice>
      ) : null}
      <PlanAlerts />

      {!plan.cells ? (
        <Empty
          title="Bu ay için çizelge yok"
          text="Çizelgeyi Ana Ekran'daki OTOMATİK ÇİZELGE OLUŞTUR düğmesiyle oluşturabilirsiniz."
          action={<Button title="Ana Ekrana git" onPress={() => router.navigate('/')} />}
        />
      ) : (
        <>
          {header}
          <Card pad={false} style={{ overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row' }}>
              {/* Sabit isim sütunu */}
              <View style={{ width: nameW, borderRightWidth: 1, borderColor: t.border, backgroundColor: t.surface }}>
                <View style={{ height: HEAD_H, justifyContent: 'center', paddingHorizontal: 10, backgroundColor: t.surfaceAlt, borderBottomWidth: 1, borderColor: t.border }}>
                  <T size={12} weight="800" muted>
                    Personel
                  </T>
                </View>
                {planStaff.map((s) => (
                  <View key={s.id} style={{ height: ROW_H, justifyContent: 'center', paddingHorizontal: 10, borderBottomWidth: 1, borderColor: t.border }}>
                    <T size={13} weight="700" numberOfLines={1}>
                      {s.name}
                    </T>
                    {!s.canNobet ? (
                      <T size={10} muted numberOfLines={1}>
                        nöbet tutmaz
                      </T>
                    ) : null}
                  </View>
                ))}
                {(['Nöbetçi', 'Mesai'] as const).map((l) => (
                  <View key={l} style={{ height: 34, justifyContent: 'center', paddingHorizontal: 10, backgroundColor: t.surfaceAlt, borderBottomWidth: 1, borderColor: t.border }}>
                    <T size={11.5} weight="800" numberOfLines={1}>
                      {l} (olan/ihtiyaç)
                    </T>
                  </View>
                ))}
              </View>

              {/* Gün sütunları (yatay kaydırma) */}
              <ScrollView horizontal showsHorizontalScrollIndicator style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 0 }}>
                <View>
                  <View style={{ flexDirection: 'row' }}>
                    <View style={{ flexDirection: 'row', height: HEAD_H }}>
                      {days.map((d) => {
                        const label = `${d.day} ${monthName} ${DOW_TR_SHORT[d.dow]}${d.holiday ? ', ' + d.holiday.name + (d.holiday.half ? ' (yarım gün)' : '') : ''}`;
                        return (
                          <View
                            key={d.day}
                            accessible
                            accessibilityLabel={label}
                            style={{
                              width: DAY_W,
                              height: HEAD_H,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: colBg(d, t) ?? t.surfaceAlt,
                              borderRightWidth: 1,
                              borderBottomWidth: 1,
                              borderColor: t.border,
                            }}
                          >
                            <T size={13} weight="800">
                              {d.day}
                            </T>
                            <T size={10} muted>
                              {DOW_TR_SHORT[d.dow]}
                            </T>
                            {d.holiday ? (
                              <View style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 3, backgroundColor: t.danger }} />
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                    {!statsFixed ? <StatsHead t={t} /> : null}
                  </View>
                  {planStaff.map((s) => (
                    <View key={s.id} style={{ flexDirection: 'row' }}>
                      <StaffRow staff={s} row={plan.cells?.[s.id]} days={days} t={t} monthName={monthName} onOpen={onOpen} times={times} />
                      {!statsFixed ? <StatsRow vals={statsById.get(s.id) ?? null} t={t} /> : null}
                    </View>
                  ))}
                  {(['n', 'm'] as const).map((k) => (
                    <View key={k} style={{ flexDirection: 'row', height: 34 }}>
                      {days.map((d, i) => {
                        const have = counts[i][k];
                        const need = k === 'n' ? d.demand.nobet : d.demand.mesai;
                        const bad = k === 'n' ? have !== need : settings.mesaiDemandMode === 'exact' ? have !== need : have < need;
                        return (
                          <View
                            key={d.day}
                            accessible
                            accessibilityLabel={`${d.day} ${monthName} ${k === 'n' ? 'nöbetçi' : 'mesai'}: ${have}, ihtiyaç ${need}${bad ? ', uyuşmuyor' : ''}`}
                            style={{
                              width: DAY_W,
                              height: 34,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: bad ? t.dangerSoft : colBg(d, t) ?? t.surfaceAlt,
                              borderRightWidth: 1,
                              borderBottomWidth: 1,
                              borderColor: t.border,
                            }}
                          >
                            <T size={11} weight={bad ? '800' : '600'} color={bad ? t.danger : undefined}>
                              {have}/{need}
                            </T>
                          </View>
                        );
                      })}
                      {!statsFixed ? <View style={{ width: STAT_W * 5, height: 34, borderBottomWidth: 1, borderLeftWidth: 1, borderColor: t.border }} /> : null}
                    </View>
                  ))}
                </View>
              </ScrollView>

              {/* Geniş ekranda sabit istatistik sütunları */}
              {statsFixed ? (
                <View>
                  <StatsHead t={t} />
                  {planStaff.map((s) => (
                    <StatsRow key={s.id} vals={statsById.get(s.id) ?? null} t={t} />
                  ))}
                  {[0, 1].map((i) => (
                    <View key={i} style={{ width: STAT_W * 5, height: 34, borderBottomWidth: 1, borderLeftWidth: 1, borderColor: t.border }} />
                  ))}
                </View>
              ) : null}
            </View>
          </Card>
          <T size={12} muted>
            {isWide ? 'Bir hücreye tıklayarak' : 'Bir hücreye dokunarak'} görevi düzenleyebilir, kilitleyebilir veya personel değiştirebilirsiniz. Kırmızı sayılar günlük ihtiyaçla uyuşmayan günleri gösterir.
          </T>

          <Legend />

          <Card style={{ gap: 8 }}>
            <T weight="800">Kural Kontrolü</T>
            {app.violations.length === 0 ? (
              <T size={13} weight="800" color={t.success}>
                Kural ihlali yok
              </T>
            ) : (
              <>
                {hardV.map((v, i) => (
                  <T key={'h' + i} size={12.5} color={t.danger}>
                    • {v.message}
                  </T>
                ))}
                {softV.map((v, i) => (
                  <T key={'s' + i} size={12.5} color={t.warning}>
                    • {v.message}
                  </T>
                ))}
              </>
            )}
          </Card>
        </>
      )}

      <CellEditorSheet visible={!!sel} staffId={sel?.staffId ?? null} day={sel?.day ?? null} onClose={closeSheet} />

      <Sheet
        visible={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Çizelgeyi temizle"
        footer={
          <>
            <Button title="Vazgeç" variant="ghost" onPress={() => setClearOpen(false)} />
            <Button
              title="Evet, temizle"
              variant="danger"
              onPress={() => {
                setClearOpen(false);
                runAction('clear', async () => {
                  await app.clearSchedule();
                  return 'Çizelge temizlendi.';
                });
              }}
            />
          </>
        }
      >
        <T>{monthName} {app.year} çizelgesi (kilitler dahil) silinecek. Bu işlem geri alınamaz.</T>
      </Sheet>

      <PublishTeamSheet visible={publishOpen} onClose={() => setPublishOpen(false)} />

      <GenerationOverlay />
    </Screen>
  );
}
