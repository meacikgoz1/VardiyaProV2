import { Check, Lock, LockOpen, Loader } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, View } from 'react-native';
import type { CellType, Violation } from '../core/types';
import { MONTHS_TR } from '../core/types';
import { GENERATION_STEPS, useApp } from '../store/AppContext';
import { Badge, Button, Card, Notice, ProgressBar, Sheet, T } from './kit';
import { CELL_LABEL, CELL_SHORT, radius, space, useLayout, useTheme } from './theme';

export const DOW_TR_FULL = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** 12.0 → "12", 12.34 → "12.3" */
export function fmtH(n: number): string {
  const r = Math.round(n * 10) / 10;
  return String(r).replace('.', ',');
}
/** +24 / −8 / 0 */
export function fmtSigned(n: number): string {
  const r = Math.round(n * 10) / 10;
  if (r > 0) return '+' + fmtH(r);
  if (r < 0) return '−' + fmtH(-r);
  return '0';
}

const ALL_TYPES: CellType[] = ['NOBET', 'MESAI', 'IZIN', 'BOS', 'DINLENME', 'ISTEK', 'TATIL'];

/* ------------------------------------------------------------------ */
/* Legend                                                              */
/* ------------------------------------------------------------------ */

export function Legend() {
  const t = useTheme();
  return (
    <Card style={{ gap: 10 }}>
      <T weight="800">Gösterge</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {ALL_TYPES.map((k) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }} accessible accessibilityLabel={CELL_LABEL[k]}>
            <View
              style={{
                minWidth: 30,
                height: 24,
                borderRadius: 6,
                paddingHorizontal: 4,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: t.cell[k].bg,
                borderWidth: k === 'BOS' ? 1 : 0,
                borderColor: t.border,
              }}
            >
              <T size={11} weight="800" color={t.cell[k].fg}>
                {CELL_SHORT[k] || '–'}
              </T>
            </View>
            <T size={12.5}>{CELL_LABEL[k]}</T>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: t.weekendCol, borderWidth: 1, borderColor: t.border }} />
          <T size={12} muted>
            Hafta sonu / resmî tatil
          </T>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: t.halfCol, borderWidth: 1, borderColor: t.border }} />
          <T size={12} muted>
            Yarım gün tatil
          </T>
        </View>
        <T size={12} muted>
          Nöbet 24 saattir ve iki takvim gününü kapsar (N→, ardından D).
        </T>
      </View>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Çizelge uyarıları / teşhisleri                                       */
/* ------------------------------------------------------------------ */

