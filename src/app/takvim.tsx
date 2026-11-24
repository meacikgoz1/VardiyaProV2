import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { dow, iso } from '../core/dates';
import { CellType, DayInfo, MONTHS_TR } from '../core/types';
import { useApp } from '../store/AppContext';
import { Badge, Button, Card, FadeIn, Notice, Screen, Sheet, Stepper, T } from '../ui/kit';
import { MonthSwitcher, PressScale } from '../ui/MonthSwitcher';
import { CellEditorSheet } from '../ui/ScheduleParts';
import { CELL_LABEL, radius, space, useLayout, useTheme } from '../ui/theme';

const DOW_FULL = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const HEAD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const GRID_MAX = 1000;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const dmy = (d: string) => {
  const [y, m, dd] = d.split('-');
  return `${dd}.${m}.${y}`;
};
const initial = (n: string) => (n.trim()[0] ?? '?').toLocaleUpperCase('tr');
const ORDER: Record<string, number> = { NOBET: 0, MESAI: 1 };
/** "Gizem Nur Akın" → "Gizem A." (dar ekranda yalnızca ilk ad) — takvim hücresine sığsın diye. */
const shortName = (n: string, withInitial: boolean) => {
  const w = n.trim().split(/\s+/);
  return withInitial && w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : w[0];
};

