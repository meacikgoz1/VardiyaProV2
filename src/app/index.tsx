import { useRouter } from 'expo-router';
import { Briefcase, CalendarCheck, Clock, Flag, Moon, Plane, Sparkles, Users, Wand2 } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import type { DayInfo, DayKind } from '../core/types';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, Empty, FadeIn, Notice, Screen, Sheet, StatTile, Stepper, T } from '../ui/kit';
import { IndividualCalendarView } from '../ui/IndividualCalendarView';
import { MonthSwitcher } from '../ui/MonthSwitcher';
import {
  DOW_TR_FULL,
  fmtH,
  GenerationOverlay,
  OvertimeChart,
  PlanAlerts,
  ResultSummary,
} from '../ui/ScheduleParts';
import { useTheme } from '../ui/theme';

const STATUS_TR: Record<string, string> = {
  empty: 'Oluşturulmadı',
  generated: 'Oluşturuldu',
  edited: 'Elle düzenlendi',
  infeasible: 'Oluşturulamadı',
};

const KIND_TR: Record<DayKind, string> = {
  weekday: 'Hafta içi',
  saturday: 'Cumartesi',
  sunday: 'Pazar',
  holiday: 'Resmî tatil',
  halfHoliday: 'Yarım gün tatil',
};

function fmtDate(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return '';
  }
}

function DemandRow({ d, canEdit, onChange }: { d: DayInfo; canEdit: boolean; onChange: (day: number, nobet: number, mesai: number) => void }) {
  const t = useTheme();
  const dd = d.date.slice(8, 10) + '.' + d.date.slice(5, 7);
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: 12,
        padding: 10,
        gap: 8,
        backgroundColor: d.kind === 'halfHoliday' ? t.halfCol : d.kind === 'weekday' ? undefined : t.weekendCol,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <T weight="800">
          {dd} {DOW_TR_FULL[d.dow]}
        </T>
        <Badge text={KIND_TR[d.kind]} color={t.primary} bg={t.surface} />
        {d.holiday?.tentative ? <Badge text="tahmini" color={t.warning} bg={t.surface} /> : null}
      </View>
      {d.holiday ? (
        <T size={12.5} muted>
          {d.holiday.name}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18 }}>
        <View style={{ gap: 4 }}>
          <T size={12} weight="700" muted>
            Nöbet
          </T>
          {canEdit ? (
            <Stepper label={`${dd} nöbet`} value={d.demand.nobet} max={20} onChange={(v) => onChange(d.day, v, d.demand.mesai)} />
          ) : (
            <T weight="800">{d.demand.nobet}</T>
          )}
        </View>
        <View style={{ gap: 4 }}>
          <T size={12} weight="700" muted>
            Mesai
          </T>
          {canEdit ? (
            <Stepper label={`${dd} mesai`} value={d.demand.mesai} max={30} onChange={(v) => onChange(d.day, d.demand.nobet, v)} />
          ) : (
            <T weight="800">{d.demand.mesai}</T>
          )}
        </View>
      </View>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
      <T size={13} muted style={{ flexShrink: 1 }}>{label}</T>
      <T size={13} weight="700">{value}</T>
    </View>
  );
}

export default function AnaEkran() {
  const app = useApp();
  if (app.roleMode === 'individual') {
    return <IndividualCalendarView />;
  }
  return <ManagerAnaEkran />;
}