export function PlanAlerts() {
  const app = useApp();
  const { plan } = app;
  return (
    <>
      {plan.diagnoses.length > 0 ? (
        <Notice tone="danger" title="Çizelge oluşturulamadı">
          {plan.cells ? <T size={13}>Önceki çizelge korunuyor; yeni çizelge kurallara uygun biçimde oluşturulamadı.</T> : null}
          {plan.diagnoses.map((d, i) => (
            <View key={i} style={{ marginTop: 6, gap: 2 }}>
              <T size={13} weight="700">
                {d.message}
              </T>
              <T size={12.5} muted>
                Öneri: {d.suggestion}
              </T>
            </View>
          ))}
        </Notice>
      ) : null}
      {plan.warnings.map((w, i) => (
        <Notice key={i} tone="warning" title="Uyarı">
          <T size={13}>{w}</T>
        </Notice>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Fazla mesai karşılaştırma grafiği                                    */
/* ------------------------------------------------------------------ */

export function OvertimeChart() {
  const t = useTheme();
  const { stats } = useApp();
  const anim = useRef(new Animated.Value(0)).current;
  const sig = stats ? stats.persons.map((p) => p.net).join('|') : '';
  useEffect(() => {
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 900, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false }).start();
  }, [anim, sig]);

  if (!stats || stats.persons.length === 0) {
    return (
      <Card>
        <T weight="800">Fazla Mesai Karşılaştırması</T>
        <T muted size={13} style={{ marginTop: 6 }}>
          Çizelge oluşturulunca personel başına fazla mesai / eksik saat burada görünür.
        </T>
      </Card>
    );
  }
  const persons = [...stats.persons].sort((a, b) => b.net - a.net);
  const maxPos = Math.max(0, ...persons.map((p) => p.net));
  const maxNeg = Math.max(0, ...persons.map((p) => -p.net));
  const span = Math.max(1, maxPos + maxNeg);
  const H = 150;
  const posH = (maxPos / span) * H;
  const negH = (maxNeg / span) * H;
  const avg = persons.reduce((a, p) => a + p.net, 0) / persons.length;

  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 180 }}>
          <T size={16} weight="800">
            Fazla Mesai Karşılaştırması
          </T>
          <T size={12.5} muted>
            Fiilî çalışma − hedef saat. Yukarı: fazla mesai, aşağı: eksik.
          </T>
        </View>
        <View style={{ flexDirection: 'row', gap: 16 }}>
          <View>
            <T size={11} muted>En çok</T>
            <T size={15} weight="800">{fmtSigned(stats.overtimeMax)} sa</T>
          </View>
          <View>
            <T size={11} muted>En az</T>
            <T size={15} weight="800">{fmtSigned(stats.overtimeMin)} sa</T>
          </View>
          <View>
            <T size={11} muted>Ortalama</T>
            <T size={15} weight="800">{fmtSigned(avg)} sa</T>
          </View>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flexDirection: 'row', flexGrow: 1, gap: 10, alignItems: 'flex-start', paddingTop: 20, minWidth: '100%' }}>
          {persons.map((p) => {
            const label = `${fmtSigned(p.net)} sa`;
            const pos = p.net > 0;
            const neg = p.net < 0;
            const hh = (Math.abs(p.net) / span) * H;
            const first = p.name.split(' ')[0];
            return (
              <View key={p.staffId} style={{ flex: 1, minWidth: 58, alignItems: 'center' }} accessible accessibilityLabel={`${p.name}: ${label}`}>
                <View style={{ height: posH, justifyContent: 'flex-end', alignItems: 'center' }}>
                  {pos ? (
                    <>
                      <T size={11.5} weight="800" color={t.primary} style={{ marginBottom: 4 }}>
                        {fmtSigned(p.net)}
                      </T>
                      <Animated.View
                        style={{ width: 28, borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: t.primary, height: anim.interpolate({ inputRange: [0, 1], outputRange: [0, Math.max(3, hh)] }) }}
                      />
                    </>
                  ) : null}
                </View>
                <View style={{ height: 1.5, alignSelf: 'stretch', backgroundColor: t.border }} />
                <View style={{ height: negH, alignItems: 'center' }}>
                  {neg ? (
                    <>
                      <Animated.View
                        style={{ width: 28, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, backgroundColor: t.danger, height: anim.interpolate({ inputRange: [0, 1], outputRange: [0, Math.max(3, hh)] }) }}
                      />
                      <T size={11.5} weight="800" color={t.danger} style={{ marginTop: 4 }}>
                        {fmtSigned(p.net)}
                      </T>
                    </>
                  ) : null}
                </View>
                {!pos && !neg ? (
                  <T size={11.5} weight="800" color={t.textMuted} style={{ position: 'absolute', top: posH - 18 }}>
                    0
                  </T>
                ) : null}
                <T size={11.5} numberOfLines={1} muted style={{ marginTop: 8, maxWidth: 70 }}>
                  {first}
                </T>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Üretim ilerleme ekranı                                              */
/* ------------------------------------------------------------------ */

export function GenerationOverlay() {
  const t = useTheme();
  const { generation } = useApp();
  const { stage, fraction, running } = generation;
  let idx = -1;
  GENERATION_STEPS.forEach((s, i) => {
    if (stage.startsWith(s)) idx = i;
  });
  if (idx < 0) idx = Math.min(GENERATION_STEPS.length - 1, Math.floor((fraction / 0.97) * GENERATION_STEPS.length));
  return (
    <Modal visible={running} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: 'rgba(8,12,28,0.7)', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <View
          style={{
            width: '100%',
            maxWidth: 480,
            backgroundColor: t.surface,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: t.border,
            padding: space.lg,
            gap: 12,
          }}
          accessibilityLiveRegion="polite"
        >
          <T size={18} weight="800">
            Çizelge oluşturuluyor
          </T>
          <ProgressBar value={fraction} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T size={13} weight="700" color={t.primary} style={{ flex: 1 }}>
              {stage || 'Hazırlanıyor…'}
            </T>
            <T size={13} muted>
              %{Math.round(fraction * 100)}
            </T>
          </View>
          <View style={{ gap: 5, marginTop: 4 }}>
            {GENERATION_STEPS.map((s, i) => {
              const done = i < idx;
              const cur = i === idx;
              return (
                <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 9,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: done ? t.success : cur ? t.primary : t.surfaceAlt,
                    }}
                  >
                    {done ? <Check size={12} color="#FFFFFF" /> : cur ? <Loader size={12} color={t.onPrimary} /> : null}
                  </View>
                  <T size={12.5} weight={cur ? '800' : '400'} muted={!done && !cur} color={cur ? t.primary : undefined}>
                    {s}
                  </T>
                </View>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Sonuç özeti                                                         */
/* ------------------------------------------------------------------ */

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
      <T size={13} muted style={{ flexShrink: 1 }}>
        {label}
      </T>
      <T size={13} weight="800" color={tone}>
        {value}
      </T>
    </View>
  );
}

const EXPLAIN: Record<string, { why: string; fix: string }> = {
  REST_AFTER_NOBET: { why: 'Nöbet 24 saat sürer; nöbetin bittiği gün kişi tamamen boş olmalıdır.', fix: 'O günkü görevi başka personele verin ya da nöbet gününü kaydırın.' },
  NOBET_NOT_ALLOWED: { why: 'Bu kişi için "nöbet tutabilir" kapalı; yalnızca mesai alabilir.', fix: 'Nöbeti nöbet tutabilen birine verin ya da bu ay için nöbet isteği tanımlayın.' },
  WORK_ON_LEAVE: { why: 'Kişi yıllık izinde olduğu güne görev yazılmış.', fix: 'Görevi kaldırın veya izin aralığını düzeltin.' },
  WORK_ON_LEAVE_WEEKEND: { why: 'İzin öncesi/sonrası hafta sonu boş bırakılmalıdır.', fix: 'Görevi kaldırın.' },
  WORK_ON_REQUEST: { why: 'Kişinin boş gün isteği olan güne görev yazılmış.', fix: 'Görevi kaldırın veya isteği silin.' },
  NOBET_INTO_BLOCKED: { why: 'Nöbet ertesi güne taşar; ertesi gün izin/istek nedeniyle kişi müsait değil.', fix: 'Nöbeti bir gün önceye alın veya başka personele verin.' },
  DEMAND_NOBET: { why: 'O günün nöbetçi sayısı ihtiyaçla uyuşmuyor.', fix: 'Günün nöbetçi sayısını tamamlayın ya da ihtiyacı Takvim ekranından değiştirin.' },
  DEMAND_MESAI: { why: 'O günün mesai kişi sayısı ihtiyaçtan az.', fix: 'Mesai ekleyin ya da ihtiyacı Takvim ekranından düşürün.' },
  GUN_ASIRI: { why: 'Nöbet – boş – nöbet dizilimi var; kişi iki günde bir nöbet tutmuş oluyor.', fix: 'İki nöbet arasına en az bir gün daha koyacak şekilde nöbetlerden birini başka personelle takas edin.' },
  LONG_GAP: { why: 'Kişinin iki görevi arasında ayarlarda izin verilenden uzun, üst üste boş gün dizisi var (nöbet sonrası dinlenme dahil; izin/istek günleri hariç).', fix: 'Boşluğun ortasındaki bir güne bu kişiye mesai yazın ya da bir nöbetini/mesaisini başka personelle takas ederek boşluğa kaydırın.' },
  INACTIVE_STAFF: { why: 'Pasif personele görev yazılmış.', fix: 'Görevi kaldırın veya personeli aktif yapın.' },
};

function ViolationItem({ v, name }: { v: Violation; name?: string }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const ex = EXPLAIN[v.code];
  const hard = v.severity === 'hard';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${v.message}. Açıklamayı ${open ? 'gizle' : 'göster'}`}
      onPress={() => setOpen((o) => !o)}
      style={({ pressed }) => ({ backgroundColor: pressed ? t.surfaceAlt : t.surfaceAlt, opacity: pressed ? 0.8 : 1, borderRadius: radius.md, padding: 12, gap: 6, borderLeftWidth: 3, borderLeftColor: hard ? t.danger : t.warning })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T size={13} weight="700" style={{ flex: 1 }}>{v.message}</T>
        <T size={12} muted>{open ? '▴' : '▾'}</T>
      </View>
      {open ? (
        <View style={{ gap: 4 }}>
          {name || v.day ? (
            <T size={12} muted>
              {[name, v.day ? `${v.day}. gün` : ''].filter(Boolean).join(' · ')}
            </T>
          ) : null}
          <T size={12.5}>Neden: {ex?.why ?? 'Kural dışı bir durum.'}</T>
          <T size={12.5} color={t.primary}>Çözüm: {ex?.fix ?? 'Çizelgeyi gözden geçirin.'}</T>
        </View>
      ) : null}
    </Pressable>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: 150, minWidth: 150, backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: 14, gap: 3 }}>
      <T size={11.5} muted weight="600">{label}</T>
      <T size={22} weight="800" color={tone}>{value}</T>
      <T size={11.5} muted>{sub}</T>
    </View>
  );
}

export function ResultSummary() {
  const t = useTheme();
  const { stats, violations, plan, planStaff } = useApp();
  const [detail, setDetail] = useState(false);
  if (!stats || !plan.cells) return null;
  const hard = violations.filter((v) => v.severity === 'hard');
  const soft = violations.filter((v) => v.severity !== 'hard');
  const nobetPersons = stats.persons.filter((p) => p.canNobet || p.nobetCount > 0);
  const hasMesaiOnly = nobetPersons.length !== stats.persons.length;
  const nobetNets = nobetPersons.map((p) => p.net);
  const groupRange = nobetNets.length ? Math.max(...nobetNets) - Math.min(...nobetNets) : stats.overtimeRange;
  const shown = hasMesaiOnly ? groupRange : stats.overtimeRange;
  const good = shown <= 8;
  const nameOf = (id?: string) => (id ? planStaff.find((s) => s.id === id)?.name : undefined);
  const verdict =
    hard.length > 0
      ? `${hard.length} kesin kural ihlali var; çizelge kullanıma uygun değil.`
      : good
        ? 'Çizelge kurallara uygun ve fazla mesai dengeli dağıtıldı.'
        : 'Çizelge kurallara uygun; fazla mesai farkı yüksek, yeniden optimize etmeyi deneyebilirsiniz.';
  return (
    <Card style={{ gap: 16 }}>
      <View style={{ gap: 4 }}>
        <T size={16} weight="800">Çizelge Sonuç Özeti</T>
        <T size={13} color={hard.length ? t.danger : good ? t.success : t.warning} weight="600">{verdict}</T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Kpi label="Fazla mesai farkı" value={`${fmtH(shown)} sa`} sub={hasMesaiOnly ? 'nöbet tutanlar arasında' : 'en çok ile en az arasında'} tone={good ? t.success : t.warning} />
        <Kpi label="Nöbet dağılımı" value={stats.nobetRange === 0 ? 'Eşit' : `${stats.nobetRange} fark`} sub={nobetPersons.length ? `kişi başı ${Math.min(...nobetPersons.map((p) => p.nobetCount))}–${Math.max(...nobetPersons.map((p) => p.nobetCount))} nöbet` : 'nöbetçi yok'} tone={stats.nobetRange === 0 ? t.success : undefined} />
        <Kpi label="Gün aşırı nöbet" value={String(stats.gunAsiriTotal)} sub="nöbet – boş – nöbet" tone={stats.gunAsiriTotal > 0 ? t.danger : t.success} />
        <Kpi label="Kural ihlali" value={String(hard.length)} sub={hard.length ? 'aşağıda açıklamalı' : 'hiç yok'} tone={hard.length ? t.danger : t.success} />
      </View>

      {nobetPersons.length > 0 ? (
        <View style={{ gap: 8 }}>
          <T size={13} weight="800">Kişi başına nöbet</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {nobetPersons.map((p) => (
              <View key={p.staffId} style={{ flexDirection: 'row', gap: 6, backgroundColor: t.surfaceAlt, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 }}>
                <T size={12}>{p.name}</T>
                <T size={12} weight="800" color={t.primary}>{p.nobetCount}</T>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <T size={13} weight="800">Kural ihlalleri</T>
        {hard.length === 0 ? (
          <T size={13} weight="700" color={t.success}>Kural ihlali yok</T>
        ) : (
          <View style={{ gap: 8 }}>
            <T size={12} muted>Ayrıntı için satıra dokunun.</T>
            {hard.slice(0, 20).map((v, i) => <ViolationItem key={i} v={v} name={nameOf(v.staffId)} />)}
            {hard.length > 20 ? <T size={12} muted>… ve {hard.length - 20} ihlal daha</T> : null}
          </View>
        )}
        {soft.length > 0 ? (
          <View style={{ gap: 8 }}>
            <T size={12.5} muted>{soft.length} uyarı (tercih edilmeyen durum)</T>
            {soft.slice(0, 10).map((v, i) => <ViolationItem key={i} v={v} name={nameOf(v.staffId)} />)}
          </View>
        ) : null}
      </View>

      <Pressable accessibilityRole="button" onPress={() => setDetail((d) => !d)}>
        <T size={13} weight="700" color={t.primary}>{detail ? 'Ayrıntıları gizle ▴' : 'Ayrıntılı istatistikler ▾'}</T>
      </Pressable>
      {detail ? (
        <View style={{ gap: 7 }}>
          <Row label="En az fazla mesai" value={`${fmtSigned(stats.overtimeMin)} sa`} />
          <Row label="En çok fazla mesai" value={`${fmtSigned(stats.overtimeMax)} sa`} />
          <Row label="Fark (tüm personel)" value={`${fmtH(stats.overtimeRange)} sa`} />
          <Row label="Standart sapma" value={`${fmtH(stats.overtimeStd)} sa`} />
          <Row label="Mesai dağılımı (en çok − en az)" value={`${stats.mesaiRange} gün`} />
          <Row label="Boş gün dağılımı (en çok − en az)" value={`${stats.freeRange} gün`} />
          <Row label="Nöbet – boş – mesai (tercih edilmez)" value={`${stats.restThenMesaiTotal ?? 0}`} />
          {hasMesaiOnly ? <T size={11.5} muted>Yalnızca mesai alan personel nöbet saati alamadığı için fazla mesaisi yapısal olarak farklıdır.</T> : null}
        </View>
      ) : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Hücre düzenleme sayfası                                              */
/* ------------------------------------------------------------------ */

function StatusChip({ type, small }: { type: CellType; small?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        backgroundColor: t.cell[type].bg,
        borderRadius: 7,
        paddingHorizontal: small ? 7 : 10,
        paddingVertical: small ? 2 : 4,
        borderWidth: type === 'BOS' ? 1 : 0,
        borderColor: t.border,
        alignSelf: 'flex-start',
      }}
    >
      <T size={small ? 11 : 12.5} weight="800" color={t.cell[type].fg}>
        {CELL_LABEL[type]}
      </T>
    </View>
  );
}

export function CellEditorSheet(props: { visible: boolean; staffId: string | null; day: number | null; onClose: () => void }) {
  const { visible, staffId, day, onClose } = props;
  const app = useApp();
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setBusy(false);
  }, [visible, staffId, day]);

  const staff = staffId ? app.planStaff.find((s) => s.id === staffId) : undefined;
  const info = day ? app.calendar.days[day - 1] : undefined;
  const open = visible && !!staff && !!info && !!day;
  const cell = staffId && day ? app.plan.cells?.[staffId]?.[day] : undefined;
  const type: CellType = cell?.t ?? 'BOS';
  const locked = !!cell?.locked;
  const blocked = type === 'IZIN' || type === 'ISTEK' || type === 'DINLENME';
  const { settings } = app;

  const run = async (fn: () => Promise<string | null | void>) => {
    setBusy(true);
    setError(null);
    try {
      const err = await fn();
      if (typeof err === 'string' && err) setError(err);
      else onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const others = staffId ? app.planStaff.filter((s) => s.id !== staffId) : [];

  let title = 'Hücre';
  if (staff) title = staff.name;

  return (
    <Sheet
      visible={open}
      onClose={onClose}
      title={title}
      footer={<Button title="Kapat" variant="ghost" onPress={onClose} />}
    >
      {open && staff && info && day ? (
        <>
          <View style={{ gap: 4 }}>
            <T weight="800">
              {day} {MONTHS_TR[app.month - 1]} {app.year}, {DOW_TR_FULL[info.dow]}
            </T>
            {info.holiday ? (
              <T size={13} color={t.warning} weight="700">
                {info.holiday.name}
                {info.holiday.half ? ' (yarım gün)' : ''}
                {info.holiday.tentative ? ' · tahmini' : ''}
              </T>
            ) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <T size={13} muted>
                Mevcut durum:
              </T>
              <StatusChip type={type} />
              {locked ? <Badge text="Kilitli" color={t.warning} bg={t.surfaceAlt} /> : null}
            </View>
          </View>

          <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 4 }}>
            <T size={12.5}>
              <T size={12.5} weight="800">
                NÖBET:{' '}
              </T>
              {settings.nobetStart} → ertesi gün {settings.nobetStart} (24 saat, iki takvim gününü kapsar)
            </T>
            <T size={12.5}>
              <T size={12.5} weight="800">
                MESAİ:{' '}
              </T>
              {settings.mesaiStart}–{settings.mesaiEnd}
            </T>
          </View>

          {error ? (
            <Notice tone="danger" title="İşlem yapılamadı">
              <T size={13}>{error}</T>
            </Notice>
          ) : null}

          {type === 'IZIN' ? (
            <Notice tone="info" title="Bu gün yıllık izin">
              <T size={13}>
                Personel bu tarihte yıllık izinli olduğu için görev yazılamaz. İzin tarihlerini Personel ekranından değiştirebilirsiniz.
              </T>
            </Notice>
          ) : null}
          {type === 'ISTEK' ? (
            <Notice tone="info" title="Boş gün isteği">
              <T size={13}>
                Personelin boş gün isteği olduğu için bu güne görev yazılamaz. İsteği Personel ekranından değiştirebilirsiniz.
              </T>
            </Notice>
          ) : null}
          {type === 'DINLENME' ? (
            <Notice tone="info" title="Nöbet sonrası zorunlu dinlenme">
              <T size={13}>
                Bu gün, önceki günkü 24 saatlik nöbetin ardından gelen dinlenme günüdür. Dinlenme günü doğrudan değiştirilemez; yalnızca
                {day === 1
                  ? ' önceki ayın son günündeki nöbet kaldırılarak değiştirilebilir.'
                  : ' önceki günkü nöbet kaldırılarak (o hücrede "Günü boş bırak") değiştirilebilir.'}
              </T>
            </Notice>
          ) : null}
          {cell?.leaveWeekend ? (
            <T size={12} muted>
              Bu gün, izin öncesi/sonrası hafta sonu boşluğu kuralı kapsamındadır.
            </T>
          ) : null}

          {!app.canEdit ? (
            <Notice tone="info">
              <T size={13}>Yalnızca görüntüleme yetkiniz var; çizelge düzenlenemez.</T>
            </Notice>
          ) : !blocked ? (
            <View style={{ gap: 8 }}>
              <T size={13} weight="800">
                Bu güne yaz
              </T>
              <Button
                title="Nöbet yaz"
                disabled={busy || !staff.canNobet || type === 'NOBET'}
                onPress={() => run(() => app.editCell(staff.id, day, 'NOBET'))}
              />
              {!staff.canNobet ? (
                <T size={12} color={t.danger}>
                  Bu personel "nöbet tutabilir" olarak işaretli değil; nöbet yazılamaz.
                </T>
              ) : null}
              <Button
                title="Mesai yaz"
                variant="secondary"
                disabled={busy || type === 'MESAI'}
                onPress={() => run(() => app.editCell(staff.id, day, 'MESAI'))}
              />
              <Button
                title="Günü boş bırak"
                variant="secondary"
                disabled={busy || type === 'BOS'}
                onPress={() => run(() => app.editCell(staff.id, day, 'BOS'))}
              />
              <Button
                title={locked ? 'Kilidi kaldır' : 'Görevi kilitle'}
                variant="ghost"
                icon={locked ? <LockOpen size={16} color={t.text} /> : <Lock size={16} color={t.text} />}
                disabled={busy}
                onPress={() => run(async () => app.toggleLock(staff.id, day))}
              />
              <T size={11.5} muted>
                Kilitli görevler "Yeniden optimize et" sırasında korunur.
              </T>
            </View>
          ) : null}

          {app.canEdit && !blocked && others.length > 0 ? (
            <View style={{ gap: 6, marginTop: 4 }}>
              <T size={13} weight="800">
                Personel değiştir
              </T>
              <T size={12} muted>
                Seçtiğiniz kişiyle bu günkü görevler yer değiştirir.
              </T>
              {others.map((o) => {
                const ot: CellType = app.plan.cells?.[o.id]?.[day]?.t ?? 'BOS';
                const dis = busy || ot === 'IZIN' || ot === 'ISTEK' || ot === 'DINLENME' || ot === type;
                return (
                  <Pressable
                    key={o.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${o.name} ile değiştir, durumu ${CELL_LABEL[ot]}`}
                    disabled={dis}
                    onPress={() => run(() => app.swapCells(day, staff.id, o.id))}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: 10,
                      borderRadius: radius.md,
                      borderWidth: 1,
                      borderColor: t.border,
                      backgroundColor: pressed ? t.surfaceAlt : 'transparent',
                      opacity: dis ? 0.45 : 1,
                    })}
                  >
                    <T size={13.5} weight="600" style={{ flex: 1 }} numberOfLines={1}>
                      {o.name}
                    </T>
                    <StatusChip type={ot} small />
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}