export default function TakvimScreen() {
  const t = useTheme();
  const app = useApp();
  const { isWide } = useLayout();
  const { calendar, plan, planStaff, settings } = app;
  const locked = !app.canEdit;

  const [dayOpen, setDayOpen] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ staffId: string; day: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const now = new Date();
  const todayIso = iso(now.getFullYear(), now.getMonth() + 1, now.getDate());

  const lead = (dow(iso(calendar.year, calendar.month, 1)) + 6) % 7;
  const cells: (DayInfo | null)[] = [...Array(lead).fill(null), ...calendar.days];
  while (cells.length % 7) cells.push(null);

  const assigned = (day: number) => {
    const nobet: string[] = [];
    const mesai: string[] = [];
    if (plan.cells) {
      for (const s of planStaff) {
        const c = plan.cells[s.id]?.[day]?.t;
        if (c === 'NOBET') nobet.push(s.name);
        else if (c === 'MESAI') mesai.push(s.name);
      }
    }
    return { nobet, mesai };
  };

  const mismatch = (di: DayInfo) => {
    if (!plan.cells) return false;
    const a = assigned(di.day);
    if (a.nobet.length !== di.demand.nobet) return true;
    return settings.mesaiDemandMode === 'exact' ? a.mesai.length !== di.demand.mesai : a.mesai.length < di.demand.mesai;
  };

  const setDemand = async (day: number, d: { nobet: number; mesai: number } | null) => {
    setErr(null);
    setBusy(true);
    try {
      await app.setDemandOverride(day, d);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const closeDay = () => {
    setDayOpen(null);
    setErr(null);
  };

  const openDi = dayOpen ? calendar.days[dayOpen - 1] : undefined;
  const hasPlan = !!plan.cells;

  const countBadge = (letter: string, n: number, type: 'NOBET' | 'MESAI', key: string) => (
    <View
      key={key}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: hasPlan ? t.cell[type].bg : 'transparent',
        borderWidth: hasPlan ? 0 : 1,
        borderColor: t.border,
        borderRadius: 5,
        paddingHorizontal: isWide ? 5 : 3,
        paddingVertical: 1,
      }}
    >
      <Text style={{ color: hasPlan ? t.cell[type].fg : t.textMuted, fontSize: isWide ? 10.5 : 9, fontWeight: '800' }}>
        {letter}
        {n}
      </Text>
    </View>
  );

  const nameChip = (name: string, type: 'NOBET' | 'MESAI', key: string) => (
    <View key={key} style={{ backgroundColor: t.cell[type].bg, borderRadius: 4, paddingHorizontal: isWide ? 4 : 2, paddingVertical: 1 }}>
      <Text numberOfLines={1} style={{ color: t.cell[type].fg, fontSize: isWide ? 10.5 : 8.5, fontWeight: type === 'NOBET' ? '800' : '600' }}>
        {shortName(name, isWide)}
      </Text>
    </View>
  );

  const sortedStaff = openDi
    ? planStaff
        .map((s) => ({ s, type: (plan.cells?.[s.id]?.[openDi.day]?.t ?? 'BOS') as CellType }))
        .sort((a, b) => (ORDER[a.type] ?? 2) - (ORDER[b.type] ?? 2))
    : [];

  return (
    <>
      <Screen title="Takvim" subtitle="Resmî tatiller, günlük personel ihtiyacı ve görevler" right={<MonthSwitcher />}>
        {locked ? <Badge text="Yalnızca görüntüleme" color={t.textMuted} bg={t.surfaceAlt} /> : null}
        {err ? (
          <Notice tone="danger" title="İşlem başarısız">
            <T size={13}>{err}</T>
          </Notice>
        ) : null}

        <Card pad={false} style={{ width: '100%', maxWidth: GRID_MAX, alignSelf: 'center', padding: isWide ? 12 : 6 }}>
          <View style={{ flexDirection: 'row', marginBottom: 2 }}>
            {HEAD.map((h, i) => (
              <View key={h} style={{ width: `${100 / 7}%`, paddingVertical: 6, alignItems: 'center' }}>
                <Text style={{ color: i >= 5 ? t.warning : t.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.3 }}>{h}</Text>
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {cells.map((di, i) => {
              if (!di) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, aspectRatio: isWide ? 1 : 0.8 }} />;
              const special = di.kind === 'holiday' || di.kind === 'saturday' || di.kind === 'sunday';
              const bg = special ? t.weekendCol : di.kind === 'halfHoliday' ? t.halfCol : t.surfaceAlt;
              const a = assigned(di.day);
              const bad = mismatch(di);
              const overridden = !!plan.demandOverrides[di.day];
              const today = di.date === todayIso;
              const nN = hasPlan ? a.nobet.length : di.demand.nobet;
              const nM = hasPlan ? a.mesai.length : di.demand.mesai;
              return (
                <PressScale
                  key={di.day}
                  label={`${di.day} ${MONTHS_TR[calendar.month - 1]} ${DOW_FULL[di.dow]} detayı`}
                  onPress={() => setDayOpen(di.day)}
                  to={0.94}
                  style={{ width: `${100 / 7}%`, padding: isWide ? 2.5 : 1.5 }}
                  innerStyle={{
                    ...(hasPlan ? { minHeight: isWide ? 96 : 70, flexGrow: 1 } : { aspectRatio: isWide ? 1.05 : 0.8 }),
                    backgroundColor: bg,
                    borderRadius: isWide ? radius.sm : 7,
                    borderWidth: overridden ? 1.5 : 1,
                    borderColor: overridden ? t.primary : t.border,
                    padding: isWide ? 6 : 3,
                    justifyContent: hasPlan ? 'flex-start' : 'space-between',
                    overflow: 'hidden',
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View
                      style={{
                        minWidth: isWide ? 22 : 18,
                        height: isWide ? 22 : 18,
                        borderRadius: 11,
                        paddingHorizontal: 3,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: today ? t.primary : 'transparent',
                      }}
                    >
                      <Text style={{ color: today ? t.onPrimary : t.text, fontSize: isWide ? 13 : 11.5, fontWeight: '800' }}>{di.day}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      {di.holiday ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.warning }} /> : null}
                      {bad ? <View accessibilityLabel="İhtiyaç karşılanmıyor" style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.danger }} /> : null}
                    </View>
                  </View>
                  {isWide && di.holiday ? (
                    <T size={9.5} color={t.warning} weight="700" numberOfLines={1}>
                      {di.holiday.name}
                    </T>
                  ) : null}
                  {hasPlan ? (
                    <View style={{ gap: 2, marginTop: 3 }}>
                      {a.nobet.map((n, k) => nameChip(n, 'NOBET', `n${k}`))}
                      {a.mesai.map((n, k) => nameChip(n, 'MESAI', `m${k}`))}
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3 }}>
                      {countBadge('N', nN, 'NOBET', 'n')}
                      {countBadge('M', nM, 'MESAI', 'm')}
                    </View>
                  )}
                </PressScale>
              );
            })}
          </View>
        </Card>

        <View style={{ width: '100%', maxWidth: GRID_MAX, alignSelf: 'center', gap: 14 }}>
          <FadeIn delay={80}>
            <Card style={{ gap: 8 }}>
              <T size={15} weight="800">
                Bu ayın resmî tatilleri
              </T>
              {app.monthHolidays.length === 0 ? (
                <T muted size={13}>
                  Bu ayda resmî tatil yok.
                </T>
              ) : (
                app.monthHolidays
                  .slice()
                  .sort((x, y) => (x.date < y.date ? -1 : 1))
                  .map((h, i) => (
                    <FadeIn key={h.date + h.name} delay={Math.min(i, 8) * 40}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <T size={13} weight="700" style={{ minWidth: 86 }}>
                          {dmy(h.date)}
                        </T>
                        <T size={13} style={{ flexShrink: 1 }}>
                          {h.name}
                        </T>
                        {h.half ? <Badge text="yarım gün" color={t.warning} bg={t.surfaceAlt} /> : null}
                        {h.tentative ? <Badge text="tahmini" color={t.textMuted} bg={t.surfaceAlt} /> : null}
                      </View>
                    </FadeIn>
                  ))
              )}
            </Card>
          </FadeIn>

          <FadeIn delay={140}>
            <Card style={{ gap: 8 }}>
              <T size={15} weight="800">
                Gösterge
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                <Legend color={t.cell.NOBET.bg} label="Nöbetçi" />
                <Legend color={t.cell.MESAI.bg} label="Mesai" />
                <Legend color={t.weekendCol} label="Hafta sonu / resmî tatil" border={t.border} />
                <Legend color={t.halfCol} label="Yarım gün tatil" border={t.border} />
                <Legend color={t.danger} label="İhtiyaç karşılanmıyor" round />
                <Legend color={t.primary} label="Güne özel ihtiyaç" outline />
                <Legend color={t.primary} label="Bugün" round />
              </View>
              <T size={12} muted>
                Çizelge varken günlerde nöbetçi ve mesaili kişiler yazar; yokken N / M günlük ihtiyaçtır. Güne basarak ayrıntıları görün.
              </T>
            </Card>
          </FadeIn>
        </View>
      </Screen>

      <Sheet
        visible={dayOpen !== null && !editor && !!openDi}
        onClose={closeDay}
        title="Gün detayı"
        footer={<Button title="Kapat" variant="secondary" onPress={closeDay} />}
      >
        {openDi ? (
          <>
            <FadeIn>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                <View
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: radius.lg,
                    backgroundColor: t.primarySoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: t.primary, fontSize: 28, fontWeight: '800' }}>{openDi.day}</Text>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <T size={20} weight="800">
                    {DOW_FULL[openDi.dow]}
                  </T>
                  <T size={13} muted>
                    {openDi.day} {MONTHS_TR[calendar.month - 1]} {calendar.year}
                  </T>
                  {openDi.holiday ? (
                    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <T weight="700" size={13} color={t.warning} style={{ flexShrink: 1 }}>
                        {openDi.holiday.name}
                      </T>
                      {openDi.holiday.half ? <Badge text="yarım gün" color={t.warning} bg={t.surfaceAlt} /> : null}
                      {openDi.holiday.tentative ? <Badge text="tahmini" color={t.textMuted} bg={t.surfaceAlt} /> : null}
                    </View>
                  ) : (
                    <T muted size={12.5}>
                      Resmî tatil değil
                    </T>
                  )}
                </View>
              </View>
            </FadeIn>

            {err ? (
              <Notice tone="danger">
                <T size={12.5}>{err}</T>
              </Notice>
            ) : null}

            <FadeIn delay={60}>
              <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: space.md, gap: 10, borderWidth: 1, borderColor: t.border }}>
                <T weight="800">Günlük personel ihtiyacı</T>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <T>Nöbet</T>
                  {locked ? (
                    <T weight="800">{openDi.demand.nobet}</T>
                  ) : (
                    <Stepper
                      label="Nöbet"
                      value={openDi.demand.nobet}
                      min={0}
                      max={30}
                      onChange={(v) => !busy && setDemand(openDi.day, { nobet: v, mesai: openDi.demand.mesai })}
                    />
                  )}
                </View>
                <View style={{ height: 1, backgroundColor: t.border }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <T>Mesai</T>
                  {locked ? (
                    <T weight="800">{openDi.demand.mesai}</T>
                  ) : (
                    <Stepper
                      label="Mesai"
                      value={openDi.demand.mesai}
                      min={0}
                      max={30}
                      onChange={(v) => !busy && setDemand(openDi.day, { nobet: openDi.demand.nobet, mesai: v })}
                    />
                  )}
                </View>
                {plan.demandOverrides[openDi.day] && !locked ? (
                  <View style={{ alignSelf: 'flex-start' }}>
                    <Button size="sm" variant="ghost" title="Varsayılana dön" disabled={busy} onPress={() => setDemand(openDi.day, null)} />
                  </View>
                ) : null}
                <T size={11.5} muted>
                  Değişiklikten sonra çizelgeyi yeniden oluşturmanız gerekir.
                </T>
              </View>
            </FadeIn>

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
              <T weight="800">Görevli personel</T>
              {plan.cells ? (
                <T size={12} muted>
                  Nöbet {assigned(openDi.day).nobet.length} · Mesai {assigned(openDi.day).mesai.length}
                </T>
              ) : null}
            </View>
            {!plan.cells ? (
              <T muted size={13}>
                Bu ay için henüz çizelge oluşturulmadı.
              </T>
            ) : planStaff.length === 0 ? (
              <T muted size={13}>
                Personel yok.
              </T>
            ) : (
              sortedStaff.map(({ s, type }, i) => {
                const hours =
                  type === 'NOBET'
                    ? `${settings.nobetStart} → ertesi gün ${settings.nobetStart}`
                    : type === 'MESAI'
                      ? `${settings.mesaiStart}–${settings.mesaiEnd}`
                      : '';
                return (
                  <FadeIn key={s.id} delay={Math.min(i, 10) * 35}>
                    <PressScale
                      label={`${s.name} görevini düzenle`}
                      disabled={locked}
                      to={0.98}
                      onPress={() => setEditor({ staffId: s.id, day: openDi.day })}
                      innerStyle={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        padding: 10,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: type === 'NOBET' ? t.primary : t.border,
                        backgroundColor: t.surface,
                      }}
                    >
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 18,
                          backgroundColor: type === 'BOS' ? t.surfaceAlt : t.cell[type].bg,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Text style={{ color: type === 'BOS' ? t.textMuted : t.cell[type].fg, fontWeight: '800', fontSize: 15 }}>{initial(s.name)}</Text>
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <T weight="700" numberOfLines={1}>
                          {s.name}
                        </T>
                        {hours ? (
                          <T size={12} muted numberOfLines={1}>
                            {hours}
                          </T>
                        ) : null}
                      </View>
                      <View
                        style={{
                          backgroundColor: t.cell[type].bg,
                          borderWidth: type === 'BOS' ? 1 : 0,
                          borderColor: t.border,
                          borderRadius: 999,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                        }}
                      >
                        <Text style={{ color: t.cell[type].fg, fontSize: 11, fontWeight: '800' }}>{CELL_LABEL[type]}</Text>
                      </View>
                    </PressScale>
                  </FadeIn>
                );
              })
            )}
            {locked && plan.cells ? (
              <T size={11.5} muted>
                Düzenleme için yönetici yetkisi gerekir.
              </T>
            ) : plan.cells ? (
              <T size={11.5} muted>
                Manuel düzenlemek için bir personele basın.
              </T>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <CellEditorSheet
        visible={!!editor}
        staffId={editor?.staffId ?? null}
        day={editor?.day ?? null}
        onClose={() => setEditor(null)}
      />
    </>
  );
}

function Legend({ color, label, border, round, outline }: { color: string; label: string; border?: string; round?: boolean; outline?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: round ? 7 : 4,
          backgroundColor: outline ? 'transparent' : color,
          borderWidth: border || outline ? 1.5 : 0,
          borderColor: outline ? color : border,
        }}
      />
      <T size={12.5}>{label}</T>
    </View>
  );
}