function ManagerAnaEkran() {
  const app = useApp();
  const t = useTheme();
  const router = useRouter();
  const { plan, stats, calendar, settings } = app;
  const [sheet, setSheet] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hasPlan = !!plan.cells;
  const nobetCapable = app.activeStaff.filter((s) => s.canNobet).length;

  const leaveCount = useMemo(() => {
    const first = calendar.days[0]?.date;
    const last = calendar.days[calendar.days.length - 1]?.date;
    if (!first || !last) return 0;
    return app.activeStaff.filter((s) => s.leaves.some((r) => r.start <= last && r.end >= first)).length;
  }, [app.activeStaff, calendar]);

  const monthLeaves = useMemo(() => {
    const first = calendar.days[0]?.date;
    const last = calendar.days[calendar.days.length - 1]?.date;
    const out: { name: string; text: string }[] = [];
    if (!first || !last) return out;
    const fmt = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
    for (const s of app.activeStaff) {
      for (const r of s.leaves) if (r.start <= last && r.end >= first) out.push({ name: s.name, text: `İzin ${fmt(r.start < first ? first : r.start)}–${fmt(r.end > last ? last : r.end)}` });
      if (s.requestsEnabled) for (const r of s.requests) if (r.start <= last && r.end >= first) out.push({ name: s.name, text: `İstek ${fmt(r.start < first ? first : r.start)}–${fmt(r.end > last ? last : r.end)}` });
    }
    return out;
  }, [app.activeStaff, calendar]);
  const specialDays = useMemo(() => calendar.days.filter((d) => d.kind !== 'weekday'), [calendar]);
  const wd = settings.demandDefaults.weekday;

  const statusText = plan.cells ? STATUS_TR[plan.status] ?? 'Oluşturuldu' : plan.diagnoses.length > 0 || plan.status === 'infeasible' ? 'Oluşturulamadı' : 'Oluşturulmadı';
  const statusDate = plan.generatedAt ? fmtDate(plan.generatedAt) : '';

  const setDemand = async (day: number, nobet: number, mesai: number) => {
    try {
      await app.setDemandOverride(day, { nobet, mesai });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const confirmAndGenerate = async () => {
    setBusy(true);
    setErr(null);
    try {
      await app.confirmDemand();
      setSheet(false);
      await app.generate(false);
    } catch (e) {
      setSheet(false);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const reoptimize = async () => {
    setErr(null);
    try {
      await app.generate(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const reoptBtn = (
    <Button
      title="YENİDEN OPTİMİZE ET"
      variant="secondary"
      disabled={!app.canEdit || app.generation.running}
      icon={<Sparkles size={16} color={t.text} />}
      onPress={reoptimize}
    />
  );

  return (
    <Screen title="Ana Ekran" subtitle={settings.unitName} right={<MonthSwitcher />}>
      {err ? (
        <Notice tone="danger" title="İşlem başarısız">
          <T size={13}>{err}</T>
        </Notice>
      ) : null}

      {app.activeStaff.length === 0 && !hasPlan ? (
        <Empty
          title="Aktif personel yok"
          text="Çizelge oluşturmak için önce Personel ekranından en az bir aktif personel ekleyin."
          action={<Button title="Personel ekranına git" icon={<Users size={16} color={t.onPrimary} />} onPress={() => router.navigate('/personel')} />}
        />
      ) : (
        <>
          <FadeIn>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <StatTile
                label="Toplam personel"
                value={app.activeStaff.length}
                sub={`${nobetCapable} kişi nöbet tutabilir`}
                icon={<Users size={19} color={t.primary} />}
              />
              <StatTile label="Toplam nöbet" value={stats ? stats.totalNobet : '—'} icon={<Moon size={19} color={t.primary} />} />
              <StatTile label="Toplam normal mesai" value={stats ? stats.totalMesai : '—'} icon={<Briefcase size={19} color={t.primary} />} />
              <StatTile
                label="Toplam fazla mesai"
                value={stats ? `${fmtH(stats.totalOvertime)} sa` : '—'}
                icon={<Clock size={19} color={t.primary} />}
              />
              <StatTile label="Yıllık izinli personel" value={leaveCount} icon={<Plane size={19} color={t.primary} />} />
              <StatTile label="Resmî tatil sayısı" value={app.monthHolidays.length} icon={<Flag size={19} color={t.primary} />} />
              <StatTile
                label="Çizelge durumu"
                value={statusText}
                sub={statusDate ? `Oluşturma: ${statusDate}` : undefined}
                tone={statusText === 'Oluşturulamadı' ? t.danger : undefined}
                icon={<CalendarCheck size={19} color={t.primary} />}
              />
            </View>
          </FadeIn>

          {app.staffChangedSincePlan ? (
            <Notice tone="info" title="Personel/izin bilgileri çizelge oluşturulduktan sonra değişti">
              <T size={13}>Güncel bilgilere göre çizelgeyi yeniden optimize edebilirsiniz; kilitli görevler korunur.</T>
              <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>{reoptBtn}</View>
            </Notice>
          ) : null}

          <PlanAlerts />

          <FadeIn delay={80}>
            <Card style={{ borderColor: t.primary }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
                <View style={{ flex: 1, minWidth: 220, gap: 3 }}>
                  <T size={16} weight="800">
                    {hasPlan ? 'Çizelge hazır' : 'Çizelge oluşturulmadı'}
                  </T>
                  <T size={12.5} muted>
                    {hasPlan
                      ? 'Kilitli görevleri koruyarak yeniden optimize edebilir ya da Çizelge ekranından elle düzenleyebilirsiniz.'
                      : 'İzin, istek, dinlenme ve resmî tatil kuralları gözetilerek fazla mesai eşitliğine göre otomatik dağıtılır.'}
                  </T>
                  {!app.canEdit ? <T size={12} color={t.warning}>Yalnızca görüntüleme yetkiniz var.</T> : null}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Button
                    title={hasPlan ? 'Yeniden oluştur' : 'Çizelge oluştur'}
                    icon={<Wand2 size={17} color={t.onPrimary} />}
                    disabled={!app.canEdit || app.generation.running || app.activeStaff.length === 0}
                    onPress={() => setSheet(true)}
                  />
                  {hasPlan ? reoptBtn : null}
                  {hasPlan ? <Button title="Çizelgeyi aç" variant="ghost" onPress={() => router.navigate('/cizelge')} /> : null}
                </View>
              </View>
            </Card>
          </FadeIn>

          <FadeIn delay={140}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'stretch' }}>
              <Card style={{ flexGrow: 1, flexBasis: 280, gap: 10 }}>
                <T weight="800">Bu ay</T>
                <InfoRow label="Gün sayısı" value={`${calendar.daysInMonth}`} />
                <InfoRow label="Normal çalışma günü" value={`${calendar.days.filter((d) => d.targetHours > 0).length}`} />
                <InfoRow label="Aylık hedef (tam çalışan)" value={`${fmtH(calendar.days.reduce((a, d) => a + d.targetHours, 0))} sa`} />
                {app.monthHolidays.length === 0 ? (
                  <T size={12.5} muted>Resmî tatil yok.</T>
                ) : (
                  app.monthHolidays.map((h) => (
                    <InfoRow key={h.date + h.name} label={h.name + (h.half ? ' (yarım gün)' : '')} value={`${h.date.slice(8, 10)}.${h.date.slice(5, 7)}`} />
                  ))
                )}
              </Card>
              <Card style={{ flexGrow: 1, flexBasis: 280, gap: 10 }}>
                <T weight="800">İzinler ve istekler</T>
                {monthLeaves.length === 0 ? (
                  <T size={12.5} muted>Bu ay izin veya istek kaydı yok.</T>
                ) : (
                  monthLeaves.slice(0, 8).map((r, i) => <InfoRow key={i} label={r.name} value={r.text} />)
                )}
                <Button title="Personel ve izinler" variant="ghost" size="sm" onPress={() => router.navigate('/personel')} />
              </Card>
            </View>
          </FadeIn>

          {hasPlan ? <ResultSummary /> : null}
          <OvertimeChart />
        </>
      )}

      <Sheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title="Özel gün personel ihtiyacı"
        maxWidth={640}
        footer={
          <>
            <Button title="Vazgeç" variant="ghost" onPress={() => setSheet(false)} />
            <Button title="Onayla ve Oluştur" loading={busy} onPress={confirmAndGenerate} />
          </>
        }
      >
        <T weight="700">Bu tarihlerde kaç personelin çalışmasını istiyorsunuz?</T>
        <View style={{ backgroundColor: t.surfaceAlt, borderRadius: 12, padding: 10, gap: 3 }}>
          <T size={12.5}>
            Hafta içi varsayılan ihtiyaç: {wd.nobet} nöbet, {wd.mesai} mesai.
          </T>
          <T size={12} muted>
            Varsayılanlar Ayarlar ekranından değiştirilir; tek bir gün için ihtiyaç Takvim ekranından da değiştirilebilir.
          </T>
        </View>
        {hasPlan ? (
          <Notice tone="warning">
            <T size={12.5}>Mevcut çizelge silinip yeniden oluşturulacak. Kilitleri korumak için "YENİDEN OPTİMİZE ET" kullanın.</T>
          </Notice>
        ) : null}
        {specialDays.length === 0 ? (
          <T muted>Bu ayda hafta sonu veya tatil günü yok.</T>
        ) : (
          specialDays.map((d) => <DemandRow key={d.day} d={d} canEdit={app.canEdit} onChange={setDemand} />)
        )}
        <T size={11.5} muted>
          Bu ay için {specialDays.length} özel gün listelenmiştir.
        </T>
      </Sheet>

      <GenerationOverlay />
    </Screen>
  );
}
